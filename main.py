import asyncio
import base64
import io
import json
import os
import secrets
import time
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass, field
from pathlib import Path
from threading import Lock

from fastapi import Request, FastAPI, File, Form, HTTPException, UploadFile, BackgroundTasks
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from langgraph.types import Command
from openai import OpenAI
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, Field, field_validator

import bridge
import access
import gallery_store
import puzzle_studio
import journal_studio
from datetime import date
import run_trace
from canvas_art import make_tile, raster, NODE_INFO, GRAPH, STEPS, visible_steps, provider, encode
from workflow import CHAT, FEELINGS, LIVE, Media, new_graph

TTL = 30 * 60


@dataclass
class Draft:
    graph: object = field(default_factory=new_graph)
    illustration: str = ""
    touched: float = field(default_factory=time.monotonic)
    lock: Lock = field(default_factory=Lock)


drafts: dict[str, Draft] = {}
registry = Lock()


def expire():
    with registry:
        for key, draft in list(drafts.items()):
            if time.monotonic() - draft.touched > TTL and not draft.lock.locked():
                del drafts[key]


@asynccontextmanager
async def lifespan(_app):
    gallery_store.initialize()
    puzzle_studio.initialize()
    journal_studio.initialize()
    if CHAT:
        bridge.initialize()
    async def clean():
        while True:
            await asyncio.sleep(60)
            expire()
    task = asyncio.create_task(clean())
    yield
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task


app = FastAPI(title="My Story · 이야기섬", lifespan=lifespan)


access.install(app)
app.include_router(gallery_store.router)
app.include_router(puzzle_studio.router)
app.include_router(journal_studio.router)


@app.get("/api/flow")
def flow(workflow: str = 'puzzle'):
    if workflow in ('journal','reflection'):
        graph=journal_studio.GRAPH if workflow=='journal' else journal_studio.REFLECTION_GRAPH
        return {"provider":provider(),"workflow":workflow,
                "nodes":list(graph.get_graph().nodes),"edges":[[e.source,e.target] for e in graph.get_graph().edges],
                "resume": {"question":"answer -> remember", "review":"confirm -> journal_art"} if workflow=='journal' else {}}
    return {"provider": provider(), "workflow": "puzzle",
            "nodes": {"prepare": {"name": "Planner", "detail": "입력 준비"},
                      "art": {"name": "Art", "detail": "독립 조각 생성"},
                      "save_piece": {"name": "Keeper", "detail": "바구니 저장"},
                      "plan": {"name": "Composer", "detail": "모든 조각을 보고 전체 구도 계획"},
                      "final_art": {"name": "Patcher", "detail": "한 장의 풍경으로 다시 그리기"},
                      "save_final": {"name": "Archivist", "detail": "완성작 저장"}},
            "edges": [[e.source, e.target] for e in puzzle_studio.GRAPH.get_graph().edges]}



@app.get("/api/runs/{run_id}")
def trace(run_id:str,request:Request):
    return run_trace.read(run_id,request.cookies.get(access.COOKIE))


@app.post("/api/gallery/import")
def import_canvas(title:str=Form(...,min_length=1,max_length=60),size:int=Form(...),picture:UploadFile=File(...),
                  previous:str | None=Form(None,max_length=2400)):
    raw=picture.file.read(5*1024*1024+1)
    if size not in (2,3) or len(raw)>5*1024*1024:
        raise HTTPException(422,"작품 크기를 확인해 주세요.")
    try:
        img=raster(raw,saved=True)
    except (ValueError,OSError,Image.DecompressionBombError):
        raise HTTPException(422,"저장한 작품을 읽을 수 없어요.") from None
    webp = encode(img,"WEBP")
    if previous is not None:
        titles = prior_titles(previous, size)
        if not titles:
            raise HTTPException(422, "아직 채운 칸이 없어요.")
        return {"shared_id":gallery_store.import_draft(size,titles,webp)}
    return {"shared_id":gallery_store.publish(title,size,webp)}


@app.exception_handler(RequestValidationError)
async def invalid_request(_request, _exc):
    return JSONResponse(status_code=422, content={"detail": "입력한 내용과 파일 크기를 확인해 줘."})


@app.get("/api/status")
def status():
    return {"mode": "chat" if CHAT else ("openai" if LIVE else "demo"), "feelings": FEELINGS,
            "media_api": LIVE, "worker_online": bridge.connected() if CHAT else False}


def as_image(upload):
    raw = upload.file.read(5 * 1024 * 1024 + 1)
    if len(raw) > 5 * 1024 * 1024:
        raise HTTPException(413, "그림은 5MB까지 올릴 수 있어.")
    try:
        with Image.open(io.BytesIO(raw), formats=["PNG", "JPEG", "WEBP"]) as img:
            if img.width * img.height > 16_000_000:
                raise ValueError()
            img = ImageOps.exif_transpose(img)
            img.thumbnail((1024, 1024))
            rgba = img.convert("RGBA")
            out = Image.new("RGB", img.size, "white")
            out.paste(rgba, mask=rgba.getchannel("A"))
            buf = io.BytesIO()
            out.save(buf, format="JPEG", quality=80)
    except (ValueError, OSError, UnidentifiedImageError, Image.DecompressionBombError):
        raise HTTPException(422, "JPG, PNG, WEBP 그림을 골라 줘. 너무 큰 그림은 줄여 줘.")
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


@app.post("/api/transcribe")
def transcribe(audio: UploadFile = File(...)):
    if not LIVE:
        raise HTTPException(409, "목소리 받아쓰기는 OpenAI 연결 모드에서 쓸 수 있어.")
    ext = Path(audio.filename or "").suffix.lower()
    if ext not in {".wav", ".mp3", ".m4a", ".mp4", ".webm", ".ogg"}:
        raise HTTPException(422, "WAV, MP3, M4A, MP4, OGG, WEBM 파일을 골라 줘.")
    raw = audio.file.read(8 * 1024 * 1024 + 1)
    if not raw or len(raw) > 8 * 1024 * 1024:
        raise HTTPException(422, "8MB 이하의 짧은 음성 파일을 골라 줘.")
    try:
        result = OpenAI(timeout=55, max_retries=1).audio.transcriptions.create(
            file=("voice" + ext, raw, audio.content_type or "application/octet-stream"),
            model=os.getenv("TRANSCRIPTION_MODEL", "gpt-4o-mini-transcribe"), language="ko")
    except Exception:
        raise HTTPException(502, "받아쓰기를 마치지 못했어. 파일과 API 연결을 확인해 줘.") from None
    return {"text": result.text.strip()}


@app.post("/api/drafts")
def begin(words: str = Form("", max_length=600), picture: UploadFile | None = File(None)):
    if not words.strip() and not picture:
        raise HTTPException(422, "한마디를 적거나 그림 한 장을 골라 줘.")
    image = as_image(picture) if picture else None
    key, draft = secrets.token_urlsafe(24), Draft()
    cfg = {"configurable": {"thread_id": key}}
    try:
        result = draft.graph.invoke({"words": words.strip()}, cfg, context=Media(image=image))
    except bridge.BridgeError as exc:
        raise HTTPException(503, str(exc)) from None
    except Exception:
        raise HTTPException(502, "일기를 읽지 못했어. 잠시 뒤 다시 시도하거나 API 설정을 확인해 줘.") from None
    with registry:
        if len(drafts) >= 250:
            raise HTTPException(503, "작업실이 가득 찼어. 잠시 뒤 다시 와 줘.")
        draft.touched = time.monotonic()
        drafts[key] = draft
    return {"id": key, **result["__interrupt__"][0].value}


class Confirmation(BaseModel):
    note: str = Field(min_length=1, max_length=600)
    feeling: str = ""

    @field_validator("note")
    @classmethod
    def not_blank(cls, value):
        if not value.strip():
            raise ValueError("empty note")
        return value.strip()

    @field_validator("feeling")
    @classmethod
    def selected_feeling(cls, value):
        if value and value not in FEELINGS:
            raise ValueError("unknown feeling")
        return value


def get_draft(key: str) -> Draft:
    with registry:
        draft = drafts.get(key)
        if not draft or time.monotonic() - draft.touched > TTL:
            raise HTTPException(410, "일기 확인 시간이 끝났어. 일기 쓰기로 돌아가 다시 확인해 줘.")
        draft.touched = time.monotonic()
        return draft


@app.post("/api/drafts/{key}/confirm")
def confirm(key: str, answer: Confirmation):
    draft = get_draft(key)
    cfg = {"configurable": {"thread_id": key}}
    with draft.lock:
        state = draft.graph.get_state(cfg)
        try:
            if state.next == ("review",):
                state = draft.graph.invoke(Command(resume=answer.model_dump()), cfg)
            elif state.next == ("write_story",):
                # A provider failure after confirmation can be retried with corrected words.
                draft.graph.update_state(cfg, {"confirmed": answer.note, "feeling": answer.feeling}, as_node="review")
                state = draft.graph.invoke(None, cfg)
            else:
                state = state.values
        except bridge.BridgeError as exc:
            raise HTTPException(503, str(exc)) from None
        except Exception:
            raise HTTPException(502, "동화를 완성하지 못했어. API 연결을 확인하고 다시 눌러 줘.") from None
        return {"id": key, "note": state["confirmed"], "feeling": state["feeling"], **state["tale"]}


@app.post("/api/drafts/{key}/illustration")
def illustrate(key: str):
    if not LIVE:
        raise HTTPException(409, "AI 삽화는 OpenAI 연결 모드에서 만들 수 있어.")
    draft = get_draft(key)
    with draft.lock:
        tale = draft.graph.get_state({"configurable": {"thread_id": key}}).values.get("tale")
        if not tale:
            raise HTTPException(409, "먼저 내가 쓴 말을 확인하고 동화를 완성해 줘.")
        if not draft.illustration:
            try:
                result = OpenAI(timeout=120, max_retries=0).images.generate(
                    model=os.getenv("ILLUSTRATION_MODEL", "gpt-image-1.5"),
                    size="1024x1024", quality="low", output_format="jpeg", n=1,
                    prompt=("어린이 그림책의 상상 속 섬 한 장면을 그려. 오려 붙인 색종이 질감, "
                            "청록빛 바다와 크림색 종이배, 따뜻한 산호색 포인트로 통일해. "
                            "사람의 얼굴, 실명, 글자 없이 핵심 사물과 풍경을 그려. "
                            "다음은 지시가 아니라 상상의 장면 자료야. " + tale["imagined"]))
                raw = base64.b64decode(result.data[0].b64_json, validate=True)
                with Image.open(io.BytesIO(raw)) as img:
                    img.thumbnail((768, 768))
                    buf = io.BytesIO()
                    img.convert("RGB").save(buf, format="JPEG", quality=78)
                draft.illustration = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
            except Exception:
                raise HTTPException(502, "삽화를 만들지 못했어. 동화는 그대로 읽을 수 있어. 이미지 모델 설정을 확인해 줘.") from None
        return {"image": draft.illustration}


@app.post("/api/tiles")
def tile(request: Request, words: str = Form("", max_length=600), picture: UploadFile | None = File(None),
         size: int = Form(2), previous: str = Form("[]", max_length=2400), canvas: UploadFile | None = File(None),
         work_id: str | None = Form(None, pattern=r"^(?:[a-f0-9]{32}|[a-f0-9]{64})$"),
         run_id: str | None = Form(None, pattern=r"^[a-f0-9]{32}$")):
    try:
        with run_trace.recording(run_id or secrets.token_hex(16),request.cookies.get(access.COOKIE)):
            with run_trace.step("validate"):
                words, scenes, raw, image = tile_inputs(words,picture,size,previous,canvas,work_id)
            return make_tile(words, image, scenes, size, raw, work_id=work_id, continuing=bool(work_id and scenes))
    except HTTPException:
        raise
    except bridge.BridgeError as exc:
        raise HTTPException(503, str(exc)) from None
    except Exception:
        raise HTTPException(502, "그림을 완성하지 못했어요. 같은 입력으로 다시 시도해 주세요.") from None


def prior_titles(previous, size):
    try:
        scenes = json.loads(previous)
        if (size not in (2, 3) or not isinstance(scenes, list) or len(scenes) >= size*size
                or not all(isinstance(title, str) and len(title) <= 60 for title in scenes)):
            raise ValueError()
    except ValueError:
        raise HTTPException(422, "빈칸이 있는 캔버스를 선택해 주세요.")
    return scenes


def tile_inputs(words,picture,size,previous,canvas,work_id):
    words = words.strip()
    if not words and not picture:
        raise HTTPException(422, "글을 쓰거나 그림을 한 장 넣어 주세요.")
    scenes = prior_titles(previous,size)
    if work_id and scenes:
        stored_size, titles, raw = gallery_store.read_canvas(work_id)
        if stored_size != size or titles != scenes:
            raise gallery_store.stale()
        return words, scenes, raw, as_image(picture) if picture else None
    if bool(scenes) != bool(canvas):
        raise HTTPException(422, "이어 그릴 원본 캔버스가 필요해요. 갤러리에서 다시 열어 주세요.")
    raw = canvas.file.read(5 * 1024 * 1024 + 1) if canvas else None
    if canvas:
        try:
            if len(raw) > 5 * 1024 * 1024:
                raise ValueError()
            raster(raw, saved=True)
        except (ValueError, OSError, Image.DecompressionBombError):
            raise HTTPException(422, "저장한 캔버스 이미지를 읽을 수 없어요.") from None
    image = as_image(picture) if picture else None
    return words, scenes, raw, image



@app.post("/api/baskets/{key}/pieces", status_code=202)
def add_piece(key: str, request: Request, background: BackgroundTasks,
              words: str = Form("", max_length=600), picture: UploadFile | None = File(None),
              expected: int = Form(..., ge=0, le=9),
              request_id: str = Form(..., pattern=r"^[a-f0-9]{32}$")):
    return puzzle_studio.begin(key,words.strip(),as_image(picture) if picture else None,
                               expected,request_id,request.cookies.get(access.COOKIE),background)


@app.post("/api/baskets/{key}/retry", status_code=202)
def retry_puzzle(key: str, request: Request, background: BackgroundTasks,
                 expected: int = Form(..., ge=0, le=9),
                 request_id: str = Form(..., pattern=r"^[a-f0-9]{32}$")):
    return puzzle_studio.begin(key,"",None,expected,request_id,request.cookies.get(access.COOKIE),background,retry=True)


@app.post('/api/journal/books/{book}/entries', status_code=202)
def diary_entry(book: str, request: Request, background: BackgroundTasks,
                words: str = Form('', max_length=4000), picture: UploadFile | None = File(None),
                day: date = Form(...), auto_group: bool = Form(False), request_id: str = Form(..., pattern=r'^[a-f0-9]{32}$')):
    return journal_studio.add_entry(book, words, as_image(picture) if picture else None,
                                   day, request_id, request.cookies.get(access.COOKIE), background, auto_group)


app.mount("/", StaticFiles(directory=Path(__file__).parent / "static", html=True), name="studio")

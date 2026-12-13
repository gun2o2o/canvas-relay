import base64
import io
import json
import os
import secrets
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path

from fastapi import Request, FastAPI, File, Form, HTTPException, UploadFile, BackgroundTasks
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from openai import OpenAI
from PIL import Image, ImageOps, UnidentifiedImageError

import bridge
import access
import gallery_store
import puzzle_studio
import journal_studio
import voxel_vision
import run_trace
from canvas_art import encode, make_tile, provider, raster
from workflow import CHAT, LIVE


@asynccontextmanager
async def lifespan(_app):
    gallery_store.initialize()
    puzzle_studio.initialize()
    journal_studio.initialize()
    if CHAT:
        bridge.initialize()
    yield


app = FastAPI(title="My Story · 이야기섬", lifespan=lifespan)


access.install(app)
app.include_router(gallery_store.router)
app.include_router(puzzle_studio.router)
app.include_router(journal_studio.router)
app.include_router(voxel_vision.router)


@app.get("/api/flow")
def flow(workflow: str = 'puzzle'):
    graphs={'journal':journal_studio.GRAPH,'reflection':journal_studio.REFLECTION_GRAPH,'month':journal_studio.MONTH_GRAPH,'week':journal_studio.WEEK_GRAPH}
    if workflow == "voxel":
        graph = voxel_vision.GRAPH.get_graph()
        return {"provider": "onnx", "workflow": workflow, "nodes": list(graph.nodes),
                "edges": [[e.source, e.target] for e in graph.edges]}
    if workflow in graphs:
        graph=graphs[workflow]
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
    return {"mode": "chat" if CHAT else ("openai" if LIVE else "demo"),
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

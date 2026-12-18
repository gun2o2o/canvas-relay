import base64
import io
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path

from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from openai import OpenAI
from PIL import Image, ImageOps, UnidentifiedImageError

import access
import bridge
import journal_studio
import run_trace
import voxel_vision
from canvas_art import provider
from workflow import CHAT, LIVE, MODE, TRANSCRIPTION_MODEL


@asynccontextmanager
async def lifespan(_app):
    journal_studio.initialize()
    if CHAT:
        bridge.initialize()
    yield


app = FastAPI(title="My Story · 이야기섬", lifespan=lifespan)


access.install(app)
app.include_router(journal_studio.router)
app.include_router(voxel_vision.router)


@app.get("/api/flow")
def flow(workflow: str = "journal"):
    graphs = {"journal": journal_studio.GRAPH, "reflection": journal_studio.REFLECTION_GRAPH}
    graphs["voxel_agent"] = journal_studio.voxel_agent.GRAPH
    if workflow == "voxel":
        graph = voxel_vision.GRAPH.get_graph()
        return {
            "provider": "onnx",
            "workflow": workflow,
            "nodes": list(graph.nodes),
            "edges": [[e.source, e.target] for e in graph.edges],
        }
    if workflow in graphs:
        graph = graphs[workflow]
        return {
            "provider": provider(),
            "workflow": workflow,
            "nodes": list(graph.get_graph().nodes),
            "edges": [[e.source, e.target] for e in graph.get_graph().edges],
            "resume": {"question": "answer -> remember", "review": "confirm -> journal_art"}
            if workflow == "journal"
            else {},
        }
    raise HTTPException(404, "등록되지 않은 흐름이에요.")


@app.get("/api/runs/{run_id}")
def trace(run_id: str, request: Request):
    return run_trace.read(run_id, request.cookies.get(access.COOKIE))


@app.exception_handler(RequestValidationError)
async def invalid_request(_request, _exc):
    return JSONResponse(status_code=422, content={"detail": "입력한 내용과 파일 크기를 확인해 줘."})


@app.get("/api/status")
def status(recover_moods: bool = False):
    result = {
        "mode": MODE,
        "media_api": LIVE,
        "worker_online": bridge.connected() if CHAT else False,
    }
    if recover_moods:
        # This was the one public sample book in the former gallery link.
        sample = "d1a4e7c2026121400000000000000001"
        with journal_studio.db() as con:
            if con.execute("SELECT 1 FROM notebooks WHERE id=?", (sample,)).fetchone():
                result["mood_book"] = sample
    return result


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
        with OpenAI(timeout=55, max_retries=1) as client:
            result = client.audio.transcriptions.create(
                file=("voice" + ext, raw, audio.content_type or "application/octet-stream"),
                model=TRANSCRIPTION_MODEL,
                language="ko",
            )
    except Exception:
        raise HTTPException(502, "받아쓰기를 마치지 못했어. 파일과 API 연결을 확인해 줘.") from None
    return {"text": result.text.strip()}


@app.post("/api/journal/books/{book}/entries", status_code=202)
def diary_entry(
    book: str,
    request: Request,
    background: BackgroundTasks,
    words: str = Form("", max_length=4000),
    picture: UploadFile | None = File(None),
    day: date = Form(...),
    auto_group: bool = Form(False),
    request_id: str = Form(..., pattern=r"^[a-f0-9]{32}$"),
):
    return journal_studio.add_entry(
        book,
        words,
        as_image(picture) if picture else None,
        day,
        request_id,
        request.cookies.get(access.COOKIE),
        background,
        auto_group,
    )


app.mount("/", StaticFiles(directory=Path(__file__).parent / "static", html=True), name="studio")

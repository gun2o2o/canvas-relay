"""A password gate shared by the studio, its APIs and media."""

import hmac
import os
import secrets
import time
from pathlib import Path
from threading import Lock

from fastapi import Request
from fastapi.responses import FileResponse, JSONResponse

COOKIE = "island_session"
LIFETIME = 12 * 3600
sessions = {}
failures = {}
lock = Lock()
login_page = Path(__file__).with_name("login.html")


def install(app):
    @app.middleware("http")
    async def gate(req: Request, call_next):
        path = req.url.path
        if req.method not in ("GET", "HEAD", "OPTIONS"):
            origin = req.headers.get("origin")
            if origin and origin != str(req.base_url).rstrip("/"):
                return JSONResponse({"detail": "다른 사이트에서 보낸 요청이에요."}, 403)
        sid = req.cookies.get(COOKIE, "")
        with lock:
            valid = sessions.get(sid, 0) > time.monotonic()
        if path not in ("/api/login", "/healthz") and not valid:
            if path in ("/", "/index.html") and req.method in ("GET", "HEAD"):
                return FileResponse(login_page, headers={"Cache-Control": "no-store"})
            return JSONResponse(
                {"detail": "작업실 비밀번호를 입력해 주세요."},
                401,
                headers={"Cache-Control": "no-store"},
            )
        response = await call_next(req)
        response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "same-origin"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.get("/healthz")
    def health():
        return {"ready": True}

    @app.post("/api/login")
    async def login(req: Request):
        expected = os.environ.get("STUDIO_PASSWORD", "")
        if not expected:
            return JSONResponse({"detail": "서버에 작업실 비밀번호를 설정해 주세요."}, 503)
        try:
            form = await req.json()
            password = form.get("password")
        except (ValueError, AttributeError):
            password = None
        ip = req.client.host if req.client else "local"
        now = time.monotonic()
        with lock:
            recent = [t for t in failures.get(ip, []) if now - t < 60]
            if len(recent) >= 8:
                return JSONResponse({"detail": "잠시 후 다시 시도해 주세요."}, 429)
            if not isinstance(password, str) or not hmac.compare_digest(
                password.encode(), expected.encode()
            ):
                failures[ip] = recent + [now]
                return JSONResponse({"detail": "비밀번호가 맞지 않아요."}, 401)
            failures.pop(ip, None)
            for expired in [k for k, t in sessions.items() if t <= now]:
                sessions.pop(expired)
            sid = secrets.token_urlsafe(32)
            sessions[sid] = now + LIFETIME
        response = JSONResponse({"ok": True})
        response.set_cookie(
            COOKIE,
            sid,
            max_age=LIFETIME,
            httponly=True,
            samesite="strict",
            secure=req.url.scheme == "https",
        )
        return response

    @app.post("/api/logout")
    def logout(req: Request):
        with lock:
            sessions.pop(req.cookies.get(COOKIE), None)
        response = JSONResponse({"ok": True})
        response.delete_cookie(COOKIE)
        return response

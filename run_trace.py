"""Only node status and timestamps are retained; drawings and diary input stay out of the log."""

from contextlib import contextmanager
from contextvars import ContextVar
from threading import Lock
from time import time

from fastapi import HTTPException

active = ContextVar("studio_run", default=None)
runs = {}
lock = Lock()


def emit(node, status, label="", *, at=None):
    key = active.get()
    if key is not None:
        with lock:
            runs[key]["events"].append(
                dict(node=node, status=status, label=label, at=time() if at is None else at)
            )


@contextmanager
def step(node):
    emit(node, "running")
    try:
        yield
    except Exception:
        emit(node, "error")
        raise
    else:
        emit(node, "done")


@contextmanager
def recording(key, owner):
    now = time()
    with lock:
        for old in [k for k, r in runs.items() if now - r["started"] > 3600]:
            del runs[old]
        if key in runs:
            raise HTTPException(409, "이미 사용한 실행 번호예요.")
        runs[key] = dict(owner=owner, started=now, events=[])
    token = active.set(key)
    try:
        yield
    finally:
        active.reset(token)


def read(key, owner):
    with lock:
        record = runs.get(key)
        if not record or record["owner"] != owner:
            raise HTTPException(404, "실행 기록이 없어요.")
        return {"events": list(record["events"])}

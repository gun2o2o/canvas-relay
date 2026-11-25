import base64
import hashlib
import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from fastapi import APIRouter, HTTPException, Response

router = APIRouter()
DB = Path(os.getenv("GALLERY_DB", "/tmp/story-gallery.sqlite3"))
SAMPLE = Path(__file__).parent / "static/examples/sunset-lake.webp"


def initialize():
    with closing(sqlite3.connect(DB)) as con, con:
        con.execute("""CREATE TABLE IF NOT EXISTS works (
            id TEXT PRIMARY KEY, title TEXT NOT NULL, size INTEGER NOT NULL,
            image BLOB NOT NULL, example INTEGER NOT NULL DEFAULT 0,
            created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
        if "scenes" not in {row[1] for row in con.execute("PRAGMA table_info(works)")}:
            con.execute("ALTER TABLE works ADD COLUMN scenes TEXT")
        for name in ('cols','rows'):
            if name not in {row[1] for row in con.execute('PRAGMA table_info(works)')}:
                con.execute(f'ALTER TABLE works ADD COLUMN {name} INTEGER')
        con.execute("INSERT OR IGNORE INTO works(id,title,size,image,example) VALUES(?,?,?,?,1)",
                    ("sunset-lake","노을빛 호수",2,SAMPLE.read_bytes()))


def publish(title, size, raw, *, cols=None, rows=None):
    key = hashlib.sha256(raw).hexdigest()
    with closing(sqlite3.connect(DB, timeout=8)) as con, con:
        con.execute("INSERT OR IGNORE INTO works(id,title,size,image,cols,rows) VALUES(?,?,?,?,?,?)",(key,title,size,raw,cols,rows))
    return key


def stale():
    return HTTPException(409, "다른 조원이 먼저 저장했어요. 갤러리에서 작품을 다시 열어 주세요.")


def read_canvas(key):
    with closing(sqlite3.connect(DB)) as con:
        row = con.execute("SELECT size,scenes,image FROM works WHERE id=?", (key,)).fetchone()
    if row is None:
        raise HTTPException(404, "작품을 찾을 수 없어요.")
    size, scenes, image = row
    if scenes is None:
        raise HTTPException(409, "이미 완성된 작품이에요.")
    return size, json.loads(scenes), image


def save_scene(key, size, previous, title, raw, *, continuing):
    scenes = json.dumps([*previous, title])
    with closing(sqlite3.connect(DB, timeout=8)) as con, con:
        if continuing:
            saved = con.execute("UPDATE works SET image=?, scenes=?, created=CURRENT_TIMESTAMP "
                                "WHERE id=? AND size=? AND scenes=?",
                                (raw, scenes, key, size, json.dumps(previous)))
        else:
            saved = con.execute("INSERT OR IGNORE INTO works(id,title,size,image,scenes) VALUES(?,?,?,?,?)",
                                (key, (previous or [title])[0], size, raw, scenes))
        if not saved.rowcount:
            raise stale()
    return key


def import_draft(size, titles, raw):
    scenes = json.dumps(titles)
    key = hashlib.sha256(f"draft:{size}:{scenes}".encode() + raw).hexdigest()
    with closing(sqlite3.connect(DB, timeout=8)) as con, con:
        con.execute("INSERT OR IGNORE INTO works(id,title,size,image,scenes) VALUES(?,?,?,?,?)",
                    (key, titles[0], size, raw, scenes))
    return key


@router.get("/api/gallery")
def works():
    with closing(sqlite3.connect(DB)) as con:
        con.row_factory = sqlite3.Row
        return [dict(r) for r in con.execute(
            "SELECT id,title,size,example,COALESCE(cols,size) AS cols,COALESCE(rows,size) AS rows,COALESCE(json_array_length(scenes),size*size) AS filled "
            "FROM works ORDER BY created DESC,rowid DESC")]


@router.get("/api/gallery/{key}/canvas")
def resume(key: str):
    size, titles, image = read_canvas(key)
    return {"size":size, "titles":titles, "painting":"data:image/webp;base64,"+base64.b64encode(image).decode()}


@router.get("/api/gallery/{key}/image")
def painting(key: str):
    with closing(sqlite3.connect(DB)) as con:
        row = con.execute("SELECT image FROM works WHERE id=?", (key,)).fetchone()
    if not row:
        raise HTTPException(404,"작품을 찾을 수 없어요.")
    return Response(row[0], media_type="image/webp")

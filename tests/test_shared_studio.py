import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient
import gallery_store
from main import app


class SharedStudioTests(unittest.TestCase):
    def test_only_current_studio_is_accessible(self):
        with TemporaryDirectory() as temp, patch.object(gallery_store,"DB",Path(temp)/"test.db"), patch.dict(os.environ,STUDIO_PASSWORD="only-for-test"):
            with TestClient(app) as author, TestClient(app) as viewer:
                for route in ("/api/gallery","/examples/sunset-lake.webp","/api/status","/app.js","/openapi.json"):
                    self.assertEqual(viewer.get(route).status_code,401)
                login_page = viewer.get("/").text
                self.assertIn('placeholder="코드"', login_page)
                self.assertIn('>접속</button>', login_page)
                self.assertEqual(author.post("/api/login",json={"password":"wrong"}).status_code,401)
                author.post("/api/login",json={"password":"only-for-test"}).raise_for_status()
                self.assertEqual(author.post("/api/journal/books", json={"title":"test"}, headers={"origin":"http://elsewhere.test"}).status_code,403)
                for route in ("/api/gallery", "/api/baskets", "/examples/sunset-lake.webp", "/assets/week-landscape.webp", "/api/flow?workflow=puzzle"):
                    self.assertEqual(author.get(route).status_code,404,route)
                for route in ("/api/tiles","/api/baskets","/api/gallery/import","/api/journal/reflections/test/share"):
                    self.assertIn(author.post(route).status_code,(404,405),route)
                self.assertEqual(author.get("/api/flow").json()["workflow"],"journal")
                recovery="/api/status?recover_moods=true"
                self.assertNotIn("mood_book",author.get(recovery).json())
                import sqlite3
                sample="d1a4e7c2026121400000000000000001"
                with sqlite3.connect(gallery_store.DB) as con:
                    con.execute("INSERT INTO notebooks VALUES (?,?)",(sample,"sample"))
                self.assertEqual(author.get(recovery).json()["mood_book"],sample)
                self.assertNotIn("mood_book",author.get("/api/status").json())
                for path in ("/","/?demo=new","/?demo=moods","/index.html"):
                    html=author.get(path).text
                    self.assertIn('id="moodPlane"',html)
                    for old in ('id="previousArt"', 'id="resumeBasket"', 'id="moodExamples"', 'data-size=', 'id="form"'):
                        self.assertNotIn(old,html)
                author.post("/api/logout").raise_for_status()
                self.assertEqual(author.get("/api/status").status_code,401)

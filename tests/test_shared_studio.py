import base64
import json
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

import canvas_art
import gallery_store
from main import app


class SharedStudioTests(unittest.TestCase):
    def test_gate_covers_art_and_api_and_shared_art_survives_reopening(self):
        with TemporaryDirectory() as temp, patch.object(gallery_store,"DB",Path(temp)/"test.db"), patch.dict(os.environ,STUDIO_PASSWORD="only-for-test"):
            with TestClient(app) as author, TestClient(app) as viewer:
                for route in ("/api/gallery","/examples/sunset-lake.webp","/api/status","/app.js","/openapi.json"):
                    self.assertEqual(viewer.get(route).status_code,401)
                login_page = viewer.get("/").text
                self.assertIn('placeholder="코드"', login_page)
                self.assertIn('>접속</button>', login_page)
                self.assertEqual(author.post("/api/login",json={"password":"wrong"}).status_code,401)
                author.post("/api/login",json={"password":"only-for-test"}).raise_for_status()
                image=canvas_art.encode(Image.new("RGB",(960,960),"gold"),"WEBP")
                files={"picture":("art.webp",image,"image/webp")}
                data={"title":"황금빛 호수","size":"2"}
                self.assertEqual(author.post("/api/gallery/import",data=data,files=files,headers={"origin":"http://elsewhere.test"}).status_code,403)
                key=author.post("/api/gallery/import",data=data,files=files).json()["shared_id"]
                viewer.post("/api/login",json={"password":"only-for-test"}).raise_for_status()
                works=viewer.get("/api/gallery").json()
                self.assertEqual({w["id"] for w in works},{key,"sunset-lake"})
                self.assertTrue(viewer.get("/api/gallery/"+key+"/image").content.startswith(b"RIFF"))
                viewer.post("/api/logout").raise_for_status()
                self.assertEqual(viewer.get("/api/gallery/"+key+"/image").status_code,401)
            with TestClient(app) as reopened:
                reopened.post("/api/login",json={"password":"only-for-test"}).raise_for_status()
                self.assertIn(key,[w["id"] for w in reopened.get("/api/gallery").json()])

    def test_resume_from_first_cell_across_sessions_and_finish_same_gallery_card(self):
        with TemporaryDirectory() as temp, patch.object(gallery_store,"DB",Path(temp)/"gallery.db"), patch.dict(os.environ,STUDIO_PASSWORD="test"):
            with TestClient(app) as author, TestClient(app) as viewer, patch.object(canvas_art,"CHAT",True):
                for client in (author,viewer):
                    client.post("/api/login",json={"password":"test"}).raise_for_status()
                base = Image.new("RGB",(960,960),"gold")
                layer = Image.new("RGBA",(960,960))
                layer.paste("blue",(240,240,720,720))
                for size in (2,3):
                    titles = []
                    key = str(size)*32
                    for index in range(size**2):
                        client = author if index == 0 else viewer
                        raw = canvas_art.encode(base if index == 0 else layer)
                        title = f"장면 {index+1}"
                        art = canvas_art.Painting(title=title,image="data:image/png;base64,"+base64.b64encode(raw).decode())
                        data = {"work_id":key,"previous":json.dumps(titles),"size":size,"words":title}
                        with patch("bridge.ask",return_value=art) as worker:
                            reply = client.post("/api/tiles",data=data)
                            reply.raise_for_status()
                            if index == 1:
                                self.assertEqual(author.post("/api/tiles",data=data).status_code,409)
                                self.assertEqual(worker.call_count,1)
                        self.assertEqual(reply.json()["shared_id"],key)
                        titles.append(title)
                        card, = [w for w in viewer.get("/api/gallery").json() if w["id"]==key]
                        self.assertEqual(card["filled"],len(titles))
                        snapshot = viewer.get(f"/api/gallery/{key}/canvas").json()
                        self.assertEqual(snapshot["titles"],titles)
                        self.assertEqual(snapshot["painting"],reply.json()["painting"])
                    self.assertEqual(viewer.post("/api/tiles",data={**data,"previous":json.dumps(titles)}).status_code,422)

    def test_importing_an_older_draft_twice_does_not_roll_back_new_progress(self):
        with TemporaryDirectory() as temp, patch.object(gallery_store,"DB",Path(temp)/"test.db"), patch.dict(os.environ,STUDIO_PASSWORD="test"):
            with TestClient(app) as client:
                client.post("/api/login",json={"password":"test"}).raise_for_status()
                raw = canvas_art.encode(Image.new("RGB",(960,960),"green"),"WEBP")
                data = {"title":"나무","previous":json.dumps(["나무"]),"size":3}
                files = {"picture":("art.webp",raw,"image/webp")}
                key = client.post("/api/gallery/import",data=data,files=files).json()["shared_id"]
                gallery_store.save_scene(key,3,["나무"],"강",raw,continuing=True)
                self.assertEqual(client.post("/api/gallery/import",data=data,files=files).json()["shared_id"],key)
                self.assertEqual(client.get(f"/api/gallery/{key}/canvas").json()["titles"],["나무","강"])

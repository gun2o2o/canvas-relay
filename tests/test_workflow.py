"""Run inside the app image. Uses synthetic diaries and a local HTTP transport."""
import base64
import os
import io
import json
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from PIL import Image
import workflow
import main


class StudioTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)
        self.client.post("/api/login", json={"password":os.environ["STUDIO_PASSWORD"]}).raise_for_status()
        for target in ("main.LIVE", "workflow.LIVE", "main.CHAT", "workflow.CHAT"):
            change = patch(target, False)
            change.start()
            self.addCleanup(change.stop)
        main.drafts.clear()

    def draft(self, text="별을 그렸어."):
        response = self.client.post("/api/drafts", data={"words": text})
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertNotIn("imagined", result)
        return "/api/drafts/" + result["id"] + "/confirm"

    def test_pause_correction_and_duplicate_confirmation(self):
        url = self.draft()
        self.assertEqual(self.client.post(url, json={"note":"  "}).status_code, 422)
        confirmed = {"note":"달을 그렸어.", "feeling":"설레요"}
        tale = self.client.post(url, json=confirmed).json()
        self.assertEqual((tale["note"], tale["feeling"]), tuple(confirmed.values()))
        self.assertNotEqual(tale["first"]["action"], tale["second"]["action"])
        self.assertEqual(tale, self.client.post(url, json=confirmed).json())
        self.assertNotIn("별", tale["imagined"])

    def test_image_only_and_invalid_inputs(self):
        img = io.BytesIO()
        Image.new("RGB",(20,20),"blue").save(img,"PNG")
        r = self.client.post("/api/drafts",files={"picture":("test.png",img.getvalue(),"image/png")})
        self.assertEqual(r.status_code,200, r.text)
        self.assertIn("question", r.json())
        for data in ({},{"words":" "*3},{"words":"나"*601}):
            self.assertEqual(self.client.post("/api/drafts",data=data).status_code,422)
        self.assertEqual(self.client.post("/api/drafts",files={"picture":("x.png",b"bad")}).status_code,422)
        self.assertEqual(self.client.post("/api/drafts/missing/confirm",json={"note":"test"}).status_code,410)
        self.assertEqual(self.client.post("/api/transcribe",files={"audio":("x.wav",b"demo")}).status_code,409)

    def test_recover_after_writer_failure(self):
        url = self.draft()
        with patch("workflow.LIVE",True), patch("workflow.structured",side_effect=RuntimeError("test")):
            response = self.client.post(url,json={"note":"친구와 놀았어."})
            self.assertEqual(response.status_code,502)
        retry = self.client.post(url,json={"note":"친구와 종이배를 접었어."})
        self.assertEqual(retry.status_code,200, retry.text)
        self.assertEqual(retry.json()["note"],"친구와 종이배를 접었어.")

    def test_opt_in_illustration_and_voice_with_mock_openai(self):
        requests = []
        img = io.BytesIO()
        Image.new("RGB", (12, 12), "green").save(img, "JPEG")
        def handler(request):
            requests.append(request.url.path)
            if request.url.path.endswith("transcriptions"):
                self.assertIn(b'name="language"', request.content)
                return httpx.Response(200, json={"text":"배를 접었어."})
            return httpx.Response(200, json={"created":0, "data":[
                {"b64_json": base64.b64encode(img.getvalue()).decode()}]})
        real_client = main.OpenAI
        with httpx.Client(transport=httpx.MockTransport(handler)) as http:
            def client(**kw):
                return real_client(**kw, api_key="local-test", http_client=http)
            with patch("main.LIVE", True), patch("main.OpenAI", side_effect=client):
                url = self.draft()
                image_url = url.replace("/confirm", "/illustration")
                self.assertEqual(self.client.post(image_url).status_code, 409)
                self.client.post(url, json={"note":"배를 접었어."}).raise_for_status()
                self.assertEqual(requests, [])
                image = self.client.post(image_url).json()["image"]
                self.assertTrue(image.startswith("data:image/jpeg;base64,"))
                self.assertEqual(self.client.post(image_url).json()["image"], image)
                response = self.client.post("/api/transcribe",files={"audio":("test.wav",b"test","audio/wav")})
                self.assertEqual(response.json(),{"text":"배를 접었어."})
                self.assertEqual(requests, ["/v1/images/generations", "/v1/audio/transcriptions"])

    def test_openai_adapter_over_mock_transport(self):
        # Exercise the real ChatOpenAI serialization, schema binding and response parser.
        calls = []
        def handler(request):
            payload = json.loads(request.content)
            calls.append(payload)
            schema = payload["response_format"]["json_schema"]["name"]
            result = ({"note":"파란 점을 그렸어.", "question":"맞아?"} if schema=="Reading"
                      else {"title":"점의 섬","imagined":"점이 상상의 섬이 되었어.",
                            "first":{"action":"그려 보기","possibility":"선을 더 그어 볼까?"},
                            "second":{"action":"말해 보기","possibility":"점 이야기를 들려줄 수 있어."}})
            return httpx.Response(200,json={"id":"synthetic","object":"chat.completion",
                "created":0,"model":"test","choices":[{"index":0,"finish_reason":"stop",
                "message":{"role":"assistant","content":json.dumps(result)}}]})
        real_model = workflow.ChatOpenAI
        with httpx.Client(transport=httpx.MockTransport(handler)) as http:
            def model(**kw):
                return real_model(**kw,api_key="local-test",http_client=http)
            with patch("workflow.LIVE",True), patch("workflow.ChatOpenAI",side_effect=model):
                img=io.BytesIO()
                Image.new("RGB",(10,10),"blue").save(img,"PNG")
                r=self.client.post("/api/drafts",files={"picture":("dots.png",img.getvalue())})
                self.assertEqual(r.status_code,200,r.text)
                url="/api/drafts/"+r.json()["id"]+"/confirm"
                r=self.client.post(url,json={"note":"내가 바꾼 말."})
                self.assertEqual(r.status_code,200,r.text)
        self.assertEqual(len(calls),2)
        image=calls[0]["messages"][-1]["content"][1]["image_url"]["url"]
        self.assertTrue(image.startswith("data:image/jpeg;base64,"))
        self.assertIn("내가 바꾼 말.",calls[1]["messages"][-1]["content"])
        self.assertNotIn("파란 점",calls[1]["messages"][-1]["content"])


if __name__ == "__main__":
    unittest.main(verbosity=2)

"""Exercise the studio's OpenAI adapters against a local mock transport."""
import json
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

import main
import workflow
from journal_studio import DiaryProposal


class StudioAdapterTests(unittest.TestCase):
    def test_transcription_requires_live_provider(self):
        with TestClient(main.app) as client, patch("main.LIVE", False):
            client.post("/api/login", json={"password": os.environ["STUDIO_PASSWORD"]}).raise_for_status()
            response = client.post("/api/transcribe", files={"audio": ("test.wav", b"test")})
        self.assertEqual(response.status_code, 409)

    def test_transcription_with_mock_openai(self):
        def handler(request):
            self.assertEqual(request.url.path, "/v1/audio/transcriptions")
            self.assertIn(b'name="language"', request.content)
            return httpx.Response(200, json={"text": "배를 접었어."})

        real_client = main.OpenAI
        with httpx.Client(transport=httpx.MockTransport(handler)) as http, TestClient(main.app) as client:
            def openai(**kwargs):
                return real_client(**kwargs, api_key="local-test", http_client=http)

            client.post("/api/login", json={"password": os.environ["STUDIO_PASSWORD"]}).raise_for_status()
            with patch("main.LIVE", True), patch("main.OpenAI", side_effect=openai):
                response = client.post("/api/transcribe", files={"audio": ("test.wav", b"test", "audio/wav")})
        self.assertEqual(response.json(), {"text": "배를 접었어."})

    def test_structured_output_uses_current_diary_schema(self):
        proposal = {
            "question": "",
            "reason": "새로운 장면이에요.",
            "segments": [{"event_id": "", "title": "종이배", "quote": "배를 접었어.", "scene": "종이배를 접는 장면", "canvas_zone": "land"}],
        }

        def handler(request):
            payload = json.loads(request.content)
            self.assertEqual(payload["response_format"]["json_schema"]["name"], "DiaryProposal")
            segment = payload["response_format"]["json_schema"]["schema"]["$defs"]["SegmentProposal"]
            self.assertIn("canvas_zone", segment["required"])
            self.assertNotIn("default", segment["properties"]["canvas_zone"])
            self.assertEqual(payload["messages"][-1]["content"], "배를 접었어.")
            return httpx.Response(200, json={
                "id": "synthetic", "object": "chat.completion", "created": 0, "model": "test",
                "choices": [{"index": 0, "finish_reason": "stop",
                             "message": {"role": "assistant", "content": json.dumps(proposal)}}],
            })

        real_model = workflow.ChatOpenAI
        with httpx.Client(transport=httpx.MockTransport(handler)) as http:
            def model(**kwargs):
                return real_model(**kwargs, api_key="local-test", http_client=http)

            with patch("workflow.ChatOpenAI", side_effect=model):
                result = workflow.structured(DiaryProposal, "일기를 분류해.", "배를 접었어.")
        self.assertEqual(result.model_dump(), proposal)

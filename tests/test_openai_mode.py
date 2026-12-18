"""Check OpenAI wire formats without a real API key, network access or charges."""

import base64
import json
import unittest
from unittest.mock import patch

import httpx
from PIL import Image

import bridge
import journal_studio as journal
import puzzle_studio as art
import voxel_agent
import workflow
from canvas_art import encode


class ProviderTests(unittest.TestCase):
    def test_provider_choice(self):
        for mode, key, expected in [
            ("auto", True, "openai"),
            ("auto", False, "chat"),
            ("chat", True, "chat"),
            ("demo", True, "demo"),
            (" OpenAI ", True, "openai"),
        ]:
            self.assertEqual(workflow.resolve_mode(mode, key), expected)
        with self.assertRaisesRegex(ValueError, "OPENAI_API_KEY"):
            workflow.resolve_mode("openai", False)
        with self.assertRaisesRegex(ValueError, "STORY_MODE"):
            workflow.resolve_mode("invalid", True)

    def test_strict_schemas_and_image_messages(self):
        requests = []

        def handler(request):
            requests.append(json.loads(request.content))
            return httpx.Response(401, json={"error": {"message": "private key should not appear"}})

        real_model = workflow.ChatOpenAI
        with httpx.Client(transport=httpx.MockTransport(handler)) as http:

            def model(**kwargs):
                return real_model(**kwargs, api_key="local-test", http_client=http)

            with patch("workflow.ChatOpenAI", side_effect=model):
                for schema in [
                    journal.DiaryProposal,
                    journal.MotifPlan,
                    journal.ReflectionPlan,
                    *voxel_agent.SCHEMAS.values(),
                ]:
                    with self.subTest(schema=schema.__name__):
                        with self.assertRaises(bridge.BridgeError) as err:
                            workflow.analyze(
                                schema,
                                "Analyze",
                                {"tag": "희"},
                                art.data_url(b"first"),
                                art.data_url(b"last"),
                            )
                        self.assertNotIn("private", str(err.exception))
                        payload = requests[-1]
                        form = payload["response_format"]["json_schema"]
                        self.assertTrue(form["strict"])
                        self.assertEqual(form["name"], schema.__name__)
                        root = form["schema"]
                        for obj in [root, *root.get("$defs", {}).values()]:
                            self.assertFalse(obj["additionalProperties"])
                            self.assertEqual(set(obj["required"]), set(obj["properties"]))
                        self.assertNotIn('"default":', json.dumps(root))
                        blocks = payload["messages"][-1]["content"]
                        self.assertEqual(json.loads(blocks[0]["text"]), {"tag": "희"})
                        self.assertEqual(
                            [item["image_url"]["url"] for item in blocks[1:]],
                            [art.data_url(b"first"), art.data_url(b"last")],
                        )

    def test_api_cutout_and_background(self):
        raw = encode(Image.new("RGBA", (2, 2)))
        requests = []

        def handler(request):
            self.assertEqual(request.url.path, "/v1/images/edits")
            requests.append(request.content)
            return httpx.Response(
                200, json={"created": 1, "data": [{"b64_json": base64.b64encode(raw).decode()}]}
            )

        real_client = art.OpenAI

        def client(**kwargs):
            return real_client(
                **kwargs,
                api_key="local-test",
                http_client=httpx.Client(transport=httpx.MockTransport(handler)),
            )

        with (
            patch.object(art, "LIVE", True),
            patch.object(art, "CHAT", False),
            patch.object(art, "OpenAI", side_effect=client),
        ):
            self.assertEqual(art.generate("flower", transparent=True)[0], raw)
            self.assertEqual(
                art.generate("park", sheet=raw, layout_reference=True, landscape=True)[0], raw
            )
        first, second = requests
        self.assertIn(b'filename="style.png"', first)
        self.assertIn(b'name="background"\r\n\r\ntransparent', first)
        self.assertIn(b'filename="approved-layout.png"', second)
        self.assertIn(b'name="background"\r\n\r\nopaque', second)
        self.assertIn(b"1536x1024", second)

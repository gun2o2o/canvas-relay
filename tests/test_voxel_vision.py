import base64
import json
from io import BytesIO
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from main import app
import voxel_vision as vision
import voxel_motion as motion


def picture():
    image = Image.new("RGBA", (136, 68), (10, 30, 45, 255))
    image.putpixel((0, 0), (0, 0, 0, 0))
    output = BytesIO()
    image.save(output, "PNG")
    return output.getvalue()


class VoxelTests(unittest.TestCase):
    def setUp(self):
        password = patch.dict("os.environ", STUDIO_PASSWORD="test-vision")
        password.start()
        self.addCleanup(password.stop)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        vision._cache.clear()
        self.addCleanup(vision._cache.clear)

    def login(self):
        self.client.post("/api/login", json={"password": "test-vision"}).raise_for_status()

    def analyze(self, raw, name="a.png"):
        return self.client.post("/api/voxel/analyze", files={"picture": (name, raw)})

    def test_guard_graph_and_invalid_input(self):
        self.assertEqual(self.analyze(picture()).status_code, 401)
        self.login()
        graph = self.client.get("/api/flow?workflow=voxel").json()
        self.assertEqual(graph["provider"], "onnx")
        self.assertIn(["estimate_depth", "segment"], graph["edges"])
        for edge in [["segment", "world_builder"], ["world_builder", "motion_director"],
                     ["world_builder", "pack_grid"], ["motion_director", "validate_motion"],
                     ["validate_motion", "pack_grid"]]:
            self.assertIn(edge, graph["edges"])
        self.assertEqual(self.analyze(b"invalid").status_code, 422)
        with patch.object(vision, "MAX_BYTES", 12):
            self.assertEqual(self.analyze(picture()).status_code, 413)
        self.assertFalse(vision._cache)

    def test_color_alpha_and_region_order(self):
        result = vision.decode({"raw": picture()})
        self.assertEqual(result["rgba"].shape, (68, 136, 4))
        grid = vision.pack_grid(dict(result, depth=np.full((68, 136), 172, np.uint8),
                                     regions=np.ones((68, 136), np.uint8),
                                     labels=["surface", "person"]))["result"]
        raw = base64.b64decode(grid["cells"])
        self.assertEqual(raw[3], 0)
        self.assertEqual(list(raw[6:12]), [10, 30, 45, 255, 172, 1])

    def test_second_scale_adds_only_unclaimed_foreground_for_type_b(self):
        alpha = np.zeros((16, 24, 4), dtype=np.uint8)
        alpha[2:14, 2:22, 3] = 255
        first = np.zeros((16, 24), dtype=np.uint8)
        first[2:14, 2:12] = 1
        second = first.copy()
        second[2:14, 12:22] = 2
        state = {"rgba": alpha, "depth": np.zeros_like(first)}
        with patch.object(vision, "detect", side_effect=[
            (first.copy(), ["surface", "person"], [0, 1]),
            (second, ["surface", "person", "person"], [0, 1, 1])
        ]) as detector:
            result = vision.segment(state)
        self.assertEqual(detector.call_count, 2)
        np.testing.assert_array_equal(first, result["regions"])
        self.assertEqual(result["labels"], ["surface", "person", "person"])
        self.assertEqual(result["categories"], [0, 1, 1])
        self.assertTrue(np.all(result["extra_regions"][:, :12] == 0))
        self.assertEqual(result["extra_regions"][6, 16], 2)
        packed = vision.pack_grid(state | result)["result"]
        self.assertEqual(len(base64.b64decode(packed["extra"])), first.size)

    def test_motion_footing_and_guards(self):
        regions = np.zeros((40, 60), np.uint8)
        regions[22:] = 1
        regions[3:8, 10:18] = 2
        regions[18:23, 42:51] = 3
        regions[10:18, 20:30] = 4
        cast = motion.world_builder(dict(regions=regions, depth=regions,
                                        rgba=np.full((40, 60, 4), 255, np.uint8),
                                        labels=["ground","water","bird","bird","person"]))["cast"]
        self.assertEqual([item["kind"] for item in cast], ["bird","duck","person"])
        state = {"cast": cast, "choices": {2: "glide", 3: "run", 4: "fly"}}
        actors = motion.validate_motion(state)["actors"]
        self.assertEqual([item["action"] for item in actors], ["glide","swim","walk"])
        with self.assertLogs("voxel_motion", level="ERROR"):
            fallback = motion.direct(state, Mock(side_effect=RuntimeError("model unavailable")))
        self.assertEqual(fallback, {"choices": {}, "director": "default"})

    def test_director_compares_only_compatible_actions(self):
        cast = [{"id": i, "kind": "person"} for i in range(3)]
        scores = np.zeros((3, len(motion.ACTIONS)))
        keys = list(motion.ACTIONS)
        scores[:, keys.index("fly")] = 100
        scores[:, keys.index("run")] = [.2, 2, .8]
        scores[2, keys.index("explore")] = 3
        self.assertEqual(motion.choose_actions((cast, scores)), {0:"walk", 1:"run", 2:"explore"})

    def test_no_actors_skips_director(self):
        self.login()
        blank = np.zeros((68, 136), np.uint8)
        depth = Mock()
        depth.run.return_value = [blank[None].astype(np.float32)]
        with patch.object(vision, "session", return_value=depth), \
             patch.object(vision, "detect", return_value=(blank, ["ground"], [193])), \
             patch.object(vision, "direct", side_effect=AssertionError("should skip motion")):
            response = self.client.post("/api/voxel/analyze?live=true", files={"picture": ("a.png",picture())})
            start, end = [json.loads(line) for line in response.iter_lines()]
            self.assertEqual(start, {"stage":"idle"})
            self.assertEqual(end["result"]["actors"], [])
            self.assertEqual(end["result"]["director"], "idle")

    @unittest.skipUnless(all((vision.ROOT / n).is_file() for n in
                             ("depth.onnx", "segment.onnx", "motion.onnx", "vocab.json")),
                         "Run python voxel_models.py or use the studio image for inference")
    def test_local_inference_and_content_cache(self):
        self.login()
        lake = (Path(vision.__file__).parent / "static/examples/sunset-lake.webp").read_bytes()
        response = self.analyze(lake)
        self.assertEqual(response.status_code, 200)
        plan = response.json()
        cells = np.frombuffer(base64.b64decode(plan["cells"]), dtype=np.uint8)
        cells = cells.reshape(plan["height"], plan["width"], 6)
        self.assertGreater(cells[-10:, :, 4].mean() - cells[:10, :, 4].mean(), 70)
        labels = {plan["labels"][i] for i in np.unique(cells[:, :, 5])}
        self.assertTrue({"bird", "water"}.issubset(labels))
        self.assertEqual(len(plan["labels"]), len(plan["categories"]))
        self.assertIn(16, plan["categories"])
        self.assertEqual(plan["director"], "clip")
        actions = {a["kind"]: a["action"] for a in plan["actors"]}
        self.assertIn(actions["bird"], {"glide","fly"})
        self.assertIn(actions["duck"], {"swim","float"})
        with patch.object(vision.GRAPH, "stream", side_effect=AssertionError("should hit cache")):
            self.assertEqual(self.analyze(lake, "a-different-name.webp").json(), plan)
            stream = self.client.post("/api/voxel/analyze?live=true", files={"picture": ("a.webp", lake)})
            self.assertEqual([json.loads(line) for line in stream.iter_lines()],
                             [{"stage": "cache"}, {"result": plan}])

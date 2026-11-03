import base64
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image, ImageChops

import canvas_art as art
from main import app


def pixels(color):
    return Image.new("RGB", (art.SIDE, art.SIDE), color)


def url(raw):
    return "data:image/png;base64," + base64.b64encode(raw).decode()


class CanvasTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        db = patch.object(art.gallery_store, "DB", Path(temp.name) / "gallery.db")
        db.start()
        self.addCleanup(db.stop)
        art.gallery_store.initialize()

    def test_every_step_keeps_prior_pixels_and_internal_edges_in_both_presets(self):
        for size in (2, 3):
            prior = pixels("lavender")
            edited = pixels("teal").convert("RGBA")
            step = art.SIDE//size
            for idx in range(1, size*size):
                row, col = divmod(idx, size)
                x, y = col*step, row*step
                result = art.blend_region(prior, edited, size, idx)
                diff = ImageChops.difference(prior, result)
                left, top, right, bottom = diff.getbbox()
                self.assertGreaterEqual(left, x+bool(col))
                self.assertGreaterEqual(top, y+bool(row))
                self.assertLessEqual(right, x+step-(col+1<size))
                self.assertLessEqual(bottom, y+step-(row+1<size))
                self.assertEqual(result.getpixel((x+step//2,y+step//2)), edited.convert("RGB").getpixel((0,0)))
                prior = art.raster(art.encode(result, "WEBP"), saved=True)

    def test_focused_edit_targets_the_right_crop_and_returns_the_whole_object(self):
        prior = pixels("lavender")
        prior.paste("orange", art.region_box(3, 5))
        target = art.raster(art.target_png(art.encode(prior),3,5))
        self.assertEqual(target.getpixel((480,480)),(255,165,0))
        # A centered feature in the generator's full returned close-up must not
        # be cropped away or relocated when the active tile is far from center.
        target=Image.new("RGBA",target.size,(0,0,0,0))
        target.paste("red",(420,420,540,540))
        output=art.blend_region(prior,target,3,5)
        self.assertEqual(output.getpixel((800,480)),(255,0,0))
        self.assertEqual(output.getpixel((480,480)),prior.getpixel((480,480)))
        self.assertEqual(output.getpixel((690,400)),prior.getpixel((690,400)))
        with self.assertRaises(ValueError):
            art.raster(art.encode(pixels("skyblue")),layer=True)

    def test_followup_with_only_photo_passes_full_canvas_and_new_subject_separately(self):
        old = art.encode(pixels("lavender"), "WEBP")
        layer = Image.new("RGBA",(art.SIDE,art.SIDE))
        layer.paste("teal",(220,260,590,630))
        new = art.encode(layer)
        result = art.Painting(title="종이배",image=url(new))
        with TestClient(app) as client, patch("canvas_art.CHAT",True), patch("bridge.ask",return_value=result) as ask:
            client.post("/api/login", json={"password":os.environ["STUDIO_PASSWORD"]}).raise_for_status()
            response = client.post("/api/tiles",data={"size":3,"previous":'["나무"]'},
                                   files={"canvas":("board.webp",old), "picture":("subject.png",new)})
        self.assertEqual(response.status_code,200,response.text[:200])
        kind, data, _, photo, canvas = ask.call_args.args
        self.assertEqual((kind,data["position"],data["size"]),("paint",2,3))
        self.assertIn("row 1 from the TOP, column 2",data["prompt"])
        self.assertTrue(photo.startswith("data:image/jpeg;base64,"))
        self.assertEqual(art.raster(canvas).getpixel((0,0)),pixels("lavender").getpixel((0,0)))
        self.assertTrue(response.json()["painting"].startswith("data:image/webp;"))
        self.assertNotIn("image",response.json())

    def test_api_uses_reference_as_style_and_saved_painting_as_edit_target(self):
        old = art.encode(pixels("blue"),"WEBP")
        encoded = base64.b64encode(old).decode()
        with patch("canvas_art.CHAT",False),patch("canvas_art.LIVE",True),patch("canvas_art.OpenAI") as sdk:
            edit=sdk.return_value.images.edit
            edit.return_value=SimpleNamespace(data=[SimpleNamespace(b64_json=encoded)])
            art.make_tile("들판",None,[],2)
            first=edit.call_args.kwargs
            self.assertEqual(first["image"],[("style.png",art.STYLE.read_bytes(),"image/png")])
            layer = Image.new("RGBA",(art.SIDE,art.SIDE))
            layer.paste("red",(240,260,600,640))
            edit.return_value.data[0].b64_json = base64.b64encode(art.encode(layer)).decode()
            art.make_tile("바람개비",url(old),["들판"],2,old)
            self.assertEqual(edit.call_args.kwargs["background"],"transparent")
            inputs=edit.call_args.kwargs["image"]
            self.assertEqual([x[0] for x in inputs],["target.png","canvas.png","style.png","subject.jpg"])
            self.assertIn("NOT a style",edit.call_args.kwargs["prompt"])

    def test_invalid_canvas_input_never_starts_generation(self):
        with TestClient(app) as client, patch("main.make_tile") as create:
            client.post("/api/login", json={"password":os.environ["STUDIO_PASSWORD"]}).raise_for_status()
            for data,files in [({},None), ({"words":"x","size":4},None),
                    ({"words":"x","previous":'["a"]'},None),
                    ({"words":"x","previous":'["a"]'},{"canvas":("x.png",b"bad")}),
                    ({"words":"x"},{"canvas":("x.png",b"bad")}),
                    ({"words":"x","size":2,"previous":'["1","2","3","4"]'},None)]:
                self.assertEqual(client.post("/api/tiles",data=data,files=files).status_code,422)
            create.assert_not_called()

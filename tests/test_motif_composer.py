import io
import unittest
from PIL import Image,ImageDraw
import motif_composer as mc

class MotifTests(unittest.TestCase):
    def raw(self,image):
        out=io.BytesIO();image.save(out,'PNG');return out.getvalue()

    def test_adaptive_pieces_keep_alpha_and_aspect(self):
        for size in [(800,300),(300,800),(500,500)]:
            source=Image.new('RGBA',size);ImageDraw.Draw(source).ellipse((10,10,size[0]-10,size[1]-10),fill='red')
            image,layout=mc.fragment_image(self.raw(source))
            self.assertGreaterEqual(layout['count'],20);self.assertLessEqual(layout['count'],100)
            self.assertEqual(image.width/layout['cols'],image.height/layout['rows'])
            self.assertEqual(image.getpixel((0,0))[3],0)
            bounds=image.getchannel('A').getbbox();self.assertAlmostEqual((bounds[2]-bounds[0])/(bounds[3]-bounds[1]),(size[0]-20)/(size[1]-20),delta=.1)

    def test_nearly_invisible_noise_does_not_create_empty_fragments(self):
        source=Image.new('RGBA',(1200,1200),(255,0,0,1))
        ImageDraw.Draw(source).rectangle((200,450,1000,750),fill=(255,0,0,255))
        image,layout=mc.fragment_image(self.raw(source))
        self.assertGreater(image.width/image.height,2)
        self.assertLess(layout['count'],60)
        self.assertGreaterEqual(layout['count'],20)

    def test_empty_subject_rejected(self):
        with self.assertRaises(ValueError):mc.fragment_image(self.raw(Image.new('RGBA',(100,100))))

    def test_eight_or_more_small_motifs_preserve_scenery_and_every_source(self):
        for count in (3,8,12):
            source=Image.new('RGBA',(150,100),'red')
            items=[(str(i),str(i),source,{'x':(i%4+.5)/4,'y':(i//4+.5)/3,'width':.8,'height':.8}) for i in range(count)]
            fitted=mc.spacious_items(items)
            result,groups=mc.compose(fitted,Image.new('RGBA',mc.SIZE,'blue'))
            subjects=groups[:-1]
            self.assertEqual([g['id'] for g in subjects],[str(i) for i in range(count)])
            self.assertTrue(all(g['tiles'] for g in subjects))
            self.assertTrue(all(g['bounds']['width']*g['bounds']['height']<=.4/max(8,count)+.001 for g in subjects))
            self.assertGreaterEqual(sum(n for n,color in result.getcolors(mc.SIZE[0]*mc.SIZE[1]) if color==(0,0,255,255)),mc.SIZE[0]*mc.SIZE[1]*.59)
            self.assertEqual(sorted(t for g in groups for t in g['tiles']),list(range(1536)))
            self.assertEqual(items[0][3]['width'],.8) # Original plan is not mutated.

    def test_placement_preserves_pixels_and_assigns_every_tile_once(self):
        source=Image.new('RGBA',(200,200),'red');box={'x':.2,'y':.5,'width':.2,'height':.3}
        result,groups=mc.compose([('a','빨간 소재',source,box)],Image.new('RGBA',mc.SIZE,'blue'))
        self.assertEqual(result.getpixel((307,512)),(255,0,0,255));self.assertEqual(result.getpixel((1500,512)),(0,0,255,255))
        tiles=[i for group in groups for i in group['tiles']];self.assertEqual(sorted(tiles),list(range(1536)))
        self.assertGreater(len(groups[0]['tiles']),0);self.assertEqual(groups[-1]['id'],'background')

    def test_outside_box_clamps_without_cropping(self):
        layer,box=mc.place(Image.new('RGBA',(100,100),'green'),{'x':0,'y':1,'width':.4,'height':.4})
        self.assertGreaterEqual(box['x']-box['width']/2,0);self.assertLessEqual(box['y']+box['height']/2,1)
        self.assertIsNotNone(layer.getchannel('A').getbbox())

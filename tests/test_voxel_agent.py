import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from io import BytesIO

from PIL import Image
import gallery_store
import journal_studio as journal
import voxel_agent as agent


class TestIsland(unittest.TestCase):
    def test_graph_and_persistence(self):
        actor=dict(id='kitten',name='고양이',appearance='orange',x=14,z=9,yaw=20,lift=0,height=3)
        correction=dict(id='kitten',x=14,z=9,yaw=20,lift=0,height=1.2)
        answers=dict(vision=dict(landscape='garden',actors=[actor]),
                     models=dict(models=[dict(id='kitten',blocks=['0 5 0 6 10 7 dd7700 body'])]),
                     motion=dict(moves=[dict(id='kitten',action='rest',target='',dx=0,dz=0,period=3,delay=0)]),
                     terrain=dict(sky='99ccff',grass='77cc55',path='aa6600',water='33bbff',hill='558822',rows=['g'*16]*12),
                     review=dict(observations='too large',corrections=[correction]))
        calls=[]
        def worker(kind,payload,schema,image,canvas):
            calls.append(kind)
            self.assertEqual(payload['context']['diary'],['고양이가 잤어.'])
            if kind=='voxel_review':
                self.assertEqual(Image.open(BytesIO(canvas)).size,(1000,800))
            return schema.model_validate(answers[kind[6:]])
        with tempfile.TemporaryDirectory() as tmp,patch.object(gallery_store,'DB',Path(tmp)/'test.db'), \
             patch.object(agent,'CHAT',True),patch.object(agent.bridge,'ask',worker):
            journal.initialize()
            with journal.db() as c:
                blob=agent.encode(Image.new('RGBA',(40,30),'orange'))
                c.execute("INSERT INTO mood_paintings VALUES('k','book','희','ready',?,1)",(blob,))
                c.execute("INSERT INTO diary_segments(id,entry,event,ordinal,scene,quote,image) VALUES('a','e','f',0,'cat','고양이가 잤어.',?)",(blob,))
                self.assertTrue(agent.reserve(c,'k'))
                self.assertFalse(agent.reserve(c,'k'))
            agent.generate('k','희',[dict(source_id='a',x=.5,y=.5,width=.3,height=.3)])
            journal.initialize()
            scene=journal.island('book','k')['scene']
            self.assertEqual(len(scene['tiles']),768)
            self.assertEqual(scene['bodies'][0]['height'],1.2)
            self.assertEqual(scene['bodies'][0]['move']['action'],'rest')
            self.assertEqual(calls[0],'voxel_vision')
            self.assertEqual(calls[-1],'voxel_review')
            self.assertCountEqual(calls,agent.SCHEMAS.keys())
            self.assertIsNone(journal.island('wrong','k').get('scene'))

    def test_malformed_shapes(self):
        for line in ['nan 2 3 4 5 6 aabbcc head','0 1 0 2 -1 2 ffffff body','0 2 3 2 2 2 blue face']:
            with self.assertRaises(ValueError):agent.block(line)
        with self.assertRaises(ValueError):agent.indexed([{'id':'cat'}],{'cat','boat'})

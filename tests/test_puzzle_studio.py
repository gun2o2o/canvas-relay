import os
import base64
from types import SimpleNamespace
import secrets
import subprocess
import sys
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi import BackgroundTasks
from fastapi.testclient import TestClient

import bridge
import gallery_store
import puzzle_studio as ps
from main import app


class PuzzleTests(unittest.TestCase):
    def setUp(self):
        self.temp=TemporaryDirectory()
        self.db=patch.object(gallery_store,'DB',Path(self.temp.name)/'gallery.db');self.db.start()
        self.env=patch.dict(os.environ,STUDIO_PASSWORD='test-only');self.env.start()
        self.client=TestClient(app);self.client.__enter__()
        self.client.post('/api/login',json={'password':'test-only'}).raise_for_status()
        self.raw=gallery_store.SAMPLE.read_bytes()

    def tearDown(self):
        self.client.__exit__(None,None,None);self.env.stop();self.db.stop();self.temp.cleanup()

    def basket(self,size=2):
        r=self.client.post('/api/baskets',json={'size':size});r.raise_for_status();return r.json()['id']

    def add(self,key,index,request_id=None):
        return self.client.post(f'/api/baskets/{key}/pieces',data={'words':f'Original scene {index+1}','expected':index,'request_id':request_id or secrets.token_hex(16)})

    def plan_reply(self,kind,payload,schema,*args):
        self.assertEqual(kind,'compose_plan')
        self.assertTrue(args[0].startswith('data:image/png;base64,'))
        return ps.CompositionPlan(title='모든 이야기',setting='One lake',composition='Single horizon',
            placements=[ps.Placement(piece=p['piece'],motif=p['words'],placement=f'Across the lake {p["piece"]}') for p in payload['pieces']])

    def test_independent_pieces_auto_compose_and_shared_persistence_for_both_sizes(self):
        for size in (2,3):
            key=self.basket(size)
            with patch.object(ps,'generate',return_value=(self.raw,'그림')) as painter, patch.object(ps,'CHAT',True),patch.object(bridge,'ask',side_effect=self.plan_reply) as planner:
                for i in range(size*size):
                    self.add(key,i).raise_for_status()
                    current=self.client.get(f'/api/baskets/{key}').json()
                    self.assertEqual(len(current['pieces']),i+1)
                    self.assertEqual(current['status'],'ready' if i+1==size*size else 'collecting')
                    trace=self.client.get('/api/runs/'+current['run_id']).json()['events']
                    completed={e['node'] for e in trace if e['status']=='done'}
                    self.assertTrue({'prepare.prompt','piece_art.generate','piece_save.decode','piece_save.persist'}<=completed)
                    if i+1==size*size:
                        self.assertTrue({'plan.references','plan.infer','plan.coverage','final_art.prompt','final_art.generate','final_save.decode','final_save.publish','final_save.persist'}<=completed)
                    else:
                        self.assertFalse(any(e['node'].startswith('plan') for e in trace))
                    self.assertFalse(any('Original scene' in str(e) for e in trace))
                self.assertEqual(painter.call_count,size*size+1)
                self.assertEqual(planner.call_count,1)
                for call in painter.call_args_list[:-1]:
                    self.assertIn('independent',call.args[0])
                    self.assertIsNone(call.args[1])
                self.assertIn('contact sheet',painter.call_args.args[0])
                self.assertEqual(painter.call_args.kwargs['phase'],'final')
            self.assertTrue(self.client.get(current['painting']).content.startswith(b'RIFF'))
            self.assertIn(current['shared_id'],[w['id'] for w in self.client.get('/api/gallery').json()])
            self.assertEqual([p['words'] for p in current['pieces']],[f'Original scene {i+1}' for i in range(size*size)])
            ps.initialize()
            self.assertEqual(ps.get(key)['status'],'ready')

    def test_lock_stale_count_and_request_replay_do_not_generate_twice(self):
        key=self.basket();rid=secrets.token_hex(16)
        bg=BackgroundTasks();ps.begin(key,'hello',None,0,rid,'test',bg)
        with self.assertRaisesRegex(Exception,''):
            ps.begin(key,'other',None,0,secrets.token_hex(16),'test',BackgroundTasks())
        self.assertEqual(ps.begin(key,'hello',None,0,rid,'test',BackgroundTasks())['run_id'],rid)
        with patch.object(ps,'generate',return_value=(self.raw,'one')) as painter:
            ps.process(key,rid,'test')
            self.add(key,0,rid).raise_for_status()
            self.assertEqual(self.add(key,0).status_code,409)
            self.assertEqual(painter.call_count,1)
        self.assertEqual(len(ps.get(key)['pieces']),1)

    def test_failed_piece_can_retry_original_input_and_restart_is_recoverable(self):
        key=self.basket()
        with patch.object(ps,'generate',side_effect=bridge.BridgeError('worker offline')):
            self.add(key,0).raise_for_status()
        self.assertEqual(ps.get(key)['status'],'error');self.assertEqual(ps.get(key)['pieces'],[])
        with patch.object(ps,'generate',return_value=(self.raw,'retried')) as painter:
            self.client.post(f'/api/baskets/{key}/retry',data={'expected':0,'request_id':secrets.token_hex(16)}).raise_for_status()
            self.assertIn('Original scene 1',painter.call_args.args[0])
        ps.begin(key,'second scene',None,1,secrets.token_hex(16),'test',BackgroundTasks())
        ps.initialize()
        self.assertEqual(ps.get(key)['status'],'error');self.assertEqual(len(ps.get(key)['pieces']),1)

    def test_final_retry_preserves_all_pieces_and_rejects_incomplete_plan(self):
        key=self.basket()
        bad=ps.CompositionPlan(title='bad',setting='lake',composition='none',placements=[])
        with patch.object(ps,'generate',return_value=(self.raw,'piece')),patch.object(ps,'CHAT',True),patch.object(bridge,'ask',return_value=bad):
            for i in range(4):self.add(key,i).raise_for_status()
        before=ps.get(key)
        self.assertEqual(before['status'],'error');self.assertEqual(len(before['pieces']),4);self.assertIsNone(before['painting'])
        with patch.object(ps,'generate',return_value=(self.raw,'complete')) as painter,patch.object(ps,'CHAT',True),patch.object(bridge,'ask',side_effect=self.plan_reply):
            self.client.post(f'/api/baskets/{key}/retry',data={'expected':4,'request_id':secrets.token_hex(16)}).raise_for_status()
            self.assertEqual(painter.call_count,1)
        after=ps.get(key);self.assertEqual(after['status'],'ready');self.assertEqual(after['pieces'],before['pieces'])

    def test_openai_uses_full_opaque_references_and_vision_plan(self):
        response=SimpleNamespace(data=[SimpleNamespace(b64_json=base64.b64encode(self.raw).decode())])
        with patch.object(ps,'CHAT',False),patch.object(ps,'LIVE',True),patch.object(ps,'OpenAI') as api:
            api.return_value.images.edit.return_value=response
            raw,title=ps.generate('unified scene',picture=ps.data_url(self.raw),sheet=self.raw,phase='final')
            self.assertEqual(raw,self.raw)
            call=api.return_value.images.edit.call_args.kwargs
            self.assertEqual(call['background'],'opaque')
            self.assertEqual([source[0] for source in call['image']],['style.png','all-pieces.png','subject.jpg'])
            self.assertNotIn('mask',call)

    def test_worker_accepts_composition_plan_reply(self):
        bridge.initialize()
        key,token=secrets.token_hex(16),secrets.token_hex(16)
        plan=ps.CompositionPlan(title='계획',setting='lake',composition='one scene',placements=[])
        with bridge.db() as con:
            con.execute('INSERT INTO jobs(id,kind,payload,expires,token,lease) VALUES(?,?,?,?,?,?)',
                        (key,'compose_plan','{}',time.time()+60,token,time.time()+60))
        try:
            result=subprocess.run([sys.executable,'bridge.py','reply',key,token],input=plan.model_dump_json(),capture_output=True,text=True)
            self.assertEqual(result.returncode,0,result.stderr)
            with bridge.db() as con:
                saved=con.execute('SELECT result FROM jobs WHERE id=?',(key,)).fetchone()[0]
            self.assertEqual(ps.CompositionPlan.model_validate_json(saved).title,'계획')
        finally:
            with bridge.db() as con:con.execute('DELETE FROM jobs WHERE id=?',(key,))

    def test_worker_preserves_transparent_subjects_and_landscape_dimensions(self):
        import io,json
        from PIL import Image,ImageDraw
        bridge.initialize()
        for dimensions,transparent in [((700,900),True),((1536,1024),False)]:
            key,token=secrets.token_hex(16),secrets.token_hex(16)
            image=Image.new('RGBA',dimensions,(0,0,0,0) if transparent else 'blue')
            ImageDraw.Draw(image).rectangle((100,100,300,300),fill='red')
            output=io.BytesIO();image.save(output,'PNG')
            with bridge.db() as con:
                con.execute('INSERT INTO jobs(id,kind,payload,expires,token,lease) VALUES(?,?,?,?,?,?)',
                    (key,'paint',json.dumps({'output_size':'1536x1024' if not transparent else '1024x1024','transparent_background':transparent}),time.time()+60,token,time.time()+60))
            try:
                reply=subprocess.run([sys.executable,'bridge.py','reply-paint',key,token,'test'],input=output.getvalue(),capture_output=True)
                self.assertEqual(reply.returncode,0,reply.stderr)
                with bridge.db() as con:saved=json.loads(con.execute('SELECT result FROM jobs WHERE id=?',(key,)).fetchone()[0])
                decoded=Image.open(io.BytesIO(base64.b64decode(saved['image'].split(',',1)[1])))
                self.assertEqual(decoded.size,dimensions)
                if transparent:self.assertEqual(decoded.getpixel((0,0))[3],0)
            finally:
                with bridge.db() as con:con.execute('DELETE FROM jobs WHERE id=?',(key,))

    def test_authentication_and_limits(self):
        self.assertEqual(self.client.post('/api/baskets',json={'size':4}).status_code,422)
        key=self.basket()
        self.assertEqual(self.client.post(f'/api/baskets/{key}/pieces',data={'expected':0,'request_id':secrets.token_hex(16)}).status_code,422)
        self.client.post('/api/logout')
        for url in ('/api/baskets',f'/api/baskets/{key}',f'/api/baskets/{key}/image',f'/api/baskets/{key}/pieces/1'):
            self.assertEqual(self.client.get(url).status_code,401)


if __name__=='__main__':unittest.main()

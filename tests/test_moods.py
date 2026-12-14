import unittest
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from PIL import Image
from fastapi.testclient import TestClient
from main import app
import gallery_store
import journal_studio as journal


class MoodTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        location = Path(directory.name)
        for target in (patch.object(gallery_store,'DB',location/'journal.db'),
                       patch.dict('os.environ',STUDIO_PASSWORD='mood-test')):
            target.start()
            self.addCleanup(target.stop)
        self.client=TestClient(app)
        self.addCleanup(self.client.close)
        self.client.post('/api/login',json={'password':'mood-test'}).raise_for_status()
        journal.initialize()
        stream = BytesIO()
        Image.new('RGBA', (22, 20), 'red').save(stream, 'PNG')
        self.motif = stream.getvalue()

    def seed(self, key, book='A', scenes=1, status='drawing', day='2026-12-10', missing=False):
        with journal.db() as c:
            c.execute('INSERT INTO diary_entries(id,book,words,day,status) VALUES(?,?,?,?,?)',
                      (key, book, key, day, status))
            for index in range(scenes):
                c.execute('INSERT INTO diary_segments(id,entry,event,ordinal,scene,quote,image) VALUES(?,?,?,?,?,?,?)',
                          (f'{key}-{index}', key, 'event', index, key, key,
                           None if missing and index == scenes-1 else self.motif))

    def test_mood_crop_margins_keep_proportions(self):
        boxes=[dict(x=.1,y=.05,width=.2,height=.1),dict(x=.9,y=.95,width=.2,height=.1)]
        journal.frame_mood_boxes(boxes)
        for b in boxes:
            self.assertGreaterEqual(b['x']-b['width']/2,.10-1e-8)
            self.assertLessEqual(b['x']+b['width']/2,.90+1e-8)
            self.assertGreaterEqual(b['y']-b['height']/2,.15-1e-8)
            self.assertLessEqual(b['y']+b['height']/2,.85+1e-8)
            self.assertAlmostEqual(b['width']/b['height'],2)
        fitted=[dict(b) for b in boxes]
        journal.frame_mood_boxes(boxes)
        for old,new in zip(fitted,boxes):
            for k in old:self.assertAlmostEqual(old[k],new[k])

    def test_mood_layout_ai_coordinates_cached_and_retried(self):
        with journal.db() as c:
            c.execute("INSERT INTO notebooks VALUES('A','test')")
        self.seed('day',scenes=2,status='done')
        path='/api/journal/books/A/mood-canvas'
        data={'mood':'희','ids':['day-0','day-1']}
        def plan(x):
            return journal.MotifPlan(setting='pond',placements=[
                journal.MotifPlacement(source_id=str(i),x=u,y=.6,width=.2,height=.3)
                for i,u in [(2,x),(1,.28)]])
        with patch.object(journal,'CHAT',True),patch.object(journal.bridge,'ask',side_effect=[plan(.28),plan(.74)]) as ask:
            self.assertEqual(self.client.post(path,json=data).json()['arrangement'],'planning')
            ready=self.client.post(path,json=data).json()
            self.assertEqual(ready['arrangement'],'ready')
            self.assertEqual([b['x'] for b in ready['boxes']],[.28,.74])
            self.assertEqual(ask.call_count,2)
            with patch.object(journal,'paint_mood') as paint:
                self.client.post(path,json=dict(data,paint=True)).raise_for_status()
                self.assertEqual(paint.call_args.args[2:],(ready['boxes'],'pond'))
            self.assertEqual(ask.call_count,2)

    def test_mood_layout_failure_does_not_paint_grid(self):
        with journal.db() as c:
            c.execute("INSERT INTO notebooks VALUES('A','test')")
        self.seed('day',scenes=1,status='done')
        path='/api/journal/books/A/mood-canvas'
        data={'mood':'희','ids':['day-0']}
        plan=journal.MotifPlan(setting='field',placements=[
            journal.MotifPlacement(source_id='1',x=.35,y=.6,width=.2,height=.3)])
        with patch.object(journal,'CHAT',True),patch.object(journal.bridge,'ask',side_effect=[RuntimeError('offline'),plan]),patch.object(journal,'paint_mood') as paint:
            self.client.post(path,json=data).raise_for_status()
            failed=self.client.post(path,json=dict(data,paint=True)).json()
            self.assertEqual(failed['arrangement'],'error')
            paint.assert_not_called()
            self.client.post(path,json=dict(data,retry_layout=True)).raise_for_status()
            self.assertEqual(self.client.post(path,json=data).json()['boxes'][0]['x'],.35)

    def test_mood_background_preserves_sources_and_reuses_layout(self):
        with journal.db() as c:
            c.execute("INSERT INTO notebooks VALUES('A','test')")
        self.seed('day',scenes=2,status='done')
        self.seed('other',book='B')
        path='/api/journal/books/A/mood-canvas'
        data={'mood':'희','ids':['day-0','day-1']}
        view=self.client.post(path,json=data).json()
        self.assertEqual(view['state'],'layout')
        self.assertEqual(len(view['boxes']),2)
        self.assertNotEqual(view['boxes'][0]['x'],view['boxes'][1]['x'])
        with patch.object(journal.ps,'generate',return_value=(self.motif,'test')) as paint:
            response=self.client.post(path,json=dict(data,paint=True)).json()
            self.assertEqual(response['state'],'drawing')
            ready=self.client.post(path,json=dict(data,paint=True)).json()
            self.assertEqual(ready['state'],'ready')
            self.client.get(ready['background']).raise_for_status()
            paint.assert_called_once()
            self.assertTrue(paint.call_args.kwargs['layout_reference'])
            layer=Image.open(BytesIO(paint.call_args.kwargs['sheet']))
            self.assertEqual(layer.getpixel((0,0))[3],0)
            for b in view['boxes']:
                self.assertEqual(layer.getpixel((round(b['x']*layer.width),round(b['y']*layer.height)))[3],255)
        self.assertEqual(self.client.post(path,json=dict(data,mood='애')).json()['state'],'layout')
        self.assertEqual(self.client.post(path,json=dict(data,ids=['other-0'])).status_code,422)

    def test_finished_mood_expands_through_voxel_once(self):
        from fastapi import BackgroundTasks
        import asyncio
        with journal.db() as c:c.execute("INSERT INTO notebooks VALUES('A','test')")
        self.seed('day',scenes=2,status='done')
        def request(ids,**opts):
            tasks=BackgroundTasks()
            return journal.mood_canvas('A',journal.MoodCanvas(mood='희',ids=ids,**opts),tasks),tasks
        def layout(kind,payload,*args):
            return journal.MotifPlan(setting='park',placements=[
                journal.MotifPlacement(source_id=i['id'],x=.3+idx*.4,y=.55,width=.14,height=.2)
                for idx,i in enumerate(payload['sources'])])
        with patch.object(journal,'CHAT',True),patch.object(journal.bridge,'ask',side_effect=layout) as planner, \
             patch.object(journal.ps,'generate',return_value=(self.motif,'ok')) as paint, \
             patch.object(journal.voxel_agent,'CHAT',True),patch.object(journal.voxel_agent,'generate') as world:
            old=['day-0']
            new=['day-1','day-0']
            self.assertFalse(request(new,refresh_only=True)[1].tasks)
            asyncio.run(request(old)[1]())
            paint.assert_not_called()
            asyncio.run(request(old,paint=True)[1]())
            before=request(old)[0]
            pending,tasks=request(new,refresh_only=True)
            self.assertTrue(pending['updating'])
            self.assertEqual(before['background'],pending['background'])
            self.assertEqual(before['boxes'],pending['boxes'])
            self.assertFalse(request(new)[1].tasks)
            asyncio.run(tasks())
            updated,again=request(new)
            self.assertEqual(updated['state'],'ready')
            self.assertNotEqual(updated['background'],before['background'])
            self.assertEqual(len(updated['boxes']),2)
            self.assertFalse(again.tasks)
            self.assertEqual(paint.call_count,2)
            self.assertEqual(world.call_count,2)
            self.assertEqual(world.call_args.args,(updated['id'],'희',updated['boxes']))
            self.assertIsNone(planner.call_args.args[1]['sources'][0]['previous_box'])
            self.assertIsNotNone(planner.call_args.args[1]['sources'][1]['previous_box'])
            self.assertEqual(request(old)[0]['background'],before['background'])

    def test_saving_29_entries_only_finishes_their_scenes(self):
        with journal.db() as c:
            c.execute("INSERT INTO notebooks VALUES('A','test')")
            c.execute("INSERT INTO diary_events(id,book,title) VALUES('event','A','test')")
        with patch.object(journal.ps,'generate') as paint,patch.object(journal,'run_reflection') as reflect:
            for index in range(1,30):
                key=str(index)
                self.seed(key,scenes=2)
                journal.GRAPH.invoke({'key':key,'phase':'draw'})
            journal.initialize()
            snapshot=self.client.get('/api/journal/books/A').json()
            self.assertEqual(len(snapshot['entries']),29)
            self.assertTrue(all(row['status']=='done' for row in snapshot['entries']))
            self.assertEqual(len(snapshot['scenes']),58)
            self.assertEqual(snapshot['reflections'],[])
            self.assertNotIn('months',snapshot)
            self.assertNotIn('canvas_turn',snapshot['entries'][0])
            paint.assert_not_called()
            reflect.assert_not_called()
            with journal.db() as c:
                self.assertEqual(c.execute('SELECT COUNT(*) FROM diary_reflections').fetchone()[0],0)
        self.seed('missing',scenes=2,missing=True)
        with self.assertRaises(ValueError):
            journal.finish_entry({'key':'missing'})

    def test_archived_auto_paintings_stay_inactive_and_private(self):
        with journal.db() as c:
            c.execute("INSERT INTO notebooks VALUES('A','test')")
            for kind in ('week','month'):
                c.execute("""INSERT INTO diary_reflections(id,book,kind,first_day,last_day,size,status,sources,image)
                    VALUES (?,'A',?,'2026-01-01','2026-01-31',3,'error','[]',?)""",(kind,kind,self.motif))
        journal.initialize()
        self.assertEqual(self.client.get('/api/journal/books/A').json()['reflections'],[])
        for kind in ('week','month'):
            self.assertEqual(self.client.get('/api/flow?workflow='+kind).status_code,404)
            path='/api/journal/reflections/'+kind
            self.assertEqual(self.client.get(path+'/image').status_code,404)
            self.assertEqual(self.client.post(path+'/retry').status_code,404)
        with journal.db() as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM diary_reflections WHERE status='error'").fetchone()[0],2)

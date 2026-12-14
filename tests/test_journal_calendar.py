import json
import unittest
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from PIL import Image
from fastapi.testclient import TestClient
from main import app
import gallery_store
import journal_calendar as calendar
import journal_studio as journal


class CalendarTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        location = Path(directory.name)
        for target in (patch.object(calendar,'WEEK_SIZE',(300,200)),
                       patch.object(gallery_store,'DB',location/'journal.db'),
                       patch.dict('os.environ',STUDIO_PASSWORD='calendar-test')):
            target.start()
            self.addCleanup(target.stop)
        self.client=TestClient(app)
        self.addCleanup(self.client.close)
        self.client.post('/api/login',json={'password':'calendar-test'}).raise_for_status()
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

    def finish(self, key):
        with journal.db() as c:
            return calendar.complete(c, key)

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

    def test_voxel_picker_does_not_start_queued_work(self):
        with journal.db() as c:
            c.execute("INSERT INTO notebooks VALUES('A','기록장')")
            c.execute("INSERT INTO diary_events(id,book,title) VALUES('event','A','공원')")
        for n in range(7):
            self.seed(str(n))
            week = self.finish(str(n))
        with journal.db() as c:
            c.execute("UPDATE diary_reflections SET status='queued' WHERE id=?", (week,))
        with patch.object(journal,'resume_calendar') as resume:
            snapshot = self.client.get('/api/journal/books/A?resume=false')
            snapshot.raise_for_status()
            self.assertEqual(len(snapshot.json()['scenes']),7)
            resume.assert_not_called()
            self.client.get('/api/journal/books/A').raise_for_status()
            resume.assert_called_once()

    def image(self, cycle, week, count, book='A'):
        with journal.db() as c:
            return calendar.image_bytes(c, book, cycle, week, count)

    def submit(self, work, generate, positions=None):
        if positions is None:
            positions=[{k:p[k] for k in ('source_id','x','y')} for p in work['items']]
        return self.client.post('/api/journal/reflections/'+work['id']+'/layout',
                                json={'revision':work['layout_revision'],'generate':generate,'positions':positions})

    def test_week_edit_persists_and_generation_uses_exact_transparent_foreground(self):
        self.seed('one')
        self.finish('one')
        def work(count):
            with journal.db() as c:return calendar.album(c,'A',count)[0]['weeks'][0]['work']
        item=work(1)
        new=[{'source_id':'one-0','x':.25,'y':.25}]
        with patch.object(journal.ps,'generate') as art:
            self.assertEqual(self.submit(item,False,[dict(new[0],source_id='foreign')]).status_code,422)
            self.submit(item,False,new).raise_for_status()
            self.assertEqual(self.submit(item,True,new).status_code,409)
            art.assert_not_called()
        journal.initialize()
        draft=work(1)
        with Image.open(BytesIO(self.image(1,1,1))) as preview:
            self.assertEqual(preview.getpixel((75,50)),(255,0,0,255))
            self.assertEqual(preview.getpixel((150,132))[3],0)
        blue=BytesIO()
        Image.new('RGB',(300,200),'blue').save(blue,'PNG')
        self.assertEqual(self.submit(draft,True,new).status_code,409)
        for n in range(2,8):
            self.seed(str(n))
            job=self.finish(str(n))
            self.assertEqual(bool(job),n==7)
        pin=next(p for p in work(7)['items'] if p['source_id']=='one-0')
        self.assertEqual((pin['x'],pin['y']),(.25,.25))
        with patch.object(journal.ps,'generate',return_value=(blue.getvalue(),'배경')) as art:
            journal.run_reflection(job,'test')
        art.assert_called_once()
        self.assertTrue(art.call_args.kwargs['layout_reference'])
        with Image.open(BytesIO(art.call_args.kwargs['sheet'])) as ref:
            self.assertEqual(ref.getpixel((75,50)),(255,0,0,255))
            self.assertEqual(ref.getpixel((0,0))[3],0)
        with Image.open(BytesIO(self.image(1,1,7))) as result:
            self.assertEqual(result.convert('RGB').getpixel((75,50)),(255,0,0))
            self.assertEqual(result.convert('RGB').getpixel((0,0)),(0,0,255))
        self.assertEqual(self.submit(work(1),True).status_code,409)

    def test_freezes_at_seven_builds_month_at_28_and_reflows_before_closing(self):
        self.seed('unfinished', scenes=2, missing=True)
        with self.assertRaises(ValueError):
            self.finish('unfinished')
        self.assertIsNone(journal.entry_view('unfinished')['canvas_turn'])
        for n in range(1, 30):
            self.seed(str(n), scenes=2 if n == 4 else 1, day='2025-01-01' if n == 9 else '2026-12-10')
            job = self.finish(str(n))
            self.assertEqual(journal.entry_view(str(n))['canvas_turn'], n)
            if n == 1:
                self.finish('1')
                first = self.image(1, 1, 1)
                self.assertIsNone(self.image(1, 1, 2))
            if n == 2:
                with Image.open(BytesIO(first)) as before, Image.open(BytesIO(self.image(1, 1, 2))) as after:
                    # First landed near the center; two paintings occupy distinct spaces.
                    self.assertEqual(before.getpixel((150,132)),(255,0,0,255))
                    self.assertEqual(after.getpixel((150,132))[3],0)
                    self.assertEqual(before.getpixel((0,0))[3],0)
            if n in (7,14,21):
                with patch.object(journal.ps,'generate',return_value=(self.motif,'주간 그림')) as art:
                    journal.run_reflection(job,'test')
                art.assert_called_once()
            if n == 7:
                frozen = self.image(1, 1, 7)
                self.assertIsNone(self.image(1, 2, 1))
            if n == 27:
                self.assertIsNone(self.image(1, 0, 28))
            if n == 28:
                self.assertIsNone(self.image(1,0,28))
                with journal.db() as c:self.assertIsNone(calendar.album(c,'A',28)[0]['work'])
                with patch.object(journal,'infer_month_themes',side_effect=self.plan) as planner, \
                     patch.object(journal.ps,'generate',return_value=(self.motif,'풍경')) as art:
                    journal.run_reflection(job,'test')
                planner.assert_called_once()
                self.assertEqual(art.call_count,8)  # 1 weekly background, 6 highlights, 1 monthly background
                highlights=[call for call in art.call_args_list if call.kwargs.get('transparent')]
                self.assertEqual(len(highlights),6)
                self.assertTrue(all(call.kwargs['sheet'] for call in highlights))
                with Image.open(BytesIO(art.call_args.kwargs['sheet'])) as ref:
                    self.assertEqual(ref.getpixel((0,0))[3],0)
                with journal.db() as c:
                    month=calendar.album(c,'A',28)[0]
                    self.assertTrue(all(w['complete'] for w in month['weeks']))
                snapshot=journal.reflection_view(month['work']['id'])
                self.assertEqual(snapshot['status'], 'ready')
                themes = snapshot['plan']['themes']
                self.assertLess(sum(len(t['segments']) for t in themes),29)
                boxes=month['work']['items']
                self.assertEqual([sum(p['week']==w for p in boxes) for w in range(1,5)],[1,2,1,2])
                self.assertEqual({p['source_id'] for p in boxes},
                                 {h['painting_id'] for t in themes for h in t['highlights']})
                preview='/api/journal/reflections/'+month['work']['id']+'/themes/'+boxes[0]['source_id']+'/image'
                self.client.get(preview).raise_for_status()
                positions=[{k:p[k] for k in ('source_id','x','y')} for p in boxes]
                positions[0].update(x=.3,y=.5)
                with patch.object(journal.ps,'generate',return_value=(self.motif,'배경')) as repaint:
                    self.submit(month['work'],True,positions).raise_for_status()
                repaint.assert_called_once()
                self.assertTrue(repaint.call_args.kwargs['layout_reference'])
                edited=journal.reflection_view(month['work']['id'])
                self.assertEqual((edited['placements'][0]['x'],edited['placements'][0]['y']),(.3,.5))
                self.assertEqual(edited['plan']['themes'][0]['segments'],themes[0]['segments'])
                self.assertIn('1-0', themes[0]['segments'])
                self.assertIn('27-0', themes[0]['segments'])
                self.assertNotEqual(themes[0]['region'], themes[1]['region'])
                self.assertIsNone(self.finish(str(n)))
                month = self.image(1, 0, 28)
                with Image.open(BytesIO(month)) as painting:
                    self.assertEqual(painting.size, (1800, 1200))
        self.assertEqual(self.image(1, 1, 7), frozen)
        self.assertEqual(self.image(1, 0, 28), month)
        self.assertTrue(self.image(2, 1, 1))
        self.assertIsNone(self.image(1, 1, 1, 'B'))
        self.assertIsNone(self.image(1, 5, 1))
        with journal.db() as c:
            months = calendar.album(c,'A', 29)
        self.assertTrue(months[0]['image'])
        self.assertEqual([w['count'] for w in months[1]['weeks']], [1, 0, 0, 0])

    def test_failed_week_blocks_month_until_its_retry_succeeds(self):
        with patch.object(journal,'infer_month_themes',side_effect=self.plan) as planner:
            for n in range(1,29):
                self.seed(str(n))
                job=self.finish(str(n))
                if not job:
                    continue
                if n==14:
                    failed=job
                    with patch.object(journal.ps,'generate',side_effect=RuntimeError('offline')):
                        journal.run_reflection(job,'test')
                else:
                    with patch.object(journal.ps,'generate',return_value=(self.motif,'주간 배경')):
                        journal.run_reflection(job,'test')
                self.assertIsNone(self.finish(str(n)))
            planner.assert_not_called()
            with journal.db() as c:
                month=calendar.album(c,'A',28)[0]
            self.assertEqual([w['complete'] for w in month['weeks']],[True,False,True,True])
            self.assertIsNone(month['work'])
            with patch.object(journal.ps,'generate',return_value=(self.motif,'풍경')) as art:
                self.client.post('/api/journal/reflections/'+failed+'/retry').raise_for_status()
            self.assertEqual(art.call_count,8)
            planner.assert_called_once()
            self.assertTrue(self.image(1,0,28))
            self.assertEqual(self.client.post('/api/journal/reflections/'+failed+'/retry').status_code,409)

    def plan(self, scenes):
        groups = [[],[]]
        for week in range(1,5):
            for parity in range(1 if week%2 else 2):
                ids=[s['id'] for s in scenes if s['week']==week and
                     (int(s['id'].split('-')[0])+1)%2==parity]
                groups[parity].append(journal.WeekHighlight(week=week,segments=ids))
        return journal.MonthPlan(title='우리의 한 달',setting='호숫가 놀이터',themes=[
            journal.MonthTheme(title=title,place=place,highlights=parts)
            for parts,title,place in zip(groups,['친구와 논 날','가족과 간 곳'],['잔디밭','호숫가'])
        ])

    def test_month_plan_limits_each_week_and_validates_its_sources(self):
        scenes=[{'id':f'{week}-{item}','week':week} for week in range(1,5) for item in range(3)]

        def plan(groups):
            return journal.MonthPlan(title='한 달',setting='동네',themes=[
                journal.MonthTheme(title=f'주제 {i}',place='동네',
                    highlights=[journal.WeekHighlight(week=w,segments=ids) for w,ids in highlights])
                for i,highlights in enumerate(groups)])

        first=[(w,[f'{w}-0']) for w in range(1,5)]
        second=[(w,[f'{w}-1']) for w in range(1,5)]
        for groups,n in [([first],4),([first,second],8)]:
            verified=journal.prepare_month_plan(plan(groups),scenes)
            self.assertEqual(len(calendar.month_items(verified['themes'])),n)
        for groups in ([first[:-1]], [first,second,[(1,['1-2'])]], [first,[(1,['2-1'])]],
                       [first,[(2,['2-0'])]], [first+[(1,['1-1'])]]):
            with self.subTest(groups=groups), self.assertRaises(ValueError):
                journal.prepare_month_plan(plan(groups),scenes)

    def test_existing_month_keeps_editable_original_scene_layout(self):
        self.seed('old')
        theme={'title':'꽃밭','place':'정원','region':[.1,.2,.9,.9],'segments':['old-0']}
        with journal.db() as c:
            c.execute("""INSERT INTO diary_reflections(id,book,kind,cycle,first_day,last_day,
                      size,status,sources,plan,image) VALUES('old-month','A','month',1,'d','d',3,'ready','[]',?,?)""",
                      (json.dumps({'title':'옛 그림','themes':[theme]}),self.motif))
        journal.initialize()
        record=journal.reflection_view('old-month')
        self.assertEqual([p['source_id'] for p in record['placements']],['old-0'])
        with patch.object(journal,'infer_month_themes') as planner, \
             patch.object(journal.ps,'generate',return_value=(self.motif,'배경')) as art:
            self.submit({'id':record['id'],'layout_revision':0,'items':record['placements']},True).raise_for_status()
            planner.assert_not_called()
            art.assert_called_once()
        self.assertEqual(journal.reflection_view('old-month')['status'],'ready')

    def test_preexisting_montage_is_replaced_and_failed_art_can_resume_with_saved_themes(self):
        from fastapi.testclient import TestClient
        from main import app
        for n in range(1,29):
            self.seed(str(n), status='done')
        with journal.db() as c:
            c.execute('INSERT INTO notebooks VALUES(?,?)',('A','기록장'))
            c.execute('INSERT INTO diary_canvases VALUES(?,1,0,28,?)',('A',b'old four-week montage'))
        with patch.dict('os.environ',STUDIO_PASSWORD='calendar-test'), TestClient(app) as client:
            client.post('/api/login',json={'password':'calendar-test'}).raise_for_status()
            def view():
                return client.get('/api/journal/books/A').json()['months'][0]
            invalid = journal.MonthPlan(title='한 달',setting='들판',themes=[
                journal.MonthTheme(title='놀이',place='들판',highlights=[journal.WeekHighlight(week=1,segments=['1-0','1-0'])])])
            with patch.object(journal,'infer_month_themes',return_value=invalid), \
                 patch.object(journal.ps,'generate',return_value=(self.motif,'주간 배경')) as art:
                self.assertIsNone(view()['work'])
                self.assertEqual(art.call_count,4)
            month=view()
            self.assertEqual(month['work']['status'],'error')
            self.assertEqual(client.get(calendar.artwork_url('A',1,0,28)).status_code,404)
            retry='/api/journal/reflections/'+month['work']['id']+'/retry'
            with patch.object(journal,'infer_month_themes',side_effect=self.plan), \
                 patch.object(journal.ps,'generate',side_effect=[(self.motif,'첫 그림'),RuntimeError('temporary image failure')]):
                client.post(retry).raise_for_status()
                self.assertEqual(view()['work']['status'],'error')
            journal.initialize()
            with patch.object(journal,'infer_month_themes') as planner, \
                 patch.object(journal.ps,'generate',return_value=(self.motif,'월간 배경')) as art:
                client.post(retry).raise_for_status()
                self.assertEqual(art.call_count,6)  # 5 remaining highlights + the background
                planner.assert_not_called()
            month = view()
            self.assertEqual(month['work']['status'],'ready')
            self.assertEqual(len(month['themes']),2)
            artwork = client.get(month['image']).content
            self.assertNotEqual(artwork,b'old four-week montage')
            self.assertEqual(client.get(calendar.artwork_url('A',1,0,28)).content, artwork)
            self.assertEqual(client.post(retry).status_code,409)

    def test_migration_is_chronological_idempotent_and_per_notebook(self):
        self.seed('later', status='done')
        self.seed('earlier', scenes=2, status='done', day='2026-10-01')
        self.seed('other', book='B', status='done')
        self.seed('pending', status='question', missing=True)
        journal.initialize()
        self.assertEqual([journal.entry_view(k)['canvas_turn'] for k in ('later','earlier','other','pending')],
                         [2, 1, 1, None])
        before = self.image(1, 1, 2)
        journal.initialize()
        self.assertEqual(self.image(1, 1, 2), before)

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

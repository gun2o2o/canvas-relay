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
        with patch.object(journal.ps,'generate',return_value=(blue.getvalue(),'배경')) as art:
            self.submit(draft,True,new).raise_for_status()
        self.assertTrue(art.call_args.kwargs['layout_reference'])
        with Image.open(BytesIO(art.call_args.kwargs['sheet'])) as ref:
            self.assertEqual(ref.getpixel((75,50)),(255,0,0,255))
            self.assertEqual(ref.getpixel((150,132))[3],0)
        with Image.open(BytesIO(self.image(1,1,1))) as result:
            self.assertEqual(result.convert('RGB').getpixel((75,50)),(255,0,0))
            self.assertEqual(result.convert('RGB').getpixel((150,132)),(0,0,255))
        self.seed('two');self.finish('two')
        self.assertEqual(work(2)['status'],'layout')
        pin=next(p for p in work(2)['items'] if p['source_id']=='one-0')
        self.assertEqual((pin['x'],pin['y']),(.25,.25))
        self.assertEqual(self.submit(work(1),True).status_code,409)
        with Image.open(BytesIO(self.image(1,1,2))) as fresh:
            self.assertEqual(fresh.getpixel((0,0))[3],0)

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
            if n == 7:
                frozen = self.image(1, 1, 7)
                self.assertIsNone(self.image(1, 2, 1))
            if n == 27:
                self.assertIsNone(self.image(1, 0, 28))
            if n == 28:
                with patch.object(journal, 'infer_month_themes', side_effect=self.plan) as planner, \
                     patch.object(journal.ps, 'generate', return_value=(self.motif,'풍경')) as art:
                    journal.run_reflection(job,'test')
                planner.assert_called_once()
                art.assert_not_called()
                self.assertIsNone(self.image(1,0,28))
                with journal.db() as c:work=calendar.album(c,'A',28)[0]['work']
                self.assertEqual(work['status'],'layout')
                with patch.object(journal.ps,'generate',return_value=(self.motif,'월간 풍경')) as art:
                    self.submit(work,True).raise_for_status()
                art.assert_called_once()
                with Image.open(BytesIO(art.call_args.kwargs['sheet'])) as ref:
                    self.assertEqual(ref.getpixel((0,0))[3],0)
                snapshot = journal.reflection_view(job)
                self.assertEqual(snapshot['status'], 'ready')
                themes = snapshot['plan']['themes']
                self.assertEqual(sum(len(t['segments']) for t in themes), 29)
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

    def plan(self, scenes):
        groups = [[],[]]
        for scene in scenes:
            n = int(scene['id'].split('-')[0])
            groups[(n+1)%2].append(scene['id'])
        return journal.MonthPlan(title='우리의 한 달',setting='호숫가 놀이터',themes=[
            journal.MonthTheme(title=title,place=place,segments=ids)
            for ids,title,place in zip(groups,['친구와 논 날','가족과 간 곳'],['잔디밭','호숫가'])
        ])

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
            month = view()
            self.assertFalse(month['image'])
            self.assertEqual(month['work']['status'],'queued')
            self.assertEqual(client.get(calendar.artwork_url('A',1,0,28)).status_code,404)
            retry = '/api/journal/reflections/'+month['work']['id']+'/retry'
            invalid = journal.MonthPlan(title='한 달',setting='들판',themes=[
                journal.MonthTheme(title='놀이',place='들판',segments=['1-0','1-0'])])
            with patch.object(journal,'infer_month_themes',return_value=invalid), patch.object(journal.ps,'generate') as art:
                client.post(retry).raise_for_status()
                self.assertEqual(view()['work']['status'],'error')
                art.assert_not_called()
            with patch.object(journal,'infer_month_themes',side_effect=self.plan), \
                 patch.object(journal.ps,'generate',side_effect=RuntimeError('temporary image failure')):
                client.post(retry).raise_for_status()
                work=view()['work']
                self.assertEqual(work['status'],'layout')
                self.submit(work,True).raise_for_status()
                self.assertEqual(view()['work']['status'],'error')
            journal.initialize()
            with patch.object(journal,'infer_month_themes') as planner, \
                 patch.object(journal.ps,'generate',return_value=(self.motif,'월간 배경')):
                client.post(retry).raise_for_status()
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

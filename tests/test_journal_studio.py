import secrets
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient
import gallery_store
import journal_studio as js
import puzzle_studio as ps
from main import app


class JournalTests(unittest.TestCase):
    def setUp(self):
        self.tmp=TemporaryDirectory()
        self.db=patch.object(gallery_store,'DB',Path(self.tmp.name)/'test.db');self.db.start()
        self.env=patch.dict('os.environ',STUDIO_PASSWORD='test-journal');self.env.start()
        self.client=TestClient(app);self.client.__enter__()
        self.client.post('/api/login',json={'password':'test-journal'}).raise_for_status()
        self.book=self.client.post('/api/journal/books',json={}).json()['id']
        self.raw=gallery_store.SAMPLE.read_bytes()
        layout=patch.object(js,'infer_motif_layout',side_effect=lambda parts,sheet:js.MotifPlan(setting='테스트 배경',placements=[js.MotifPlacement(source_id=p['id'],x=(i+.5)/len(parts),y=.5,width=.8/len(parts),height=.7) for i,p in enumerate(parts)]));layout.start();self.addCleanup(layout.stop)

    def tearDown(self):
        self.client.__exit__(None,None,None);self.env.stop();self.db.stop();self.tmp.cleanup()

    def proposal(self,words,event='',title='친구 이야기',question=''):
        return js.DiaryProposal(segments=[js.SegmentProposal(event_id=event,title=title,quote=words,scene=words)],question=question,reason='같은 사건의 맥락을 확인해요.')

    def add(self,words,day='2026-11-01',proposal=None,book=None):
        with patch.object(js,'infer_proposal',return_value=proposal or self.proposal(words)):
            r=self.client.post(f'/api/journal/books/{book or self.book}/entries',data={'words':words,'day':day,'request_id':secrets.token_hex(16)})
            r.raise_for_status()
        return self.client.get('/api/journal/entries/'+r.json()['id']).json()

    def confirm(self,entry,skip=False):
        with patch.object(ps,'generate',return_value=(self.raw,'일기')):
            r=self.client.post(f'/api/journal/entries/{entry["id"]}/confirm',json={'revision':entry['revision'],'segments':entry['proposal']['segments'],'skip_question':skip})
            r.raise_for_status()
        return r.json()

    def snapshot(self):return self.client.get('/api/journal/books/'+self.book).json()

    def plan(self,record,sheet):
        return js.ReflectionPlan(title='이야기 회고',composition='한 풍경',landmarks=[js.Landmark(event_id=s['event'],motif=s['title'],placement='호숫가',x=.3+i*.2,y=.5) for i,s in enumerate(record['sources'])])

    def reflection(self,**kwargs):
        body={'first_day':'2026-11-01','last_day':'2026-11-30','size':3,'request_id':secrets.token_hex(16)}|kwargs
        with patch.object(ps,'generate',return_value=(self.raw,'회고')),patch.object(js,'infer_reflection',side_effect=self.plan):
            r=self.client.post(f'/api/journal/books/{self.book}/reflections',json=body);r.raise_for_status()
        return js.reflection_view(r.json()['id'])

    def test_manual_reflection_uses_only_selected_sources_and_keeps_positions(self):
        for words in ('종이배를 띄웠어요.', '새를 그렸어요.', '물을 마셨어요.'):
            self.confirm(self.add(words))
        first, second, omitted = self.snapshot()['scenes']
        placements = [
            {'source_id': first['id'], 'x': .75, 'y': .3},
            {'source_id': second['id'], 'x': .25, 'y': .7},
        ]
        with patch.object(js, 'infer_motif_layout') as auto_layout, patch.object(ps, 'generate', return_value=(self.raw, '회고')) as generate:
            response = self.client.post(f'/api/journal/books/{self.book}/reflections', json={
                'first_day': '2026-11-01', 'last_day': '2026-11-30',
                'request_id': secrets.token_hex(16), 'placements': placements,
            })
            response.raise_for_status()
            result = js.reflection_view(response.json()['id'])
            auto_layout.assert_not_called()
            generate.assert_called_once()
            prompt = generate.call_args.args[0]
            self.assertIn(first['id'], prompt)
            self.assertNotIn(omitted['id'], prompt)
        self.assertEqual(result['status'], 'ready')
        self.assertEqual(result['placements'], placements)
        self.assertEqual([segment for source in result['sources'] for segment in source['segments']],
                         [first['id'], second['id']])
        groups = result['plan']['assembly_groups']
        self.assertEqual([group['id'] for group in groups], [first['id'], second['id'], 'background'])
        for group, position in zip(groups, placements):
            for axis in ('x', 'y'):
                self.assertAlmostEqual(group['bounds'][axis], position[axis], places=3)

        single = self.reflection(placements=placements[:1])
        self.assertEqual(single['status'], 'ready')
        self.assertEqual(single['plan']['motif_count'], 1)
        bad = self.client.post(f'/api/journal/books/{self.book}/reflections', json={
            'first_day': '2026-11-01', 'last_day': '2026-11-30',
            'request_id': secrets.token_hex(16),
            'placements': [placements[0], placements[0]],
        })
        self.assertEqual(bad.status_code, 422)

    def test_web_auto_group_draws_without_review_and_resumes_after_question(self):
        words='연못에 배 띄웠어!'
        route='/api/journal/books/'+self.book+'/entries'
        for ask in (False,True):
            key=secrets.token_hex(16)
            with patch.object(js,'infer_proposal',return_value=self.proposal(words,question='누구랑 갔어?' if ask else '')),patch.object(ps,'generate',return_value=(self.raw,'종이배')) as art:
                self.client.post(route,data={'words':words,'day':'2026-11-03','request_id':key,'auto_group':'true'}).raise_for_status()
                entry=js.entry_view(key)
                if ask:
                    self.assertEqual(entry['status'],'question')
                    art.assert_not_called()
                    with patch.object(js,'infer_proposal',return_value=self.proposal(words)):
                        self.client.post('/api/journal/entries/'+key+'/answer',json={'revision':entry['revision'],'answer':'엄마랑'}).raise_for_status()
                self.assertEqual(js.entry_view(key)['status'],'done')
                art.assert_called_once()
                self.client.post(route,data={'words':words,'day':'2026-11-03','request_id':key,'auto_group':'true'}).raise_for_status()
                art.assert_called_once()

    def test_question_answer_reclassifies_with_history_without_forcing_next_day(self):
        first=self.add('민수와 공놀이를 했어요.');self.confirm(first)
        event=self.snapshot()['events'][0]['id']
        second=self.add('그 친구랑 이야기했어요.','2026-11-17',self.proposal('그 친구랑 이야기했어요.',question='어떤 친구였나요?'))
        self.assertEqual(second['status'],'question')
        self.assertEqual(len(self.snapshot()['events']),1)
        result=self.proposal('그 친구랑 이야기했어요.',event=event)
        with patch.object(js,'infer_proposal',return_value=result) as infer:
            self.client.post(f'/api/journal/entries/{second["id"]}/answer',json={'revision':second['revision'],'answer':'민수예요.'}).raise_for_status()
            context=infer.call_args.args[0]
            self.assertEqual(context['events'][0]['id'],event)
            self.assertEqual(context['answers'][0]['answer'],'민수예요.')
            self.assertEqual(context['events'][0]['recent'][0]['day'],'2026-11-01')
        updated=js.entry_view(second['id']);self.assertEqual(updated['status'],'review');self.confirm(updated)
        self.assertEqual(self.snapshot()['events'][0]['count'],2)
        self.assertEqual(len(self.snapshot()['events']),1)

    def test_skip_question_and_long_diary_multiple_events_preserve_original(self):
        words='친구가 떠올랐어요. 혼자 그림을 그렸어요.'
        proposal=js.DiaryProposal(segments=[js.SegmentProposal(event_id='',title='친구 이야기',quote='친구가 떠올랐어요.',scene='친구가 떠올랐어요.'),js.SegmentProposal(event_id='',title='나의 그림',quote='혼자 그림을 그렸어요.',scene='혼자 그림을 그렸어요.')],question='어떤 친구였나요?',reason='두 가지 이야기예요.')
        entry=self.add(words,proposal=proposal)
        no_skip=self.client.post(f'/api/journal/entries/{entry["id"]}/confirm',json={'revision':entry['revision'],'segments':entry['proposal']['segments']})
        self.assertEqual(no_skip.status_code,422)
        self.confirm(entry,True);book=self.snapshot()
        self.assertEqual(len(book['events']),2);self.assertEqual(book['entries'][0]['words'],words)
        self.assertEqual(book['entries'][0]['answers'],[])
        repeated=self.client.post(f'/api/journal/entries/{entry["id"]}/confirm',json={'revision':entry['revision'],'segments':entry['proposal']['segments'],'skip_question':True})
        self.assertEqual(repeated.status_code,409)
        self.assertEqual(sum(e['count'] for e in self.snapshot()['events']),2)

    def test_unfinished_single_entry_can_become_event_puzzle_then_continue(self):
        entry=self.add('민수와 공놀이');self.confirm(entry);event=self.snapshot()['events'][0]['id']
        r=self.reflection(event_id=event,size=2)
        self.assertEqual(r['status'],'ready');self.assertEqual(r['size'],2)
        self.assertEqual(len(r['sources'][0]['segments']),1)
        self.assertEqual(self.snapshot()['events'][0]['reflection'],r['id'])
        entry=self.add('민수와 다시 공놀이','2026-11-18',self.proposal('민수와 다시 공놀이',event))
        self.confirm(entry)
        self.assertIsNone(self.snapshot()['events'][0]['reflection'])
        self.assertEqual(js.reflection_view(r['id'])['sources'],r['sources'])

    def test_period_filters_dates_and_includes_unfinished_events_with_click_sources(self):
        for words,day in [('나비를 봤어요.','2026-10-31'),('공놀이 했어요.','2026-11-02'),('책을 읽었어요.','2026-11-07')]:
            self.confirm(self.add(words,day,self.proposal(words,title=words)))
        r=self.reflection()
        self.assertEqual(r['status'],'ready');self.assertEqual(len(r['sources']),2)
        self.assertEqual({p['event_id'] for p in r['plan']['landmarks']},{e['event'] for e in r['sources']})
        self.assertFalse(any(s['title']=='나비를 봤어요.' for s in r['sources']))
        self.assertTrue(self.client.get(r['image']).content.startswith(b'RIFF'))
        for s in r['sources']:
            self.client.get('/api/journal/events/'+s['event']).raise_for_status()
            self.client.get(f'/api/journal/reflections/{r["id"]}/events/{s["event"]}/image').raise_for_status()

    def test_retry_drawing_keeps_saved_segments_and_does_not_duplicate_groups(self):
        p=js.DiaryProposal(segments=[js.SegmentProposal(event_id='',title=t,quote=t,scene=t) for t in ['공놀이','독서']],question='',reason='두 장면')
        e=self.add('공놀이 독서',proposal=p)
        with patch.object(ps,'generate',side_effect=[(self.raw,'공놀이'),bridge_error()]):
            self.client.post(f'/api/journal/entries/{e["id"]}/confirm',json={'revision':e['revision'],'segments':e['proposal']['segments']}).raise_for_status()
        self.assertEqual(js.entry_view(e['id'])['status'],'error')
        with patch.object(ps,'generate',return_value=(self.raw,'독서')) as art:
            self.client.post(f'/api/journal/entries/{e["id"]}/retry').raise_for_status();self.assertEqual(art.call_count,1)
        self.assertEqual(js.entry_view(e['id'])['status'],'done')
        self.assertEqual(len(self.snapshot()['events']),2)

    def test_unknown_event_and_missing_plan_coverage_are_rejected(self):
        e=self.add('공놀이');body={'revision':e['revision'],'segments':[dict(e['proposal']['segments'][0],event_id='x'*32)]}
        self.assertEqual(self.client.post(f'/api/journal/entries/{e["id"]}/confirm',json=body).status_code,422)
        self.confirm(e)
        with patch.object(ps,'generate',return_value=(self.raw,'')),patch.object(js,'infer_reflection',return_value=js.ReflectionPlan(title='누락',composition='누락',landmarks=[])):
            r=self.client.post(f'/api/journal/books/{self.book}/reflections',json={'first_day':'2026-11-01','last_day':'2026-11-30','request_id':secrets.token_hex(16)}).json()
        self.assertEqual(js.reflection_view(r['id'])['status'],'error')
        with patch.object(ps,'generate',return_value=(self.raw,'')) as art,patch.object(js,'infer_reflection',side_effect=self.plan):
            self.client.post('/api/journal/reflections/'+r['id']+'/retry').raise_for_status()
            self.assertEqual(art.call_count,1) # Cached event painting is reused.
        self.assertEqual(js.reflection_view(r['id'])['status'],'ready')

    def test_restart_keeps_question_and_duplicate_input_does_not_reclassify(self):
        request_id=secrets.token_hex(16)
        fields={'words':'그 친구가 생각나요.','day':'2026-11-17','request_id':request_id}
        with patch.object(js,'infer_proposal',return_value=self.proposal(fields['words'],question='어떤 친구인가요?')) as infer:
            self.client.post(f'/api/journal/books/{self.book}/entries',data=fields).raise_for_status()
            self.client.post(f'/api/journal/books/{self.book}/entries',data=fields).raise_for_status()
            self.assertEqual(infer.call_count,1)
        js.initialize()
        entry=js.entry_view(request_id);self.assertEqual(entry['status'],'question')
        self.confirm(entry,True)
        self.assertEqual(len(self.snapshot()['entries']),1)

    def test_chat_planning_sends_schema_and_real_graphs_are_exposed(self):
        context={'words':'일기','day':'2026-11-17','picture':None,'answers':[],'events':[]}
        with patch.object(js,'CHAT',True),patch.object(js.bridge,'ask',return_value=self.proposal('일기')) as ask:
            js.infer_proposal(context)
            self.assertEqual(ask.call_args.args[0],'diary_route')
            self.assertIn('response_schema',ask.call_args.args[1])
        for workflow,node in [('journal','route'),('reflection','reflect_events'),('month','month_themes')]:
            graph=self.client.get('/api/flow',params={'workflow':workflow}).json()
            self.assertIn(node,graph['nodes'])


    def test_authentication_and_cross_notebook_context(self):
        self.confirm(self.add('내 일기'))
        other=self.client.post('/api/journal/books',json={'title':'다른 기록장'}).json()['id']
        with patch.object(js,'infer_proposal',return_value=self.proposal('다른 일기')) as infer:
            r=self.client.post(f'/api/journal/books/{other}/entries',data={'words':'다른 일기','day':'2026-11-17','request_id':secrets.token_hex(16)})
            r.raise_for_status();self.assertEqual(infer.call_args.args[0]['events'],[])
        event=self.snapshot()['events'][0]['id'];e=js.entry_view(r.json()['id'])
        self.assertEqual(self.client.post(f'/api/journal/entries/{e["id"]}/confirm',json={'revision':e['revision'],'segments':[dict(e['proposal']['segments'][0],event_id=event)]}).status_code,422)
        self.client.post('/api/logout')
        self.assertEqual(self.client.get('/api/journal/books/'+self.book).status_code,401)

    def test_landscape_layout_does_not_multiply_image_calls_or_diary_records(self):
        self.confirm(self.add('민수와 공놀이'))
        event=self.snapshot()['events'][0]['id']
        for cols,rows in [(6,4),(9,6),(12,8),(24,16),(48,32)]:
            with patch.object(ps,'generate',return_value=(self.raw,'')) as generate:
                body={'first_day':'2026-11-01','last_day':'2026-11-30','event_id':event,
                      'cols':cols,'rows':rows,'request_id':secrets.token_hex(16)}
                response=self.client.post(f'/api/journal/books/{self.book}/reflections',json=body)
                response.raise_for_status()
                result=js.reflection_view(response.json()['id'])
                self.assertEqual((result['cols'],result['rows']),(cols,rows))
                self.assertEqual(generate.call_count,1)
                self.assertTrue(generate.call_args.kwargs['landscape'])
                self.assertEqual(result['status'],'ready')
        self.assertEqual(len(self.snapshot()['scenes']),1)
        self.assertEqual(self.snapshot()['events'][0]['count'],1)

    def test_layout_validation_default_and_legacy_migration(self):
        fields={'first_day':'2026-11-01','last_day':'2026-11-30','request_id':secrets.token_hex(16)}
        default=js.ReflectionInput(**fields)
        self.assertEqual((default.cols,default.rows),(48,32))
        for invalid in [{'cols':6},{'cols':8,'rows':6},{'cols':999,'rows':4}]:
            response=self.client.post(f'/api/journal/books/{self.book}/reflections',json=fields|invalid)
            self.assertEqual(response.status_code,422)
        self.confirm(self.add('기존 일기'))
        old=self.reflection(size=2,event_id=self.snapshot()['events'][0]['id'])
        with js.db() as c:
            c.execute('ALTER TABLE diary_reflections DROP COLUMN cols')
            c.execute('ALTER TABLE diary_reflections DROP COLUMN rows')
        js.initialize()
        restored=js.reflection_view(old['id'])
        self.assertEqual((restored['cols'],restored['rows']),(2,2))
        self.assertEqual(restored['sources'],old['sources'])
        self.assertEqual(restored['status'],'ready')

    def test_shared_landscape_has_layout_but_no_diary_or_source_data(self):
        self.confirm(self.add('공개하지 않을 원래 일기'))
        r=self.reflection(cols=9,rows=6)
        response=self.client.post(f'/api/journal/reflections/{r["id"]}/share')
        response.raise_for_status()
        shared=next(w for w in self.client.get('/api/gallery').json() if w['id']==response.json()['id'])
        self.assertEqual((shared['cols'],shared['rows']),(9,6))
        self.assertFalse({'words','answers','sources','book','event'} & shared.keys())
        self.client.get(f'/api/gallery/{shared["id"]}/image').raise_for_status()

    def test_landscape_bridge_request_specifies_dimensions(self):
        import base64
        from types import SimpleNamespace
        image='data:image/png;base64,'+base64.b64encode(self.raw).decode()
        with patch.object(ps,'CHAT',True),patch.object(ps.bridge,'ask',return_value=SimpleNamespace(image=image,title='그림')) as ask:
            ps.generate('확인된 사건',phase='final',landscape=True)
        payload=ask.call_args.args[1]
        self.assertEqual(payload['output_size'],'1536x1024')
        self.assertIn('horizontal 3:2',payload['instruction'])

    def test_landscape_survives_event_storage_contact_sheet_and_final_save(self):
        import io
        from PIL import Image
        self.confirm(self.add('가로로 넓은 풍경'))
        image=Image.new('RGB',(1536,1024),'green')
        image.paste('red',(0,0,100,1024));image.paste('blue',(1436,0,1536,1024))
        self.raw=js.encode(image)
        result=self.reflection(cols=6,rows=4)
        saved=Image.open(io.BytesIO(self.client.get(result['image']).content))
        self.assertEqual(saved.size,(1536,1024))
        self.assertEqual(saved.getpixel((0,500)),(255,0,0))
        self.assertEqual(saved.getpixel((1535,500)),(0,0,255))
        source=result['sources'][0]
        event_raw=self.client.get(f'/api/journal/reflections/{result["id"]}/events/{source["event"]}/image').content
        self.assertEqual(Image.open(io.BytesIO(event_raw)).size,(1536,1024))
        sheet=Image.open(io.BytesIO(js.contact_sheet([self.raw])))
        self.assertEqual(sheet.getpixel((0,150)),(255,0,0))
        self.assertEqual(sheet.getpixel((255,150)),(0,0,255))


    def test_motif_alpha_layout_and_1536_tile_groups_are_preserved(self):
        import io
        from PIL import Image,ImageDraw
        image=Image.new('RGBA',(600,400));ImageDraw.Draw(image).ellipse((50,30,550,370),fill='red');self.raw=js.encode(image)
        first=self.add('빨간 풍선');self.confirm(first);event=self.snapshot()['events'][0]['id']
        self.confirm(self.add('노란 풍선','2026-11-18',self.proposal('노란 풍선',event)))
        scene=self.snapshot()['scenes'][0];self.assertGreaterEqual(scene['fragment_layout']['count'],20)
        saved=Image.open(io.BytesIO(self.client.get(scene['image']).content));self.assertEqual(saved.mode,'RGBA');self.assertEqual(saved.getpixel((0,0))[3],0)
        result=self.reflection(event_id=event,cols=12,rows=8)
        self.assertEqual(result['status'],'ready')
        groups=result['plan']['assembly_groups'];tiles=[t for g in groups for t in g['tiles']]
        self.assertEqual(sorted(tiles),list(range(1536)))
        self.assertEqual(len([g for g in groups if g['id']!='background']),2)
        self.assertIn(event,result['event_layouts'])

    def test_transparent_bridge_generation_requests_alpha(self):
        import base64
        from types import SimpleNamespace
        image='data:image/png;base64,'+base64.b64encode(self.raw).decode()
        with patch.object(ps,'CHAT',True),patch.object(ps.bridge,'ask',return_value=SimpleNamespace(image=image,title='소재')) as ask:
            ps.generate('소재',transparent=True)
        self.assertTrue(ask.call_args.args[1]['transparent_background'])
        self.assertIn('transparent RGBA',ask.call_args.args[1]['instruction'])

    def test_eight_confirmed_motifs_survive_period_and_event_reflections(self):
        from PIL import Image
        self.raw=js.encode(Image.new('RGBA',(150,100),'red'))
        words=['빨간 종이배','노란 종이배','해바라기','나비','자전거','벤치','고양이','물뿌리개']
        event=''
        for i,word in enumerate(words):
            self.confirm(self.add(word,f'2026-11-{i+1:02}',self.proposal(word,event)))
            event=self.snapshot()['events'][0]['id']
        def layout(parts,sheet):
            return js.MotifPlan(setting='공원의 연못과 산책길',placements=[js.MotifPlacement(source_id=p['id'],x=(i%4+.5)/4,y=(i//4+.5)/2,width=.24,height=.45) for i,p in enumerate(parts)])
        with patch.object(js,'infer_motif_layout',side_effect=layout):
            for fields in ({},{'event_id':event}):
                result=self.reflection(**fields)
                self.assertEqual(result['status'],'ready')
                self.assertEqual(result['plan']['motif_count'],8)
                subjects=[g for g in result['plan']['assembly_groups'] if g['id']!='background']
                self.assertEqual({g['id'] for g in subjects},{s['id'] for s in self.snapshot()['scenes']})
                self.assertTrue(all(g['tiles'] for g in subjects))
                self.assertTrue(all(g['bounds']['width']*g['bounds']['height']<=.051 for g in subjects))

    def test_motif_layout_rejects_omitted_sources_before_compositing(self):
        self.confirm(self.add('첫 소재'));event=self.snapshot()['events'][0]['id']
        self.confirm(self.add('두 번째 소재',proposal=self.proposal('두 번째 소재',event)))
        with patch.object(js,'infer_motif_layout',return_value=js.MotifPlan(setting='배경',placements=[])):
            result=self.reflection(event_id=event)
        self.assertEqual(result['status'],'error')
        self.assertEqual(result['event_layouts'],{})


def bridge_error():
    import bridge
    return bridge.BridgeError('이미지 연결 실패')

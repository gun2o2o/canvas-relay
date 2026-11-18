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
        for workflow,node in [('journal','route'),('reflection','reflect_events')]:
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


def bridge_error():
    import bridge
    return bridge.BridgeError('이미지 연결 실패')

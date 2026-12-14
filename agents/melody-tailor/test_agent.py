import asyncio
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

from uagents_core.models import Model

from agent import (Attachments, ChatAcknowledgement, ChatMessage, Composer,
                   EndSessionContent, ResourceContent, StartSessionContent,
                   TextContent, TTL, protocol)
from demo import Offline


class Conversation(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.now = 100
        self.storage = Mock(storage_url='https://example.invalid/v1/storage')
        self.storage.create_asset.side_effect = lambda **kwargs: str(uuid4())
        self.bot = Composer(Attachments(self.storage), lambda: self.now)
        self.chat = protocol(self.bot)
        self.receive = self.chat.signed_message_handlers[Model.build_schema_digest(ChatMessage)]
        self.ctx = Offline()

    async def ask(self, text, sender='alice', ctx=None):
        ctx = ctx or self.ctx
        msg = ChatMessage([TextContent(text)])
        await self.receive(ctx, sender, msg)
        dest, ack = ctx.sent[-2]
        self.assertEqual(dest, sender)
        self.assertIsInstance(ack, ChatAcknowledgement)
        self.assertEqual(ack.acknowledged_msg_id, msg.msg_id)
        return ctx.sent[-1][1]

    async def test_official_message_schema_and_attachment(self):
        self.assertTrue(self.chat.verify())
        self.assertFalse(self.chat.unsigned_message_handlers)
        reply = await self.ask('30s holiday music with a gentle opening')
        self.assertIn('Take 1', reply.text())
        attachment = reply.content[1]
        self.assertIsInstance(attachment, ResourceContent)
        asset = str(attachment.resource_id)
        self.assertEqual(attachment.resource.uri, 'agent-storage://https://example.invalid/v1/storage/'+asset)
        self.assertEqual(attachment.resource.metadata['mime_type'], 'audio/wav')
        self.storage.set_permissions.assert_called_once_with(asset_id=asset,agent_address='alice',
                                                              read=True,write=False)
        data = self.storage.create_asset.call_args.kwargs
        self.assertEqual(data['lifetime_hours'],1)
        self.assertEqual(data['content'][:4],b'RIFF')
        self.assertEqual(len(data['content']),3840044)
        reply = await self.ask('保留开头，后半段改得更欢快')
        self.assertIn('前 15 秒保持原样',reply.text())
        new = self.storage.create_asset.call_args.kwargs['content']
        self.assertTrue(new[:1920044] == data['content'][:1920044])
        self.assertTrue(new[1920044:] != data['content'][1920044:])

    async def test_prevent_duplicate_render_and_upload(self):
        msg = ChatMessage([StartSessionContent(), TextContent('10s '), TextContent('winter music')])
        await asyncio.gather(*(self.receive(self.ctx, 'alice', msg) for _ in range(2)))
        self.storage.create_asset.assert_called_once()
        replies = [x for _,x in self.ctx.sent if isinstance(x,ChatMessage)]
        self.assertEqual(len(replies),2)
        self.assertEqual(replies[0].msg_id,replies[1].msg_id)

    async def test_session_scope_and_timeout(self):
        await self.ask('20s ocean waves')
        edit = 'Keep the opening, change the second half'
        self.assertIn('Start a cue', (await self.ask(edit,sender='bob')).text())
        self.assertIn('Start a cue', (await self.ask(edit,ctx=Offline())).text())
        self.now += TTL
        self.assertIn('Start a cue', (await self.ask(edit)).text())
        self.storage.create_asset.assert_called_once()

    async def test_delivery_failure_preserves_prior_take(self):
        await self.ask('12s beach music')
        self.storage.set_permissions.side_effect = RuntimeError('do not expose this')
        with self.assertLogs('demo',level='WARNING') as logs:
            reply = await self.ask('keep the opening, change the ending')
        self.assertNotIn('do not expose', reply.text()+str(logs.output))
        self.assertEqual(len(reply.content),1)
        self.storage.set_permissions.side_effect = None
        self.assertIn('Take 2', (await self.ask('keep the intro and brighten the second half')).text())

    async def test_no_upload_on_unsupported_input_or_render_error(self):
        await self.ask('https://example.invalid/song')
        with patch('agent.compose',side_effect=ValueError), self.assertLogs('demo'):
            reply = await self.ask('20s music')
        self.assertIn('delivery failed',reply.text())
        self.storage.create_asset.assert_not_called()

    async def test_control_messages(self):
        await self.receive(self.ctx,'alice',ChatMessage([StartSessionContent()]))
        self.assertIn('30s',self.ctx.sent[-1][1].text())
        await self.ask('15秒圣诞配乐')
        await self.receive(self.ctx,'alice',ChatMessage([EndSessionContent()]))
        self.assertIsInstance(self.ctx.sent[-1][1],ChatAcknowledgement)
        self.assertFalse(self.bot.takes)

    async def test_sdk_storage_wire_format_with_mock_http(self):
        from base64 import b64decode
        from agent import ExternalStorage
        key = str(uuid4())
        store = ExternalStorage(storage_url='https://example.invalid/v1/storage',
                                api_token='test-placeholder')
        self.bot.attachments = Attachments(store)
        with patch('uagents_core.storage.requests.post') as post, \
             patch('uagents_core.storage.requests.put') as put:
            post.return_value.status_code = 201
            post.return_value.json.return_value = {'asset_id': key}
            put.return_value.status_code = 200
            reply = await self.ask('10s soft winter soundtrack')
        data = post.call_args.kwargs['json']
        self.assertEqual(set(data),{'name','mime_type','contents','lifetime_hours'})
        self.assertEqual(len(b64decode(data['contents'])),1280044)
        self.assertEqual(put.call_args.kwargs['json'],
                         {'agent_address':'alice','read':True,'write':False})
        self.assertEqual(str(reply.content[1].resource_id),key)

    async def test_download_without_render_or_version_change(self):
        one = await self.ask('20s warm winter video')
        two = await self.ask('Keep the first two phrases and make the second half brighter')
        self.assertIn('First 10s unchanged', two.text())
        self.assertEqual(self.storage.create_asset.call_count, 2)
        meta = two.content[1].resource.metadata
        self.assertEqual(meta['filename'], 'MelodyTailor-2.wav')
        self.assertEqual(meta['size_bytes'], '2560044')
        with patch('agent.compose', side_effect=AssertionError('unexpected render')):
            for text, take in [('下载第1版', one), ('Download take 2', two), ('resend wav', two)]:
                msg = await self.ask(text)
                self.assertNotEqual(msg.msg_id, take.msg_id)
                self.assertEqual(msg.content[1], take.content[1])
            for kw in [dict(sender='bob'), dict(ctx=Offline())]:
                self.assertIn('unavailable', (await self.ask('Download take 1', **kw)).text())
            self.assertIn('unavailable', (await self.ask('Download take 0')).text())
        self.assertEqual(self.storage.create_asset.call_count, 2)
        self.assertIn('Take 3', (await self.ask('change the ending')).text())

    async def test_end_and_reset_do_not_resurrect_replayed_attachments(self):
        first = ChatMessage([TextContent('20s winter video')])
        await self.receive(self.ctx, 'alice', first)
        await self.receive(self.ctx, 'alice', ChatMessage([EndSessionContent()]))
        await self.receive(self.ctx, 'alice', first)
        self.assertIsInstance(self.ctx.sent[-1][1], ChatAcknowledgement)
        self.assertIn('unavailable', (await self.ask('download')).text())
        await self.ask('20s winter video')
        start = ChatMessage([StartSessionContent(), TextContent('keep the first two phrases')])
        await self.receive(self.ctx, 'alice', start)
        self.assertIn('Start a cue', self.ctx.sent[-1][1].text())
        self.assertEqual(self.storage.create_asset.call_count, 2)

    async def test_old_file_expires_even_during_later_revisions(self):
        await self.ask('20s winter cue')
        self.now += TTL - 10
        await self.ask('make the second half upbeat')
        self.now += 11
        self.assertIn('unavailable', (await self.ask('download take 1')).text())
        self.assertIn('Take 2', (await self.ask('download take 2')).text())

    async def test_attachment_is_never_used_as_input(self):
        ref = (await self.ask('20s ocean cue')).content[1]
        await self.receive(self.ctx, 'alice', ChatMessage([TextContent('30s score'), ref]))
        self.assertIn('cannot import', self.ctx.sent[-1][1].text())
        self.storage.create_asset.assert_called_once()

    async def test_counter_requires_opt_in_and_project_key(self):
        import os
        from fetch_users_ping import FetchCounter
        with patch.dict(os.environ, {'MELODY_SHIPMAS': '0', 'MS_PROJECT_ID': 'sample',
                                     'MS_INGEST_KEY': 'fake'}):
            self.assertIsNone(FetchCounter.from_env())
            os.environ.update(MELODY_SHIPMAS='1', MS_INGEST_KEY=' ')
            with self.assertRaises(SystemExit):
                FetchCounter.from_env()

    async def test_private_counter_wire_and_replay(self):
        import hashlib
        import hmac
        import json
        from fetch_users_ping import FetchCounter
        counter = self.bot.counter = FetchCounter('test-project', 'fake-secret')
        self.addCleanup(counter.pool.shutdown)
        with patch('fetch_users_ping.HTTPSConnection') as connect:
            conn = connect.return_value
            conn.getresponse.return_value.status = 202
            frame = ChatMessage([StartSessionContent(), TextContent('  ')])
            await self.receive(self.ctx, 'alice', frame)
            await self.receive(self.ctx, 'alice', ChatMessage([EndSessionContent()]))
            self.assertFalse(counter.pending)
            connect.assert_not_called()
            msg = ChatMessage([StartSessionContent(),TextContent('10s warm winter music')])
            await self.receive(self.ctx, 'alice', msg)
            await self.receive(self.ctx, 'alice', msg)
            await asyncio.gather(*counter.pending)
            connect.assert_called_once_with('app.merryshipmas.com', timeout=3)
            self.assertEqual(conn.request.call_count, 1)
            post = conn.request.call_args
            self.assertEqual(post.args, ('POST','/api/v1/public/users'))
            tag = hmac.new(b'fake-secret', b'test-project:fetch:alice', hashlib.sha256).hexdigest()[:24]
            self.assertEqual(json.loads(post.kwargs['body']), {
                'project_id': 'test-project', 'channel': 'fetch', 'hashed_person_id': 'u_' + tag})
            self.assertEqual(post.kwargs['headers'], {
                'Content-Type':'application/json', 'X-MS-Ingest-Key':'fake-secret'})
            await self.ask('download', ctx=Offline())
            await self.ask('download', sender='bob')
            await asyncio.gather(*counter.pending)
            payloads = [json.loads(c.kwargs['body']) for c in conn.request.call_args_list]
            self.assertEqual(len(payloads), 3)
            self.assertEqual(payloads[0],payloads[1])
            self.assertNotEqual(payloads[0]['hashed_person_id'],payloads[2]['hashed_person_id'])

    async def test_counter_cannot_interrupt_audio_or_leak(self):
        from fetch_users_ping import FetchCounter
        counter = self.bot.counter = FetchCounter('example', 'fake-secret')
        self.addCleanup(counter.pool.shutdown)
        with patch('fetch_users_ping.HTTPSConnection') as connect, self.assertLogs('counter') as logs:
            connect.return_value.request.side_effect = OSError('fake-secret')
            reply = await self.ask('10s winter video')
            await asyncio.gather(*counter.pending)
        self.assertNotIn('fake-secret', str(logs.output))
        self.assertIsInstance(reply.content[1], ResourceContent)
        with patch.object(counter, 'track', side_effect=RuntimeError('private')), self.assertLogs('demo'):
            self.assertIn('Take 2', (await self.ask('change the ending')).text())

    async def test_deadline_preserves_last_take(self):
        await self.ask('20s holiday music')
        with patch('agent.REPLY_SECONDS', 0), patch('agent.compose') as render:
            msg = await self.ask('make the ending lively')
            self.assertIn('Time limit', msg.text())
            render.assert_not_called()
        self.assertIn('Take 2', (await self.ask('change the ending')).text())

    async def test_live_entry_point_wires_approved_settings_without_registration(self):
        import os
        from agent import main
        from fetch_users_ping import FetchCounter
        env = {'MELODY_AGENT_SEED':'offline-placeholder', 'AGENTVERSE_API_KEY':'dummy-storage',
               'MELODY_SHIPMAS':'1', 'MS_PROJECT_ID':'test-project', 'MS_INGEST_KEY':'fake'}
        with patch.dict(os.environ, env, clear=True), patch('agent.Agent', autospec=True) as agent, \
                patch('agent.ExternalStorage', autospec=True) as storage, \
                patch.object(FetchCounter, 'track') as count:
            main()
            opts = agent.call_args.kwargs
            self.assertTrue(opts['mailbox'])
            self.assertFalse(opts['enable_agent_inspector'] or opts['store_message_history'])
            storage.assert_called_once_with(storage_url='https://agentverse.ai/v1/storage',
                                            api_token='dummy-storage')
            bot = agent.return_value
            bot.run.assert_called_once_with()
            self.assertTrue(bot.include.call_args.kwargs['publish_manifest'])
            chat = bot.include.call_args.args[0]
            self.assertTrue(chat.verify())
            receive = chat.signed_message_handlers[Model.build_schema_digest(ChatMessage)]
            await receive(self.ctx,'alice',ChatMessage([TextContent('download')]))
            count.assert_called_once_with('alice')
            agent.reset_mock()
            del os.environ['MS_INGEST_KEY']
            with self.assertRaises(SystemExit):
                main()
            agent.assert_not_called()

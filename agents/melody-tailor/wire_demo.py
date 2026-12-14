"""Local acceptance run: real SDK signed envelopes and HTTP client, simulated storage."""
import argparse
import asyncio
import base64
import hashlib
import json
import logging
import os
import secrets
import struct
import threading
import time
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from uagents.asgi import ASGIServer
from uagents.dispatch import dispatcher
from uagents_core.envelope import Envelope
from uagents_core.identity import Identity
from uagents_core.models import Model
from uagents_core.storage import ExternalStorage

from agent import (Attachments, ChatAcknowledgement, ChatMessage, Composer,
                   ResourceContent, StartSessionContent, TextContent, protocol)
from demo import BRIEFS


def check(ok, message):
    if not ok:
        raise RuntimeError(message)


@contextmanager
def storage_fixture():
    """Loopback only. Authorize reads by checking SDK attestations for the granted agent."""
    assets = {}
    token = secrets.token_hex(24)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def respond(self, status, data=None):
            body = json.dumps(data or {}).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def write_request(self):
            size = int(self.headers.get('Content-Length', '0'))
            if (self.headers.get('Authorization') != 'Bearer ' + token
                    or not 0 < size < 11_000_000):
                self.respond(403)
                return None
            return json.loads(self.rfile.read(size))

        def do_POST(self):
            body = self.write_request()
            if body is None:
                return
            if (self.path != '/v1/storage/assets/' or body.get('mime_type') != 'audio/wav'
                    or body.get('lifetime_hours') != 1):
                return self.respond(400)
            key = str(uuid4())
            assets[key] = {'content': body, 'reader': None, 'expires': time.time() + 3600}
            self.respond(201, {'asset_id': key})

        def do_PUT(self):
            body = self.write_request()
            if body is None:
                return
            key = self.path.split('/')[-3]
            if (key not in assets or self.path != f'/v1/storage/assets/{key}/permissions/'
                    or body.get('read') is not True or body.get('write') is not False):
                return self.respond(400)
            assets[key]['reader'] = body['agent_address']
            self.respond(200)

        def do_GET(self):
            key = self.path.split('/')[-3]
            asset = assets.get(key)
            if not asset or self.path != f'/v1/storage/assets/{key}/contents/':
                return self.respond(404)
            if asset['expires'] <= time.time():
                return self.respond(410)
            try:
                scheme, encoded, signature = self.headers['Authorization'].split(':')
                payload = base64.b64decode(encoded, validate=True)
                start, end = struct.unpack('>QQ', payload[33:49])
                valid = (scheme == 'Agent attr' and len(payload) == 81 and start <= time.time() < end
                         and Identity.verify_digest(asset['reader'], hashlib.sha256(payload).digest(), signature))
            except Exception:
                valid = False
            self.respond(200, asset['content']) if valid else self.respond(403)

    with HTTPServer(('127.0.0.1', 0), Handler) as server, patch.dict(
            os.environ, {'NO_PROXY': '127.0.0.1', 'no_proxy': '127.0.0.1'}):
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f'http://127.0.0.1:{server.server_port}/v1/storage'
            yield ExternalStorage(api_token=token, storage_url=url), assets
        finally:
            server.shutdown()
            thread.join()


async def submit(server, signer, target, session, msg):
    """Enter uAgents' real /submit verifier in-process, without a public listener."""
    envelope = Envelope(version=1, sender=signer.address, target=target,
                        session=session, schema_digest=Model.build_schema_digest(type(msg)))
    envelope.encode_payload(msg.model_dump_json())
    envelope.sign(signer)
    scope = {'type': 'http', 'path': '/submit', 'method': 'POST',
             'headers': [(b'content-type', b'application/json')]}
    events = []

    async def receive():
        return {'type': 'http.request', 'body': envelope.model_dump_json().encode()}

    async def send(event):
        events.append(event)

    await server(scope, receive, send)
    check(events[0]['status'] == 200, 'SDK rejected a signed envelope')


class Session:
    def __init__(self, storage):
        self.seller, self.client = Identity.generate(), Identity.generate()
        self.session = uuid4()
        self.server = ASGIServer(port=0, loop=asyncio.get_running_loop(), queries={})
        self.chat = protocol(Composer(Attachments(storage)))
        check(self.chat.verify(), 'Invalid ACP manifest')
        self.models = {Model.build_schema_digest(m): m for m in (ChatMessage, ChatAcknowledgement)}
        self.events = []

    async def handle_message(self, sender, schema_digest, message, session):
        check(session == self.session, 'Unexpected session')
        msg = self.models[schema_digest].model_validate_json(message)
        if sender == self.seller.address:
            self.events.append(msg)
            if isinstance(msg, ChatMessage):
                ack = ChatAcknowledgement(acknowledged_msg_id=msg.msg_id)
                await submit(self.server, self.client, sender, session, ack)
            return
        check(sender == self.client.address, 'Unexpected sender')

        async def reply(recipient, value):
            check(recipient == sender, 'Wrong recipient')
            await submit(self.server, self.seller, recipient, session, value)

        ctx = SimpleNamespace(session=session, send=reply, logger=logging.getLogger('acceptance'))
        await self.chat.signed_message_handlers[schema_digest](ctx, sender, msg)

    async def request(self, msg):
        self.events.clear()
        await submit(self.server, self.client, self.seller.address, self.session, msg)
        ack, reply = self.events
        check(ack.acknowledged_msg_id == msg.msg_id, 'Wrong acknowledgement')
        return reply


def expect_denied(storage, key, code):
    try:
        storage.download(key)
    except RuntimeError as err:
        check(f'failed: {code},' in str(err), 'Unexpected download failure')
    else:
        raise RuntimeError('Unexpectedly granted download')


def verify_takes(original, revised):
    """Verify the two 20-second downloads without sending them anywhere."""
    import wave
    from io import BytesIO
    tracks = []
    for data in (original, revised):
        with wave.open(BytesIO(data)) as stream:
            check(stream.getparams()[:4] == (2, 2, 32000, 640000), 'Expected 20s stereo 32kHz PCM16')
            pcm = stream.readframes(stream.getnframes())
            check(len(pcm) == 2_560_000, 'Truncated audio')
            tracks.append(pcm)
    first, second = tracks
    cut = 10 * 128000
    check(first[:cut] == second[:cut], 'Locked audio changed')
    check(first[cut:] != second[cut:], 'Revision had no effect')
    print('PASS: 20s WAVs, first 10s identical PCM, second 10s changed')


def read_take(path):
    with path.open('rb') as stream:
        data = stream.read(4_000_001)
    check(len(data) <= 4_000_000, 'Unexpected file size')
    return data


async def run(out):
    with storage_fixture() as (storage, assets):
        chat = Session(storage)
        reader = ExternalStorage(identity=chat.client, storage_url=storage.storage_url)
        stranger = ExternalStorage(identity=Identity.generate(), storage_url=storage.storage_url)
        recordings = []
        for actor in (chat.seller, chat.client):
            dispatcher.register(actor.address, chat)
        try:
            for i, brief in enumerate(BRIEFS, 1):
                print('>', brief)
                msg = ChatMessage(([StartSessionContent()] if i == 1 else []) + [TextContent(brief)])
                started = time.perf_counter()
                reply = await chat.request(msg)
                print(reply.text())
                part = next(c for c in reply.content if isinstance(c, ResourceContent))
                key = str(part.resource_id)
                check(part.resource.uri == f'agent-storage://{storage.storage_url}/{key}', 'Wrong URI')
                data = await asyncio.to_thread(reader.download, key)
                wav = base64.b64decode(data['contents'], validate=True)
                meta = part.resource.metadata
                digest = hashlib.sha256(wav).hexdigest()
                name = f'MelodyTailor-{i}.wav'
                check(data['name'] == name == meta['filename'], 'Wrong filename')
                check(meta['mime_type'] == data['mime_type'] == 'audio/wav', 'Wrong MIME')
                check(len(wav) == int(meta['size_bytes']) == 2_560_044, 'Wrong length')
                check(digest == meta['sha256'], 'Hash mismatch')
                elapsed = time.perf_counter() - started
                print(name, len(wav), digest, f'local signed round trip + download {elapsed:.3f}s')
                check(elapsed < 20, 'Local request exceeded the event time limit')
                recordings.append(wav)
                await asyncio.to_thread(expect_denied, stranger, key, 403)
                replay = await chat.request(msg)
                check(replay.msg_id == reply.msg_id and len(assets) == i, 'Duplicate work')
            again = await chat.request(ChatMessage([TextContent('下载第1版')]))
            check(str(again.content[1].resource_id) == next(iter(assets)) and len(assets) == 2,
                  'Retrieval did not reuse the first asset')
            assets[key]['expires'] = 0
            await asyncio.to_thread(expect_denied, reader, key, 410)
        finally:
            for actor in (chat.seller, chat.client):
                dispatcher.unregister(actor.address, chat)
        verify_takes(*recordings)
        print('PASS: signed ACP, ACKs, private downloads, duplicate replay, expiry, 10s locked PCM')
        if out:
            out.mkdir(parents=True, exist_ok=False)
            for i, wav in enumerate(recordings, 1):
                (out / f'MelodyTailor-{i}.wav').write_bytes(wav)
        return recordings


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--out', type=Path, help='New directory for two received WAV files')
    mode.add_argument('--verify', type=Path, nargs=2, metavar=('FIRST', 'SECOND'),
                      help='Compare downloaded 20s WAVs locally, without contacting any service')
    args = parser.parse_args()
    if args.verify:
        verify_takes(*(read_take(path) for path in args.verify))
    else:
        asyncio.run(run(args.out))

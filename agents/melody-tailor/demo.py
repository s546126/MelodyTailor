"""Offline ACP conversation. The transport and attachment store are local stand-ins."""
import argparse
import asyncio
import logging
from pathlib import Path
from uuid import uuid4

from uagents_core.models import Model

from agent import (ChatMessage, Composer, audio_metadata, Resource, ResourceContent, TextContent, protocol)

BRIEFS = [
    '20s warm winter video',
    'Keep the first two phrases and make the second half brighter',
]


class Disk:
    def __init__(self, directory):
        self.directory = directory.resolve()
        self.directory.mkdir(parents=True, exist_ok=True)

    def save(self, sender, wav, version):
        ref = uuid4()
        path = self.directory / f'take-{version}-{ref.hex[:8]}.wav'
        with path.open('xb') as f:
            f.write(wav)
        return ResourceContent(resource_id=ref, resource=Resource(
            uri=path.as_uri(), metadata=audio_metadata(wav, version)))


class Offline:
    def __init__(self):
        self.logger = logging.getLogger('demo')
        self.session = uuid4()
        self.sent = []

    async def send(self, recipient, msg):
        self.sent.append((recipient, type(msg).model_validate_json(msg.model_dump_json())))


async def run(directory, briefs):
    ctx = Offline()
    chat = protocol(Composer(Disk(directory)))
    if not chat.verify():
        raise RuntimeError('Invalid ACP manifest')
    receive = chat.signed_message_handlers[Model.build_schema_digest(ChatMessage)]
    for text in briefs:
        print('> ' + text)
        await receive(ctx, 'local-demo', ChatMessage([TextContent(text)]))
        reply = ctx.sent[-1][1]
        print(reply.text())
        for item in reply.content:
            if isinstance(item, ResourceContent):
                print(item.resource.uri)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', default='takes', type=Path)
    parser.add_argument('briefs', nargs='*', help='One quoted message per turn')
    args = parser.parse_args()
    asyncio.run(run(args.out, args.briefs or BRIEFS))

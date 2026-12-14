"""MelodyTailor ACP entry point. Import and offline tests never start an agent."""
import asyncio
import hashlib
import json
import re
import os
import subprocess
import time
import wave
from io import BytesIO
from pathlib import Path
from uuid import UUID

from fetch_users_ping import FetchCounter
from uagents import Agent, Context, Protocol
from uagents_core.config import AgentverseConfig
from uagents_core.contrib.protocols.chat import (
    ChatAcknowledgement, ChatMessage, EndSessionContent, Resource,
    ResourceContent, StartSessionContent, TextContent, chat_protocol_spec,
)
from uagents_core.storage import ExternalStorage

ROOT = Path(__file__).resolve().parent
TTL = 30 * 60
LIMIT = 512
REPLY_SECONDS = 15
HELP = ('I score short videos with original instrumental phrases. Try “30s Christmas '
        'road trip, warm intro, lively middle, fade out”. Then tell me what to keep. '
        '也可以用中文描述画面、时长和氛围。')


def compose(text, previous):
    # Bounded input, no shell, no credentials inherited by the audio renderer.
    result = subprocess.run(
        ['node', str(ROOT / 'render.mjs')],
        input=json.dumps({'text': text, 'previous': previous}).encode(),
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=12, check=True,
        env={'PATH': os.environ['PATH']},
    )
    header, wav = result.stdout.split(b'\n', 1)
    reply = json.loads(header)
    if 'take' in reply:
        frames = 32000 * reply['take']['seconds']
        if len(wav) != 44 + frames * 4 or not 320000 <= frames <= 1920000:
            raise ValueError('Invalid render size')
        with wave.open(BytesIO(wav)) as stream:
            if stream.getparams()[:4] != (2, 2, 32000, frames):
                raise ValueError('Invalid WAV format')
    return reply, wav


def audio_metadata(wav, version):
    return {'mime_type': 'audio/wav', 'role': 'attachment',
            'filename': f'MelodyTailor-{version}.wav',
            'size_bytes': str(len(wav)), 'sha256': hashlib.sha256(wav).hexdigest()}


class Attachments:
    def __init__(self, storage):
        self.storage = storage

    def save(self, sender, wav, version):
        ref = self.storage.create_asset(name=f'MelodyTailor-{version}.wav',
                                        content=wav, mime_type='audio/wav', lifetime_hours=1)
        key = UUID(str(ref))
        if key.version != 4:
            raise ValueError('ACP resource must have a UUID4')
        self.storage.set_permissions(asset_id=str(key), agent_address=sender,
                                     read=True, write=False)
        return ResourceContent(
            resource_id=key,
            resource=Resource(uri=f'agent-storage://{self.storage.storage_url}/{key}',
                              metadata=audio_metadata(wav, version)),
        )


class Composer:
    """Use the signed sender and session together. No prompt or WAV is cached."""

    def __init__(self, attachments, clock=time.monotonic, *, counter=None):
        self.counter = counter
        self.attachments = attachments
        self.clock = clock
        self.takes = {}
        self.replies = {}
        self.lock = asyncio.Lock()

    def forget(self, scope):
        self.takes.pop(scope, None)
        # Remember IDs, not old attachment rights. A late delivery after an
        # explicit end or reset gets an acknowledgement but no old recording.
        for key, (expiry, _) in self.replies.items():
            if key[0] == scope:
                self.replies[key] = (expiry, None)

    def remember(self, table, key, value):
        table.pop(key, None)
        if len(table) >= LIMIT:
            oldest = next(iter(table))
            if table is self.takes:
                self.forget(oldest)
            else:
                del table[oldest]
        table[key] = (self.clock() + TTL, value)

    async def handle(self, ctx: Context, sender: str, msg: ChatMessage):
        deadline = asyncio.get_running_loop().time() + REPLY_SECONDS
        await ctx.send(sender, ChatAcknowledgement(acknowledged_msg_id=msg.msg_id))
        async with self.lock:
            now = self.clock()
            for table in (self.takes, self.replies):
                while table and next(iter(table.values()))[0] <= now:
                    key = next(iter(table))
                    if table is self.takes:
                        self.forget(key)
                    else:
                        del table[key]
            scope = (sender, ctx.session)
            mid = (scope, msg.msg_id)
            if mid in self.replies:
                reply = self.replies[mid][1]
            else:
                if any(isinstance(c, StartSessionContent) for c in msg.content):
                    self.forget(scope)
                ending = any(isinstance(c, EndSessionContent) for c in msg.content)
                # Track signed, non-empty user turns only once per cached message.
                if (self.counter and any(isinstance(c, TextContent) and c.text.strip() for c in msg.content)
                        and not any(isinstance(c, ResourceContent) for c in msg.content)):
                    try:
                        self.counter.track(sender)
                    except Exception:
                        ctx.logger.warning('Usage counter unavailable')
                try:
                    # Include the queue wait. An abandoned upload may finish in
                    # the SDK thread but cannot replace the last successful take.
                    remaining = deadline - asyncio.get_running_loop().time()
                    reply = await asyncio.wait_for(self.respond(scope, msg), timeout=remaining)
                except TimeoutError:
                    reply = ChatMessage([TextContent(
                        'Time limit reached. Try again in a new message. '
                        '处理超时，请重新发送。')])
                except Exception as exc:
                    # Never forward service response bodies or secrets.
                    ctx.logger.warning('MelodyTailor could not deliver audio (%s)', type(exc).__name__)
                    reply = ChatMessage([TextContent(
                        'Audio delivery failed. Retry with a new message. Your last take is unchanged. '
                        '音频交付失败，请重新发一条消息。上一版仍保留。')])
                if ending:
                    self.forget(scope)
                self.remember(self.replies, mid, None if ending else reply)
        if reply is not None:
            await ctx.send(sender, reply)

    async def respond(self, scope, msg):
        sender, session = scope
        text = ' '.join(c.text for c in msg.content if isinstance(c, TextContent)).strip()
        if any(isinstance(c, ResourceContent) for c in msg.content):
            return ChatMessage([TextContent(
                'I cannot import recordings. Send a text brief for an original cue. '
                '不导入外部录音，请用文字描述需要的原创配乐。')])
        if not text:
            if any(isinstance(c, EndSessionContent) for c in msg.content):
                return None
            if any(isinstance(c, StartSessionContent) for c in msg.content):
                return ChatMessage([TextContent(HELP)])
            return None
        if len(text) > 600:
            return ChatMessage([TextContent('Please use up to 600 characters. 请在 600 字内描述。')])
        previous, files = self.takes.get(scope, (None, (None, {})))[1]
        zh = bool(re.search(r'[\u3400-\u9fff]', text))
        # Re-send the original restricted resource. A new ChatMessage is
        # intentional for user requests, unlike a transport-level duplicate.
        if re.match(r'^(?:download\b|resend\b|下载|重发)', text, re.I):
            match = re.fullmatch(
                r'(?:download|resend|下载|重发)\s*(?:the\s+)?(?:take|version|第)?\s*'
                r'(\d{1,6})?\s*(?:版|wav|\.wav)?[.!。！]?', text, re.I)
            if not match:
                return ChatMessage([TextContent('试试「下载第1版」。' if zh else 'Try “Download take 1”.')])
            version = int(match[1]) if match[1] else (previous or {}).get('version')
            entry = files.get(version)
            if not entry or entry[0] <= self.clock():
                return ChatMessage([TextContent(
                    '这段对话中没有可下载的该版本。请检查版本号或重新描述配乐。' if zh else
                    'That take is unavailable here. Check the take number or send a fresh brief.')])
            caption = f'第 {version} 版 · 原 WAV 附件' if zh else f'Take {version} · original WAV attachment'
            return ChatMessage([TextContent(caption), entry[1]])

        result, wav = await asyncio.to_thread(compose, text, previous)
        if 'take' not in result:
            return ChatMessage([TextContent(result['message'])])
        take = result['take']
        version = take['version']
        attachment = await asyncio.to_thread(self.attachments.save, sender, wav, version)
        hint = ''
        if session:
            # A fresh brief starts a new numbering sequence. No later edit
            # or re-send may extend the lifetime of an old attachment.
            files = {} if version == 1 else dict(files)
            files[version] = (self.clock() + TTL, attachment)
            if len(files) > 4:
                del files[min(files)]
            self.remember(self.takes, scope, (take, files))
            hint = (f'\n需要再取附件，发「下载第{version}版」。' if zh else
                    f'\nTo get this WAV again, send “Download take {version}”.')
        return ChatMessage([TextContent(result['message'] + hint), attachment])


def protocol(composer):
    chat = Protocol(spec=chat_protocol_spec)

    @chat.on_message(ChatMessage)
    async def receive(ctx: Context, sender: str, msg: ChatMessage):
        await composer.handle(ctx, sender, msg)

    @chat.on_message(ChatAcknowledgement)
    async def acknowledged(ctx: Context, sender: str, msg: ChatAcknowledgement):
        pass

    return chat


def main():
    seed = os.getenv('MELODY_AGENT_SEED')
    token = os.getenv('AGENTVERSE_API_KEY')
    if not seed or not token:
        raise SystemExit('Live mode needs MELODY_AGENT_SEED and AGENTVERSE_API_KEY. '
                         'For a local run use python demo.py.')
    counter = FetchCounter.from_env()
    storage = ExternalStorage(storage_url=AgentverseConfig().storage_api, api_token=token)
    bot = Agent(name='MelodyTailor', seed=seed, mailbox=True,
                readme_path=str(ROOT / 'AGENT.md'), enable_agent_inspector=os.getenv('MELODY_INSPECTOR') == '1',
                description='Arrange and revise 10–60 second original instrumental video scores. '
                            'Deliver stereo WAV files in chat.', store_message_history=False)
    composer = Composer(Attachments(storage), counter=counter)
    bot.include(protocol(composer), publish_manifest=True)
    bot.run()


if __name__ == '__main__':
    main()

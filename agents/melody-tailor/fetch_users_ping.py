"""Opt-in server-side implementation of the NERDCONF Fetch counter contract.

See https://github.com/nerdconf/shipmas-starter/blob/main/fetch-agent/fetch_users_ping.py
Only the live entry point constructs this counter. No user text, agent address,
session ID or asset reference is included in the request.
"""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import hmac
from http.client import HTTPSConnection
import json
import logging
import os


class FetchCounter:
    def __init__(self, project, key):
        self.project = project
        self.key = key
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix='counter')
        self.pending = set()

    @classmethod
    def from_env(cls):
        if os.getenv('MELODY_SHIPMAS') != '1':
            return None
        project = os.getenv('MS_PROJECT_ID', '').strip()
        key = os.getenv('MS_INGEST_KEY', '').strip()
        if not project or not key:
            raise SystemExit('Set the dedicated MS_PROJECT_ID and MS_INGEST_KEY or disable MELODY_SHIPMAS.')
        return cls(project, key)

    def track(self, sender):
        # Bound background work even during a prolonged service outage.
        if not sender.strip() or len(self.pending) >= 16:
            return
        identity = f'{self.project}:fetch:{sender.strip()}'.encode()
        tag = hmac.digest(self.key.encode(), identity, 'sha256').hex()[:24]
        body = json.dumps(dict(channel='fetch', project_id=self.project,
                               hashed_person_id='u_' + tag)).encode()
        job = asyncio.get_running_loop().run_in_executor(self.pool, self._send, body)
        self.pending.add(job)
        job.add_done_callback(self.pending.discard)

    def _send(self, body):
        # Direct HTTPS only. Never send credentials to redirects or custom hosts.
        conn = HTTPSConnection('app.merryshipmas.com', timeout=3)
        try:
            conn.request('POST', '/api/v1/public/users', body=body, headers={
                'X-MS-Ingest-Key': self.key, 'Content-Type': 'application/json'})
            if not 200 <= conn.getresponse().status < 300:
                logging.getLogger('counter').warning('Usage event declined')
        except Exception:
            logging.getLogger('counter').warning('Usage counter unavailable')
        finally:
            conn.close()

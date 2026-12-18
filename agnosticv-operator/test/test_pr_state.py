import asyncio
import hashlib
import hmac
import json
import logging
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, Mock, patch

from aiohttp import hdrs

operator_path = str(Path(__file__).resolve().parents[1] / 'operator')
with patch.object(sys, 'path', [*sys.path, operator_path]):
    from agnosticvrepo import AgnosticVRepo
    from operatorruntime import OperatorRuntime
    from webhook_server import WebhookServer


def make_repo():
    return AgnosticVRepo.from_definition({
        'metadata': {'name': 'integration', 'namespace': 'test', 'uid': 'test-uid'},
        'spec': {
            'ref': 'main',
            'url': 'git@github.com:example/catalog.git',
            'gitHub': {'preloadPullRequests': {}, 'tokenSecret': 'github-token'},
        },
    })


class PRStateTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.repo = make_repo()
        self.repo.git_checkout_ref = 'main'
        self.logger = Mock(spec=logging.Logger)
        self.repo.get_github_token = AsyncMock(return_value='test-token')
        session = MagicMock()
        session.__aenter__.return_value = session
        self.enterContext(patch('agnosticvrepo.aiohttp.ClientSession', return_value=session))
        self.enterContext(patch.object(AgnosticVRepo, 'cache', {self.repo.name: self.repo}))
        self.request = session.get
        self.response = self.request.return_value.__aenter__.return_value
        self.response.status = 200
        self.response.headers = {}
        self.response.json = AsyncMock(return_value={'state': 'open', 'merged': False})
        self.response.text = AsyncMock(return_value='rate limit exceeded')

    async def webhook(self, action, merged=False):
        server = WebhookServer()
        server.logger = self.logger
        server.get_webhook_secret = AsyncMock(return_value='test-secret')
        server.trigger_pr_processing = AsyncMock()
        server.trigger_pr_cleanup = AsyncMock()
        payload = {
            'action': action,
            'pull_request': {
                'number': 42,
                'state': 'closed' if action == 'closed' else 'open',
                'head': {'ref': 'topic', 'sha': 'revision'},
                'base': {'ref': 'main'},
                'merged': merged,
            },
        }
        body = json.dumps(payload).encode()
        signature = 'sha256=' + hmac.new(b'test-secret', body, hashlib.sha256).hexdigest()
        fresh_repo = make_repo()
        response = await server.handle_pull_request_event(
            [fresh_repo], payload, body, signature, 'example/catalog',
        )
        self.assertEqual(response.status, 200)
        if action == 'closed':
            server.trigger_pr_cleanup.assert_awaited_once_with(fresh_repo, 42, 'topic', merged)
        else:
            server.trigger_pr_processing.assert_awaited_once()

    async def test_webhook_dispatches_and_updates_the_polling_repo(self):
        for action, merged, state in (
            ('opened', False, 'open'),
            ('closed', False, 'closed_unmerged'),
            ('reopened', False, 'open'),
            ('synchronize', False, 'open'),
            ('closed', True, 'closed_merged'),
        ):
            with self.subTest(action=action, merged=merged):
                await self.webhook(action, merged)
                self.assertEqual(await self.repo.get_pr_state(42, self.logger), state)
        self.request.assert_not_called()

    async def test_concurrent_and_repeated_lookups_share_one_request(self):
        async def read_open_response():
            await asyncio.sleep(0)
            return {'state': 'open', 'merged': False}

        self.response.json.side_effect = read_open_response
        states = await asyncio.gather(*(self.repo.get_pr_state(42, self.logger) for _ in range(50)))
        self.assertEqual(states, ['open'] * 50)
        self.assertEqual(await self.repo.get_pr_state('42', self.logger), 'open')
        self.assertEqual(self.request.call_count, 1)

    async def test_unknown_is_not_cached(self):
        self.response.status = 502
        self.assertEqual(await self.repo.get_pr_state(42, self.logger), 'unknown')
        self.response.status = 200
        self.assertEqual(await self.repo.get_pr_state(42, self.logger), 'open')
        self.assertEqual(self.request.call_count, 2)

    async def test_reopen_webhook_wins_over_inflight_closed_response(self):
        started = asyncio.Event()
        release = asyncio.Event()

        async def read_closed_response():
            started.set()
            await release.wait()
            return {'state': 'closed', 'merged': False}

        self.response.json.side_effect = read_closed_response
        lookup = asyncio.create_task(self.repo.get_pr_state(42, self.logger))
        try:
            await asyncio.wait_for(started.wait(), timeout=5)
            await self.webhook('reopened')
        finally:
            release.set()
            state = await lookup

        self.assertEqual(state, 'open')
        self.assertEqual(await self.repo.get_pr_state(42, self.logger), 'open')
        self.request.assert_called_once()

    async def poll_cleanup(self, read_main=None, first_delete=None):
        annotation = f'{OperatorRuntime.agnosticv_api_group}/used-by-prs'
        components = [
            SimpleNamespace(name=name, annotations={annotation: '42'}, delete=AsyncMock())
            for name in ('preview-one', 'preview-two')
        ]
        components[0].delete.side_effect = first_delete

        async def list_components(**kwargs):
            for component in components:
                yield component

        self.repo.last_curative_cleanup_time = datetime.now(timezone.utc).timestamp()
        self.repo._agnosticv_get_all_component_paths_no_lock = AsyncMock(
            return_value=([], None), side_effect=read_main,
        )
        self.repo.post_pr_deletion_comment = AsyncMock()
        babylon = SimpleNamespace(list_agnosticv_components=list_components)
        with patch.object(OperatorRuntime, 'babylon', babylon, create=True):
            deleted = await self.repo.cleanup_components_from_closed_prs(self.logger)
        return deleted, components

    async def test_cleanup_rechecks_closed_pr_if_reopen_webhook_is_missing(self):
        self.response.json.return_value = {'state': 'closed', 'merged': False}
        self.assertEqual(await self.repo.get_pr_state(42, self.logger), 'closed_unmerged')
        self.response.json.return_value = {'state': 'open', 'merged': False}

        deleted, components = await self.poll_cleanup()

        self.assertEqual(deleted, [])
        for component in components:
            component.delete.assert_not_awaited()
        self.assertEqual(self.request.call_count, 2)

    async def test_cleanup_defers_when_closure_cannot_be_reverified(self):
        self.response.json.return_value = {'state': 'closed', 'merged': False}
        self.assertEqual(await self.repo.get_pr_state(42, self.logger), 'closed_unmerged')
        self.response.status = 429

        deleted, components = await self.poll_cleanup()

        self.assertEqual(deleted, [])
        for component in components:
            component.delete.assert_not_awaited()
        # The failed refresh neither authorizes cleanup nor replaces the cached observation.
        self.assertEqual(await self.repo.get_pr_state(42, self.logger), 'closed_unmerged')
        self.assertEqual(self.request.call_count, 2)

    async def test_cleanup_rechecks_closure_after_each_component(self):
        self.response.json.return_value = {'state': 'closed', 'merged': False}
        self.assertEqual(await self.repo.get_pr_state(42, self.logger), 'closed_unmerged')
        for _ in range(2):
            deleted, components = await self.poll_cleanup()
            self.assertEqual(deleted, [component.name for component in components])
            for component in components:
                component.delete.assert_awaited_once()
        self.assertEqual(self.request.call_count, 5)

    async def test_cleanup_stops_when_pr_reopens_mid_pass_without_webhook(self):
        self.response.json.return_value = {'state': 'closed', 'merged': False}

        async def reopen():
            self.response.json.return_value = {'state': 'open', 'merged': False}

        deleted, components = await self.poll_cleanup(first_delete=reopen)

        self.assertEqual(deleted, ['preview-one'])
        components[1].delete.assert_not_awaited()
        self.assertEqual(self.request.call_count, 2)

    async def test_cleanup_preserves_component_reopened_during_main_branch_check(self):
        self.response.json.return_value = {'state': 'closed', 'merged': False}

        async def read_main_and_reopen():
            await self.webhook('reopened')
            return [], None

        deleted, components = await self.poll_cleanup(read_main_and_reopen)

        self.assertEqual(deleted, [])
        for component in components:
            component.delete.assert_not_awaited()

    async def test_pr_status_429_honors_retry_after_and_skips_more_requests(self):
        self.response.status = 429
        self.response.headers = {hdrs.RETRY_AFTER: '120'}
        earliest_retry = datetime.now(timezone.utc).timestamp() + 120

        for pr in (42, 43, 44):
            self.assertEqual(await self.repo.get_pr_state(pr, self.logger), 'unknown')

        self.assertGreaterEqual(self.repo.github_api_rate_limited_until or 0, earliest_retry)
        self.request.assert_called_once()
        # One warning for entering backoff and one for the first skipped check.
        self.assertEqual(self.logger.warning.call_count, 2)

    async def test_branch_and_pr_list_requests_honor_primary_rate_limit(self):
        for endpoint, status in (('branch', 403), ('pr_list', 429)):
            with self.subTest(endpoint=endpoint):
                self.repo.github_api_rate_limited_until = None
                reset = int(datetime.now(timezone.utc).timestamp()) + 900
                self.response.status = status
                self.response.headers = {'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': str(reset)}
                if endpoint == 'branch':
                    self.repo.git_repo = SimpleNamespace(references={
                        'refs/remotes/origin/main': SimpleNamespace(target='revision'),
                    })
                    self.assertTrue(await self.repo._AgnosticVRepo__has_remote_changes(self.logger))
                else:
                    self.assertEqual(await self.repo.get_component_sources(True, self.logger), ([], set(), []))
                self.assertGreaterEqual(self.repo.github_api_rate_limited_until or 0, reset)

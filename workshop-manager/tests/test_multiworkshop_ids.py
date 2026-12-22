import asyncio
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'operator'))


class _ApiException(Exception):
    def __init__(self, status=None):
        super().__init__(status)
        self.status = status


def _install_stubs():
    """Stub the runtime dependencies so multiworkshop.py imports without a cluster or installed deps."""
    if 'kubernetes_asyncio' not in sys.modules:
        k8s = types.ModuleType('kubernetes_asyncio')
        client = types.ModuleType('kubernetes_asyncio.client')
        exceptions = types.ModuleType('kubernetes_asyncio.client.exceptions')
        exceptions.ApiException = _ApiException
        client.exceptions = exceptions
        # Other test modules stub/use client.rest.ApiException; keep it compatible.
        client.rest = types.SimpleNamespace(ApiException=_ApiException)
        k8s.client = client
        sys.modules['kubernetes_asyncio'] = k8s
        sys.modules['kubernetes_asyncio.client'] = client
        sys.modules['kubernetes_asyncio.client.exceptions'] = exceptions

    runtime = types.ModuleType('operatorruntime')

    class OperatorRuntime:
        babylon_domain = 'babylon.gpte.redhat.com'
        babylon_api_version = 'v1'
        demo_domain = 'demo.redhat.com'
        multi_workshop_id_label = 'babylon.gpte.redhat.com/multi-workshop-id'
        custom_objects_api = None

    runtime.OperatorRuntime = OperatorRuntime
    sys.modules['operatorruntime'] = runtime

    cachedkopfobject = types.ModuleType('cachedkopfobject')

    class CachedKopfObject:
        def __init__(self, annotations, labels, meta, name, namespace, spec, status, uid, **_):
            self.annotations = annotations
            self.labels = labels
            self.metadata = meta
            self.name = name
            self.namespace = namespace
            self.spec = spec
            self.status = status
            self.uid = uid

    cachedkopfobject.CachedKopfObject = CachedKopfObject
    sys.modules['cachedkopfobject'] = cachedkopfobject


_install_stubs()
import multiworkshop  # noqa: E402

WORKSHOP_ID_LABEL = 'babylon.gpte.redhat.com/workshop-id'
SPL_ID_LABEL = 'babylon.gpte.redhat.com/selfpacedlab-id'


def make_mw(assets):
    mw = multiworkshop.MultiWorkshop(
        meta={'name': 'event-1', 'namespace': 'user-ns', 'uid': 'uid-1'},
        spec={'assets': assets},
    )
    mw.merge_patch = AsyncMock()
    return mw


def install_api(resources):
    """resources: {(plural, namespace, name): labels}; anything else 404s."""
    async def get(group, version, namespace, plural, name):
        key = (plural, namespace, name)
        if key not in resources:
            raise multiworkshop.k8sApiException(status=404)
        return {'metadata': {'name': name, 'labels': resources[key]}}

    api = MagicMock()
    api.get_namespaced_custom_object = AsyncMock(side_effect=get)
    multiworkshop.OperatorRuntime.custom_objects_api = api
    return api


def patched_assets(mw):
    return mw.merge_patch.await_args.args[0]['spec']['assets']


class UpdateWorkshopIdsTest(unittest.TestCase):
    def test_fills_missing_id(self):
        install_api({('workshops', 'user-ns', 'ws-a'): {WORKSHOP_ID_LABEL: 'abc123'}})
        mw = make_mw([{'key': 'a', 'name': 'ws-a', 'namespace': 'user-ns', 'type': 'Workshop'}])
        self.assertTrue(asyncio.run(mw.update_workshop_ids()))
        self.assertEqual(patched_assets(mw)[0]['workshopId'], 'abc123')

    def test_corrects_wrong_id(self):
        install_api({
            ('workshops', 'user-ns', 'ws-a'): {WORKSHOP_ID_LABEL: 'aaaaaa'},
            ('workshops', 'user-ns', 'ws-b'): {WORKSHOP_ID_LABEL: 'bbbbbb'},
        })
        mw = make_mw([
            {'key': 'a', 'name': 'ws-a', 'namespace': 'user-ns', 'type': 'Workshop', 'workshopId': 'aaaaaa'},
            # Second asset carries the first asset's id.
            {'key': 'b', 'name': 'ws-b', 'namespace': 'user-ns', 'type': 'Workshop', 'workshopId': 'aaaaaa'},
        ])
        self.assertTrue(asyncio.run(mw.update_workshop_ids()))
        self.assertEqual([a['workshopId'] for a in patched_assets(mw)], ['aaaaaa', 'bbbbbb'])

    def test_corrects_selfpacedlab_id(self):
        install_api({('selfpacedlabs', 'user-ns', 'spl-a'): {SPL_ID_LABEL: 'newid1'}})
        mw = make_mw([
            {'key': 'a', 'name': 'spl-a', 'namespace': 'user-ns', 'type': 'SelfPacedLab', 'workshopId': 'oldid1'},
        ])
        self.assertTrue(asyncio.run(mw.update_workshop_ids()))
        self.assertEqual(patched_assets(mw)[0]['workshopId'], 'newid1')

    def test_no_patch_when_in_sync(self):
        install_api({('workshops', 'user-ns', 'ws-a'): {WORKSHOP_ID_LABEL: 'abc123'}})
        mw = make_mw([
            {'key': 'a', 'name': 'ws-a', 'namespace': 'user-ns', 'type': 'Workshop', 'workshopId': 'abc123'},
        ])
        self.assertFalse(asyncio.run(mw.update_workshop_ids()))
        mw.merge_patch.assert_not_awaited()

    def test_keeps_id_when_resource_missing_or_unlabelled(self):
        install_api({('workshops', 'user-ns', 'ws-b'): {}})
        mw = make_mw([
            {'key': 'a', 'name': 'ws-a', 'namespace': 'user-ns', 'type': 'Workshop', 'workshopId': 'keep01'},
            {'key': 'b', 'name': 'ws-b', 'namespace': 'user-ns', 'type': 'Workshop', 'workshopId': 'keep02'},
        ])
        self.assertFalse(asyncio.run(mw.update_workshop_ids()))
        mw.merge_patch.assert_not_awaited()

    def test_skips_external_assets(self):
        api = install_api({})
        mw = make_mw([{'key': 'external-1', 'name': 'Docs', 'url': 'https://example.com', 'type': 'external'}])
        self.assertFalse(asyncio.run(mw.update_workshop_ids()))
        api.get_namespaced_custom_object.assert_not_awaited()


LOCK_LABEL = 'demo.redhat.com/lock-enabled'


def install_schedule_api(resources):
    """resources: {(plural, namespace, name): {'labels': ..., 'spec': ...}}; anything else 404s."""
    async def get(group, version, namespace, plural, name):
        key = (plural, namespace, name)
        if key not in resources:
            raise multiworkshop.k8sApiException(status=404)
        r = resources[key]
        return {'metadata': {'name': name, 'labels': r.get('labels', {})}, 'spec': r.get('spec', {})}

    api = MagicMock()
    api.get_namespaced_custom_object = AsyncMock(side_effect=get)
    api.patch_namespaced_custom_object = AsyncMock()
    multiworkshop.OperatorRuntime.custom_objects_api = api
    return api


def make_scheduled_mw(assets, start='2026-12-21T17:32:40Z', end='2027-01-22T12:00:00Z'):
    return multiworkshop.MultiWorkshop(
        meta={'name': 'event-1', 'namespace': 'user-ns', 'uid': 'uid-1'},
        spec={'assets': assets, 'startDate': start, 'endDate': end},
    )


class SyncWorkshopsScheduleTest(unittest.TestCase):
    def test_syncs_locked_selfpacedlab_lifespan_only(self):
        api = install_schedule_api({
            ('selfpacedlabs', 'user-ns', 'spl-a'): {
                'labels': {LOCK_LABEL: 'true'},
                'spec': {'lifespan': {'start': '2026-12-21T17:32:40Z', 'end': '2026-12-23T01:32:40Z'}},
            },
        })
        mw = make_scheduled_mw([{'key': 'a', 'name': 'spl-a', 'namespace': 'user-ns', 'type': 'SelfPacedLab'}])
        asyncio.run(mw.sync_workshops_schedule(MagicMock()))
        api.patch_namespaced_custom_object.assert_awaited_once()
        kwargs = api.patch_namespaced_custom_object.await_args.kwargs
        self.assertEqual(kwargs['plural'], 'selfpacedlabs')
        self.assertEqual(kwargs['name'], 'spl-a')
        self.assertEqual(kwargs['body'], {'spec': {'lifespan': {'end': '2027-01-22T12:00:00Z'}}})

    def test_syncs_locked_workshop_lifespan_and_action_schedule(self):
        api = install_schedule_api({
            ('workshops', 'user-ns', 'ws-a'): {
                'labels': {LOCK_LABEL: 'true'},
                'spec': {
                    'lifespan': {'start': '2026-12-21T17:32:40Z', 'end': '2026-12-23T01:32:40Z'},
                    'actionSchedule': {'start': '2026-12-21T17:32:40Z', 'stop': '2026-12-23T01:32:40Z'},
                },
            },
        })
        mw = make_scheduled_mw([{'key': 'a', 'name': 'ws-a', 'namespace': 'user-ns', 'type': 'Workshop'}])
        asyncio.run(mw.sync_workshops_schedule(MagicMock()))
        kwargs = api.patch_namespaced_custom_object.await_args.kwargs
        self.assertEqual(kwargs['plural'], 'workshops')
        self.assertEqual(kwargs['body'], {'spec': {
            'lifespan': {'end': '2027-01-22T12:00:00Z'},
            'actionSchedule': {'stop': '2027-01-22T12:00:00Z'},
        }})

    def test_skips_unlocked_and_in_sync(self):
        api = install_schedule_api({
            ('selfpacedlabs', 'user-ns', 'spl-unlocked'): {
                'labels': {LOCK_LABEL: 'false'},
                'spec': {'lifespan': {'end': '2026-12-23T01:32:40Z'}},
            },
            ('selfpacedlabs', 'user-ns', 'spl-synced'): {
                'labels': {LOCK_LABEL: 'true'},
                'spec': {'lifespan': {'start': '2026-12-21T17:32:40Z', 'end': '2027-01-22T12:00:00Z'}},
            },
        })
        mw = make_scheduled_mw([
            {'key': 'a', 'name': 'spl-unlocked', 'namespace': 'user-ns', 'type': 'SelfPacedLab'},
            {'key': 'b', 'name': 'spl-synced', 'namespace': 'user-ns', 'type': 'SelfPacedLab'},
            {'key': 'c', 'name': 'Docs', 'type': 'external'},
        ])
        asyncio.run(mw.sync_workshops_schedule(MagicMock()))
        api.patch_namespaced_custom_object.assert_not_awaited()


if __name__ == '__main__':
    unittest.main()

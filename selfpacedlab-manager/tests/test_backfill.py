"""Tests for SelfPacedLabProvisionItem pool replenishment decisions.

Claims that fail before a deployer job launches (for example sandbox-api
placement failures) must not count toward the failure threshold, as
failures or as attempts, but must pause replenishment for a while so a
broken placement can't create claims in a tight loop.
"""

import sys
import types
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'operator'))

from backfill import (
    HALT_REASON_FAILURE_THRESHOLD,
    HALT_REASON_PRE_PROVISION_BACKOFF,
    ClaimCounts,
    check_backfill_halt,
)

NOW = datetime(2026, 12, 8, 18, 0, tzinfo=timezone.utc)


def _halt(counts, pool_size=10, threshold=60, backoff=600, now=NOW):
    return check_backfill_halt(
        counts=counts,
        pool_size=pool_size,
        fail_percentage_threshold=threshold,
        pre_provision_backoff_seconds=backoff,
        now=now,
    )


class TestCheckBackfillHalt(unittest.TestCase):
    def test_empty_pool_proceeds(self):
        self.assertIsNone(_halt(ClaimCounts()))

    def test_full_pool_is_not_halted(self):
        counts = ClaimCounts(ready_count=6, provisioning_count=4, failed_count=50)
        self.assertIsNone(_halt(counts))

    def test_zero_pool_size_is_full_and_not_halted(self):
        # poolSize 0 turns replenishment off: the pool is always full, so the
        # failure threshold is never consulted.
        counts = ClaimCounts(assigned_count=3, failed_count=50)
        self.assertIsNone(_halt(counts, pool_size=0))

    def test_provision_failures_at_threshold_halt(self):
        # 6 failed out of 10 attempted = 60%
        counts = ClaimCounts(ready_count=2, assigned_count=2, failed_count=6)
        halt = _halt(counts)
        self.assertEqual(halt.reason, HALT_REASON_FAILURE_THRESHOLD)
        self.assertIn('6 of 10', halt.message)

    def test_provision_failures_below_threshold_proceed(self):
        counts = ClaimCounts(ready_count=2, assigned_count=3, failed_count=5)
        self.assertIsNone(_halt(counts))

    def test_pre_provision_failures_are_not_attempts(self):
        counts = ClaimCounts(ready_count=2, assigned_count=2)
        for _ in range(30):
            counts.add_pre_provision_failure(NOW - timedelta(hours=3))
        self.assertEqual(counts.failed_count, 30)
        self.assertEqual(counts.total_attempted, 4)
        self.assertIsNone(_halt(counts))

    def test_mixed_failures_only_count_provision_failures(self):
        # 5 provision failures out of 10 real attempts = 50%
        counts = ClaimCounts(ready_count=3, assigned_count=2, failed_count=5)
        for _ in range(20):
            counts.add_pre_provision_failure(NOW - timedelta(hours=1))
        self.assertIsNone(_halt(counts))

    def test_recent_pre_provision_failure_backs_off(self):
        counts = ClaimCounts()
        counts.add_pre_provision_failure(NOW - timedelta(seconds=599))
        halt = _halt(counts)
        self.assertEqual(halt.reason, HALT_REASON_PRE_PROVISION_BACKOFF)
        self.assertIn('2026-12-08T18:00:01Z', halt.message)

    def test_backoff_expires(self):
        counts = ClaimCounts()
        counts.add_pre_provision_failure(NOW - timedelta(seconds=600))
        self.assertIsNone(_halt(counts))

    def test_backoff_disabled(self):
        counts = ClaimCounts()
        counts.add_pre_provision_failure(NOW)
        self.assertIsNone(_halt(counts, backoff=0))

    def test_threshold_takes_precedence_over_backoff(self):
        counts = ClaimCounts(ready_count=1, failed_count=9)
        counts.add_pre_provision_failure(NOW)
        self.assertEqual(_halt(counts).reason, HALT_REASON_FAILURE_THRESHOLD)


def _load_resourceclaim():
    """Import resourceclaim.py with its runtime dependencies stubbed out."""
    stubs = {}

    k8s = types.ModuleType('kubernetes_asyncio')
    k8s_client = types.ModuleType('kubernetes_asyncio.client')
    k8s_exceptions = types.ModuleType('kubernetes_asyncio.client.exceptions')
    k8s_exceptions.ApiException = Exception
    k8s.client = k8s_client
    k8s_client.exceptions = k8s_exceptions
    stubs.update({
        'kubernetes_asyncio': k8s,
        'kubernetes_asyncio.client': k8s_client,
        'kubernetes_asyncio.client.exceptions': k8s_exceptions,
    })

    runtime = types.ModuleType('babylon')
    runtime.Babylon = type('Babylon', (), {
        'poolboy_domain': 'poolboy.gpte.redhat.com',
        'poolboy_api_version': 'v1',
    })
    stubs['babylon'] = runtime

    k8sobject = types.ModuleType('k8sobject')

    class K8sObject:
        def __init__(self, definition):
            self.definition = definition

        @property
        def creation_datetime(self):
            return datetime.strptime(
                self.definition['metadata']['creationTimestamp'], '%Y-%m-%dT%H:%M:%SZ'
            ).replace(tzinfo=timezone.utc)

    k8sobject.K8sObject = K8sObject
    stubs['k8sobject'] = k8sobject

    for name, attr in (
        ('labuserinterface', 'LabUserInterface'),
        ('userassignment', 'UserAssignment'),
    ):
        module = types.ModuleType(name)
        setattr(module, attr, object)
        stubs[name] = module
    stubs['selfpacedlab'] = types.ModuleType('selfpacedlab')
    stubs['selfpacedlabuserassignment'] = types.ModuleType('selfpacedlabuserassignment')

    saved = {name: sys.modules.get(name) for name in [*stubs, 'resourceclaim']}
    sys.modules.update(stubs)
    sys.modules.pop('resourceclaim', None)
    try:
        import resourceclaim
        return resourceclaim.ResourceClaim
    finally:
        for name, module in saved.items():
            if module is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = module


def _claim(current_state, provision_job):
    status = {'towerJobs': {'provision': provision_job}} if provision_job is not None else {}
    return {
        'metadata': {'creationTimestamp': '2026-12-08T15:30:00Z'},
        'status': {'resources': [{
            'name': 'lab',
            'state': {
                'kind': 'AnarchySubject',
                'spec': {'vars': {'current_state': current_state}},
                'status': status,
            },
        }]},
    }


class TestResourceClaimFailureKind(unittest.TestCase):
    """Shapes taken from AnarchySubjects on a live cluster."""

    @classmethod
    def setUpClass(cls):
        cls.ResourceClaim = _load_resourceclaim()

    def test_pre_provision_error_has_no_deployer_job(self):
        claim = self.ResourceClaim(_claim('provision-error', {
            'completeTimestamp': '2026-12-08T15:31:07Z',
            'jobStatus': 'error',
        }))
        self.assertTrue(claim.is_failed)
        self.assertFalse(claim.deployer_job_launched)
        self.assertEqual(
            claim.provision_failed_datetime,
            datetime(2026, 12, 8, 15, 31, 7, tzinfo=timezone.utc),
        )

    def test_deployer_failure_has_deployer_job(self):
        claim = self.ResourceClaim(_claim('provision-failed', {
            'completeTimestamp': '2026-12-21T05:44:09Z',
            'deployerJob': 123318,
            'jobStatus': 'failed',
            'startTimestamp': '2026-12-21T05:23:13Z',
        }))
        self.assertTrue(claim.is_failed)
        self.assertTrue(claim.deployer_job_launched)

    def test_failed_datetime_falls_back_to_creation(self):
        claim = self.ResourceClaim(_claim('provision-error', None))
        self.assertFalse(claim.deployer_job_launched)
        self.assertEqual(
            claim.provision_failed_datetime,
            datetime(2026, 12, 8, 15, 30, tzinfo=timezone.utc),
        )


if __name__ == '__main__':
    unittest.main()

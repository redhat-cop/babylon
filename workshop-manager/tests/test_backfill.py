"""Tests for WorkshopProvision backfill decisions.

Claims that fail before a deployer job launches (for example sandbox-api
placement failures) must not count toward the failure threshold, but must
pause backfill for a while so a broken placement can't create claims in a
tight loop.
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


def _halt(counts, count=60, threshold=60, backoff=600, now=NOW):
    return check_backfill_halt(
        counts=counts,
        count=count,
        fail_percentage_threshold=threshold,
        pre_provision_backoff_seconds=backoff,
        now=now,
    )


class TestCheckBackfillHalt(unittest.TestCase):
    def test_no_failures_proceeds(self):
        self.assertIsNone(_halt(ClaimCounts()))

    def test_provision_failures_at_threshold_halt(self):
        halt = _halt(ClaimCounts(failed_count=36))
        self.assertEqual(halt.reason, HALT_REASON_FAILURE_THRESHOLD)
        self.assertIn('36 of 60', halt.message)

    def test_provision_failures_below_threshold_proceed(self):
        self.assertIsNone(_halt(ClaimCounts(failed_count=35)))

    def test_pre_provision_failures_do_not_count_toward_threshold(self):
        # The GPTEINFRA-19010 case: 60% of claims failed at sandbox placement.
        counts = ClaimCounts()
        for _ in range(36):
            counts.add_pre_provision_failure(NOW - timedelta(hours=3))
        self.assertEqual(counts.failed_count, 36)
        self.assertEqual(counts.provision_failed_count, 0)
        self.assertIsNone(_halt(counts))

    def test_mixed_failures_only_count_provision_failures(self):
        counts = ClaimCounts(failed_count=30)
        for _ in range(10):
            counts.add_pre_provision_failure(NOW - timedelta(hours=1))
        self.assertEqual(counts.provision_failed_count, 30)
        self.assertIsNone(_halt(counts))

    def test_recent_pre_provision_failure_backs_off(self):
        counts = ClaimCounts()
        counts.add_pre_provision_failure(NOW - timedelta(seconds=599))
        halt = _halt(counts)
        self.assertEqual(halt.reason, HALT_REASON_PRE_PROVISION_BACKOFF)
        self.assertIn('2026-12-08T18:00:01Z', halt.message)

    def test_backoff_uses_latest_failure(self):
        counts = ClaimCounts()
        counts.add_pre_provision_failure(NOW - timedelta(seconds=60))
        counts.add_pre_provision_failure(NOW - timedelta(hours=2))
        self.assertEqual(counts.last_pre_provision_failure, NOW - timedelta(seconds=60))
        self.assertEqual(_halt(counts).reason, HALT_REASON_PRE_PROVISION_BACKOFF)

    def test_backoff_expires(self):
        counts = ClaimCounts()
        counts.add_pre_provision_failure(NOW - timedelta(seconds=600))
        self.assertIsNone(_halt(counts))

    def test_backoff_disabled(self):
        counts = ClaimCounts()
        counts.add_pre_provision_failure(NOW)
        self.assertIsNone(_halt(counts, backoff=0))

    def test_threshold_takes_precedence_over_backoff(self):
        counts = ClaimCounts(failed_count=40)
        counts.add_pre_provision_failure(NOW)
        self.assertEqual(_halt(counts).reason, HALT_REASON_FAILURE_THRESHOLD)

    def test_zero_count_skips_threshold(self):
        self.assertIsNone(_halt(ClaimCounts(failed_count=5), count=0))

    def test_no_halt_when_nothing_to_backfill(self):
        # 60 active plus 40 failed: every failed claim was already replaced.
        counts = ClaimCounts(resource_claim_count=100, active_count=60, failed_count=40)
        self.assertIsNone(_halt(counts))
        counts.add_pre_provision_failure(NOW)
        counts.resource_claim_count += 1
        self.assertIsNone(_halt(counts))

    def test_as_status(self):
        halt = _halt(ClaimCounts(failed_count=60))
        self.assertEqual(set(halt.as_status()), {'reason', 'message'})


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

    runtime = types.ModuleType('operatorruntime')
    runtime.OperatorRuntime = type('OperatorRuntime', (), {
        'poolboy_domain': 'poolboy.gpte.redhat.com',
        'poolboy_api_version': 'v1',
    })
    stubs['operatorruntime'] = runtime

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
    stubs['workshop'] = types.ModuleType('workshop')
    stubs['workshopuserassignment'] = types.ModuleType('workshopuserassignment')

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

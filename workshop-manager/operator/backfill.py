"""Decide whether a WorkshopProvision may create replacement ResourceClaims.

Failed ResourceClaims fall into two kinds:

* Provision failures: a deployer job ran and failed. These say something
  about the lab, and count toward WORKSHOP_FAIL_PERCENTAGE_THRESHOLD.
* Pre-provision failures: the governor gave up before it launched a
  deployer job, for example when sandbox-api could not book a placement.
  These come from infrastructure outside the lab, so they don't count
  toward the threshold. Backfill backs off for a while after each one
  instead, so a placement that can never succeed doesn't create claims as
  fast as the operator loop runs.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Optional

HALT_REASON_FAILURE_THRESHOLD = 'FailureThreshold'
HALT_REASON_PRE_PROVISION_BACKOFF = 'PreProvisionFailureBackoff'


@dataclass
class ClaimCounts:
    resource_claim_count: int = 0
    provisioning_count: int = 0
    active_count: int = 0
    # All failed ResourceClaims, of either kind.
    failed_count: int = 0
    # Failed ResourceClaims where no deployer job was ever launched.
    pre_provision_failed_count: int = 0
    detached_count: int = 0
    last_pre_provision_failure: Optional[datetime] = None

    @property
    def provision_failed_count(self) -> int:
        """Failed ResourceClaims where a deployer job ran."""
        return self.failed_count - self.pre_provision_failed_count

    def add_pre_provision_failure(self, failed_at: Optional[datetime]) -> None:
        self.failed_count += 1
        self.pre_provision_failed_count += 1
        if failed_at is not None and (
            self.last_pre_provision_failure is None
            or failed_at > self.last_pre_provision_failure
        ):
            self.last_pre_provision_failure = failed_at


@dataclass
class BackfillHalt:
    reason: str
    message: str

    def as_status(self) -> dict:
        return {"reason": self.reason, "message": self.message}


def check_backfill_halt(
    counts: ClaimCounts,
    count: int,
    fail_percentage_threshold: int,
    pre_provision_backoff_seconds: int,
    now: datetime,
) -> Optional[BackfillHalt]:
    """Return why backfill is halted, or None if it may proceed.

    Returns None when no replacement ResourceClaims are needed, so a fully
    provisioned WorkshopProvision is never reported as halted."""
    if counts.resource_claim_count >= count + counts.failed_count:
        return None

    if count != 0:
        failed_percentage = counts.provision_failed_count / count * 100
        if fail_percentage_threshold <= failed_percentage:
            return BackfillHalt(
                reason=HALT_REASON_FAILURE_THRESHOLD,
                message=(
                    f"{counts.provision_failed_count} of {count} provisions failed "
                    f"({failed_percentage:.0f}%), at or above the "
                    f"{fail_percentage_threshold}% failure threshold. "
                    "Delete failed ResourceClaims to resume backfill."
                ),
            )

    if (
        pre_provision_backoff_seconds > 0
        and counts.last_pre_provision_failure is not None
    ):
        resume_at = counts.last_pre_provision_failure + timedelta(
            seconds=pre_provision_backoff_seconds
        )
        if now < resume_at:
            return BackfillHalt(
                reason=HALT_REASON_PRE_PROVISION_BACKOFF,
                message=(
                    "A provision failed before its deployer job started, for "
                    "example during sandbox placement. Backfill resumes at "
                    f"{resume_at.strftime('%FT%TZ')}."
                ),
            )

    return None

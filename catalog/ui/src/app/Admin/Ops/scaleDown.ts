export interface ScaleDownClaim {
  name: string;
  /** metadata.deletionTimestamp is set — claim already going away */
  deleting: boolean;
  /** status.summary.state — null when unknown; unknown is treated as in-flight */
  state: string | null;
  assigned: boolean;
}

export interface ScaleDownSelection {
  toDelete: string[];
  /** excess that could not be satisfied without touching protected claims */
  shortfall: number;
  /** live claims withheld from deletion: in-flight, or assigned in removeUsedFirst=false mode */
  protectedCount: number;
}

/** A claim mid-provision (or with no state yet) must never be scale-down deleted. */
export function isInFlight(claim: ScaleDownClaim): boolean {
  return claim.state === null || claim.state.toLowerCase() === 'provisioning';
}

/**
 * Pick which ResourceClaims a scale-down may delete, per provision.
 *
 * Scope is the caller's responsibility: pass only the claims of ONE provision and
 * only that provision's excess. This is the fix for scale-down deleting workshop
 * clusters — the previous code pooled every claim labeled for the workshop and
 * deleted a workshop-total excess, so claims belonging to provisions that were
 * never scaled down (shared clusters above all) were destroyed.
 *
 * Rules:
 * - claims already deleting are ignored;
 * - in-flight claims (state missing or provisioning) are never deleted;
 * - assigned claims are only deleted in the explicit removeUsedFirst mode,
 *   which the UI gates behind a typed danger confirmation.
 */
export function selectScaleDownDeletions(
  claims: ScaleDownClaim[],
  excess: number,
  opts: { removeUsedFirst: boolean },
): ScaleDownSelection {
  const live = claims.filter((c) => !c.deleting);
  if (excess <= 0) {
    return { toDelete: [], shortfall: 0, protectedCount: 0 };
  }

  const eligible = live.filter(
    (c) => !isInFlight(c) && (opts.removeUsedFirst || !c.assigned),
  );
  const ordered = [...eligible].sort((a, b) => {
    if (opts.removeUsedFirst) {
      return (b.assigned ? 1 : 0) - (a.assigned ? 1 : 0) || a.name.localeCompare(b.name);
    }
    return a.name.localeCompare(b.name);
  });
  const toDelete = ordered.slice(0, excess).map((c) => c.name);
  return {
    toDelete,
    shortfall: Math.max(0, excess - toDelete.length),
    protectedCount: live.length - eligible.length,
  };
}

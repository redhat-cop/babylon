import { isInFlight, selectScaleDownDeletions, type ScaleDownClaim } from './scaleDown';

const claim = (overrides: Partial<ScaleDownClaim> = {}): ScaleDownClaim => ({
  name: overrides.name ?? 'claim-a',
  deleting: false,
  state: 'Running',
  assigned: false,
  ...overrides,
});

describe('isInFlight', () => {
  it('treats a missing state as in-flight', () => {
    expect(isInFlight(claim({ state: null }))).toBe(true);
  });

  it('treats provisioning as in-flight regardless of case', () => {
    expect(isInFlight(claim({ state: 'Provisioning' }))).toBe(true);
    expect(isInFlight(claim({ state: 'provisioning' }))).toBe(true);
  });

  it('treats terminal and running states as not in-flight', () => {
    expect(isInFlight(claim({ state: 'Running' }))).toBe(false);
    expect(isInFlight(claim({ state: 'Stopped' }))).toBe(false);
    expect(isInFlight(claim({ state: 'provision-failed' }))).toBe(false);
  });
});

describe('selectScaleDownDeletions', () => {
  it('returns nothing when there is no excess', () => {
    const result = selectScaleDownDeletions([claim()], 0, { removeUsedFirst: false });
    expect(result.toDelete).toEqual([]);
    expect(result.shortfall).toBe(0);
  });

  it('deletes exactly the excess when enough eligible claims exist', () => {
    const claims = [claim({ name: 'a' }), claim({ name: 'b' }), claim({ name: 'c' })];
    const result = selectScaleDownDeletions(claims, 2, { removeUsedFirst: false });
    expect(result.toDelete).toHaveLength(2);
    expect(result.shortfall).toBe(0);
  });

  it('never deletes assigned claims in the default (unused-first) mode', () => {
    const claims = [claim({ name: 'assigned-1', assigned: true }), claim({ name: 'assigned-2', assigned: true })];
    const result = selectScaleDownDeletions(claims, 1, { removeUsedFirst: false });
    expect(result.toDelete).toEqual([]);
    expect(result.shortfall).toBe(1);
    expect(result.protectedCount).toBe(2);
  });

  it('deletes unassigned claims before reporting a shortfall from protected ones', () => {
    const claims = [
      claim({ name: 'assigned-1', assigned: true }),
      claim({ name: 'unassigned-1' }),
      claim({ name: 'unassigned-2' }),
    ];
    const result = selectScaleDownDeletions(claims, 3, { removeUsedFirst: false });
    expect(result.toDelete).toEqual(['unassigned-1', 'unassigned-2']);
    expect(result.shortfall).toBe(1);
    expect(result.protectedCount).toBe(1);
  });

  it('never deletes in-flight claims even when they are unassigned', () => {
    const claims = [claim({ name: 'provisioning', state: 'Provisioning' }), claim({ name: 'no-state', state: null })];
    const result = selectScaleDownDeletions(claims, 2, { removeUsedFirst: false });
    expect(result.toDelete).toEqual([]);
    expect(result.shortfall).toBe(2);
    expect(result.protectedCount).toBe(2);
  });

  it('ignores claims that are already deleting', () => {
    const claims = [claim({ name: 'going', deleting: true }), claim({ name: 'live' })];
    const result = selectScaleDownDeletions(claims, 1, { removeUsedFirst: false });
    expect(result.toDelete).toEqual(['live']);
  });

  it('deletes assigned claims first in the explicit removeUsedFirst mode', () => {
    const claims = [claim({ name: 'unassigned-1' }), claim({ name: 'assigned-1', assigned: true })];
    const result = selectScaleDownDeletions(claims, 1, { removeUsedFirst: true });
    expect(result.toDelete).toEqual(['assigned-1']);
  });

  it('still protects in-flight claims in the removeUsedFirst mode', () => {
    const claims = [claim({ name: 'provisioning', state: 'Provisioning', assigned: true })];
    const result = selectScaleDownDeletions(claims, 1, { removeUsedFirst: true });
    expect(result.toDelete).toEqual([]);
    expect(result.shortfall).toBe(1);
  });

  it('reports a shortfall rather than over-deleting when eligible claims run out', () => {
    const claims = [claim({ name: 'only-eligible' })];
    const result = selectScaleDownDeletions(claims, 5, { removeUsedFirst: false });
    expect(result.toDelete).toEqual(['only-eligible']);
    expect(result.shortfall).toBe(4);
  });
});

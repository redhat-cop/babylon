import React from 'react';
import { Alert, List, ListItem } from '@patternfly/react-core';
import type { BackfillHalt, BackfillHaltedStatus } from '@app/types';

export const FAILURE_THRESHOLD = 'FailureThreshold';

function entries(halts: BackfillHaltedStatus): [string, BackfillHalt][] {
  if (!halts || typeof halts !== 'object') return [];
  return Object.entries(halts).filter((e): e is [string, BackfillHalt] => !!e[1] && typeof e[1] === 'object');
}

/** True when at least one provision has stopped for good because too many provisions failed. */
export function hasFailureThresholdHalt(halts: BackfillHaltedStatus): boolean {
  return entries(halts).some(([, h]) => h.reason === FAILURE_THRESHOLD);
}

const BackfillHaltedAlert: React.FC<{
  halts: BackfillHaltedStatus;
  /** Noun used in the alert text, e.g. "workshop" or "self-paced lab". */
  kind: string;
}> = ({ halts, kind }) => {
  const all = entries(halts);
  if (all.length === 0) return null;
  const threshold = all.filter(([, h]) => h.reason === FAILURE_THRESHOLD);
  const other = all.filter(([, h]) => h.reason !== FAILURE_THRESHOLD);
  const showNames = all.length > 1;

  const details = (list: [string, BackfillHalt][]) =>
    list.length === 1 && !showNames ? (
      list[0][1].message ? <p>{list[0][1].message}</p> : null
    ) : (
      <List>
        {list.map(([name, h]) => (
          <ListItem key={name}>
            <strong>{name}</strong>
            {h.message ? `: ${h.message}` : null}
          </ListItem>
        ))}
      </List>
    );

  return (
    <>
      {threshold.length > 0 ? (
        <Alert variant="warning" isInline title="Provisioning halted: too many failed instances">
          <p>
            Failed instances are no longer being replaced for this {kind}, because too many of them failed during
            provisioning.
          </p>
          {details(threshold)}
        </Alert>
      ) : null}
      {other.length > 0 ? (
        <Alert
          variant="info"
          isInline
          title="Provisioning paused after an infrastructure failure"
          style={threshold.length > 0 ? { marginTop: 'var(--pf-t--global--spacer--sm)' } : undefined}
        >
          <p>
            An instance for this {kind} failed before provisioning started, for example while booking a sandbox.
            Replacement instances will be created again shortly. This does not count toward the failure limit.
          </p>
          {details(other)}
        </Alert>
      ) : null}
    </>
  );
};

export default BackfillHaltedAlert;

import React from 'react';
import { Spinner } from '@patternfly/react-core';
import type { ServiceActionActions, Workshop, WorkshopWithResourceClaims } from '@app/types';
import TrashIcon from '@patternfly/react-icons/dist/js/icons/trash-icon';
import { BABYLON_DOMAIN, displayName, getStageFromK8sObject } from '@app/util';
import ButtonCircleIcon from '@app/components/ButtonCircleIcon';
import TimeInterval from '@app/components/TimeInterval';
import { Link } from 'react-router-dom';
import OpenshiftConsoleLink from '@app/components/OpenshiftConsoleLink';
import AutoStopDestroy from '@app/components/AutoStopDestroy';
import {
  checkWorkshopCanStart,
  checkWorkshopCanStop,
  getWorkshopAutoStopTime,
  getWorkshopClusterResourceClaims,
  getWorkshopLifespan,
  isWorkshopLocked,
} from '@app/Workshops/workshops-utils';
import Label from '@app/components/Label';
import { hasFailureThresholdHalt } from '@app/components/BackfillHaltedAlert';
import PlayIcon from '@patternfly/react-icons/dist/js/icons/play-icon';
import StopIcon from '@patternfly/react-icons/dist/js/icons/stop-icon';
import ScheduledStatus from '@app/components/ScheduledStatus';
import WorkshopStatus from './WorkshopStatus';
import { getResourceClaimClusters } from './service-utils';

const renderWorkshopRow = ({
  workshop,
  showModal,
  isAdmin,
}: {
  workshop: WorkshopWithResourceClaims;
  showModal: ({
    modal,
    action,
    workshop,
  }: {
    modal: string;
    action?: ServiceActionActions;
    workshop?: Workshop;
  }) => void;
  isAdmin: boolean;
}) => {
  const isLocked = isWorkshopLocked(workshop);
  const actionHandlers = {
    delete: () => showModal({ modal: 'action', action: 'delete', workshop }),
    lifespan: () => showModal({ action: 'retirement', modal: 'scheduleAction', workshop }),
    runtime: null,
    start: null,
    stop: null,
  };
  const resources = workshop.resourceClaims
    ? workshop.resourceClaims.flatMap((r) => r.status?.resources || []).map((r) => r.state)
    : [];
  const clusters = getResourceClaimClusters(getWorkshopClusterResourceClaims(workshop.resourceClaims));
  if (resources.find((r) => r?.kind === 'AnarchySubject')) {
    actionHandlers['runtime'] = () => showModal({ action: 'stop', modal: 'scheduleAction', workshop });
    actionHandlers['start'] = () => showModal({ action: 'start', modal: 'action', workshop });
    actionHandlers['stop'] = () => showModal({ action: 'stop', modal: 'action', workshop });
  }
  const ownerReference = workshop.metadata?.ownerReferences?.[0];
  const owningResourceClaimName =
    ownerReference && ownerReference.kind === 'ResourceClaim' ? ownerReference.name : null;
  const { start: autoStartTime, end: autoDestroyTime } = getWorkshopLifespan(workshop, null);
  const autoStopTime = getWorkshopAutoStopTime(workshop, workshop.resourceClaims);
  const stage = getStageFromK8sObject(workshop);

  // Add columns
  const nameCell = (
    <div key="workshop-name-cell" className="services-list__name">
      <Link
        key="workshop-name"
        to={
          owningResourceClaimName
            ? `/services/${workshop.metadata.namespace}/${owningResourceClaimName}/workshop`
            : `/workshops/${workshop.metadata.namespace}/${workshop.metadata.name}`
        }
      >
        {displayName(workshop)}
      </Link>
      {workshop.isCollaborator ? (
        <Label key="workshop-name__collaborator" tooltipDescription={<div>You have been granted access to this workshop as a collaborator</div>}>
          Shared Service
        </Label>
      ) : null}
      {stage !== 'prod' ? <Label key="workshop-name__stage">{stage}</Label> : null}
      <Label key="workshop-name__ui" tooltipDescription={<div>Workshop user interface is enabled</div>}>
        Workshop UI
      </Label>
      {workshop.metadata.annotations?.[`${BABYLON_DOMAIN}/multiworkshop-source`] ? (
        <Label key="workshop-name__multi-asset" tooltipDescription={<div>This workshop is managed by a Multi Asset Workshop</div>}>
          Multi Asset Workshop
        </Label>
      ) : null}
      {hasFailureThresholdHalt(workshop.status?.backfillHalted) ? (
        <Label
          key="workshop-name__backfill-halted"
          tooltipDescription={<div>Failed instances are no longer being replaced because too many failed during provisioning</div>}
        >
          Provisioning halted
        </Label>
      ) : null}
      {isAdmin ? <OpenshiftConsoleLink key="workshop-name__console" resource={workshop} /> : null}
    </div>
  );
  const guidCell = <span key="workshop-guid">-</span>;
  const clusterCell = <span key="workshop-cluster">{clusters.join(', ') || '-'}</span>;
  const resourceClaimsLoaded = workshop.resourceClaims !== undefined;
  const activeResourceClaims = (workshop.resourceClaims || []).filter((r) => !r.metadata.deletionTimestamp);
  const orderedCount: number = workshop.status?.provisionCount?.ordered ?? 0;
  const statusCell = (
    <>
      {autoStartTime && autoStartTime > Date.now() ? (
        <ScheduledStatus startTime={autoStartTime} total={Math.max(orderedCount, 1)} />
      ) : !resourceClaimsLoaded ? (
        <Spinner size="md" />
      ) : activeResourceClaims.length > 0 || orderedCount > 0 ? (
        <WorkshopStatus resourceClaims={activeResourceClaims} expectedCount={orderedCount} />
      ) : (
        <p>...</p>
      )}
    </>
  );

  const createdAtCell = (
    <>
      <TimeInterval key="interval" toTimestamp={workshop.metadata.creationTimestamp} />
    </>
  );
  const autoStopCell = (
    <>
      <AutoStopDestroy
        type="auto-stop"
        onClick={actionHandlers.runtime}
        isDisabled={isLocked || !showModal || !checkWorkshopCanStop(workshop.resourceClaims)}
        time={autoStopTime}
        destroyTimestamp={autoDestroyTime}
        key="workshop-auto-stop"
      />
    </>
  );
  const autoDestroyCell = (
    <>
      <AutoStopDestroy
        type="auto-destroy"
        onClick={actionHandlers.lifespan}
        time={autoDestroyTime}
        isDisabled={isLocked || !showModal}
        notDefinedMessage="- Not defined -"
        key="workshop-auto-destroy"
      />
    </>
  );
  const actionsCell = (
    <React.Fragment key="workshop-actions">
      <div
        style={{
          display: 'flex',
          flexDirection: 'row',
          gap: 'var(--pf-t--global--spacer--sm)',
        }}
      >
        <ButtonCircleIcon
          isDisabled={!checkWorkshopCanStart(workshop.resourceClaims)}
          onClick={actionHandlers.start}
          description="Start"
          icon={PlayIcon}
          key="actions__start"
        />
        <ButtonCircleIcon
          isDisabled={isLocked || !checkWorkshopCanStop(workshop.resourceClaims)}
          onClick={actionHandlers.stop}
          description="Stop"
          icon={StopIcon}
          key="actions__stop"
        />
        <ButtonCircleIcon
          key="actions__delete"
          isDisabled={isLocked || workshop.isCollaborator}
          onClick={actionHandlers.delete}
          description="Delete"
          icon={TrashIcon}
        />
      </div>
    </React.Fragment>
  );

  return {
    cells: isAdmin
      ? [nameCell, guidCell, clusterCell, statusCell, createdAtCell, autoStopCell, autoDestroyCell, actionsCell]
      : [nameCell, statusCell, createdAtCell, autoStopCell, autoDestroyCell, actionsCell],
  };
};

export default renderWorkshopRow;

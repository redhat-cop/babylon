import React from 'react';
import type { ResourceClaimWithCollaborator, ServiceActionActions } from '@app/types';
import StopIcon from '@patternfly/react-icons/dist/js/icons/stop-icon';
import PlayIcon from '@patternfly/react-icons/dist/js/icons/play-icon';

import TrashIcon from '@patternfly/react-icons/dist/js/icons/trash-icon';
import CogIcon from '@patternfly/react-icons/dist/js/icons/cog-icon';
import {
  BABYLON_DOMAIN,
  checkResourceClaimCanStart,
  checkResourceClaimCanStop,
  DEMO_DOMAIN,
  displayName,
  getStageFromK8sObject,
  isResourceClaimPartOfWorkshop,
  isResourceClaimPartOfSelfPacedLab,
} from '@app/util';
import ButtonCircleIcon from '@app/components/ButtonCircleIcon';
import AutoStopDestroy from '@app/components/AutoStopDestroy';
import { getAutoStopTime, getResourceClaimClusters, isResourceClaimLocked } from './service-utils';
import ResourceClaimStatus from './ResourceClaimStatus';
import TimeInterval from '@app/components/TimeInterval';
import LabInterfaceLink from '@app/components/LabInterfaceLink';
import { Link } from 'react-router-dom';
import OpenshiftConsoleLink from '@app/components/OpenshiftConsoleLink';
import Label from '@app/components/Label';

const renderResourceClaimRow = ({
  resourceClaim,
  showModal,
  isAdmin,
  navigate,
}: {
  resourceClaim: ResourceClaimWithCollaborator;
  showModal: ({
    modal,
    action,
    resourceClaim,
  }: {
    modal: string;
    action?: ServiceActionActions;
    resourceClaim?: ResourceClaimWithCollaborator;
  }) => void;
  isAdmin: boolean;
  navigate: (n: string) => void;
}) => {
  const resourceHandle = resourceClaim.status?.resourceHandle;
  const resources = (resourceClaim.status?.resources || []).map((r) => r.state);
  const guid = resourceHandle?.name ? resourceHandle.name.replace(/^guid-/, '') : null;
  const cluster = getResourceClaimClusters([resourceClaim]).join(', ');
  const workshopName = resourceClaim.metadata?.labels?.[`${BABYLON_DOMAIN}/workshop`];
  const isPartOfWorkshop = isResourceClaimPartOfWorkshop(resourceClaim);
  const isPartOfSelfPacedLab = isResourceClaimPartOfSelfPacedLab(resourceClaim);
  const isManagedInstance = isPartOfWorkshop || isPartOfSelfPacedLab;
  const serviceAlias = resourceClaim.metadata?.annotations?.[`${DEMO_DOMAIN}/service-alias`] || '';
  // Find lab user interface information either in the resource claim or inside resources
  // associated with the provisioned service.
  const labUserInterfaceData =
    resourceClaim?.metadata?.annotations?.[`${BABYLON_DOMAIN}/labUserInterfaceData`] ||
    resourceClaim?.status?.summary?.provision_data?.lab_ui_data ||
    resourceClaim?.status?.summary?.provision_data?.labUserInterfaceData ||
    resources
      .map((r) =>
        r?.kind === 'AnarchySubject' ? r?.spec?.vars?.provision_data?.lab_ui_data : r?.data?.labUserInterfaceData,
      )
      .map((j) => (typeof j === 'string' ? JSON.parse(j) : j))
      .find((u) => u != null);
  const labUserInterfaceMethod =
    resourceClaim?.metadata?.annotations?.[`${BABYLON_DOMAIN}/labUserInterfaceMethod`] ||
    resourceClaim?.status?.summary?.provision_data?.lab_ui_method ||
    resourceClaim?.status?.summary?.provision_data?.labUserInterfaceMethod ||
    resources
      .map((r) =>
        r?.kind === 'AnarchySubject' ? r?.spec?.vars?.provision_data?.lab_ui_method : r?.data?.labUserInterfaceMethod,
      )
      .find((u) => u != null);
  const labUserInterfaceUrl =
    resourceClaim?.metadata?.annotations?.[`${BABYLON_DOMAIN}/labUserInterfaceUrl`] ||
    resourceClaim?.status?.summary?.provision_data?.labUserInterfaceUrl ||
    resourceClaim?.status?.summary?.provision_data?.lab_ui_url ||
    resourceClaim?.status?.summary?.provision_data?.bookbag_url ||
    resourceClaim?.status?.summary?.provision_data?.showroom_primary_view_url ||
    resources
      .map((r) => {
        const data = r?.kind === 'AnarchySubject' ? r.spec?.vars?.provision_data : r?.data;
        return data?.labUserInterfaceUrl || data?.lab_ui_url || data?.bookbag_url || data?.showroom_primary_view_url;
      })
      .find((u) => u != null);

  const isLocked = isResourceClaimLocked(resourceClaim);

  // Available actions depends on kind of service
  const actionHandlers = {
    delete: () => showModal({ action: 'delete', modal: 'action', resourceClaim }),
    lifespan: () => showModal({ action: 'retirement', modal: 'scheduleAction', resourceClaim }),
    runtime: null,
    start: null,
    stop: null,
    manageWorkshop: null,
  };
  // Tenant clusters only expose start/stop/auto-stop when they belong to a workshop.
  const isTenantClusterItem = !!resourceClaim.metadata.annotations?.[`${BABYLON_DOMAIN}/tenant-cluster-pool`];
  const hideRunControls = isTenantClusterItem && !workshopName;
  if (!hideRunControls && resources.find((r) => r?.kind === 'AnarchySubject')) {
    actionHandlers['runtime'] = () => showModal({ action: 'stop', modal: 'scheduleAction', resourceClaim });
    actionHandlers['start'] = () => showModal({ action: 'start', modal: 'action', resourceClaim });
    actionHandlers['stop'] = () => showModal({ action: 'stop', modal: 'action', resourceClaim });
  }
  if (isPartOfWorkshop) {
    actionHandlers['manageWorkshop'] = () => navigate(`/workshops/${resourceClaim.metadata.namespace}/${workshopName}`);
  }

  const autoStopTime = getAutoStopTime(resourceClaim);
  const stage = getStageFromK8sObject(resourceClaim);

  const guidCell = (
    // GUID
    <React.Fragment key="guid">
      {guid ? (
        isAdmin && resourceHandle ? (
          [
            <Link key="admin" to={`/admin/resourcehandles/${resourceHandle.name}`}>
              {guid}
            </Link>,
            <OpenshiftConsoleLink key="console" reference={resourceHandle} />,
          ]
        ) : (
          guid
        )
      ) : (
        <p>-</p>
      )}
    </React.Fragment>
  );

  const clusterCell = <span key="resource-claim-cluster">{cluster || '-'}</span>;

  const nameCell = (
    // Name
    <div key="resource-claim-name" className="services-list__name">
      <Link
        key="resource-claim-name__link"
        to={`/services/${resourceClaim.metadata.namespace}/${resourceClaim.metadata.name}`}
      >
        {displayName(resourceClaim)}
      </Link>
      {resourceClaim.isCollaborator ? (
        <Label key="resource-claim-name__collaborator" tooltipDescription={<div>You have been granted access to this service as a collaborator</div>}>
          Shared Service
        </Label>
      ) : null}
      {stage !== 'prod' ? <Label key="resource-claim-name__stage">{stage}</Label> : null}
      {workshopName ? (
        <Label key="workshop-name__ui" tooltipDescription={<div>Workshop user interface is enabled</div>}>
          Workshop UI
        </Label>
      ) : null}
      {isPartOfSelfPacedLab ? (
        <Label key="selfpacedlab__ui" tooltipDescription={<div>This service is part of a self-paced lab</div>}>
          Self-Paced Lab
        </Label>
      ) : null}
      {serviceAlias ? (
        <Label key="service-alias" tooltipDescription={<div>Your alias for this service</div>}>
          {serviceAlias}
        </Label>
      ) : null}
      {isAdmin ? <OpenshiftConsoleLink key="resource-claim-name__console" resource={resourceClaim} /> : null}
    </div>
  );
  const statusCell = (
    // Status
    <React.Fragment key="resource-claim-status">
      <ResourceClaimStatus resourceClaim={resourceClaim} />
    </React.Fragment>
  );
  const createdAtCell = (
    // Created At
    <React.Fragment key="resource-claim-interval">
      <TimeInterval toTimestamp={resourceClaim.metadata.creationTimestamp} />
    </React.Fragment>
  );

  const autoStopCell = (
    // Auto-stop
    <span key="resource-claim-auto-stop">
      {!hideRunControls ? (
        <AutoStopDestroy
          time={autoStopTime}
          onClick={actionHandlers.runtime}
          isDisabled={isLocked}
          className="services-list__schedule-btn"
          type="auto-stop"
          resourceClaim={resourceClaim}
        />
      ) : (
        '-'
      )}
    </span>
  );

  const autoDestroyCell = (
    // Auto-destroy
    <span key="resource-claim-auto-destroy">
      <AutoStopDestroy
        onClick={actionHandlers.lifespan}
        isDisabled={isLocked}
        time={resourceClaim.spec.lifespan?.end || resourceClaim.status?.lifespan?.end}
        className="services-list__schedule-btn"
        type="auto-destroy"
        resourceClaim={resourceClaim}
      />
    </span>
  );

  const actionsCell = (
    // Actions
    <div
      key="resource-claim-actions"
      style={{
        display: 'flex',
        flexDirection: 'row',
        gap: 'var(--pf-t--global--spacer--sm)',
      }}
    >
      {!isManagedInstance && !hideRunControls ? (
        <ButtonCircleIcon
          isDisabled={isLocked || !checkResourceClaimCanStart(resourceClaim)}
          onClick={actionHandlers.start}
          description="Start"
          icon={PlayIcon}
          key="actions__start"
        />
      ) : null}
      {!isManagedInstance && !hideRunControls ? (
        <ButtonCircleIcon
          isDisabled={isLocked || !checkResourceClaimCanStop(resourceClaim)}
          onClick={actionHandlers.stop}
          description="Stop"
          icon={StopIcon}
          key="actions__stop"
        />
      ) : null}
      {isPartOfWorkshop ? (
        <ButtonCircleIcon
          onClick={actionHandlers.manageWorkshop}
          description="Manage Workshop"
          icon={CogIcon}
          key="actions__manage-workshop"
        />
      ) : null}
      <ButtonCircleIcon key="actions__delete" onClick={actionHandlers.delete} description="Delete" icon={TrashIcon} isDisabled={isLocked || resourceClaim.isCollaborator} />
      {
        // Lab Interface
        labUserInterfaceUrl ? (
          <LabInterfaceLink
            key="actions__lab-interface"
            url={labUserInterfaceUrl}
            data={labUserInterfaceData}
            method={labUserInterfaceMethod}
            variant="circle"
          />
        ) : null
      }
    </div>
  );

  return {
    cells: isAdmin
      ? [nameCell, guidCell, clusterCell, statusCell, createdAtCell, autoStopCell, autoDestroyCell, actionsCell]
      : [nameCell, statusCell, createdAtCell, autoStopCell, autoDestroyCell, actionsCell],
  };
};

export default renderResourceClaimRow;

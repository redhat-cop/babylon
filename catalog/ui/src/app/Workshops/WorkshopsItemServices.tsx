import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ActionGroup,
  Button,
  EmptyState,
  EmptyStateBody,
  Spinner,
  NumberInput,
  FormGroup,
  Form,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '@patternfly/react-core';

import TrashIcon from '@patternfly/react-icons/dist/js/icons/trash-icon';
import ExclamationTriangleIcon from '@patternfly/react-icons/dist/js/icons/exclamation-triangle-icon';
import type { K8sObjectReference, ResourceClaim, WorkshopProvision, WorkshopUserAssignment } from '@app/types';
import { displayName, BABYLON_DOMAIN, DEMO_DOMAIN } from '@app/util';
import Label from '@app/components/Label';
import LocalTimestamp from '@app/components/LocalTimestamp';
import OpenshiftConsoleLink from '@app/components/OpenshiftConsoleLink';
import SelectableTable from '@app/components/SelectableTable';
import TimeInterval from '@app/components/TimeInterval';
import ServiceStatus from '@app/Services/ServiceStatus';
import { getResourceClaimClusters } from '@app/Services/service-utils';
import ButtonCircleIcon from '@app/components/ButtonCircleIcon';
import LabInterfaceLink from '@app/components/LabInterfaceLink';
import useSession from '@app/utils/useSession';
import type { ModalState } from './WorkshopsItem';
import { apiPaths, deleteResourceClaim, patchWorkshopProvision } from '@app/api';
import { useSWRConfig } from 'swr';
import RedoIcon from '@patternfly/react-icons/dist/js/icons/redo-icon';

import './workshops-item-services.css';

const WorkshopsItemServices: React.FC<{
  modalState: ModalState;
  workshopProvisions: WorkshopProvision[];
  resourceClaims: ResourceClaim[];
  showModal: (modalState: ModalState) => void;
  setSelectedResourceClaims: (resourceClaims: ResourceClaim[]) => void;
  userAssignments: WorkshopUserAssignment[];
  isClusterTenantWorkshop?: boolean;
}> = ({
  showModal,
  workshopProvisions,
  resourceClaims,
  setSelectedResourceClaims,
  userAssignments,
  isClusterTenantWorkshop = false,
}) => {
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const { isAdmin } = useSession().getSession();
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const { mutate } = useSWRConfig();

  const unusedResourceClaims = resourceClaims
    .filter((r) => !r.metadata.deletionTimestamp)
    .filter(
      (r) => !userAssignments.some((uA) => uA.spec.resourceClaimName === r.metadata.name && uA.spec.assignment?.email),
    );
  const [instancesToDelete, setInstancesToDelete] = useState(0);

  useEffect(() => {
    const selectedResourceClaims: ResourceClaim[] = resourceClaims.filter((resourceClaim) =>
      selectedUids.includes(resourceClaim.metadata.uid),
    );
    setSelectedResourceClaims(selectedResourceClaims);
  }, [resourceClaims, selectedUids, setSelectedResourceClaims]);

  useEffect(() => {
    // sync with initial value
    // eslint-disable-next-line @eslint-react/set-state-in-effect -- resets the instance counter whenever the modal opens/closes; keeps existing reset timing
    setInstancesToDelete(0);
  }, [isOpen]);

  const closeModal = () => {
    setIsOpen(false);
    setInstancesToDelete(0);
  };

  const confirmModal = () => {
    deleteUnusedInstances({
      count: resourceClaims.filter((r) => !r.metadata.deletionTimestamp).length - instancesToDelete,
    });
    closeModal();
  };

  const deleteUnusedInstances = useCallback(
    async ({ count }: { count: number }) => {
      setIsLoading(true);
      for (let workshopProvision of workshopProvisions) {
        await patchWorkshopProvision({
          name: workshopProvision.metadata.name,
          namespace: workshopProvision.metadata.namespace,
          patch: { spec: { count } },
        });
        mutate(
          apiPaths.WORKSHOP_PROVISIONS({
            workshopName: workshopProvision.metadata.labels[`${BABYLON_DOMAIN}/workshop`],
            namespace: workshopProvision.metadata.namespace,
            limit: 'ALL',
          }),
        );
      }
      let i = 0;
      const instancesToDelete = resourceClaims.filter((r) => !r.metadata.deletionTimestamp).length - count;
      for (let resourceClaim of unusedResourceClaims) {
        if (i < instancesToDelete) await deleteResourceClaim(resourceClaim);
        i++;
      }
      for (let workshopProvision of workshopProvisions) {
        mutate(
          apiPaths.RESOURCE_CLAIMS({
            namespace: workshopProvision.metadata.namespace,
            labelSelector: `${BABYLON_DOMAIN}/workshop=${
              workshopProvision.metadata.labels[`${BABYLON_DOMAIN}/workshop`]
            }`,
            limit: 'ALL',
          }),
        );
      }
      setIsLoading(false);
      setIsOpen(false);
    },
    [workshopProvisions, unusedResourceClaims, resourceClaims, mutate],
  );

  const activeResourceClaimsCount = resourceClaims.filter((r) => !r.metadata.deletionTimestamp).length;

  if (activeResourceClaimsCount == 0) {
    return (
      <EmptyState headingLevel="h1" icon={ExclamationTriangleIcon} titleText="No Services Found" variant="full">
        <EmptyStateBody>No services have been provisioned for this workshop.</EmptyStateBody>
      </EmptyState>
    );
  }

  const canDelete = activeResourceClaimsCount === workshopProvisions?.[0]?.spec?.count;

  return (
    <>
      <SelectableTable
        key="table"
        columns={['Name', 'GUID', 'Status', 'Assigned User(s)', 'Created', 'Actions']}
        onSelectAll={(isSelected: boolean) => {
          if (isSelected) {
            setSelectedUids(resourceClaims.map((resourceClaim) => resourceClaim.metadata.uid));
          } else {
            setSelectedUids([]);
          }
        }}
        rows={resourceClaims
          .filter((r) => !r.metadata.deletionTimestamp)
          .map((resourceClaim: ResourceClaim) => {
            const resourceHandle: K8sObjectReference = resourceClaim.status?.resourceHandle;
            const guid = resourceHandle?.name ? resourceHandle.name.replace(/^guid-/, '') : null;
            const resources = (resourceClaim.status?.resources || []).map((r) => r.state);
            const serviceAlias = resourceClaim.metadata?.annotations?.[`${DEMO_DOMAIN}/service-alias`] || '';
            // Tenants of a tenant-cluster workshop are placed on the workshop clusters, which are listed
            // in the Clusters tab, so only show the cluster for regular instances (consistent with
            // getWorkshopClusterResourceClaims).
            const cluster =
              isAdmin && !isClusterTenantWorkshop ? getResourceClaimClusters([resourceClaim]).join(', ') : null;
            const actionHandlers = {
              restart: () => showModal({ action: 'restartService', resourceClaims: [resourceClaim] }),
              delete: () => showModal({ action: 'deleteService', resourceClaims: [resourceClaim] }),
            };
            // Find lab user interface information either in the resource claim or inside resources
            // associated with the provisioned service.
            const labUserInterfaceData =
              resourceClaim?.metadata?.annotations?.[`${BABYLON_DOMAIN}/labUserInterfaceData`] ||
              resourceClaim?.status?.summary?.provision_data?.lab_ui_data ||
              resourceClaim?.status?.summary?.provision_data?.labUserInterfaceData ||
              resources
                .map((r) =>
                  r?.kind === 'AnarchySubject'
                    ? r?.spec?.vars?.provision_data?.lab_ui_data
                    : r?.data?.labUserInterfaceData,
                )
                .map((j) => (typeof j === 'string' ? JSON.parse(j) : j))
                .find((u) => u != null);
            const labUserInterfaceMethod =
              resourceClaim?.metadata?.annotations?.[`${BABYLON_DOMAIN}/labUserInterfaceMethod`] ||
              resourceClaim?.status?.summary?.provision_data?.lab_ui_method ||
              resourceClaim?.status?.summary?.provision_data?.labUserInterfaceMethod ||
              resources
                .map((r) =>
                  r?.kind === 'AnarchySubject'
                    ? r?.spec?.vars?.provision_data?.lab_ui_method
                    : r?.data?.labUserInterfaceMethod,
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
                  return (
                    data?.labUserInterfaceUrl ||
                    data?.lab_ui_url ||
                    data?.bookbag_url ||
                    data?.showroom_primary_view_url
                  );
                })
                .find((u) => u != null);
            const cells: unknown[] = [
              // Name
              <React.Fragment key="name">
                <Link
                  key="services"
                  to={`/services/${resourceClaim.metadata.namespace}/${resourceClaim.metadata.name}`}
                >
                  {displayName(resourceClaim)}
                </Link>
                {serviceAlias ? (
                  <Label key="service-alias" tooltipDescription={<div>Your alias for this service</div>}>
                    {serviceAlias}
                  </Label>
                ) : null}
                {isAdmin ? <OpenshiftConsoleLink key="console" resource={resourceClaim} /> : null}
              </React.Fragment>,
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
                {cluster ? (
                  <div className="workshops-item-services__cluster">
                    <small>{cluster}</small>
                  </div>
                ) : null}
              </React.Fragment>,

              // Status
              <ServiceStatus key="status" resourceClaim={resourceClaim} />,

              // User
              <React.Fragment key="user">
                {userAssignments.some((uA) => uA.spec.resourceClaimName === resourceClaim.metadata.name)
                  ? userAssignments
                      .filter((uA) => uA.spec.resourceClaimName === resourceClaim.metadata.name)
                      .map((uA) => (
                        <p key={`user-${uA.spec.assignment?.email || 'unassigned'}`}>{uA.spec.assignment?.email}</p>
                      ))
                  : '-'}
              </React.Fragment>,

              // Created
              <React.Fragment key="created">
                <LocalTimestamp key="timestamp" timestamp={resourceClaim.metadata.creationTimestamp} />
                <br key="break" />
                (<TimeInterval key="interval" toTimestamp={resourceClaim.metadata.creationTimestamp} />)
              </React.Fragment>,
              // Actions
              <React.Fragment key="actions">
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'row',
                    gap: 'var(--pf-t--global--spacer--sm)',
                  }}
                  className="workshops-item-services__actions"
                >
                  <ButtonCircleIcon
                    key="actions__restart"
                    onClick={actionHandlers.restart}
                    description="Redeploy Instance"
                    icon={RedoIcon}
                  />
                  {canDelete ? (
                    <ButtonCircleIcon
                      key="actions__delete"
                      onClick={actionHandlers.delete}
                      description="Delete Instance"
                      icon={TrashIcon}
                    />
                  ) : null}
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
              </React.Fragment>,
            ];

            return {
              cells: cells,
              onSelect: (isSelected: boolean) =>
                setSelectedUids((uids) => {
                  if (isSelected) {
                    if (uids.includes(resourceClaim.metadata.uid)) {
                      return uids;
                    } else {
                      return [...uids, resourceClaim.metadata.uid];
                    }
                  } else {
                    return uids.filter((uid) => uid !== resourceClaim.metadata.uid);
                  }
                }),
              selected: selectedUids.includes(resourceClaim.metadata.uid),
            };
          })}
      />
      <Modal
        className="delete-unused-modal"
        isOpen={isOpen}
        onClose={closeModal}
        variant="medium"
        aria-label="Delete unused instances"
      >
        <ModalHeader title="Delete unused instances" />
        <ModalBody>
          <Form>
            <p>Unused instances: {unusedResourceClaims.length}</p>
            <FormGroup label="Number of instances to delete" fieldId="delete-instances">
              <NumberInput
                id="delete-instances"
                max={unusedResourceClaims.length}
                min={0}
                name="delete-instances"
                value={instancesToDelete}
                onChange={(event: React.FormEvent<HTMLInputElement>) => {
                  const value = parseInt(event.currentTarget.value);
                  if (isNaN(value)) {
                    return;
                  }
                  setInstancesToDelete(value);
                }}
                onMinus={() => setInstancesToDelete(instancesToDelete - 1)}
                onPlus={() => setInstancesToDelete(instancesToDelete + 1)}
              />
            </FormGroup>
            {instancesToDelete > 0 ? (
              <p>
                This action will size down the workshop to{' '}
                {resourceClaims.filter((r) => !r.metadata.deletionTimestamp).length - instancesToDelete} instances
              </p>
            ) : null}
          </Form>
        </ModalBody>
        <ModalFooter>
          <Button
            key="confirm"
            variant="primary"
            isDisabled={isLoading || instancesToDelete === 0}
            onClick={confirmModal}
          >
            {isLoading ? <Spinner size="sm" /> : null} Confirm
          </Button>
          <Button key="cancel" variant="link" onClick={closeModal}>
            Cancel
          </Button>
        </ModalFooter>
      </Modal>
      {unusedResourceClaims.length > 0 && canDelete ? (
        <ActionGroup key="users-actions" style={{ marginTop: 'var(--pf-t--global--spacer--md)' }}>
          <Button onClick={() => setIsOpen(true)}>Delete unused instances</Button>
        </ActionGroup>
      ) : null}
    </>
  );
};

export default WorkshopsItemServices;

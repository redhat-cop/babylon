import React, { useCallback, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import useSWR, { useSWRConfig } from 'swr';
import {
  Alert,
  AlertActionCloseButton,
  Breadcrumb,
  BreadcrumbItem,
  EmptyState,
  EmptyStateBody,
  PageSection,
  Split,
  SplitItem,
  EmptyStateFooter,
} from '@patternfly/react-core';
import ExclamationTriangleIcon from '@patternfly/react-icons/dist/js/icons/exclamation-triangle-icon';
import {
  apiPaths,
  deleteResourceClaim,
  deleteSelfPacedLab,
  deleteWorkshop,
  fetcherItemsInAllPages,
  scheduleStartResourceClaim,
  scheduleStopForAllResourcesInResourceClaim,
  scheduleStopResourceClaim,
  SERVICES_KEY,
  setLifespanEndForResourceClaim,
  setProvisionRating,
  setWorkshopLifespanEnd,
  startAllResourcesInResourceClaim,
  startWorkshopServices,
  stopAllResourcesInResourceClaim,
  stopWorkshop,
} from '@app/api';
import type {
  ResourceClaim,
  ResourceClaimWithCollaborator,
  SelfPacedLab,
  SelfPacedLabWithResourceClaims,
  Service,
  ServiceAccess,
  ServiceActionActions,
  Workshop,
  WorkshopWithResourceClaims,
} from '@app/types';
import { fetcher } from '@app/api';
import KeywordSearchInput from '@app/components/KeywordSearchInput';
import {
  checkResourceClaimCanStart,
  checkResourceClaimCanStop,
  BABYLON_DOMAIN,
  keywordMatch,
  compareK8sObjectsArr,
  FETCH_BATCH_LIMIT,
  isResourceClaimPartOfWorkshop,
  isResourceClaimPartOfSelfPacedLab,
} from '@app/util';
import SelectableTable from '@app/components/SelectableTable';
import Modal, { useModal } from '@app/Modal/Modal';
import useSession from '@app/utils/useSession';
import useNow from '@app/utils/useNow';
import Footer from '@app/components/Footer';
import ProjectSelector from '@app/components/ProjectSelector';
import ServicesAction from './ServicesAction';
import ServiceActions from './ServiceActions';
import ServicesScheduleAction from './ServicesScheduleAction';
import renderResourceClaimRow from './renderResourceClaimRow';
import renderSelfPacedLabRow from './renderSelfPacedLabRow';
import renderWorkshopRow from './renderWorkshopRow';
import renderOrderRow from './renderOrderRow';
import ConfirmActionModal from '@app/CatalogItemOrders/ConfirmActionModal';
import CatalogItemName from '@app/CatalogItemOrders/CatalogItemName';
import { cancelCatalogItemOrder, orderFetcher, toOrderApiError } from '@app/CatalogItemOrders/catalog-item-order-api';
import { ACTIVE_REFRESH_MS, openOrdersForNamespace } from '@app/CatalogItemOrders/order-utils';
import type { CatalogItemOrder, CatalogItemOrderList } from '@app/CatalogItemOrders/types';
import { isWorkshopLocked } from '@app/Workshops/workshops-utils';
import { isResourceClaimLocked } from './service-utils';

import './services-list.css';

function setResourceClaims(workshop: Workshop, resourceClaims: ResourceClaim[], isCollaborator = false) {
  const workshopWithResourceClaims: WorkshopWithResourceClaims = workshop;
  workshopWithResourceClaims.resourceClaims = resourceClaims;
  workshopWithResourceClaims.isCollaborator = isCollaborator;
  return workshopWithResourceClaims;
}

async function fetchServices(namespace: string): Promise<Service[]> {
  async function fetchResourceClaims(namespace: string) {
    return (await fetcherItemsInAllPages((continueId) =>
      apiPaths.RESOURCE_CLAIMS({
        namespace,
        limit: FETCH_BATCH_LIMIT,
        continueId,
        labelSelector: `!${BABYLON_DOMAIN}/workshop,!${BABYLON_DOMAIN}/selfpacedlab`,
      }),
    )) as ResourceClaim[];
  }
  async function fetchWorkshops(namespace: string) {
    return (await fetcherItemsInAllPages((continueId) =>
      apiPaths.WORKSHOPS({ namespace, limit: FETCH_BATCH_LIMIT, continueId }),
    )) as Workshop[];
  }
  async function fetchSelfPacedLabs(namespace: string) {
    return (await fetcherItemsInAllPages((continueId) =>
      apiPaths.SELF_PACED_LABS({ namespace, limit: FETCH_BATCH_LIMIT, continueId }),
    )) as SelfPacedLab[];
  }
  async function fetchSharedServices(namespace: string) {
    const serviceAccesses = (await fetcherItemsInAllPages((continueId) =>
      apiPaths.SERVICE_ACCESSES({ namespace, limit: FETCH_BATCH_LIMIT, continueId }),
    )) as ServiceAccess[];

    const sharedServices: Service[] = [];

    for (const serviceAccess of serviceAccesses) {
      try {
        if (serviceAccess.spec.kind === 'Workshop') {
          const workshop = (await fetcher(
            apiPaths.WORKSHOP({
              namespace: serviceAccess.spec.namespace,
              workshopName: serviceAccess.spec.name,
            }),
          )) as Workshop;

          const workshopWithCollaborator: WorkshopWithResourceClaims = workshop;
          workshopWithCollaborator.isCollaborator = true;
          sharedServices.push(workshopWithCollaborator);
        } else if (serviceAccess.spec.kind === 'ResourceClaim') {
          const resourceClaim = (await fetcher(
            apiPaths.RESOURCE_CLAIM({
              namespace: serviceAccess.spec.namespace,
              resourceClaimName: serviceAccess.spec.name,
            }),
          )) as ResourceClaim;

          const resourceClaimWithCollaborator: ResourceClaimWithCollaborator = {
            ...resourceClaim,
            isCollaborator: true,
          };

          sharedServices.push(resourceClaimWithCollaborator);
        } else if (serviceAccess.spec.kind === 'SelfPacedLab') {
          const selfPacedLab = (await fetcher(
            apiPaths.SELF_PACED_LAB({
              namespace: serviceAccess.spec.namespace,
              selfPacedLabName: serviceAccess.spec.name,
            }),
          )) as SelfPacedLab;

          const selfPacedLabWithCollaborator: SelfPacedLabWithResourceClaims = {
            ...selfPacedLab,
            isCollaborator: true,
          };

          sharedServices.push(selfPacedLabWithCollaborator);
        }
      } catch (error) {
        console.warn(
          `Failed to fetch shared ${serviceAccess.spec.kind} ${serviceAccess.spec.namespace}/${serviceAccess.spec.name}:`,
          error,
        );
      }
    }

    return sharedServices;
  }

  async function resolveWorkshopToResourceClaim(workshop: Workshop): Promise<Service> {
    const rcOwnerRef = workshop.metadata?.ownerReferences?.find((ref) => ref.kind === 'ResourceClaim');
    if (!rcOwnerRef) return workshop;
    try {
      return (await fetcher(
        apiPaths.RESOURCE_CLAIM({
          namespace: workshop.metadata.namespace,
          resourceClaimName: rcOwnerRef.name,
        }),
      )) as ResourceClaim;
    } catch (error) {
      console.warn(
        `Failed to fetch parent ResourceClaim ${rcOwnerRef.name} for Workshop ${workshop.metadata.namespace}/${workshop.metadata.name}:`,
        error,
      );
      return workshop;
    }
  }

  const resourceClaims: ResourceClaim[] = [];
  const workshops: Workshop[] = [];
  const selfPacedLabs: SelfPacedLab[] = [];
  const sharedServices: Service[] = [];
  await Promise.all([
    fetchResourceClaims(namespace).then((r) => resourceClaims.push(...r)),
    fetchWorkshops(namespace).then((w) => workshops.push(...w)),
    fetchSelfPacedLabs(namespace).then((s) => selfPacedLabs.push(...s)),
    fetchSharedServices(namespace).then((s) => sharedServices.push(...s)),
  ]);

  const resolvedWorkshops = await Promise.all(workshops.map(resolveWorkshopToResourceClaim));

  const seen = new Set<string>();
  const services: Service[] = [];
  for (const service of [...resourceClaims, ...resolvedWorkshops, ...selfPacedLabs, ...sharedServices]) {
    const uid = service.metadata.uid;
    if (!seen.has(uid)) {
      seen.add(uid);
      services.push(service);
    }
  }
  return services;
}

async function fetchWorkshopResourceClaims(workshopNamespaces: string[]): Promise<Record<string, ResourceClaim[]>> {
  const result: Record<string, ResourceClaim[]> = {};
  const promises = workshopNamespaces.map(async (namespace) => {
    const rcs = (await fetcherItemsInAllPages((continueId) =>
      apiPaths.RESOURCE_CLAIMS({
        namespace,
        limit: FETCH_BATCH_LIMIT,
        continueId,
        labelSelector: `${BABYLON_DOMAIN}/workshop`,
      }),
    )) as ResourceClaim[];
    for (const rc of rcs) {
      const wsName = rc.metadata.labels?.[`${BABYLON_DOMAIN}/workshop`];
      if (wsName) {
        const key = `${namespace}/${wsName}`;
        if (!result[key]) result[key] = [];
        result[key].push(rc);
      }
    }
  });
  await Promise.all(promises);
  return result;
}

async function fetchSelfPacedLabResourceClaims(namespaces: string[]): Promise<Record<string, ResourceClaim[]>> {
  const result: Record<string, ResourceClaim[]> = {};
  const promises = namespaces.map(async (namespace) => {
    const rcs = (await fetcherItemsInAllPages((continueId) =>
      apiPaths.RESOURCE_CLAIMS({
        namespace,
        limit: FETCH_BATCH_LIMIT,
        continueId,
        labelSelector: `${BABYLON_DOMAIN}/selfpacedlab`,
      }),
    )) as ResourceClaim[];
    for (const rc of rcs) {
      const splName = rc.metadata.labels?.[`${BABYLON_DOMAIN}/selfpacedlab`];
      if (splName) {
        const key = `${namespace}/${splName}`;
        if (!result[key]) result[key] = [];
        result[key].push(rc);
      }
    }
  });
  await Promise.all(promises);
  return result;
}

const ServicesList: React.FC<{
  serviceNamespaceName: string;
}> = ({ serviceNamespaceName }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { isAdmin, authUser, serviceNamespaces: sessionServiceNamespaces } = useSession().getSession();
  useNow(); // row renderers compare scheduled times against the current time
  const { mutate: globalMutate, cache } = useSWRConfig();
  const [searchParams, setSearchParams] = useSearchParams();
  const hasSearch = searchParams.has('search');
  const searchValue = searchParams.get('search');
  const keywordFilter = useMemo(
    () =>
      hasSearch
        ? searchValue
            .trim()
            .split(/ +/)
            .filter((w) => w != '')
        : null,
    [hasSearch, searchValue],
  );
  const [modalState, setModalState] = useState<{
    action: ServiceActionActions;
    resourceClaim?: ResourceClaim;
    workshop?: WorkshopWithResourceClaims;
    selfPacedLab?: SelfPacedLab;
    rating?: { rate: number; useful: 'yes' | 'no' | 'not applicable'; comment: string };
    submitDisabled: boolean;
  }>({ action: null, submitDisabled: false });
  const [modalAction, openModalAction] = useModal();
  const [modalScheduleAction, openModalScheduleAction] = useModal();
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const { data: _services, mutate } = useSWR<Service[]>(
    SERVICES_KEY({ namespace: serviceNamespaceName }),
    () => fetchServices(serviceNamespaceName),
    {
      refreshInterval: 8000,
      revalidateOnMount: true,
      compare: (currentData, newData) => compareK8sObjectsArr(currentData, newData),
    },
  );

  // Catalog item orders still in progress (for example waiting for approval)
  // are listed with the services. Administrators see every order in the
  // namespace; other users see their own.
  const ordersPath = isAdmin
    ? `${apiPaths.CATALOG_ITEM_ORDERS()}?namespace=${encodeURIComponent(serviceNamespaceName)}`
    : apiPaths.CATALOG_ITEM_ORDERS();
  const { data: ordersData, mutate: mutateOrders } = useSWR<CatalogItemOrderList>(
    serviceNamespaceName && authUser ? [ordersPath, authUser] : null,
    ([path]: [string, string]) => orderFetcher<CatalogItemOrderList>(path),
    { suspense: false, refreshInterval: ACTIVE_REFRESH_MS, shouldRetryOnError: false },
  );
  const [orderToCancel, setOrderToCancel] = useState<CatalogItemOrder | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);

  const workshopNamespaces = useMemo(() => {
    if (!_services) return [];
    return [...new Set(_services.filter((s) => s.kind === 'Workshop').map((s) => s.metadata.namespace))].sort();
  }, [_services]);

  const { data: workshopRCsMap } = useSWR<Record<string, ResourceClaim[]>>(
    workshopNamespaces.length > 0 ? `workshop-rcs/${workshopNamespaces.join(',')}` : null,
    () => fetchWorkshopResourceClaims(workshopNamespaces),
    {
      suspense: false,
      refreshInterval: 8000,
      revalidateOnMount: true,
      compare: (currentData, newData) => {
        if (!currentData || !newData) return currentData === newData;
        const allCurrentRCs = Object.values(currentData).flat();
        const allNewRCs = Object.values(newData).flat();
        return compareK8sObjectsArr(allCurrentRCs, allNewRCs);
      },
    },
  );

  const selfPacedLabNamespaces = useMemo(() => {
    if (!_services) return [];
    return [...new Set(_services.filter((s) => s.kind === 'SelfPacedLab').map((s) => s.metadata.namespace))].sort();
  }, [_services]);

  const { data: selfPacedLabRCsMap } = useSWR<Record<string, ResourceClaim[]>>(
    selfPacedLabNamespaces.length > 0 ? `selfpacedlab-rcs/${selfPacedLabNamespaces.join(',')}` : null,
    () => fetchSelfPacedLabResourceClaims(selfPacedLabNamespaces),
    {
      suspense: false,
      refreshInterval: 8000,
      revalidateOnMount: true,
      compare: (currentData, newData) => {
        if (!currentData || !newData) return currentData === newData;
        const allCurrentRCs = Object.values(currentData).flat();
        const allNewRCs = Object.values(newData).flat();
        return compareK8sObjectsArr(allCurrentRCs, allNewRCs);
      },
    },
  );

  const filterFn = useCallback(
    (service: Service) => {
      if (service.kind === 'ResourceClaim') {
        if (service.metadata.deletionTimestamp) {
          return false;
        }
        const resourceClaim = service as ResourceClaim;
        if (isResourceClaimPartOfWorkshop(resourceClaim) || isResourceClaimPartOfSelfPacedLab(resourceClaim)) {
          return false;
        }
        if (!isAdmin && resourceClaim.spec.provider?.name === 'babylon-service-request-configmap') {
          return false;
        }
        if (!keywordFilter) {
          return true;
        }
        for (const keyword of keywordFilter) {
          if (!keywordMatch(resourceClaim, keyword)) {
            return false;
          }
        }
        return true;
      }
      if (service.kind === 'Workshop') {
        const workshop = service as Workshop;
        if (workshop.metadata.deletionTimestamp) {
          return false;
        }
        if (keywordFilter) {
          for (const keyword of keywordFilter) {
            if (!keywordMatch(workshop, keyword)) {
              return false;
            }
          }
        }
        return true;
      }
      if (service.kind === 'SelfPacedLab') {
        const selfPacedLab = service as SelfPacedLab;
        if (selfPacedLab.metadata.deletionTimestamp) {
          return false;
        }
        if (keywordFilter) {
          for (const keyword of keywordFilter) {
            if (!keywordMatch(selfPacedLab, keyword)) {
              return false;
            }
          }
        }
        return true;
      }
      return false;
    },
    [keywordFilter, isAdmin],
  );

  const services = useMemo(() => {
    const enriched = (_services ?? []).map((service) => {
      if (service.kind === 'Workshop') {
        const ws = service as WorkshopWithResourceClaims;
        const key = `${ws.metadata.namespace}/${ws.metadata.name}`;
        const rcs = workshopRCsMap?.[key];
        if (rcs !== undefined) {
          return { ...ws, resourceClaims: rcs } as WorkshopWithResourceClaims;
        }
        return ws;
      }
      if (service.kind === 'SelfPacedLab') {
        const spl = service as SelfPacedLabWithResourceClaims;
        const key = `${spl.metadata.namespace}/${spl.metadata.name}`;
        const rcs = selfPacedLabRCsMap?.[key];
        if (rcs !== undefined) {
          return { ...spl, resourceClaims: rcs } as SelfPacedLabWithResourceClaims;
        }
        return spl;
      }
      return service;
    });
    return enriched
      .filter(filterFn)
      .sort(
        (a, b) => new Date(b.metadata.creationTimestamp).valueOf() - new Date(a.metadata.creationTimestamp).valueOf(),
      );
  }, [filterFn, _services, workshopRCsMap, selfPacedLabRCsMap]);

  const revalidate = useCallback(
    ({ updatedItems, action }: { updatedItems: Service[]; action: 'update' | 'delete' }) => {
      const servicesCpy = JSON.parse(JSON.stringify(services));
      for (const updatedItem of updatedItems) {
        const foundIndex = services.findIndex((r) => r.metadata.uid === updatedItem.metadata.uid);
        if (foundIndex > -1) {
          if (action === 'update') {
            servicesCpy[foundIndex] = updatedItem;
          } else if (action === 'delete') {
            servicesCpy.splice(foundIndex, 1);
          }
          mutate(servicesCpy);
        }
      }
    },
    [mutate, services],
  );

  const onModalScheduleAction = useCallback(
    async (date: Date): Promise<void> => {
      let updatedItems: Service[] = [];
      if (modalState.resourceClaim) {
        updatedItems.push(
          modalState.action === 'retirement'
            ? await setLifespanEndForResourceClaim(modalState.resourceClaim, date)
            : modalState.resourceClaim.status?.summary
              ? await scheduleStopResourceClaim(modalState.resourceClaim, date)
              : await scheduleStopForAllResourcesInResourceClaim(modalState.resourceClaim, date),
        );
      } else if (modalState.workshop) {
        updatedItems.push(
          setResourceClaims(
            modalState.action === 'retirement'
              ? await setWorkshopLifespanEnd(modalState.workshop, date)
              : await stopWorkshop(modalState.workshop, date),
            modalState.workshop.resourceClaims,
          ),
        );
      }
      revalidate({ updatedItems, action: 'update' });
    },
    [modalState.action, modalState.resourceClaim, modalState.workshop, revalidate],
  );

  const performModalActionForResourceClaim = useCallback(
    async (resourceClaim: ResourceClaim): Promise<ResourceClaim> => {
      if (modalState.action === 'delete') {
        cache.delete(
          apiPaths.RESOURCE_CLAIM({
            namespace: resourceClaim.metadata.namespace,
            resourceClaimName: resourceClaim.metadata.name,
          }),
        );
        try {
          return await deleteResourceClaim(resourceClaim);
        } catch (error: unknown) {
          if ((error as { status?: number })?.status === 404) {
            return resourceClaim;
          }
          throw error;
        }
      } else {
        const isPartOfWorkshop = isResourceClaimPartOfWorkshop(resourceClaim);
        if (isPartOfWorkshop) return resourceClaim; // If has a workshopProvision -> Do nothing.
        if (modalState.action === 'start' && checkResourceClaimCanStart(resourceClaim)) {
          return modalState.resourceClaim.status?.summary
            ? await scheduleStartResourceClaim(modalState.resourceClaim)
            : await startAllResourcesInResourceClaim(resourceClaim);
        } else if (modalState.action === 'stop' && checkResourceClaimCanStop(resourceClaim)) {
          return modalState.resourceClaim.status?.summary
            ? await scheduleStopResourceClaim(resourceClaim)
            : await stopAllResourcesInResourceClaim(resourceClaim);
        }
      }

      console.warn(`Unkown action ${modalState.action}`);
      return resourceClaim;
    },
    [cache, modalState.action, modalState.resourceClaim],
  );

  const performModalActionForWorkshop = useCallback(
    async (workshop: WorkshopWithResourceClaims): Promise<WorkshopWithResourceClaims> => {
      if (modalState.action === 'delete') {
        try {
          return await deleteWorkshop(workshop);
        } catch (error: unknown) {
          if ((error as { status?: number })?.status === 404) {
            return workshop;
          }
          throw error;
        }
      } else {
        if (Array.isArray(workshop.resourceClaims)) {
          if (modalState.action === 'start') {
            return await startWorkshopServices(workshop, workshop.resourceClaims);
          } else if (modalState.action === 'stop') {
            return await stopWorkshop(workshop);
          }
        }
        return Promise.resolve(null);
      }
    },
    [modalState.action],
  );

  const performModalActionForSelfPacedLab = useCallback(
    async (selfPacedLab: SelfPacedLab): Promise<SelfPacedLab> => {
      if (modalState.action === 'delete') {
        try {
          return await deleteSelfPacedLab(selfPacedLab);
        } catch (error: unknown) {
          if ((error as { status?: number })?.status === 404) {
            return selfPacedLab;
          }
          throw error;
        }
      }
      return selfPacedLab;
    },
    [modalState.action],
  );

  const openOrders = useMemo(() => {
    const orders = openOrdersForNamespace(ordersData?.items || [], serviceNamespaceName);
    if (!keywordFilter) return orders;
    return orders.filter((order) =>
      keywordFilter.every((keyword: string) =>
        `${order.catalogItem.name} ${order.name}`.toLowerCase().includes(keyword.toLowerCase()),
      ),
    );
  }, [ordersData, serviceNamespaceName, keywordFilter]);

  const cancelOrder = useCallback(async (): Promise<void> => {
    if (!orderToCancel) return;
    try {
      await cancelCatalogItemOrder(orderToCancel);
      setOrderError(null);
    } catch (error) {
      setOrderError((await toOrderApiError(error)).message);
    } finally {
      setOrderToCancel(null);
      await mutateOrders();
    }
  }, [orderToCancel, mutateOrders]);

  const onModalAction = useCallback(async (): Promise<void> => {
    const serviceUpdates: Service[] = [];
    if (modalState.resourceClaim) {
      serviceUpdates.push(await performModalActionForResourceClaim(modalState.resourceClaim));
    } else if (modalState.workshop) {
      serviceUpdates.push(
        setResourceClaims(await performModalActionForWorkshop(modalState.workshop), modalState.workshop.resourceClaims),
      );
    } else if (modalState.selfPacedLab) {
      serviceUpdates.push(await performModalActionForSelfPacedLab(modalState.selfPacedLab));
    } else if (selectedUids.length > 0) {
      for (const service of services) {
        if (selectedUids.includes(service.metadata.uid)) {
          if (service.kind === 'ResourceClaim') {
            serviceUpdates.push(await performModalActionForResourceClaim(service as ResourceClaim));
          }
          if (service.kind === 'Workshop') {
            const _workshop = service as WorkshopWithResourceClaims;
            serviceUpdates.push(
              setResourceClaims(await performModalActionForWorkshop(_workshop), _workshop.resourceClaims),
            );
          }
          if (service.kind === 'SelfPacedLab') {
            serviceUpdates.push(await performModalActionForSelfPacedLab(service as SelfPacedLab));
          }
        }
      }
    }
    if (modalState.action === 'rate' || modalState.action === 'delete') {
      if (
        modalState.resourceClaim &&
        modalState.rating &&
        (modalState.rating.rate !== null || modalState.rating.comment?.trim())
      ) {
        await setProvisionRating(
          modalState.resourceClaim.metadata.uid,
          modalState.rating.rate,
          modalState.rating.comment,
          modalState.rating.useful,
        );
        globalMutate(apiPaths.USER_RATING({ requestUid: modalState.resourceClaim.metadata.uid }));
      }
      if (modalState.action === 'delete') {
        revalidate({ updatedItems: serviceUpdates, action: 'delete' });
      }
    } else {
      revalidate({ updatedItems: serviceUpdates, action: 'update' });
    }
  }, [
    modalState.resourceClaim,
    modalState.workshop,
    modalState.selfPacedLab,
    modalState.action,
    modalState.rating,
    selectedUids,
    performModalActionForResourceClaim,
    performModalActionForWorkshop,
    performModalActionForSelfPacedLab,
    services,
    globalMutate,
    revalidate,
  ]);

  const showModal = useCallback(
    ({
      modal,
      action,
      resourceClaim,
      workshop,
      selfPacedLab,
    }: {
      modal: string;
      action?: ServiceActionActions;
      resourceClaim?: ResourceClaim;
      workshop?: Workshop;
      selfPacedLab?: SelfPacedLab;
    }) => {
      if (modal === 'action') {
        setModalState({ ...modalState, action, resourceClaim, workshop, selfPacedLab });
        openModalAction();
      }
      if (modal === 'scheduleAction') {
        setModalState({ ...modalState, action, resourceClaim, workshop, selfPacedLab });
        openModalScheduleAction();
      }
    },
    [modalState, openModalAction, openModalScheduleAction],
  );

  if (sessionServiceNamespaces.length === 0) {
    return (
      <>
        <PageSection hasBodyWrapper={false}>
          <EmptyState headingLevel="h1" icon={ExclamationTriangleIcon} titleText="No Service Access" variant="full">
            <EmptyStateBody>Your account has no access to services.</EmptyStateBody>
          </EmptyState>
        </PageSection>
        <Footer />
      </>
    );
  }

  if (!serviceNamespaceName) {
    if (sessionServiceNamespaces.length >= 1) {
      return <Navigate to={`/services/${sessionServiceNamespaces[0].name}`} />;
    }
  }

  // Check if any selected service is a collaborator service (can't delete those)
  const selectedHasCollaborator =
    selectedUids.length > 0 &&
    services.some(
      (service) => selectedUids.includes(service.metadata.uid) && 'isCollaborator' in service && service.isCollaborator,
    );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', overflow: 'auto', flexGrow: 1 }}>
      <Modal ref={modalAction} onConfirm={onModalAction} passModifiers={true} isDisabled={modalState.submitDisabled}>
        <ServicesAction actionState={modalState} setActionState={setModalState} />
      </Modal>
      <Modal ref={modalScheduleAction} onConfirm={onModalScheduleAction} passModifiers={true}>
        <ServicesScheduleAction
          action={modalState.action === 'retirement' ? 'retirement' : 'stop'}
          resourceClaim={modalState.resourceClaim}
          workshop={modalState.workshop}
        />
      </Modal>
      {isAdmin || sessionServiceNamespaces.length > 1 ? (
        <PageSection hasBodyWrapper={false} key="topbar" className="services-list__topbar">
          <ProjectSelector
            currentNamespaceName={serviceNamespaceName}
            onSelect={(namespace) => {
              if (namespace) {
                navigate(`/services/${namespace.name}${location.search}`);
              }
            }}
          />
        </PageSection>
      ) : null}
      <PageSection hasBodyWrapper={false} key="head" className="services-list__head">
        <Split hasGutter>
          <SplitItem isFilled>
            <Breadcrumb>
              <BreadcrumbItem>My Services</BreadcrumbItem>
            </Breadcrumb>
          </SplitItem>
          <SplitItem>
            <KeywordSearchInput
              initialValue={keywordFilter}
              placeholder="Search..."
              onSearch={(value) => {
                if (value && Array.isArray(value)) {
                  searchParams.set('search', value.join(' '));
                } else if (searchParams.has('search')) {
                  searchParams.delete('search');
                }
                setSearchParams(searchParams);
              }}
            />
          </SplitItem>
          <SplitItem>
            <ServiceActions
              isDisabled={selectedUids.length === 0}
              position="right"
              serviceName="Selected"
              canManageCollaborators={!selectedHasCollaborator}
              actionHandlers={{
                delete: () => showModal({ modal: 'action', action: 'delete' }),
                start: () => showModal({ modal: 'action', action: 'start' }),
                stop: () => showModal({ modal: 'action', action: 'stop' }),
              }}
            />
          </SplitItem>
        </Split>
      </PageSection>
      <ConfirmActionModal
        isOpen={orderToCancel !== null}
        title="Delete order?"
        confirmLabel="Delete"
        confirmVariant="danger"
        onConfirm={cancelOrder}
        onClose={() => setOrderToCancel(null)}
      >
        {orderToCancel ? (
          <p>
            The order for{' '}
            <strong>
              <CatalogItemName namespace={orderToCancel.catalogItem.namespace} name={orderToCancel.catalogItem.name} />
            </strong>{' '}
            will be cancelled. Nothing has been provisioned for it, and it cannot be undone.
          </p>
        ) : null}
      </ConfirmActionModal>
      {orderError ? (
        <PageSection hasBodyWrapper={false} key="order-error">
          <Alert
            variant="danger"
            isInline
            title="The order could not be deleted"
            actionClose={<AlertActionCloseButton onClose={() => setOrderError(null)} />}
          >
            {orderError}
          </Alert>
        </PageSection>
      ) : null}
      {services.length === 0 && openOrders.length === 0 ? (
        <PageSection hasBodyWrapper={false} key="body-empty">
          <EmptyState headingLevel="h1" icon={ExclamationTriangleIcon} titleText="No Services found" variant="full">
            <EmptyStateFooter>
              {keywordFilter ? (
                <EmptyStateBody>No services matched search.</EmptyStateBody>
              ) : (
                <EmptyStateBody>
                  Request services using the <Link to="/catalog">catalog</Link>.
                </EmptyStateBody>
              )}
            </EmptyStateFooter>
          </EmptyState>
        </PageSection>
      ) : (
        <PageSection hasBodyWrapper={false} key="body" className="services-list">
          <SelectableTable
            columns={
              isAdmin
                ? ['Name', 'GUID', 'Cluster', 'Status', 'Created At', 'Auto-stop', 'Auto-destroy', 'Actions']
                : ['Name', 'Status', 'Created At', 'Auto-stop', 'Auto-destroy', 'Actions']
            }
            onSelectAll={(isSelected) => {
              if (isSelected) {
                setSelectedUids(
                  services
                    .filter((s) => {
                      if (s.kind === 'Workshop' && isWorkshopLocked(s as Workshop)) return false;
                      if (s.kind === 'ResourceClaim' && isResourceClaimLocked(s as ResourceClaim)) return false;
                      return true;
                    })
                    .map((s) => s.metadata.uid),
                );
              } else {
                setSelectedUids([]);
              }
            }}
            rows={[
              // Orders first: they are the newest requests and have no service yet.
              ...openOrders.map((order) => ({
                ...renderOrderRow({ order, isAdmin, onCancel: setOrderToCancel }),
                onSelect: () => null,
                selected: false,
                disableSelection: true,
              })),
              ...services.map((service: Service) => {
              const isLocked =
                (service.kind === 'Workshop' && isWorkshopLocked(service as Workshop)) ||
                (service.kind === 'ResourceClaim' && isResourceClaimLocked(service as ResourceClaim));
              const selectObj = {
                onSelect: (isSelected: boolean) =>
                  setSelectedUids((uids: string[]) => {
                    if (isSelected) {
                      if (uids.includes(service.metadata.uid)) {
                        return uids;
                      } else {
                        return [...uids, service.metadata.uid];
                      }
                    } else {
                      return uids.filter((uid) => uid !== service.metadata.uid);
                    }
                  }),
                selected: selectedUids.includes(service.metadata.uid),
                disableSelection: isLocked,
              };
              if (service.kind === 'ResourceClaim') {
                return Object.assign(
                  selectObj,
                  renderResourceClaimRow({
                    resourceClaim: service as ResourceClaim,
                    showModal,
                    isAdmin,
                    navigate,
                  }),
                );
              }
              if (service.kind === 'Workshop') {
                return Object.assign(
                  selectObj,
                  renderWorkshopRow({ workshop: service as Workshop, showModal, isAdmin }),
                );
              }
              if (service.kind === 'SelfPacedLab') {
                return Object.assign(
                  selectObj,
                  renderSelfPacedLabRow({
                    selfPacedLab: service as SelfPacedLabWithResourceClaims,
                    showModal,
                    isAdmin,
                  }),
                );
              }
              return null;
            }),
            ]}
          />
        </PageSection>
      )}
      <Footer />
    </div>
  );
};

export default ServicesList;

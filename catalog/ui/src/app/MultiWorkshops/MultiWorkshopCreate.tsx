import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import useSWR from 'swr';
import useSWRImmutable from 'swr/immutable';
import useSession from '@app/utils/useSession';
import useServiceQuota from '@app/utils/useServiceQuota';
import useHelpLink from '@app/utils/useHelpLink';
import useIsInternalUser, { RHDP_SLACK_URL } from '@app/utils/useIsInternalUser';
import {
  PageSection,
  Title,
  Button,
  Form,
  FormGroup,
  TextInput,
  NumberInput,
  TextArea,
  Split,
  SplitItem,
  Card,
  CardBody,
  ActionGroup,
  Breadcrumb,
  BreadcrumbItem,
  Alert,
  DescriptionList,
  DescriptionListGroup,
  DescriptionListTerm,
  DescriptionListDescription,
  Tooltip,
  Switch,
} from '@patternfly/react-core';
import PlusIcon from '@patternfly/react-icons/dist/js/icons/plus-icon';
import TimesIcon from '@patternfly/react-icons/dist/js/icons/times-icon';
import InfoAltIcon from '@patternfly/react-icons/dist/js/icons/info-alt-icon';
import OutlinedQuestionCircleIcon from '@patternfly/react-icons/dist/js/icons/outlined-question-circle-icon';
import BetaBadge from '@app/components/BetaBadge';
import CatalogItemIcon from '@app/Catalog/CatalogItemIcon';
import {
  createMultiWorkshop,
  dateToApiString,
  fetcher,
  apiPaths,
  silentFetcher,
  patchWhiteGloveRequest,
} from '@app/api';
import type { CatalogItem, ServiceNamespace, Nullable, SalesforceItem, WhiteGloveRequest } from '@app/types';
import {
  displayName,
  getStageFromK8sObject,
  getPurposeOptsFromCatalogItem,
  DEMO_DOMAIN,
  READY_BY_LEAD_TIME_MS,
} from '@app/util';
import { formatCurrency, formatTime, CUSTOM_LABELS, getSLA, SLAs } from '@app/Catalog/catalog-utils';
import CatalogItemSelectorModal from '@app/components/CatalogItemSelectorModal';
import SalesforceItemsField from '@app/components/SalesforceItemsField';
import ActivityPurposeSelector from '@app/components/ActivityPurposeSelector';
import ProjectSelector from '@app/components/ProjectSelector';
import { DateTimePickerModalDialog, DateTimePickerButton } from '@app/components/DateTimePickerModal';
import { getBrowserTimezone } from '@app/components/timezones';
import useSystemStatus from '@app/utils/useSystemStatus';
import UserDisabledModal from '@app/components/UserDisabledModal';

import { getAssetProvisioning } from './provisioning';

import './multiworkshop-create.css';

export async function fetcherItemsInAllPages(pathFn: (continueId: string) => string, opts?: Record<string, unknown>) {
  const items = [];
  let continueId: Nullable<string> = null;
  while (continueId || continueId === null) {
    const res: { metadata: { continue: string }; items: unknown[] } = await fetcher(pathFn(continueId), opts);
    continueId = res.metadata.continue || '';
    items.push(...res.items);
  }
  return items;
}

const MultiWorkshopCreate: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const wgrParam = searchParams.get('wgr');
  const [wgrNamespace, wgrName] = wgrParam ? wgrParam.split('/') : [null, null];
  const { userNamespace, isAdmin, serviceNamespaces, catalogNamespaces } = useSession().getSession();
  const helpLink = useHelpLink();
  const isInternalUser = useIsInternalUser();
  const { isWorkshopOrderingBlocked, workshopOrderingBlockedMessage } = useSystemStatus();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCatalogSelectorOpen, setIsCatalogSelectorOpen] = useState(false);
  const [isUserDisabledModalOpen, setIsUserDisabledModalOpen] = useState(false);
  const [currentAssetIndex, setCurrentAssetIndex] = useState<number | null>(null);
  const [selectedNamespace, setSelectedNamespace] = useState<ServiceNamespace>(userNamespace);
  const [useDirectProvisioningDate, setUseDirectProvisioningDate] = useState(false);
  const [timezone] = useState(getBrowserTimezone);
  const [isStartDateModalOpen, setIsStartDateModalOpen] = useState(false);
  const [isReadyByDateModalOpen, setIsReadyByDateModalOpen] = useState(false);
  const [isEndDateModalOpen, setIsEndDateModalOpen] = useState(false);
  const [createFormData, setCreateFormData] = useState(() => {
    const now = new Date();
    const defaultProvisioningDate = now;
    const endDateTime = new Date(now.getTime() + READY_BY_LEAD_TIME_MS + 24 * 60 * 60 * 1000);

    return {
      name: '',
      description: '',
      startDate: defaultProvisioningDate,
      endDate: endDateTime,
      numberSeats: 1,
      salesforceItems: [] as SalesforceItem[],
      activity: '',
      purpose: '',
      explanation: '',
      backgroundImage: '',
      logoImage: '',
      assets: [
        {
          key: '',
          name: '',
          namespace: '',
          displayName: '',
          description: '',
          type: 'Workshop' as 'Workshop' | 'external' | 'SelfPacedLab',
        },
      ],
    };
  });

  const catalogItemsFilter = useCallback(
    (items: CatalogItem[]) => {
      const filtered = isAdmin
        ? items
        : items.filter(
            (item) =>
              item.metadata?.labels?.[`${CUSTOM_LABELS.MULTI_ASSET.domain}/${CUSTOM_LABELS.MULTI_ASSET.key}`] ===
              'true',
          );
      return filtered.filter((item) => !item.spec.workshopUiDisabled && getSLA(item) !== SLAs.Unsupported);
    },
    [isAdmin],
  );

  const { data: whiteGloveRequest } = useSWR<WhiteGloveRequest>(
    wgrNamespace && wgrName ? apiPaths.WHITE_GLOVE_REQUEST({ namespace: wgrNamespace, name: wgrName }) : null,
    fetcher,
  );

  const [wgrApplied, setWgrApplied] = useState(false);
  useEffect(() => {
    if (!whiteGloveRequest || wgrApplied) return;

    // eslint-disable-next-line @eslint-react/set-state-in-effect -- one-shot prefill of the editable form from the async-loaded WhiteGloveRequest; deriving would discard user edits
    setCreateFormData((prev) => ({
      ...prev,
      name: whiteGloveRequest.spec.displayName || prev.name,
      startDate: whiteGloveRequest.spec.eventDate ? new Date(whiteGloveRequest.spec.eventDate) : prev.startDate,
      endDate: whiteGloveRequest.spec.eventEndDate ? new Date(whiteGloveRequest.spec.eventEndDate) : prev.endDate,
      numberSeats: whiteGloveRequest.spec.numberOfUsers || prev.numberSeats,
      activity: whiteGloveRequest.spec.activity || prev.activity,
      purpose: whiteGloveRequest.spec.purpose || prev.purpose,
      explanation: whiteGloveRequest.spec.explanation || prev.explanation,
      salesforceItems:
        whiteGloveRequest.spec.salesforceItems?.length > 0
          ? whiteGloveRequest.spec.salesforceItems
          : prev.salesforceItems,
      assets:
        whiteGloveRequest.spec.catalogItemNames?.length > 0
          ? whiteGloveRequest.spec.catalogItemNames.map((itemName) => ({
              key: itemName,
              name: itemName,
              namespace: whiteGloveRequest.spec.catalogItemNamespace,
              displayName: '',
              description: '',
              type: 'Workshop' as 'Workshop' | 'external' | 'SelfPacedLab',
            }))
          : prev.assets,
    }));

    // An approver's session may not include the requester's user namespace.
    const wgrServiceNamespace = serviceNamespaces.find((ns) => ns.name === whiteGloveRequest.metadata.namespace) || {
      name: whiteGloveRequest.metadata.namespace,
      displayName: whiteGloveRequest.metadata.namespace,
      requester: whiteGloveRequest.metadata.annotations?.[`${DEMO_DOMAIN}/requester`],
    };
    // eslint-disable-next-line @eslint-react/set-state-in-effect -- one-shot prefill of the editable namespace selection from the async-loaded WhiteGloveRequest
    setSelectedNamespace(wgrServiceNamespace);

    // eslint-disable-next-line @eslint-react/set-state-in-effect -- one-shot guard so the WhiteGloveRequest prefill runs only once after the SWR fetch resolves
    setWgrApplied(true);
  }, [whiteGloveRequest, wgrApplied, serviceNamespaces]);

  // Service quota check
  const { standaloneServicesCount, workshopsCount, currentServicesCount, quotaLimit } = useServiceQuota({
    namespace: selectedNamespace?.name,
    isAdmin,
  });

  // Get catalog items for metrics fetching (each asset = 1 workshop toward quota)
  const validAssets = useMemo(
    () =>
      createFormData.assets.filter(
        (asset) =>
          asset.type !== 'external' &&
          asset.key.trim() !== '' &&
          asset.name.trim() !== '' &&
          asset.namespace.trim() !== '',
      ),
    [createFormData.assets],
  );

  // Check if adding these assets would exceed quota (admins bypass)
  const remainingQuota = Math.max(0, quotaLimit - currentServicesCount);
  const wouldExceedQuota = !isAdmin && currentServicesCount + validAssets.length > quotaLimit;

  // Create a stable key for catalog items fetching
  const catalogItemsKey = useMemo(() => {
    if (validAssets.length === 0) return null;
    return `catalogItems-${validAssets
      .map((asset) => `${asset.namespace}.${asset.key}`)
      .sort()
      .join('|')}`;
  }, [validAssets]);

  // Fetch all catalog items
  const catalogItemsData = useSWRImmutable(
    catalogItemsKey,
    async () => {
      if (!validAssets.length) return [];
      const results = await Promise.allSettled(
        validAssets.map((asset) =>
          silentFetcher(apiPaths.CATALOG_ITEM({ namespace: asset.namespace, name: asset.key })),
        ),
      );
      return results.map((result, index) => ({
        asset: validAssets[index],
        catalogItem: result.status === 'fulfilled' ? result.value : null,
        error: result.status === 'rejected' ? result.reason : null,
      }));
    },
    {
      shouldRetryOnError: false,
      suspense: false,
    },
  );

  // Create a stable key for metrics fetching based on asset UUIDs
  const metricsKey = useMemo(() => {
    if (!catalogItemsData.data) return null;
    const assetUuids = catalogItemsData.data
      .map(({ catalogItem }) => catalogItem?.metadata.labels?.['gpte.redhat.com/asset-uuid'])
      .filter(Boolean)
      .sort();
    if (assetUuids.length === 0) return null;
    return `asset-metrics-${assetUuids.join('|')}`;
  }, [catalogItemsData.data]);

  // Fetch metrics for catalog items that have asset UUIDs
  const metricsData = useSWRImmutable(
    metricsKey,
    async () => {
      if (!catalogItemsData.data) return [];
      const metricsPromises = catalogItemsData.data.map(async ({ asset, catalogItem }) => {
        // Skip if catalog item not found
        if (!catalogItem) return { asset, metrics: null, error: 'Catalog item not found' };

        // Skip if no asset UUID (catalog item has no metrics)
        const asset_uuid = catalogItem.metadata.labels?.['gpte.redhat.com/asset-uuid'];
        const stage = getStageFromK8sObject(catalogItem);
        if (!asset_uuid) return { asset, metrics: null, error: null }; // Not an error, just no metrics available

        // Try to fetch metrics, silentFetcher returns null for 404 or other errors
        const metrics = await silentFetcher(apiPaths.ASSET_METRICS({ asset_uuid, environment: stage }));
        return {
          asset,
          metrics,
          error: metrics === null ? null : null, // silentFetcher already handles errors by returning null
        };
      });

      return Promise.all(metricsPromises);
    },
    {
      shouldRetryOnError: false,
      suspense: false,
    },
  );

  // Calculate estimates based on metrics data
  const estimates = useMemo(() => {
    if (!metricsData.data || !catalogItemsData.data) {
      return {
        totalProvisionTime: null,
        totalCost: null,
        itemsWithMetrics: 0,
        totalItems: validAssets.length,
      };
    }

    let totalProvisionHours = 0;
    let totalHourlyCost = 0;
    let hasProvisionData = false;
    let hasCostData = false;
    let itemsWithMetrics = 0;

    metricsData.data.forEach(({ metrics }, index) => {
      // Only process items that have valid metrics data
      if (!metrics) return;
      itemsWithMetrics++;

      if (metrics.medianProvisionHour && metrics.medianProvisionHour > 0) {
        totalProvisionHours = Math.max(totalProvisionHours, metrics.medianProvisionHour * 1.1);
        hasProvisionData = true;
      }

      if (metrics.medianLifetimeCostByHour && metrics.medianLifetimeCostByHour > 0) {
        const catalogItemData = catalogItemsData.data[index];
        const catalogItem = catalogItemData?.catalogItem;
        const hourlyCost = metrics.medianLifetimeCostByHour * 1.1;

        totalHourlyCost += hourlyCost * getAssetProvisioning(catalogItem, createFormData.numberSeats).count;
        hasCostData = true;
      }
    });

    // Calculate total cost based on duration
    let totalWorkshopCost = null;
    if (hasCostData && createFormData.startDate && createFormData.endDate) {
      const durationMs = createFormData.endDate.getTime() - createFormData.startDate.getTime();
      const durationHours = durationMs / (1000 * 60 * 60);
      totalWorkshopCost = totalHourlyCost * durationHours;
    }

    return {
      totalProvisionTime: hasProvisionData ? totalProvisionHours : null,
      totalCost: totalWorkshopCost,
      itemsWithMetrics,
      totalItems: validAssets.length,
    };
  }, [
    metricsData.data,
    catalogItemsData.data,
    createFormData.startDate,
    createFormData.endDate,
    createFormData.numberSeats,
    validAssets.length,
  ]);

  const defaultCatalogNamespace = catalogNamespaces?.[0]?.name;
  const { data: defaultCatalogItems } = useSWRImmutable(
    defaultCatalogNamespace ? apiPaths.CATALOG_ITEMS({ namespace: defaultCatalogNamespace, limit: 1 }) : null,
    silentFetcher,
  );

  const purposeOpts = useMemo(() => {
    if (catalogItemsData.data) {
      for (const { catalogItem } of catalogItemsData.data) {
        if (!catalogItem) continue;
        const opts = getPurposeOptsFromCatalogItem(catalogItem);
        if (opts.length > 0) return opts;
      }
    }
    if (defaultCatalogItems?.items?.[0]) {
      return getPurposeOptsFromCatalogItem(defaultCatalogItems.items[0]);
    }
    return [];
  }, [catalogItemsData.data, defaultCatalogItems]);

  const hasAtLeastOneSalesforce = (createFormData.salesforceItems || []).some(
    (i) => (i?.id || '').trim() && (i?.type || null),
  );
  // Check if workshop ordering is blocked (admins can bypass)
  const isOrderingBlocked = isWorkshopOrderingBlocked && !isAdmin;
  const isSalesforceRequired =
    !isAdmin &&
    purposeOpts.find((p) => p.name === createFormData.purpose && p.activity === createFormData.activity)
      ?.sfdcRequired !== false;
  const isFormValid =
    !isOrderingBlocked &&
    createFormData.name &&
    createFormData.startDate &&
    createFormData.endDate &&
    createFormData.activity &&
    createFormData.purpose &&
    (!isSalesforceRequired || hasAtLeastOneSalesforce) &&
    !wouldExceedQuota;

  async function onCreateMultiWorkshop(): Promise<void> {
    if (!isFormValid) return;

    setIsSubmitting(true);
    try {
      const filteredAssets = createFormData.assets
        .filter((asset) => asset.key.trim() !== '' && asset.name.trim() !== '' && asset.namespace.trim() !== '')
        .map((asset) => ({
          key: asset.key.trim(),
          name: asset.name.trim(),
          namespace: asset.namespace.trim(),
          ...(asset.displayName?.trim() && { displayName: asset.displayName.trim() }),
          ...(asset.description?.trim() && { description: asset.description.trim() }),
          type: asset.type || 'Workshop',
        }));

      const readyByDate =
        useDirectProvisioningDate && createFormData.startDate
          ? new Date(createFormData.startDate.getTime() + READY_BY_LEAD_TIME_MS)
          : undefined;

      const payload = {
        name: createFormData.name,
        startDate: dateToApiString(createFormData.startDate),
        endDate: dateToApiString(createFormData.endDate),
        namespace: selectedNamespace?.name || userNamespace.name,
        ...(createFormData.description && { description: createFormData.description }),
        ...(createFormData.numberSeats && { numberSeats: createFormData.numberSeats }),
        ...(createFormData.salesforceItems?.length > 0 && { salesforceItems: createFormData.salesforceItems }),
        ...(createFormData.purpose && { purpose: createFormData.purpose }),
        ...(createFormData.activity && { 'purpose-activity': createFormData.activity }),
        ...(createFormData.backgroundImage && { backgroundImage: createFormData.backgroundImage }),
        ...(createFormData.logoImage && { logoImage: createFormData.logoImage }),
        ...(filteredAssets.length > 0 && { assets: filteredAssets }),
        ...(readyByDate && { readyByDate: dateToApiString(readyByDate) }),
        requester: selectedNamespace?.requester || undefined,
      };

      const createdMultiWorkshop = await createMultiWorkshop(payload);

      if (whiteGloveRequest && wgrNamespace && wgrName) {
        try {
          await patchWhiteGloveRequest({
            namespace: wgrNamespace,
            name: wgrName,
            patch: {
              metadata: {
                annotations: {
                  [`${DEMO_DOMAIN}/state`]: 'approved',
                  [`${DEMO_DOMAIN}/approved-at`]: new Date().toISOString(),
                  [`${DEMO_DOMAIN}/service-name`]: createdMultiWorkshop.metadata.name,
                  [`${DEMO_DOMAIN}/service-namespace`]: createdMultiWorkshop.metadata.namespace,
                  [`${DEMO_DOMAIN}/service-type`]: 'multi-workshop',
                },
              },
            },
          });
        } catch {
          console.warn('Failed to update white glove request state');
        }
      }

      navigate(`/multi-workshop/${createdMultiWorkshop.metadata.namespace}/${createdMultiWorkshop.metadata.name}`);
    } catch (error: unknown) {
      if ((error as Response).status === 403) {
        setIsUserDisabledModalOpen(true);
      } else {
        console.error('Error creating MultiWorkshop:', error);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  function addAsset() {
    setCreateFormData((prev) => ({
      ...prev,
      assets: [
        ...prev.assets,
        {
          key: '',
          name: '',
          namespace: '',
          displayName: '',
          description: '',
          type: 'Workshop' as 'Workshop' | 'external' | 'SelfPacedLab',
        },
      ],
    }));
  }

  function removeAsset(index: number) {
    setCreateFormData((prev) => ({
      ...prev,
      assets: prev.assets.filter((_, i) => i !== index),
    }));
  }

  function openCatalogSelector(index: number) {
    setCurrentAssetIndex(index);
    setIsCatalogSelectorOpen(true);
  }

  function handleCatalogItemSelect(catalogItemOrItems: CatalogItem | CatalogItem[]) {
    if (Array.isArray(catalogItemOrItems)) {
      const newAssets = catalogItemOrItems.map((catalogItem) => ({
        key: catalogItem.metadata.name,
        name: catalogItem.metadata.name,
        namespace: catalogItem.metadata.namespace,
        displayName: displayName(catalogItem),
        description: '',
        type: 'Workshop' as 'Workshop' | 'external' | 'SelfPacedLab',
      }));

      setCreateFormData((prev) => {
        // Filter out empty assets and add the new selected ones
        const nonEmptyAssets = prev.assets.filter(
          (asset) => asset.key.trim() !== '' || asset.name.trim() !== '' || asset.namespace.trim() !== '',
        );
        return {
          ...prev,
          assets: [...nonEmptyAssets, ...newAssets],
        };
      });
    }
    // Handle single select (single catalog item)
    else if (currentAssetIndex !== null) {
      const catalogItem = catalogItemOrItems;
      const key = catalogItem.metadata.name;
      const namespace = catalogItem.metadata.namespace;
      const workshopDisplayName = displayName(catalogItem);

      setCreateFormData((prev) => ({
        ...prev,
        assets: prev.assets.map((asset, i) =>
          i === currentAssetIndex
            ? {
                ...asset,
                key,
                name: key,
                namespace,
                displayName: workshopDisplayName,
                type: asset.type === 'SelfPacedLab' ? 'SelfPacedLab' : 'Workshop',
              }
            : asset,
        ),
      }));
    }

    setIsCatalogSelectorOpen(false);
    setCurrentAssetIndex(null);
  }

  function closeCatalogSelector() {
    setIsCatalogSelectorOpen(false);
    setCurrentAssetIndex(null);
  }

  function toggleAssetSelfPacedLab(index: number, enabled: boolean) {
    setCreateFormData((prev) => ({
      ...prev,
      assets: prev.assets.map((asset, i) =>
        i === index ? { ...asset, type: enabled ? 'SelfPacedLab' : 'Workshop' } : asset,
      ),
    }));
  }

  return (
    <div>
      <PageSection variant="default">
        <Breadcrumb>
          <BreadcrumbItem>
            <Button
              variant="link"
              onClick={() =>
                navigate(selectedNamespace ? `/multi-workshop/${selectedNamespace.name}` : '/multi-workshop')
              }
            >
              Multi Asset Workshop
            </Button>
          </BreadcrumbItem>
          <BreadcrumbItem isActive>Create Multi Asset Workshop</BreadcrumbItem>
        </Breadcrumb>
        <Title headingLevel="h1" size="2xl">
          Create Multi Asset Workshop
        </Title>

        {/* Workshop Ordering Blocked Notice */}
        {isOrderingBlocked && (
          <Alert variant="danger" title="Workshop Ordering Temporarily Disabled" style={{ marginTop: '16px' }}>
            <p>
              {workshopOrderingBlockedMessage || 'Workshop ordering is temporarily disabled. Please try again later.'}
            </p>
          </Alert>
        )}

        {/* Early Release Notice */}
        <Alert variant="warning" title="Early Release - Limited Catalog Items Available" style={{ marginTop: '16px' }}>
          <p>
            <strong>This is an early release</strong> of the Multi Asset Workshop feature. Currently, only a few catalog
            items are available for selection, but we will be expanding the catalog in the upcoming weeks.
          </p>
          <p style={{ marginTop: '8px' }}>
            We&apos;re actively working to improve this experience and would love your feedback! Please share your
            thoughts and suggestions with us{' '}
            {isInternalUser ? (
              <>
                via the{' '}
                <a href={RHDP_SLACK_URL} target="_blank" rel="noopener noreferrer">
                  Slack forum
                </a>{' '}
                or{' '}
              </>
            ) : null}
            <a
              href="https://docs.google.com/forms/d/e/1FAIpQLSfwGW7ql2lDfaLDpg4Bgj_puFEVsM0El6-Nz8fyH48RnGLDrA/viewform?usp=sf_link"
              target="_blank"
              rel="noopener noreferrer"
            >
              {isInternalUser ? 'provide feedback through our form' : 'through our feedback form'}
            </a>
            .
          </p>
        </Alert>

        {/* Informational Banner */}
        <Alert
          variant="info"
          title="Multi Asset Workshop - Multi-Catalog Item Collections"
          style={{ marginTop: '16px' }}
        >
          <p>
            This tool is designed for creating multi workshops that use <strong>multiple catalog items</strong>. If your
            workshop only uses one catalog item, please go through the normal catalog ordering process instead.
          </p>
          <p style={{ marginTop: '8px' }}>
            <strong>Current Availability:</strong> This feature is currently focused on labs migrated from external
            providers. In the future, it will be rolled out to additional catalog items as well.
          </p>
          <p style={{ marginTop: '8px' }}>
            If you need assistance or our workshop white glove service, please{' '}
            <a href={helpLink} target="_blank" rel="noopener noreferrer">
              raise a ticket with our team
            </a>
            {isInternalUser ? (
              <>
                {' '}
                or reach out via the{' '}
                <a href={RHDP_SLACK_URL} target="_blank" rel="noopener noreferrer">
                  Slack forum
                </a>
              </>
            ) : null}
            .
          </p>
        </Alert>
      </PageSection>

      <PageSection>
        <Form className="multiworkshop-create__form">
          {(isAdmin || serviceNamespaces.length > 1) && (
            <FormGroup label="Create Multi Asset Workshop in Project" fieldId="project-selector">
              <ProjectSelector
                currentNamespaceName={selectedNamespace?.name}
                onSelect={(namespace) => setSelectedNamespace(namespace)}
                isPlain={false}
                hideLabel={true}
              />
            </FormGroup>
          )}

          <FormGroup label="Name" isRequired fieldId="name">
            <TextInput
              isRequired
              type="text"
              id="name"
              name="name"
              value={createFormData.name}
              onChange={(_, value) => setCreateFormData((prev) => ({ ...prev, name: value }))}
              placeholder="Enter multi workshop name (visible to customers in the landing page)"
            />
          </FormGroup>

          <FormGroup label="Description" fieldId="description">
            <TextArea
              id="description"
              name="description"
              value={createFormData.description}
              onChange={(_, value) => setCreateFormData((prev) => ({ ...prev, description: value }))}
              placeholder="Enter description (optional, visible to customers in the landing page)"
              rows={3}
            />
          </FormGroup>

          {/* Background and Logo Images */}
          <FormGroup
            label={
              <div style={{ display: 'flex', alignItems: 'center' }}>
                Landing Page Images
                <Tooltip
                  position="right"
                  content={
                    <p>
                      These images will be displayed to customers on the workshop landing page to provide visual context
                      and branding.
                    </p>
                  }
                >
                  <OutlinedQuestionCircleIcon
                    aria-label="Landing page image information"
                    className="tooltip-icon-only"
                    style={{ marginLeft: '8px' }}
                  />
                </Tooltip>
              </div>
            }
            fieldId="landingPageImages"
          >
            <Split hasGutter>
              <SplitItem isFilled>
                <FormGroup label="Background Image URL" fieldId="backgroundImage">
                  <TextInput
                    id="backgroundImage"
                    name="backgroundImage"
                    value={createFormData.backgroundImage}
                    onChange={(_, value) => setCreateFormData((prev) => ({ ...prev, backgroundImage: value }))}
                    placeholder="Optional background image URL"
                  />
                </FormGroup>
              </SplitItem>
              <SplitItem isFilled>
                <FormGroup label="Logo Image URL" fieldId="logoImage">
                  <TextInput
                    id="logoImage"
                    name="logoImage"
                    value={createFormData.logoImage}
                    onChange={(_, value) => setCreateFormData((prev) => ({ ...prev, logoImage: value }))}
                    placeholder="Optional logo image URL"
                  />
                </FormGroup>
              </SplitItem>
            </Split>
          </FormGroup>

          {/* Workshop Dates */}
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--pf-t--global--spacer--lg)' }}>
            <FormGroup fieldId="provisioningDate" isRequired label="Provisioning Start Date">
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--pf-t--global--spacer--sm)' }}>
                <DateTimePickerButton
                  date={createFormData.startDate}
                  timezone={timezone}
                  isDisabled={useDirectProvisioningDate}
                  onClick={() => setIsStartDateModalOpen(true)}
                />
                <Tooltip position="right" content={<p>Select when you want the workshop provisioning to start.</p>}>
                  <OutlinedQuestionCircleIcon
                    aria-label="Select when you want the workshop provisioning to start."
                    className="tooltip-icon-only"
                  />
                </Tooltip>
              </div>

              {isAdmin && (
                <div style={{ marginTop: 'var(--pf-t--global--spacer--sm)' }}>
                  <Switch
                    id="provisioning-mode-switch"
                    aria-label="Set ready by date"
                    label={
                      <div style={{ display: 'flex', alignItems: 'center' }}>
                        Set ready by date
                        <BetaBadge />
                      </div>
                    }
                    isChecked={useDirectProvisioningDate}
                    hasCheckIcon
                    onChange={(_event, isChecked) => {
                      setUseDirectProvisioningDate(isChecked);
                    }}
                  />
                  <Tooltip
                    position="right"
                    content={
                      <p>
                        When enabled, allows you to specify when the workshop should be ready by (8 hours after
                        provisioning starts).
                      </p>
                    }
                  >
                    <OutlinedQuestionCircleIcon
                      aria-label="When enabled, allows you to specify when the workshop should be ready by."
                      className="tooltip-icon-only"
                    />
                  </Tooltip>
                </div>
              )}
            </FormGroup>

            {isAdmin && useDirectProvisioningDate && (
              <FormGroup fieldId="readyByDate" label="Ready by">
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--pf-t--global--spacer--sm)' }}>
                  <DateTimePickerButton
                    date={new Date(createFormData.startDate.getTime() + READY_BY_LEAD_TIME_MS)}
                    timezone={timezone}
                    onClick={() => setIsReadyByDateModalOpen(true)}
                  />
                  <Tooltip
                    position="right"
                    content={
                      <p>
                        Select when you&apos;d like the workshop to be ready. Provisioning will automatically begin 8
                        hours before this time.
                      </p>
                    }
                  >
                    <OutlinedQuestionCircleIcon
                      aria-label="Select when you'd like the workshop to be ready. Provisioning will automatically begin 8 hours before this time."
                      className="tooltip-icon-only"
                    />
                  </Tooltip>
                </div>
              </FormGroup>
            )}
          </div>

          <FormGroup label="Auto-destroy workshops" isRequired fieldId="endDate">
            <DateTimePickerButton
              date={createFormData.endDate}
              timezone={timezone}
              onClick={() => setIsEndDateModalOpen(true)}
            />
          </FormGroup>

          <FormGroup label="Number of Seats" fieldId="numberSeats">
            <NumberInput
              id="numberSeats"
              value={createFormData.numberSeats}
              onMinus={() => setCreateFormData((prev) => ({ ...prev, numberSeats: Math.max(1, prev.numberSeats - 1) }))}
              onPlus={() => {
                const maxSeats = isAdmin ? 200 : 30;
                setCreateFormData((prev) => ({ ...prev, numberSeats: Math.min(maxSeats, prev.numberSeats + 1) }));
              }}
              onChange={(event) => {
                const value = parseInt((event.target as HTMLInputElement).value) || 1;
                const maxSeats = isAdmin ? 200 : 30;
                setCreateFormData((prev) => ({ ...prev, numberSeats: Math.max(1, Math.min(maxSeats, value)) }));
              }}
              min={1}
              max={isAdmin ? undefined : 30}
            />
            {!isAdmin && (
              <div style={{ marginTop: '4px', fontSize: '14px', color: 'var(--pf-t--global--text--color--subtle)' }}>
                Maximum 30 seats allowed.{' '}
                <a
                  href={helpLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: 'var(--pf-t--global--color--brand--default)' }}
                >
                  Raise a ticket with our team
                </a>{' '}
                to request more seats.
              </div>
            )}
          </FormGroup>

          <ActivityPurposeSelector
            value={{
              purpose: createFormData.purpose,
              activity: createFormData.activity,
              explanation: createFormData.explanation,
            }}
            purposeOpts={purposeOpts}
            onChange={(activity: string, purpose: string, explanation: string) => {
              setCreateFormData((prev) => ({
                ...prev,
                activity: activity || '',
                purpose: purpose || '',
                explanation: explanation || '',
              }));
            }}
          />

          <div style={{ maxWidth: '500px' }}>
            <SalesforceItemsField
              items={createFormData.salesforceItems}
              onChange={(items) => setCreateFormData((prev) => ({ ...prev, salesforceItems: items }))}
              label={
                <span>
                  Salesforce IDs{' '}
                  <span
                    style={{
                      fontSize: 'var(--pf-t--global--font--size--xs)',
                      color: 'var(--pf-t--color--gray--60)',
                      fontStyle: 'italic',
                      fontWeight: 400,
                    }}
                  >
                    (Opportunity ID, Campaign ID or Project ID)
                  </span>
                </span>
              }
              isRequired={isSalesforceRequired}
            />
          </div>

          <FormGroup label="Assets" fieldId="assets">
            {createFormData.assets.map((asset, index) => (
              // eslint-disable-next-line @eslint-react/no-array-index-key -- asset.key is '' for unselected rows (duplicates possible) and rows are edited/removed by index
              <Card key={index} className="multiworkshop-create__asset-card" style={{ marginBottom: '12px' }}>
                <CardBody>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: '12px',
                    }}
                  >
                    <Title headingLevel="h4" size="md">
                      Asset {index + 1}
                    </Title>
                    <Button
                      variant="link"
                      onClick={() => removeAsset(index)}
                      isDisabled={createFormData.assets.length === 1}
                      size="sm"
                      isDanger
                    >
                      Remove
                    </Button>
                  </div>
                  <FormGroup label="Catalog Item" fieldId={`asset-key-${index}`} style={{ marginBottom: '12px' }}>
                    <div>
                      {asset.key && (
                        <div className="multiworkshop-create__catalog-chip">
                          <div className="multiworkshop-create__catalog-chip-icon">
                            {(() => {
                              const entry = catalogItemsData.data?.find(
                                (e) => e.asset.key === asset.key && e.asset.namespace === asset.namespace,
                              );
                              return entry?.catalogItem ? <CatalogItemIcon catalogItem={entry.catalogItem} /> : null;
                            })()}
                          </div>
                          <span className="multiworkshop-create__catalog-chip-name">
                            {asset.displayName || asset.key}
                          </span>
                          <Button
                            variant="plain"
                            aria-label="Remove catalog item"
                            onClick={() => {
                              setCreateFormData((prev) => ({
                                ...prev,
                                assets: prev.assets.map((a, i) =>
                                  i === index
                                    ? {
                                        ...a,
                                        key: '',
                                        name: '',
                                        namespace: '',
                                        displayName: '',
                                        type: 'Workshop' as const,
                                      }
                                    : a,
                                ),
                              }));
                            }}
                            className="multiworkshop-create__catalog-chip-remove"
                          >
                            <TimesIcon />
                          </Button>
                        </div>
                      )}
                      <Button variant="secondary" onClick={() => openCatalogSelector(index)}>
                        {asset.key ? 'Change' : 'Select catalog item'}
                      </Button>
                    </div>
                  </FormGroup>
                  {asset.key && isAdmin && (
                    <FormGroup fieldId={`asset-selfpacedlab-switch-${index}`} style={{ marginTop: '12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Switch
                          id={`asset-selfpacedlab-switch-${index}`}
                          aria-label="Order as self-paced lab"
                          label="Order as self-paced lab (admins only)"
                          isChecked={asset.type === 'SelfPacedLab'}
                          hasCheckIcon
                          onChange={(_event, isChecked) => toggleAssetSelfPacedLab(index, isChecked)}
                        />
                        <Tooltip
                          position="right"
                          content={
                            <p>
                              Create a self-paced lab with a warm pool of pre-provisioned instances that users claim on
                              demand, instead of a workshop.
                            </p>
                          }
                        >
                          <OutlinedQuestionCircleIcon
                            aria-label="Self-paced lab information"
                            className="tooltip-icon-only"
                          />
                        </Tooltip>
                      </div>
                    </FormGroup>
                  )}
                </CardBody>
              </Card>
            ))}
            <Button variant="link" onClick={addAsset} icon={<PlusIcon />}>
              Add Asset
            </Button>
          </FormGroup>

          {wouldExceedQuota && (
            <Alert variant="warning" title="Service Quota Exceeded" style={{ marginBottom: '24px' }}>
              <p>
                {currentServicesCount >= quotaLimit ? (
                  <>
                    You have reached your quota of {quotaLimit} services ({standaloneServicesCount} standalone
                    {standaloneServicesCount !== 1 ? ' services' : ' service'} + {workshopsCount} workshop
                    {workshopsCount !== 1 ? 's' : ''}). You cannot create a new multi-asset workshop until you retire
                    existing services or workshops.
                  </>
                ) : (
                  <>
                    You have {currentServicesCount} of {quotaLimit} services ({standaloneServicesCount} standalone
                    {standaloneServicesCount !== 1 ? ' services' : ' service'} + {workshopsCount} workshop
                    {workshopsCount !== 1 ? 's' : ''}). Adding {validAssets.length} asset
                    {validAssets.length !== 1 ? 's' : ''} would exceed your quota. You can add up to {remainingQuota}{' '}
                    more asset{remainingQuota !== 1 ? 's' : ''}.
                  </>
                )}
              </p>
            </Alert>
          )}

          {/* Cost and Time Estimates */}
          {validAssets.length > 0 &&
            (estimates.totalProvisionTime !== null ||
              estimates.totalCost !== null ||
              estimates.itemsWithMetrics < estimates.totalItems) && (
              <Card style={{ marginBottom: '24px' }}>
                <CardBody>
                  <Title headingLevel="h3" size="md" style={{ marginBottom: '16px' }}>
                    Multi Asset Workshop Estimates
                  </Title>
                  <DescriptionList isHorizontal>
                    {estimates.totalProvisionTime !== null && (
                      <DescriptionListGroup>
                        <DescriptionListTerm>
                          Estimated Provision Time
                          <Tooltip content="Estimated time for all workshops to be provisioned simultaneously.">
                            <InfoAltIcon
                              style={{
                                paddingTop: 'var(--pf-t--global--spacer--xs)',
                                marginLeft: 'var(--pf-t--global--spacer--xs)',
                                width: 'var(--pf-t--global--icon--size--font--xs)',
                              }}
                            />
                          </Tooltip>
                        </DescriptionListTerm>
                        <DescriptionListDescription>
                          {`±${formatTime(`${estimates.totalProvisionTime * 60}m`)}`}
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                    )}
                    {estimates.totalCost !== null && (
                      <DescriptionListGroup>
                        <DescriptionListTerm>
                          Estimated Total Cost
                          <Tooltip content="Calculated as: Number of seats × Workshop duration × Catalog items. This represents the estimated cost over the full workshop duration if not stopped early.">
                            <InfoAltIcon
                              style={{
                                paddingTop: 'var(--pf-t--global--spacer--xs)',
                                marginLeft: 'var(--pf-t--global--spacer--xs)',
                                width: 'var(--pf-t--global--icon--size--font--xs)',
                              }}
                            />
                          </Tooltip>
                        </DescriptionListTerm>
                        <DescriptionListDescription>{formatCurrency(estimates.totalCost)}</DescriptionListDescription>
                      </DescriptionListGroup>
                    )}
                  </DescriptionList>
                  {estimates.itemsWithMetrics < estimates.totalItems && (
                    <div
                      style={{ marginTop: '12px', fontSize: '14px', color: 'var(--pf-t--global--text--color--subtle)' }}
                    >
                      <InfoAltIcon style={{ marginRight: '8px', width: '14px' }} />
                      Estimates shown for {estimates.itemsWithMetrics} of {estimates.totalItems} catalog items. Some
                      items may not have historical data available yet.
                    </div>
                  )}
                </CardBody>
              </Card>
            )}

          <ActionGroup>
            <Button
              variant="primary"
              onClick={onCreateMultiWorkshop}
              isDisabled={!isFormValid || isSubmitting}
              isLoading={isSubmitting}
            >
              Create Multi Asset Workshop
            </Button>
            <Button
              variant="link"
              onClick={() =>
                navigate(selectedNamespace ? `/multi-workshop/${selectedNamespace.name}` : '/multi-workshop')
              }
            >
              Cancel
            </Button>
          </ActionGroup>
        </Form>
      </PageSection>

      <CatalogItemSelectorModal
        isOpen={isCatalogSelectorOpen}
        onClose={closeCatalogSelector}
        onSelect={handleCatalogItemSelect}
        title="Select Catalog Item for Workshop"
        catalogItemsFilter={catalogItemsFilter}
      />
      <UserDisabledModal isOpen={isUserDisabledModalOpen} onClose={() => setIsUserDisabledModalOpen(false)} />
      <DateTimePickerModalDialog
        isOpen={isStartDateModalOpen}
        date={createFormData.startDate}
        // eslint-disable-next-line @eslint-react/purity -- minimum selectable date is the current time; must stay current while the page is open
        minDate={Date.now()}
        title="Provisioning Start Date"
        onConfirm={(d) => {
          setCreateFormData((prev) => {
            const actualStartDate = new Date(d.getTime() + READY_BY_LEAD_TIME_MS);
            const endDateTime = new Date(actualStartDate.getTime() + 24 * 60 * 60 * 1000);
            return { ...prev, startDate: d, endDate: endDateTime };
          });
          setIsStartDateModalOpen(false);
        }}
        onClose={() => setIsStartDateModalOpen(false)}
      />
      <DateTimePickerModalDialog
        isOpen={isReadyByDateModalOpen}
        date={new Date(createFormData.startDate.getTime() + READY_BY_LEAD_TIME_MS)}
        // eslint-disable-next-line @eslint-react/purity -- minimum ready-by date is relative to the current time; must stay current while the page is open
        minDate={Date.now() + READY_BY_LEAD_TIME_MS}
        title="Ready by"
        onConfirm={(d) => {
          const provisioningDate = new Date(d.getTime() - READY_BY_LEAD_TIME_MS);
          setCreateFormData((prev) => {
            const endDateTime = new Date(d.getTime() + 24 * 60 * 60 * 1000);
            return { ...prev, startDate: provisioningDate, endDate: endDateTime };
          });
          setIsReadyByDateModalOpen(false);
        }}
        onClose={() => setIsReadyByDateModalOpen(false)}
      />
      <DateTimePickerModalDialog
        isOpen={isEndDateModalOpen}
        date={createFormData.endDate}
        minDate={createFormData.startDate.getTime() + READY_BY_LEAD_TIME_MS}
        title="Auto-destroy workshops"
        onConfirm={(d) => {
          setCreateFormData((prev) => ({ ...prev, endDate: d }));
          setIsEndDateModalOpen(false);
        }}
        onClose={() => setIsEndDateModalOpen(false)}
      />
    </div>
  );
};

export default MultiWorkshopCreate;

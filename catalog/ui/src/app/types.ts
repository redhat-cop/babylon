import type { CSSProperties, FC, LazyExoticComponent } from 'react';

export interface AnarchyAction extends K8sObject {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  spec: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  status?: any;
}

export interface AnarchyActionList {
  items: AnarchyAction[];
  metadata: K8sObjectListMeta;
}

export interface AnarchyGovernor extends K8sObject {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  spec: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  status?: any;
}

export interface AnarchyGovernorList {
  items: AnarchyGovernor[];
  metadata: K8sObjectListMeta;
}

export interface AnarchyRun extends K8sObject {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  spec: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  status?: any;
}

export interface AnarchyRunList {
  items: AnarchyRun[];
  metadata: K8sObjectListMeta;
}

export interface AnarchyRunner extends K8sObject {
  spec: unknown;
  status?: unknown;
}

export interface AnarchyRunnerList {
  items: AnarchyRunner[];
  metadata: K8sObjectListMeta;
}

export interface AnarchySubject extends K8sObject {
  spec: AnarchySubjectSpec;
  status?: AnarchySubjectStatus;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  data?: any;
}

export interface AnarchySubjectSpecActionSchedule {
  default_runtime?: string;
  maximum_runtime?: string;
  start?: string;
  stop?: string;
}
export interface AnarchySubjectSpec {
  governor?: string;
  varSecrets?: VarSecret[];
  vars?: {
    action_schedule?: AnarchySubjectSpecActionSchedule;
    current_state: string;
    desired_state: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
    provision_data?: any;
    status_messages?: string[];
    status_data?: unknown;
    job_vars?: {
      guid: string;
      uuid: string;
      sandbox_openshift_cluster?: string;
    };
    healthy?: boolean;
    check_status_state?: string;
    provision_messages?: string[];
  };
}

export interface VarSecret {
  name: string;
  namespace?: string;
  var?: string;
}

export interface AnarchySubjectList {
  items: AnarchySubject[];
  metadata: K8sObjectListMeta;
}

export type AnarchySubjectSupportedActions = {
  start?: unknown;
  stop?: unknown;
  status?: unknown;
  destroy?: unknown;
  provision?: unknown;
};
export interface AnarchySubjectStatus {
  towerJobs?: { [jobName: string]: AnarchySubjectStatusTowerJob };
  supportedActions?: AnarchySubjectSupportedActions;
  diffBase?: string;
  pendingActions?: unknown[];
  runs?: unknown;
}

export interface AnarchySubjectStatusTowerJob {
  towerJobURL?: string;
  towerHost?: string;
  deployerJob?: number;
  jobStatus?: string;
  completeTimestamp?: string;
  startTimestamp?: string;
}

export interface CatalogItem extends K8sObject {
  spec: CatalogItemSpec;
  status?: {
    rating?: number;
    provisionHistory?: { result?: string }[];
  };
}

export type CatalogItemIncidentStatus =
  'Degraded performance' | 'Operational' | 'Under maintenance' | 'Partial outage' | 'Major outage';

export interface CatalogItemIncident {
  created_by: string;
  disabled: boolean;
  status: CatalogItemIncidentStatus;
  incident_url: string;
  jira_url: string;
  comments: string;
  asset_uuid: string;
  stage: string;
  active: boolean;
  created_at: string;
  downtime_interval: string;
  downtime_hours: number;
  last_incident_at: string;
  resolved_at: string;
  uptime_interval: string;
  uptime_hours: number;
  updated_at: string;
  id: number;
}

export interface CatalogItemIncidents {
  items: CatalogItemIncident[];
}

export interface CatalogItemList {
  items: CatalogItem[];
  metadata: K8sObjectListMeta;
}

export type AccessControl = {
  denyGroups: string[];
  allowGroups: string[];
  viewOnlyGroups: string[];
};

export type MessageTemplate = {
  outputFormat: 'html';
  template: string;
  templateFormat: 'asciidoc' | 'html';
};

export interface AgnosticVRepo {
  git: {
    ref: string;
    url: string;
  };
  name: string;
}
export interface CatalogItemSpec {
  multiuser?: boolean;
  accessControl?: AccessControl;
  agnosticvRepo?: AgnosticVRepo;
  bookbag?: unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  linkedComponents?: any;
  messageTemplates?: {
    user?: MessageTemplate;
    info?: MessageTemplate;
    serviceReady?: MessageTemplate;
    serviceDeleted?: MessageTemplate;
    startComplete?: MessageTemplate;
    stopComplete?: MessageTemplate;
  };
  workshopUiDisabled?: boolean;
  workshopUiEnabledByDefault?: boolean;
  workshopUiMaxInstances?: number;
  workshopUserMode?: string;
  parameters?: CatalogItemSpecParameter[];
  provisionTimeEstimate?: string;
  resources?: unknown[];
  supportLink?: string;
  termsOfService?: string;
  userData?: unknown;
  lifespan?: CatalogItemSpecLifespan;
  lastUpdate?: CatalogItemSpecLastUpdate;
  runtime?: CatalogItemSpecRuntime;
  supportedActions?: CatalogItemSpecSupportedActions;
  workshopLabUiRedirect?: boolean;
  externalUrl?: string;
  category?: string;
  description?: {
    content: string;
    format: 'html' | 'asciidoc';
    safe?: string;
  };
  displayName?: string;
  keywords?: string[];
  icon?: {
    alt: string;
    url: string;
    style?: CSSProperties;
  };
}

export interface SandboxCloudSelector {
  annotation?: string;
  kind: string;
}

export interface ClusterDryRunInfo {
  name: string;
  available_slots?: number;
}

export interface AvailabilityResourceResult {
  kind: string;
  available: boolean;
  message: string;
  error?: string;
  cluster_details?: ClusterDryRunInfo[];
  queued?: boolean;
  queue_position?: number;
}

export interface AvailabilityCheckResponse {
  overallAvailable: boolean;
  overallMessage: string;
  results: AvailabilityResourceResult[];
}

export interface CatalogItemSpecParameter {
  annotation?: string;
  description?: string;
  formLabel?: string;
  formGroup?: string;
  formDisableCondition?: string;
  formHideCondition?: string;
  formRequireCondition?: string;
  name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  openAPIV3Schema?: any;
  required?: boolean;
  resourceIndexes?: (number | '@')[];
  sandboxCloudSelectors?: SandboxCloudSelector[];
  validation?: string;
  value?: string;
  variable?: string;
}

export interface CatalogNamespace {
  description: string;
  displayName: string;
  name: string;
}

export type JSONPatch = JSONPatchOperation[];
export interface JSONPatchOperation {
  op: 'add' | 'copy' | 'remove' | 'replace' | 'test';
  from?: string;
  path: string;
  value?: unknown;
}

export interface K8sObject {
  apiVersion: string;
  kind: string;
  metadata: K8sObjectMeta;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  data?: any;
}

export interface K8sObjectList {
  items: K8sObject[];
  metadata: K8sObjectListMeta;
}

export interface K8sObjectListMeta {
  continue?: string;
}

export interface K8sObjectMeta {
  annotations?: Record<string, string>;
  creationTimestamp?: string;
  deletionTimestamp?: string;
  finalizers?: string[];
  generateName?: string;
  labels?: Record<string, string>;
  name: string;
  namespace?: string;
  ownerReferences?: K8sOwnerReference[];
  resourceVersion?: string;
  uid?: string;
}

export interface K8sObjectReference {
  apiVersion: string;
  kind: string;
  name: string;
  namespace: string;
  uid?: string;
}

export interface K8sOwnerReference {
  apiVersion: string;
  controller?: boolean;
  kind: string;
  name: string;
  uid: string;
}

export type Namespace = K8sObject;

export interface UserNamespace {
  displayName: string;
  name: string;
  requester: string;
}
export interface NamespaceList {
  items: Namespace[];
  metadata: K8sObjectListMeta;
}

export interface ResourceHandleResource {
  name: string;
  provider: K8sObjectReference;
  state?: AnarchySubject;
}
export interface ResourceClaim extends K8sObject {
  spec: ResourceClaimSpec;
  status?: {
    provider?: ResourceClaimProvider;
    lifespan: ResourceClaimStatusLifespan;
    resourceHandle: K8sObjectReference;
    resources: ResourceHandleResource[];
    summary?: ResrouceClaimSummary;
  };
}

export interface ResrouceClaimSummary {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  provision_data?: any;
  runtime_default?: string;
  runtime_maximum?: string;
  state: string;
  error_message?: string;
}
export interface ResourceClaimList {
  items: ResourceClaim[];
  metadata: K8sObjectListMeta;
}

export interface ResourceClaimSpec {
  lifespan?: ResourceClaimSpecLifespan;
  resources?: ResourceClaimSpecResource[];
  provider?: ResourceClaimProvider;
  autoDetach?: {
    when: string;
  };
}

export interface ResourceClaimProvider {
  name: string;
  parameterValues: {
    purpose: string;
    start_timestamp?: string;
    stop_timestamp?: string;
  };
}

export interface ResourceClaimSpecLifespan {
  end?: string;
  start?: string;
}

export type ResourceClaimSpecResourceActionSchedule = {
  start?: string;
  stop?: string;
};

export type ResourceClaimSpecResourceTemplate = {
  spec?: {
    vars?: {
      action_schedule?: ResourceClaimSpecResourceActionSchedule;
      check_status_request_timestamp?: string;
      desired_state?: string;
    };
  };
  metadata?: unknown;
  data?: unknown;
};

export interface ResourceClaimSpecResource {
  name?: string;
  provider?: K8sObjectReference;
  template: ResourceClaimSpecResourceTemplate;
}

export interface ResourceHandleStatus {
  ready?: boolean;
  healthy?: boolean;
}

export interface ResourceHandle extends K8sObject {
  spec: ResourceHandleSpec;
  status?: ResourceHandleStatus;
}

export interface ResourceHandleList {
  items: ResourceHandle[];
  metadata: K8sObjectListMeta;
}

export interface ResourceHandleSpec {
  lifespan?: ResourceHandleSpecLifespan;
  resourceClaim?: K8sObjectReference;
  resourcePool?: K8sObjectReference;
  resources: ResourceHandleSpecResource[];
}

export interface ResourceHandleSpecLifespan {
  default: string;
  end: string;
  maximum: string;
  relativeMaximum: string;
}

export interface ResourceHandleSpecResource {
  name?: string;
  provider: K8sObjectReference;
  reference?: K8sObjectReference;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  template?: any;
}

export interface ResourcePool extends K8sObject {
  spec: ResourcePoolSpec;
}

export interface ResourcePoolList {
  metadata: K8sObjectListMeta;
  items: ResourcePool[];
}

export interface ResourcePoolSpec {
  lifespan?: ResourcePoolSpecLifespan;
  minAvailable: number;
  resources: ResourcePoolSpecResource[];
  deleteUnhealthyResourceHandles?: boolean;
  maxUnready?: number;
}

export interface ResourcePoolSpecLifespan {
  default: string;
  maximum: string;
  relativeMaximum: string;
  unclaimed: string;
}

export interface ResourcePoolSpecResource {
  name?: string;
  provider: K8sObjectReference;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  template?: any;
}

export interface ResourcePoolScaling extends K8sObject {
  spec: ResourcePoolScalingSpec;
  status?: ResourcePoolScalingStatus;
}

export interface ResourcePoolScalingSpec {
  at?: string;
  count: number;
  resourcePool: {
    name: string;
  };
}

export interface ResourcePoolScalingStatus {
  count?: number;
  state?: string;
}

export interface TenantClusterPool extends K8sObject {
  spec: TenantClusterPoolSpec;
  status?: TenantClusterPoolStatus;
}

export interface TenantClusterPoolSpec {
  clusterProvisioning: {
    provider: { name: string; parameterValues?: Record<string, unknown> };
  };
  enabled?: boolean;
  maxClusters?: number;
  minClusters?: number;
  minAvailableSandboxPlacements?: number;
  sandboxHost?: {
    annotations: Record<string, string>;
    max_placements: number;
    max_cpu_usage_percentage?: number;
    max_memory_usage_percentage?: number;
    quota_required?: boolean;
    deployer_admin_sa_token_refresh_interval?: string;
    deployer_admin_sa_token_target_var?: string;
    deployer_admin_sa_token_ttl?: string;
  };
  tenantPools?: Array<{
    minAvailable?: number;
    provider: { name: string; parameterValues?: Record<string, unknown> };
  }>;
}

export interface TenantClusterPoolStatus {
  clusters?: TenantClusterPoolStatusCluster[];
  diffBase?: string;
  kopf?: Record<string, unknown>;
}

export interface TenantClusterPoolStatusCluster {
  name?: string;
  resourceClaimName: string;
  sandboxApiState: 'pending' | 'available' | 'disabled' | 'removed';
}

export interface TenantClusterPoolList {
  items: TenantClusterPool[];
  metadata: K8sObjectListMeta;
}

export interface ResourceProvider extends K8sObject {
  spec: ResourceProviderSpec;
}

export interface ResourceProviderList {
  items: ResourceProvider[];
  metadata: K8sObjectListMeta;
}

export interface ResourceProviderSpec {
  default?: unknown;
  lifespan?: ResourceProviderSpecLifespan;
  matchIgnore?: string[];
  override?: unknown;
  resourceRequiresClaim?: boolean;
  template?: ResourceProviderSpecTemplate;
  updateFilters?: ResourceProviderSpecUpdateFilter[];
  validation?: ResourceProviderSpecValidation;
}

export interface ResourceProviderSpecLifespan {
  default: string;
  maximum: string;
  relativeMaximum: string;
  end?: string;
  start?: string;
}

export type ResourceClaimStatusLifespan = ResourceProviderSpecLifespan;

export type CatalogItemSpecLifespan = ResourceProviderSpecLifespan;

export type CatalogItemSpecLastUpdate = {
  git: {
    author: string;
    committer: string;
    hash: string;
    message: string;
    when_author: string;
    when_committer: string;
  };
};

export type CatalogItemSpecSupportedActions = {
  start?: { timeEstimate?: string };
  stop?: { timeEstimate?: string };
  status?: { timeEstimate?: string };
  destroy?: { timeEstimate?: string };
  provision?: { timeEstimate?: string };
};

export type CatalogItemSpecRuntime = {
  default: string;
  maximum: string;
};

export interface ResourceProviderSpecTemplate {
  enable?: boolean;
}

export interface ResourceProviderSpecUpdateFilter {
  allowedOps?: string[];
  pathMatch: string;
}

export interface ResourceProviderSpecValidation {
  openAPIV3Schema?: unknown;
}

export interface ServiceNamespace {
  displayName: string;
  name: string;
  requester?: string;
}

export type User = K8sObject;

export interface UserList {
  items: User[];
  metadata: K8sObjectListMeta;
}

export interface Workshop extends K8sObject {
  spec: WorkshopSpec;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  status?: any;
}

export interface WorkshopList {
  items: Workshop[];
  metadata: K8sObjectListMeta;
}

export interface WorkshopProvision extends K8sObject {
  spec: WorkshopProvisionSpec;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  status?: any;
}

export interface WorkshopProvisionList {
  items: WorkshopProvision[];
  metadata: K8sObjectListMeta;
}

export interface WorkshopProvisionSpec {
  catalogItem: {
    name: string;
    namespace: string;
  };
  concurrency: number;
  count: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  parameters: any;
  startDelay?: number;
  workshopName: string;
  resourcePool?: string;
  lifespan?: {
    start?: string;
    end?: string;
  };
  autoDetach?: {
    when: string;
  };
}

export interface WorkshopSpec {
  accessPassword?: string;
  description?: string;
  displayName?: string;
  multiuserServices?: boolean;
  openRegistration?: boolean;
  provisionDisabled?: boolean;
  labUserInterface?: { redirect?: boolean };
  actionSchedule?: {
    stop?: string;
    start?: string;
  };
  lifespan?: {
    end?: string;
    start?: string;
    readyBy?: string;
    maximum?: string;
    relativeMaximum?: string;
  };
}

/** Reported by workshop-manager / selfpacedlab-manager when they stop creating replacement instances. */
export interface BackfillHalt {
  reason?: 'FailureThreshold' | 'PreProvisionFailureBackoff' | string;
  message?: string;
}

/** `status.backfillHalted` on a Workshop or SelfPacedLab, keyed by WorkshopProvision / SelfPacedLabProvisionItem name. */
export type BackfillHaltedStatus = Record<string, BackfillHalt | null | undefined> | null | undefined;

export interface SelfPacedLab extends K8sObject {
  spec: SelfPacedLabSpec;
  status?: {
    poolCount?: {
      ready?: number;
      provisioning?: number;
      assigned?: number;
      failed?: number;
      preProvisionFailed?: number;
    };
    backfillHalted?: BackfillHaltedStatus;
    selfPacedLabURL?: string;
  };
}

export interface SelfPacedLabList {
  items: SelfPacedLab[];
  metadata: K8sObjectListMeta;
}

export interface SelfPacedLabSpec {
  accessPassword?: string;
  description?: string;
  displayName?: string;
  lifespan?: {
    start?: string;
    end?: string;
  };
  openRegistration?: boolean;
}

export interface SelfPacedLabProvisionItem extends K8sObject {
  spec: SelfPacedLabProvisionItemSpec;
  status?: {
    readyCount?: number;
    provisioningCount?: number;
    assignedCount?: number;
    failedCount?: number;
    preProvisionFailedCount?: number;
    backfillHalted?: BackfillHalt | null;
  };
}

export interface SelfPacedLabProvisionItemSpec {
  assignedLifespan: string;
  catalogItem: {
    name: string;
    namespace: string;
  };
  concurrency?: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped k8s/API payload; consumers access nested fields directly
  parameters?: any;
  poolSize: number;
  selfPacedLabName: string;
  startDelay?: number;
  unassignedLifespan: string;
}

export interface SelfPacedLabUserAssignmentSpec {
  data?: Record<string, unknown>;
  messages?: string;
  resourceClaimName?: string;
  userName?: string;
  selfPacedLabName: string;
  labUserInterface?: {
    data?: object;
    method?: string;
    url: string;
    redirect?: boolean;
  };
  assignment?: {
    email: string;
  };
}

export interface SelfPacedLabUserAssignment extends K8sObject {
  spec: SelfPacedLabUserAssignmentSpec;
  status?: unknown;
}

export interface SelfPacedLabUserAssignmentList {
  metadata: K8sObjectListMeta;
  items: SelfPacedLabUserAssignment[];
}

export interface WorkshopUserAssignmentList {
  metadata: K8sObjectListMeta;
  items: WorkshopUserAssignment[];
}

export interface ServiceAccessConfig extends K8sObject {
  spec: ServiceAccessConfigSpec;
  status?: ServiceAccessConfigStatus;
}

export interface ServiceAccessConfigSpec {
  kind: 'ResourceClaim' | 'SelfPacedLab' | 'Workshop';
  name: string;
  users?: Array<{ name: string }>;
}

export interface ServiceAccessConfigStatus {
  serviceAccesses?: Array<{
    name: string;
    namespace: string;
  }>;
}

export interface ServiceAccessConfigList {
  items: ServiceAccessConfig[];
  metadata: K8sObjectListMeta;
}

export interface ServiceAccess extends K8sObject {
  spec: ServiceAccessSpec;
}

export interface ServiceAccessSpec {
  kind: 'ResourceClaim' | 'SelfPacedLab' | 'Workshop';
  name: string;
  namespace: string;
}

export interface ServiceAccessList {
  items: ServiceAccess[];
  metadata: K8sObjectListMeta;
}

export interface WorkshopUserAssignmentSpec {
  data?: Record<string, unknown>;
  messages?: string;
  resourceClaimName?: string;
  userName?: string;
  workshopName: string;
  labUserInterface?: {
    data?: object;
    method?: string;
    url: string;
    redirect?: boolean;
  };
  assignment?: {
    email: string;
    /** UTC timestamp of when the seat was claimed by or assigned to this email. */
    assignedAt?: string;
  };
}
export interface WorkshopUserAssignment extends K8sObject {
  spec: WorkshopUserAssignmentSpec;
  status?: unknown;
}

export interface MultiWorkshop extends K8sObject {
  spec: MultiWorkshopSpec;
  status?: unknown;
}

export interface MultiWorkshopList {
  items: MultiWorkshop[];
  metadata: K8sObjectListMeta;
}

export interface MultiWorkshopSpec {
  name?: string;
  displayName: string;
  description?: string;
  backgroundImage?: string;
  logoImage?: string;
  startDate: string;
  endDate: string;
  readyByDate?: string;
  numberSeats?: number;
  salesforceItems?: Array<{ id: string; type: SfdcType }>;
  purpose?: string;
  'purpose-activity'?: string;
  assets?: MultiWorkshopAsset[];
}

export interface MultiWorkshopAsset {
  key: string;
  name: string; // Required asset name
  namespace?: string; // Not required for external assets
  displayName?: string;
  description?: string;
  workshopId?: string;
  url?: string; // For external workshops
  type?: 'Workshop' | 'external' | 'SelfPacedLab'; // Asset type
  platform?: string;
}

export type Session = {
  lifetime: number;
  token: string;
  impersonateUser: string;
  admin: boolean;
  consoleURL: string;
  groups: string[];
  roles: string[];
  interface: string;
  user: string;
  fullName: string;
  catalogNamespaces: CatalogNamespace[];
  serviceNamespaces: ServiceNamespace[];
  userNamespace: UserNamespace;
};
export type CostTracker = {
  lastRequest: string;
  estimatedCost?: number;
  lastUpdate?: string;
};

export type Nullable<T> = T | null;

export type IAppRouteAccessControl = 'admin';
export type IAppRoute = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- route components have heterogeneous props; FC<any> is needed for assignability
  component: LazyExoticComponent<FC<any>>;
  path: string;
  title: string;
  accessControl?: IAppRouteAccessControl;
};

export type ResourceType =
  | 'CATALOG_ITEM'
  | 'CATALOG_ITEM_ORDERS'
  | 'CATALOG_ITEM_ORDER'
  | 'CATALOG_ITEM_ORDER_APPROVALS'
  | 'CATALOG_ITEM_ORDER_APPROVAL'
  | 'ASSET_METRICS'
  | 'CATALOG_ITEMS'
  | 'CATALOG_ITEM_INCIDENTS'
  | 'CATALOG_ITEM_LAST_INCIDENT'
  | 'CATALOG_ITEMS_ACTIVE_INCIDENTS'
  | 'RESOURCE_CLAIMS'
  | 'RESOURCE_CLAIM'
  | 'NAMESPACES'
  | 'WORKSHOP'
  | 'WORKSHOPS'
  | 'MULTIWORKSHOP'
  | 'PUBLIC_MULTIWORKSHOP'
  | 'MULTIWORKSHOPS'
  | 'WORKSHOP_PROVISIONS'
  | 'RESOURCE_HANDLE'
  | 'RESOURCE_HANDLES'
  | 'RESOURCE_POOL'
  | 'RESOURCE_POOLS'
  | 'RESOURCE_PROVIDERS'
  | 'RESOURCE_PROVIDER'
  | 'ANARCHY_ACTION'
  | 'ANARCHY_ACTIONS'
  | 'ANARCHY_SUBJECT'
  | 'ANARCHY_SUBJECTS'
  | 'ANARCHY_RUN'
  | 'ANARCHY_RUNS'
  | 'ANARCHY_GOVERNORS'
  | 'ANARCHY_GOVERNOR'
  | 'INCIDENTS'
  | 'INCIDENT'
  | 'RATING'
  | 'RATINGS_HISTORY'
  | 'USER_RATING'
  | 'WORKSHOP_SUPPORT'
  | 'WORKSHOP_USER_ASSIGNMENTS'
  | 'SFDC_ACCOUNTS'
  | 'SFDC_BY_ACCOUNT'
  | 'FAVORITES'
  | 'FAVORITES_DELETE'
  | 'EXTERNAL_ITEM_REQUEST'
  | 'USAGE_COST_REQUEST'
  | 'USAGE_COST_WORKSHOP'
  | 'CATALOG_ITEM_CHECK_AVAILABILITY';

export type ServiceActionActions = 'start' | 'stop' | 'delete' | 'rate' | 'retirement';

export type ResourceClaimWithCollaborator = ResourceClaim & {
  isCollaborator?: boolean;
};

export type WorkshopWithResourceClaims = Workshop & {
  resourceClaims?: ResourceClaim[];
  isCollaborator?: boolean;
};
export type SelfPacedLabWithResourceClaims = SelfPacedLab & {
  resourceClaims?: ResourceClaim[];
  isCollaborator?: boolean;
};
export type Service = ResourceClaimWithCollaborator | WorkshopWithResourceClaims | SelfPacedLabWithResourceClaims;

export interface WhiteGloveRequest extends K8sObject {
  spec: WhiteGloveRequestSpec;
}

export interface WhiteGloveRequestSpec {
  catalogItemNames?: string[];
  catalogItemNamespace?: string;
  displayName?: string;
  purpose?: string;
  activity?: string;
  explanation?: string;
  numberOfUsers?: number;
  eventDate?: string;
  eventEndDate?: string;
  notes?: string;
  slackChannel?: string;
  salesforceItems?: Array<{ id: string; type: 'campaign' | 'project' | 'opportunity' }>;
  shareWith?: string[];
  deliveryMode?: 'virtual' | 'on-site' | 'hybrid';
  audienceType?: 'external-customers' | 'internal-redhat' | 'partners';
}

export interface WhiteGloveRequestList {
  items: WhiteGloveRequest[];
  metadata: K8sObjectListMeta;
}

export type Incident = {
  id: number;
  incident_type: 'general';
  interface: string;
  level: 'info' | 'warning' | 'critical';
  message: string;
  status: 'active' | 'resolved';
  is_highlighted: boolean;
  created_at: string;
  updated_at: string;
};

export type TPurposeOpts = {
  name: string;
  description: string;
  activity: string;
  sfdcRequired: boolean;
  requireUserInput?: boolean;
  requiredRoles?: string[];
}[];

export type AssetMetrics = {
  assetName: string;
  assetUuid: string;
  averageCostPerProvision: number;
  averageLifetimeCostByHour: number;
  averageLifetimeCostPerHourPerExperience: number;
  averageLifetimeHour: number;
  averageProvisionHour: number;
  averageRating: number;
  averageRuntimeCostByHour: number;
  averageRuntimeCostPerHourPerExperience: number;
  averageRuntimeHour: number;
  lifetimeHoursTotal: number;
  medianCostPerProvision: number;
  medianCostPerProvisionPerHour: number;
  medianLifetimeCostByHour: number;
  medianProvisionHour: number;
  medianRuntimeCostByHour: number;
  provisionHoursTotal: number;
  provisionsTotal: number;
  ratingsTotal: number;
  runtimeHoursTotal: number;
  stddevCostPerProvision: number;
  stddevCostPerProvisionPerHour: number;
  stddevLifetimeCostByHour: number;
  stddevProvisionHour: number;
  stddevRuntimeCostByHour: number;
  usageAmountTotal: number;
  userExperiencesTotal: number;
};

export type Opportunity = {
  id: string;
  close_date: string;
  is_closed: boolean;
  is_valid: boolean;
  name: string;
};

export type SalesforceAccount = {
  id: string;
  name: string;
  is_valid: boolean;
};

export type SfdcType = 'campaign' | 'project' | 'opportunity';

export type Bookmark = {
  asset_uuid: string;
};
export type BookmarkList = {
  bookmarks: Bookmark[];
};
export type ProvisionUsageCost = {
  anarchy_subject_name: string;
  anarchy_subject_namespace: string;
  cloud_provider: string;
  current_month_cost: string;
  last_request: string;
  last_update: string;
  provision_uuid: string;
  provisioned_at: string;
  retired_at: string;
  total_cost: number;
};
export type RequestUsageCost = {
  current_month_cost: number;
  last_request: string;
  last_update: string;
  provision_costs: ProvisionUsageCost[];
  request_id: string;
  total_cost: number;
  workshop_id: string;
};
export interface SalesforceItem {
  type: 'campaign' | 'project' | 'opportunity';
  id: string;
}
export interface UserActivityItem {
  request_id: string;
  workshop_id: string;
  requested_at: string;
  provisioned_at: string;
  retired_at: string | null;
  lifetime_interval: string;
  display_name: string;
  category: string;
  resourceclaim_name: string;
  resourceclaim_namespace: string;
  user_experiences: number;
  catalog: {
    asset_uuid: string;
    name: string;
    display_name: string;
    category: string;
  };
  costs: {
    usage_amount: number;
    chargeback_amount: number;
    chargeback_user_amount: number;
    chargeback_cost_center: number;
    chargeback_user: boolean;
  };
  requester: {
    user_id: number;
    email: string;
    full_name: string;
    username: string;
    employee_number: number;
    supervisor_number: number;
    last_login: string;
    rhat_job_title: string;
    jobfamily: string;
    title: string;
    geo: string;
    cost_center: number;
    is_manager: boolean;
  };
  sales_items: Array<{
    sales_number: string;
    sales_type: string;
  }>;
}

export interface UserActivityResponse {
  email: string;
  page: number;
  page_size: number;
  total_items: number;
  total_pages: number;
  total_usage_amount: number;
  total_chargeback_amount: number;
  total_user_experiences: number;
  total_chargeback_user: number;
  items: UserActivityItem[];
}

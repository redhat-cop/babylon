import { convert } from '@asciidoctor/core'; // Use asciidoctor to translate descriptions
import dompurify from 'dompurify'; // Use dompurify to make asciidoctor output safe
import type {
  AccessControl,
  AnarchySubject,
  CatalogItem,
  CatalogNamespace,
  K8sObject,
  Namespace,
  Nullable,
  ResourceClaim,
  SalesforceItem,
  SelfPacedLab,
  Service,
  ServiceNamespace,
  TPurposeOpts,
  Workshop,
} from '@app/types';

export const GPTE_DOMAIN = 'gpte.redhat.com';
export const BABYLON_DOMAIN = 'babylon.gpte.redhat.com';
export const DEMO_DOMAIN = 'demo.redhat.com';
export const CATALOG_MANAGER_DOMAIN = `catalog-manager.${DEMO_DOMAIN}`;

// 8 hours in milliseconds - lead time before ready-by date when provisioning starts
export const READY_BY_LEAD_TIME_MS = 8 * 60 * 60 * 1000;

// Force all links to target new window and not pass unsafe attributes
dompurify.addHook('afterSanitizeAttributes', function (node) {
  if (node.tagName == 'A' && node.getAttribute('href')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

export function displayName(item: K8sObject | CatalogNamespace | ServiceNamespace): string {
  if (!item) {
    return '';
  }
  const k8sObject = item as ResourceClaim | Workshop | CatalogItem;
  const catalog = item as CatalogNamespace;
  if (k8sObject.kind === 'ResourceClaim') {
    const _item = k8sObject as ResourceClaim;
    const catalogItemName = _item.metadata.labels?.[`${BABYLON_DOMAIN}/catalogItemName`];
    const catalogItemDisplayName = _item.metadata.annotations?.[`${BABYLON_DOMAIN}/catalogItemDisplayName`];

    if (
      Array.isArray(_item.spec.resources) &&
      _item.spec.resources.length > 0 &&
      _item.spec.resources[0].provider?.name === 'babylon-service-request-configmap'
    ) {
      if (catalogItemName && catalogItemDisplayName && _item.metadata.name === catalogItemName) {
        return `${catalogItemDisplayName} Service Request`;
      } else if (catalogItemName && catalogItemDisplayName && _item.metadata.name.startsWith(catalogItemName)) {
        return `${catalogItemDisplayName} Service Request - ${_item.metadata.name.substring(
          1 + catalogItemName.length,
        )}`;
      } else {
        return `${_item.metadata.name} Service Request`;
      }
    } else {
      if (catalogItemName && catalogItemDisplayName && _item.metadata.name === catalogItemName) {
        return catalogItemDisplayName;
      } else if (catalogItemName && catalogItemDisplayName && _item.metadata.name.startsWith(catalogItemName.split('.').slice(0, -1).join('.'))) {
        return `${catalogItemDisplayName} - ${_item.metadata.name.slice(-5)}`;
      } else if (catalogItemName && catalogItemDisplayName && _item.metadata.name.startsWith(catalogItemName)) {
        return `${catalogItemDisplayName} - ${_item.metadata.name.slice(-5)}`;
      }  else {
        return _item.metadata.name;
      }
    }
  } else if (k8sObject.kind === 'Workshop') {
    const _item = k8sObject as Workshop;
    const catalogItemName = _item.metadata.labels?.[`${BABYLON_DOMAIN}/catalogItemName`];
    const catalogItemDisplayName = _item.spec?.displayName;
    if (catalogItemName && catalogItemDisplayName && _item.metadata.name === catalogItemName) {
      return catalogItemDisplayName;
    } else if (catalogItemName && catalogItemDisplayName && _item.metadata.name.startsWith(catalogItemName.replace(/\./g, "-"))) {
      return `${catalogItemDisplayName} - ${_item.metadata.name.substring(1 + catalogItemName.length)}`;
    } else if (catalogItemName && catalogItemDisplayName && _item.metadata.name.startsWith(catalogItemName)) {
      return `${catalogItemDisplayName} - ${_item.metadata.name.substring(1 + catalogItemName.length)}`;
    } else {
      return _item.metadata.name;
    }
  } else if (k8sObject.kind === 'CatalogItem') {
    const _item = k8sObject as CatalogItem;
    return _item.spec.displayName;
  } else if (k8sObject.kind === 'SelfPacedLab') {
    const _item = k8sObject as SelfPacedLab;
    return _item.spec?.displayName || _item.metadata.name;
  } else {
    return (
      k8sObject.metadata?.annotations?.[`${BABYLON_DOMAIN}/displayName`] ||
      k8sObject.metadata?.annotations?.[`${BABYLON_DOMAIN}/display-name`] ||
      k8sObject.metadata?.annotations?.['openshift.io/display-name'] ||
      catalog.displayName ||
      k8sObject.metadata?.name ||
      catalog.name
    );
  }
}

export function randomString(length: number): string {
  // Restrict to characters that are easy to read and unlikely to be mistyped
  const characters = '23456789abcdefghjkmnpqrstuzwxyz';
  let text = '';
  for (let i = 0; i < length; i++) {
    text += characters.charAt(Math.floor(Math.random() * characters.length));
  }
  return text;
}

export function recursiveAssign(target: object, source: object): void {
  for (const [k, v] of Object.entries(source)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
      continue;
    }
    if (
      v !== null &&
      typeof v === 'object' &&
      Object.prototype.hasOwnProperty.call(target, k) &&
      target[k] !== null &&
      typeof target[k] === 'object'
    ) {
      recursiveAssign(target[k], v);
    } else {
      target[k] = v;
    }
  }
}

export type RenderContentOpt = {
  allowIFrame?: boolean;
  format?: 'asciidoc' | 'html';
  vars?: object;
};

export async function renderContent(content: string, options: RenderContentOpt = {}): Promise<string> {
  const sanitize_opt = {
    ADD_TAGS: [],
    ADD_ATTR: [],
    CUSTOM_ELEMENT_HANDLING: {
      tagNameCheck: null, // no custom elements are allowed
      attributeNameCheck: null, // default / standard attribute allow-list is used
      allowCustomizedBuiltInElements: false, // no customized built-ins allowed
    },
  };
  if (options.allowIFrame) {
    sanitize_opt.ADD_TAGS.push('iframe');
    sanitize_opt.ADD_ATTR.push('allowfullscreen', 'frameborder');
  }
  if (options.format === 'html') {
    return dompurify.sanitize(content, sanitize_opt);
  } else {
    const html = await convert(content || '', { attributes: options.vars });
    if (typeof html !== 'string') throw new Error('Asciidoctor did not return HTML');
    return dompurify.sanitize(html.replace(/&#8203;/gi, '-'), sanitize_opt);
  }
}

export function checkAccessControl(
  accessConfig: AccessControl,
  groups: string[],
  isAdmin: boolean = false,
): 'allow' | 'viewOnly' | 'deny' {
  if (!accessConfig || isAdmin) {
    return 'allow';
  }
  if ((accessConfig.denyGroups || []).filter((group) => groups.includes(group)).length > 0) {
    return 'deny';
  }
  if ((accessConfig.allowGroups || []).filter((group) => groups.includes(group)).length > 0) {
    return 'allow';
  }
  if ((accessConfig.viewOnlyGroups || []).filter((group) => groups.includes(group)).length > 0) {
    return 'viewOnly';
  }
  return 'deny';
}

export function checkResourceClaimCanStart(resourceClaim: ResourceClaim): boolean {
  if (
    resourceClaim.status?.summary?.state === 'started' ||
    resourceClaim.status?.summary?.state === 'start-pending' ||
    resourceClaim.status?.summary?.state === 'start-scheduled' ||
    resourceClaim.status?.summary?.state === 'staring'
  ) {
    return false;
  }
  return !!(resourceClaim?.status?.resources || []).find((r) => {
    const state = r.state;
    if (!state) {
      return false;
    }
    return canExecuteAction(state, 'start');
  });
}

export function checkResourceClaimCanStop(resourceClaim: ResourceClaim): boolean {
  if (
    resourceClaim.status?.summary?.state === 'stopped' ||
    resourceClaim.status?.summary?.state === 'stop-scheduled' ||
    resourceClaim.status?.summary?.state === 'stop-pending' ||
    resourceClaim.status?.summary?.state === 'stopping'
  ) {
    return false;
  }
  return !!(resourceClaim?.status?.resources || []).find((r) => {
    const state = r.state;
    if (!state) {
      return false;
    }
    return canExecuteAction(state, 'stop');
  });
}

export function checkResourceClaimCanRate(resourceClaim: ResourceClaim): boolean {
  if (resourceClaim.status?.summary?.state === 'started' || resourceClaim.status?.summary?.state === 'stopped') {
    return true;
  }
  return !!(resourceClaim?.status?.resources || []).find((r, idx) => {
    const state = r.state;
    const template = resourceClaim.spec.resources?.[idx]?.template;
    if (!state || !template) {
      return false;
    }
    const notReadyStates = [
      'new',
      'requesting',
      'initializing',
      'starting',
      'stop-error',
      'provision-pending',
      'provisioning',
      'requesting',
      'provision-canceled',
    ];
    const currentState = state?.spec?.vars?.current_state;
    if (currentState && (currentState.endsWith('-failed') || notReadyStates.includes(currentState))) {
      return false;
    }
    return true;
  });
}

export function isResourceClaimPartOfWorkshop(resourceClaim: ResourceClaim) {
  if (!resourceClaim || !resourceClaim.metadata?.ownerReferences) return false;
  return resourceClaim.metadata.ownerReferences.filter((x) => x.kind === 'WorkshopProvision' || x.kind === 'Workshop')
    .length > 0;
}

export function isResourceClaimPartOfSelfPacedLab(resourceClaim: ResourceClaim) {
  if (!resourceClaim || !resourceClaim.metadata?.labels) return false;
  return !!resourceClaim.metadata.labels[`${BABYLON_DOMAIN}/selfpacedlab`];
}

export function isWorkshopPartOfResourceClaim(workshop: Workshop) {
  if (!workshop || !workshop.metadata?.ownerReferences) return false;
  return workshop.metadata.ownerReferences.filter((x) => x.kind === 'ResourceClaim').length > 0;
}

export function getStageFromK8sObject(k8sObject: K8sObject): 'dev' | 'test' | 'event' | 'prod' {
  if (!k8sObject) return null;
  const name = k8sObject.metadata.name;
  if (!name) return null;
  
  const validStages = ['dev', 'test', 'event', 'prod'];
  
  // First, check if name contains dots (e.g., "sandboxes-gpte.rosa-uplift.dev" or "openshift-cnv.etx-ansible.dev-jxlj8")
  if (name.includes('.')) {
    const dotSegments = name.split('.');
    const lastDotSegment = dotSegments[dotSegments.length - 1];
    
    // Check if the last dot segment contains a valid stage directly
    if (validStages.includes(lastDotSegment)) {
      return lastDotSegment as 'dev' | 'test' | 'event' | 'prod';
    }
    
    // Check if the last dot segment contains a stage followed by a random suffix (e.g., "dev-jxlj8")
    if (lastDotSegment.includes('-')) {
      const hyphenSegments = lastDotSegment.split('-');
      const firstHyphenSegment = hyphenSegments[0];
      if (validStages.includes(firstHyphenSegment)) {
        return firstHyphenSegment as 'dev' | 'test' | 'event' | 'prod';
      }
    }
  }
  
  // Fall back to hyphen-based logic for names like "sandboxes-gpte-enhancing-developer-dev-67lgt"
  const nameSegments = name.split('-');
  if (nameSegments.length < 2) return null;
  
  // check the second-to-last segment
  if (nameSegments.length >= 2) {
    const secondToLastSegment = nameSegments[nameSegments.length - 2];
    if (validStages.includes(secondToLastSegment)) {
      return secondToLastSegment as 'dev' | 'test' | 'event' | 'prod';
    }
  }
  
  return null;
}

export function formatDuration(ms: number): string {
  const absoluteMs = Math.abs(ms);
  const time = {
    day: Math.floor(absoluteMs / 86400000),
    hour: Math.floor(absoluteMs / 3600000) % 24,
    minute: Math.floor(absoluteMs / 60000) % 60,
    second: Math.floor(absoluteMs / 1000) % 60,
    millisecond: Math.floor(absoluteMs) % 1000,
  };
  return Object.entries(time)
    .filter((val) => val[1] !== 0)
    .map(([key, val]) => `${val} ${key}${val !== 1 ? 's' : ''}`)
    .join(', ');
}

export function keywordMatch(service: Service, keyword: string): boolean {
  const keywordLowerCased = keyword.toLowerCase();
  const resourceHandleName = service.status?.resourceHandle?.name;
  const guid = resourceHandleName ? resourceHandleName.replace(/^guid-/, '') : null;
  if (service.metadata.name.includes(keywordLowerCased)) {
    return true;
  }
  if (displayName(service).toLowerCase().includes(keywordLowerCased)) {
    return true;
  }
  if (guid && guid.includes(keywordLowerCased)) {
    return true;
  }
  return false;
}

/**
 * Returns the name of the Workshop that owns this object (e.g. a TenantClusterPool created
 * by the workshop-manager for a WorkshopProvision), or null if it is not workshop-owned.
 */
export function getWorkshopOwnerName(obj?: K8sObject): string | null {
  return obj?.metadata?.labels?.[`${BABYLON_DOMAIN}/workshop`] || null;
}

export const compareK8sObjects = (obj1?: K8sObject, obj2?: K8sObject): boolean => {
  return compareK8sObjectsArr(obj1 ? Array.of(obj1) : null, obj2 ? Array.of(obj2) : null);
};

export const compareK8sObjectsArr = (obj1?: K8sObject[], obj2?: K8sObject[]): boolean => {
  function areMapsEqual(map1: Map<string, string>, map2: Map<string, string>) {
    let testVal: string;
    if (map1.size !== map2.size) {
      return false;
    }
    for (const [key, val] of map1) {
      testVal = map2.get(key);
      // in cases of an undefined value, make sure the key
      // actually exists on the object so there are no false positives
      if (testVal !== val || (testVal === undefined && !map2.has(key))) {
        return false;
      }
    }
    return true;
  }
  if ((!obj1 && obj2) || (obj1 && !obj2)) return false;
  if (obj1 !== obj2) {
    const map1 = new Map<string, string>();
    const map2 = new Map<string, string>();
    if (obj1) obj1.forEach((i: K8sObject) => map1.set(i.metadata.uid, i.metadata.resourceVersion));
    if (obj2) obj2.forEach((i: K8sObject) => map2.set(i.metadata.uid, i.metadata.resourceVersion));
    return areMapsEqual(map1, map2);
  }
  return true;
};

export const FETCH_BATCH_LIMIT = 100;

export function stripHtml(html: string): string {
  const tmp = document.createElement('DIV');
  tmp.innerHTML = html;
  return tmp.textContent || tmp.innerText || '';
}

// Catalog namespaces that must not be offered when selecting catalog items for a White Glove request
export const WHITE_GLOVE_EXCLUDED_CATALOG_NAMESPACES = ['babylon-catalog-dev', 'babylon-catalog-test'];

export function getWhiteGloved(d?: ResourceClaim | Workshop): boolean {
  if (!d || !d.metadata?.labels?.[`${DEMO_DOMAIN}/white-glove`]) return false;
  return d.metadata?.labels?.[`${DEMO_DOMAIN}/white-glove`] === 'true';
}

export function compareStringDates(stringDate1: string, stringDate2: string): number {
  const date1 = new Date(stringDate1).getTime();
  const date2 = new Date(stringDate2).getTime();
  return Math.abs(date1 - date2);
}

export function getLang(): string {
  if (navigator.languages != undefined) return navigator.languages[0];
  return navigator.language || 'en-US';
}

export function isLabDeveloper(groups: string[]): boolean {
  if (!groups) return false;
  return groups.includes('rhpds-devs');
}

export function CSVToArray(strData: string, strDelimiter = ','): string[][] {
  const objPattern = new RegExp(
    '(\\' + strDelimiter + '|\\r?\\n|\\r|^)' + '(?:"([^"]*(?:""[^"]*)*)"|' + '([^"\\' + strDelimiter + '\\r\\n]*))',
    'gi',
  );
  const arrData: string[][] = [[]];
  let arrMatches: RegExpExecArray | null;
  while ((arrMatches = objPattern.exec(strData))) {
    const strMatchedDelimiter = arrMatches[1];
    if (strMatchedDelimiter.length && strMatchedDelimiter !== strDelimiter) {
      arrData.push([]);
    }
    let strMatchedValue: Nullable<string>;
    if (arrMatches[2]) {
      strMatchedValue = arrMatches[2].replace(new RegExp('""', 'g'), '"');
    } else {
      strMatchedValue = arrMatches[3];
    }
    arrData[arrData.length - 1].push(strMatchedValue);
  }
  return arrData;
}

/** Serialize rows to RFC 4180 CSV. Every field is quoted; embedded quotes are doubled. */
export function arrayToCSV(rows: (string | null | undefined)[][]): string {
  return rows.map((row) => row.map((value) => `"${(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
}

export function downloadCSV(csv: string, filename: string): void {
  const url = window.URL.createObjectURL(new Blob([csv], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.style.display = 'none';
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
}

export function canExecuteAction(
  anarchySubject: AnarchySubject,
  action: 'start' | 'stop' | 'status' | 'provision' | 'destroy',
): boolean {
  if (action === 'status') {
    if (!anarchySubject?.status?.towerJobs?.provision?.completeTimestamp) {
      return false;
    }
  }
  return anarchySubject?.status?.supportedActions && action in anarchySubject.status.supportedActions;
}

export function escapeRegex(string: string) {
  return string.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
}

export function stripTags(unStrippedHtml: string) {
  if (!unStrippedHtml) return '';

  let sanitizedInput = unStrippedHtml;
  let previousValue: string;
  do {
    previousValue = sanitizedInput;
    sanitizedInput = sanitizedInput.replace(/<!--[\s\S]*?-->/g, '');
  } while (sanitizedInput !== previousValue);

  const parseHTML = new DOMParser().parseFromString(
    dompurify.sanitize(sanitizedInput.replace(/(\r\n|\n|\r)/gm, '')),
    'text/html',
  );
  return parseHTML.body.textContent || '';
}

export function namespaceToServiceNamespaceMapper(ns: Namespace): ServiceNamespace {
  return {
    name: ns.metadata.name,
    displayName: ns.metadata.annotations?.['openshift.io/display-name'] || ns.metadata.name,
    requester: ns.metadata.annotations?.['openshift.io/requester'],
  };
}

export function generateRandom5CharsSuffix() {
  const validChars = 'bcdfghjklmnpqrstvwxz2456789';
  let result = '';
  const length = 5;

  for (let i = 0; i < length; i++) {
    const randomIndex = Math.floor(Math.random() * validChars.length);
    result += validChars[randomIndex];
  }

  return result;
}

export function calculateUptimePercentage(downtimeHours: number) {
  const date = new Date();
  date.setMonth(date.getMonth() - 3);
  const currentTime = new Date().getTime();
  // Calculate the total uptime period in hours
  const totalTimeHours = (currentTime - date.getTime()) / (1000 * 60 * 60);
  // Ensure that downtime does not exceed total time
  const uptimeHours = Math.max(0, totalTimeHours - downtimeHours);
  const uptimePercentage = (uptimeHours / totalTimeHours) * 100;

  return uptimePercentage;
}

/**
 * Parses Salesforce items from the new JSON array format
 * Falls back to legacy single annotation format for backward compatibility
 */
export function parseSalesforceItems(annotations: Record<string, string>): SalesforceItem[] {
  const salesforceItemsAnnotation = annotations[`${DEMO_DOMAIN}/salesforce-items`];
  
  if (salesforceItemsAnnotation) {
    try {
      return JSON.parse(salesforceItemsAnnotation);
    } catch (error) {
      console.warn('Failed to parse salesforce-items annotation:', error);
      return [];
    }
  }
  
  // Fallback to legacy format for backward compatibility
  const legacyId = annotations[`${DEMO_DOMAIN}/salesforce-id`];
  const legacyType = annotations[`${DEMO_DOMAIN}/sales-type`];
  
  if (legacyId && legacyType) {
    return [{ type: legacyType as 'campaign' | 'project' | 'opportunity', id: legacyId }];
  }
  
  return [];
}

/**
 * Sets Salesforce items in the new JSON array format
 * For UI compatibility, only stores the first item when multiple items exist
 */
export function setSalesforceItems(annotations: Record<string, string>, items: SalesforceItem[]): void {
  if (items.length === 0) {
    // Remove both new and legacy annotations
    delete annotations[`${DEMO_DOMAIN}/salesforce-items`];
    delete annotations[`${DEMO_DOMAIN}/salesforce-id`];
    delete annotations[`${DEMO_DOMAIN}/sales-type`];
    return;
  }
  
  // Store in new format
  annotations[`${DEMO_DOMAIN}/salesforce-items`] = JSON.stringify(items);
}

/**
 * Gets the first Salesforce item (for UI compatibility)
 */
export function getFirstSalesforceItem(annotations: Record<string, string>): SalesforceItem | null {
  const items = parseSalesforceItems(annotations);
  return items.length > 0 ? items[0] : null;
}

/**
 * Adds or updates a Salesforce item
 * If an item with the same type exists, it updates it; otherwise adds a new one
 */
export function upsertSalesforceItem(annotations: Record<string, string>, newItem: SalesforceItem): void {
  const items = parseSalesforceItems(annotations);
  const existingIndex = items.findIndex(item => item.type === newItem.type);

  if (existingIndex >= 0) {
    items[existingIndex] = newItem;
  } else {
    items.push(newItem);
  }

  setSalesforceItems(annotations, items);
}

export function getPurposeOptsFromCatalogItem(catalogItem: CatalogItem): TPurposeOpts {
  return catalogItem?.spec?.parameters
    ?.find((p) => p.name === 'purpose')
    ?.openAPIV3Schema?.['x-form-options'] || [];
}

export async function extractErrorMessage(err: unknown, fallback: string): Promise<string> {
  try {
    const body = await (err as Response).json();
    return body?.message || fallback;
  } catch {
    return fallback;
  }
}

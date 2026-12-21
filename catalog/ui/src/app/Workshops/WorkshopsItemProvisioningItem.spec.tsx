import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { CatalogItem, Workshop, WorkshopProvision } from '@app/types';
import { patchWorkshopProvision } from '@app/api';
import WorkshopsItemProvisioningItem from './WorkshopsItemProvisioningItem';

let mockAdmin = false;
let mockSfdc = false;
let mockCatalogItem: CatalogItem;
const mockMutate = jest.fn();
jest.mock('@app/utils/useSession', () => () => ({ getSession: () => ({ isAdmin: mockAdmin }) }));
jest.mock('@app/utils/useInterfaceConfig', () => () => ({ sfdc_enabled: mockSfdc }));
jest.mock('swr', () => ({
  __esModule: true,
  default: () => ({ data: mockCatalogItem }),
  useSWRConfig: () => ({ mutate: mockMutate }),
}));
jest.mock('@app/api', () => ({
  apiPaths: { CATALOG_ITEM: jest.fn(), WORKSHOP_PROVISIONS: jest.fn() },
  fetcher: jest.fn(),
  patchWorkshopProvision: jest.fn().mockResolvedValue({}),
}));
jest.mock('@app/components/OpenshiftConsoleLink', () => () => null);

function setup({ count = 1, locked = false, multi = false, salesforce = false, clusterTenant = false } = {}) {
  const workshop = {
    apiVersion: 'babylon.gpte.redhat.com/v1',
    kind: 'Workshop',
    metadata: { name: 'event', labels: { 'demo.redhat.com/lock-enabled': String(locked) } },
    spec: { multiuserServices: multi },
  } as Workshop;
  const provision = {
    apiVersion: 'babylon.gpte.redhat.com/v1',
    kind: 'WorkshopProvision',
    metadata: { name: 'provision', namespace: 'workshops', labels: { 'babylon.gpte.redhat.com/workshop': 'event' } },
    spec: {
      workshopName: 'event',
      count,
      concurrency: 1,
      startDelay: 10,
      catalogItem: { name: 'item', namespace: 'catalog' },
      parameters: salesforce ? { salesforce_items: '[{"id":"opportunity"}]' } : {},
    },
  } as WorkshopProvision;
  return render(
    <MemoryRouter>
      <WorkshopsItemProvisioningItem
        workshop={workshop}
        workshopProvision={provision}
        isClusterTenantWorkshop={clusterTenant}
      />
      <div id="modal-root" />
    </MemoryRouter>,
  );
}

function openCountModal(label = 'Workshop Instance Count') {
  fireEvent.click(screen.getByRole('button', { name: `Edit ${label}` }));
  return screen.getByRole('dialog');
}

function setModalCount(dialog: HTMLElement, value: string) {
  fireEvent.change(within(dialog).getByRole('spinbutton'), { target: { value } });
}

async function save(dialog: HTMLElement) {
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(patchWorkshopProvision).mockClear();
  mockAdmin = false;
  mockSfdc = false;
  mockCatalogItem = { metadata: { name: 'item', namespace: 'catalog' }, spec: {} } as CatalogItem;
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

test.each([false, true])('saves a normal workshop count without Salesforce when enabled=%s', async (enabled) => {
  mockSfdc = enabled;
  setup();
  const dialog = openCountModal();
  setModalCount(dialog, '20');
  await save(dialog);
  expect(patchWorkshopProvision).toHaveBeenCalledTimes(1);
  expect(patchWorkshopProvision).toHaveBeenCalledWith(expect.objectContaining({ patch: { spec: { count: 20 } } }));
});

test('labels the count as tenants for cluster tenant workshops', () => {
  setup({ clusterTenant: true });
  expect(screen.getByText('Workshop Tenant Count')).toBeInTheDocument();
  const dialog = openCountModal('Workshop Tenant Count');
  expect(within(dialog).getByRole('spinbutton', { name: 'Workshop Tenant Count' })).toBeInTheDocument();
  expect(screen.queryByText('Workshop Instance Count')).not.toBeInTheDocument();
});

test('does not submit while clicking plus repeatedly, only on save', async () => {
  setup({ clusterTenant: true });
  const dialog = openCountModal('Workshop Tenant Count');
  for (let i = 0; i < 5; i++) fireEvent.click(within(dialog).getByRole('button', { name: 'Plus' }));
  await act(async () => {
    jest.advanceTimersByTime(5000);
  });
  expect(patchWorkshopProvision).not.toHaveBeenCalled();
  await save(dialog);
  expect(patchWorkshopProvision).toHaveBeenCalledTimes(1);
  expect(patchWorkshopProvision).toHaveBeenCalledWith(expect.objectContaining({ patch: { spec: { count: 6 } } }));
});

test('discards the edit when the modal is cancelled', async () => {
  setup();
  const dialog = openCountModal();
  setModalCount(dialog, '10');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await act(async () => {
    jest.advanceTimersByTime(5000);
  });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(patchWorkshopProvision).not.toHaveBeenCalled();
});

test('disables save when the count is unchanged', () => {
  setup();
  const dialog = openCountModal();
  expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
});

test('uses the same default limit of 40 as workshop creation', async () => {
  setup();
  const dialog = openCountModal();
  setModalCount(dialog, '40');
  await save(dialog);
  expect(patchWorkshopProvision).toHaveBeenCalledWith(expect.objectContaining({ patch: { spec: { count: 40 } } }));
});

test.each([20, 30])('rejects edits above the catalog limit of %s without saving a clamped count', async (limit) => {
  mockCatalogItem.spec.workshopUiMaxInstances = limit;
  setup();
  const dialog = openCountModal();
  setModalCount(dialog, String(limit + 1));
  expect(within(dialog).getByText(/no more than/)).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
  await save(dialog);
  expect(patchWorkshopProvision).not.toHaveBeenCalled();
});

test('decrements an ops-approved 85-instance event to 84', async () => {
  setup({ count: 85 });
  const dialog = openCountModal();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Minus' }));
  await save(dialog);
  expect(patchWorkshopProvision).toHaveBeenCalledWith(expect.objectContaining({ patch: { spec: { count: 84 } } }));
});

test('increments normally without Salesforce', async () => {
  setup();
  const dialog = openCountModal();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Plus' }));
  await save(dialog);
  expect(patchWorkshopProvision).toHaveBeenCalledWith(expect.objectContaining({ patch: { spec: { count: 2 } } }));
});

test('prevents non-admin changes to a locked event', () => {
  setup({ count: 85, locked: true });
  expect(screen.getByRole('button', { name: 'Edit Workshop Instance Count' })).toBeDisabled();
  expect(screen.getByText(/locked by operations/)).toBeInTheDocument();
});

test('allows admins to adjust locked events above the self-service limit', async () => {
  mockAdmin = true;
  setup({ count: 85, locked: true });
  const dialog = openCountModal();
  setModalCount(dialog, '86');
  await save(dialog);
  expect(patchWorkshopProvision).toHaveBeenCalledWith(expect.objectContaining({ patch: { spec: { count: 86 } } }));
});

test.each([false, true])('preserves the multi-user Salesforce increase policy: Salesforce=%s', async (salesforce) => {
  mockSfdc = true;
  setup({ multi: true, salesforce });
  const dialog = openCountModal();
  setModalCount(dialog, '5');
  await save(dialog);
  if (salesforce) {
    expect(patchWorkshopProvision).toHaveBeenCalledWith(expect.objectContaining({ patch: { spec: { count: 5 } } }));
  } else {
    expect(patchWorkshopProvision).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/no more than 1/)).toBeInTheDocument();
  }
});

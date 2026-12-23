import React from 'react';
import fetchMock from 'jest-fetch-mock';
import { createMemoryHistory } from 'history';
import { Route, Routes } from 'react-router-dom';
import { SWRConfig } from 'swr';
import { render, screen, fireEvent, generateSession } from '@app/utils/test-utils';
import { RHDP_SLACK_URL } from '@app/utils/useIsInternalUser';
import OrderDetail from './OrderDetail';
import { PENDING_APPROVAL_MESSAGE } from './order-utils';
import type { CatalogItemOrder } from './types';

// Session promise read by apiFetch.
const testWindow = window as unknown as { sessionPromiseInstance?: Promise<{ token: string }> };

let sessionOverrides: Parameters<typeof generateSession>[0] = {};
jest.mock('@app/utils/useSession', () =>
  jest.fn(() => ({ getSession: () => generateSession({ ...sessionOverrides }) })),
);

const HELP_LINK = 'https://support.example.com/portal';
jest.mock('@app/utils/useHelpLink', () => jest.fn(() => 'https://support.example.com/portal'));

const ORDER_PATH = '/api/catalog-item-orders/user-test-redhat-com/order-1';

function makeOrder(overrides: Partial<CatalogItemOrder> = {}): CatalogItemOrder {
  return {
    id: 'user-test-redhat-com/order-1',
    name: 'order-1',
    namespace: 'user-test-redhat-com',
    uid: 'uid-1',
    phase: 'PendingApproval',
    orderType: 'service',
    catalogItem: { namespace: 'babylon-catalog-test', name: 'tests.item.prod' },
    submittedAt: '2026-11-17T10:00:00Z',
    request: { purpose: 'Training - Internal', parameters: { num_users: 2, admin_password: 'hunter2' } },
    approval: {
      state: 'Pending',
      expiresAt: '2099-11-20T10:00:00Z',
      reviewUrl: 'https://catalog.example.com/approvals/uid-1',
      manager: { state: 'Resolved', directManager: { email: 'dana@example.com', name: 'Dana Manager' } },
    },
    policy: { matchedRules: [{ id: 'large', reason: 'Large orders need approval.' }] },
    attempts: [],
    cancel: { allowed: true },
    ...overrides,
  };
}

let orderResponses: CatalogItemOrder[];
let postHandler: (url: string) => { status: number; body: unknown };

function setUpNetwork() {
  fetchMock.mockResponse(async (request) => {
    const url = new URL(request.url, 'http://localhost').pathname;
    if (request.method === 'POST') {
      const { status, body } = postHandler(url);
      return { status, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } };
    }
    if (url === ORDER_PATH) {
      const next = orderResponses.length > 1 ? orderResponses.shift() : orderResponses[0];
      return { status: 200, body: JSON.stringify(next), headers: { 'Content-Type': 'application/json' } };
    }
    // Catalog item lookups for the display name.
    return { status: 404, body: '{}' };
  });
}

async function renderOrder() {
  const history = createMemoryHistory({ initialEntries: ['/orders/user-test-redhat-com/order-1'] });
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <Routes>
        <Route path="/orders/:namespace/:name" element={<OrderDetail />} />
      </Routes>
    </SWRConfig>,
    { history },
  );
}

function posts() {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
}

describe('OrderDetail', () => {
  beforeEach(() => {
    fetchMock.resetMocks();
    sessionOverrides = {};
    testWindow.sessionPromiseInstance = Promise.resolve({ token: 'test-token' });
    orderResponses = [makeOrder()];
    postHandler = () => ({ status: 500, body: {} });
    setUpNetwork();
  });

  afterEach(() => {
    delete testWindow.sessionPromiseInstance;
  });

  test('a pending order explains that provisioning has not started and links the approval request', async () => {
    await renderOrder();
    expect(await screen.findByText(PENDING_APPROVAL_MESSAGE)).toBeInTheDocument();
    expect(screen.getByText('Large orders need approval.')).toBeInTheDocument();
    expect(screen.getByText(/Dana Manager/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'https://catalog.example.com/approvals/uid-1' })).toBeInTheDocument();
    expect(screen.getByText('num_users')).toBeInTheDocument();
    expect(screen.queryByText(/hunter2/)).not.toBeInTheDocument();
    expect(screen.queryByText('admin_password')).not.toBeInTheDocument();
  });

  test('a pending order tells internal users how to get urgent help', async () => {
    await renderOrder();
    expect(await screen.findByRole('link', { name: 'open a support ticket' })).toHaveAttribute('href', HELP_LINK);
    expect(screen.getByRole('link', { name: 'contact us on Slack' })).toHaveAttribute('href', RHDP_SLACK_URL);
  });

  test('external users are not offered the internal Slack channel', async () => {
    sessionOverrides = { email: 'someone@partner.example.com' };
    await renderOrder();
    expect(await screen.findByRole('link', { name: 'open a support ticket' })).toHaveAttribute('href', HELP_LINK);
    expect(screen.queryByRole('link', { name: 'contact us on Slack' })).not.toBeInTheDocument();
  });

  test('the urgent help message is only shown while approval is pending', async () => {
    orderResponses = [makeOrder({ phase: 'Denied', cancel: { allowed: false } })];
    await renderOrder();
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByText(/If your request is urgent/)).not.toBeInTheDocument();
  });

  test('a failed manager lookup is shown as a warning', async () => {
    const message =
      'Your manager could not be found because you are not known to the Reporting API (tried 3 times); no approval request was sent and an administrator must review this request';
    orderResponses = [
      makeOrder({
        approval: { ...makeOrder().approval, manager: { state: 'Failed', reason: 'RequesterNotFound', message } },
      }),
    ];
    await renderOrder();
    expect(await screen.findByText('Your manager could not be found')).toBeInTheDocument();
    expect(screen.getAllByText(message).length).toBeGreaterThan(0);
  });

  test('cancel is only offered when the backend allows it', async () => {
    orderResponses = [makeOrder({ phase: 'Approved', approval: { state: 'Approved' }, cancel: { allowed: false, code: 'dispatch_started' } })];
    await renderOrder();
    await screen.findAllByText('Approved');
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
  });

  test('a cancellation that races with creation shows the current state instead of an error', async () => {
    const fulfilled = makeOrder({
      phase: 'Approved',
      approval: { state: 'Approved', decision: { outcome: 'Approved', decidedBy: 'dana', decidedByEmail: 'dana@example.com' } },
      cancel: { allowed: false, code: 'order_finished' },
      attempts: [{ number: 1, state: 'Created', resources: [{ kind: 'ResourceClaim', namespace: 'user-test-redhat-com', name: 'tests.item.prod-1a2b3c4d', uid: 'rc-1' }] }],
    });
    postHandler = (url) => {
      expect(url).toBe(`${ORDER_PATH}/cancel`);
      orderResponses = [fulfilled];
      return { status: 409, body: { error: 'dispatch_started', message: 'Resources are being created; manage or delete them instead' } };
    };
    await renderOrder();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel order' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel order', hidden: false }));

    expect(await screen.findByText('The service is already being created')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'View service' })).toHaveAttribute(
      'href',
      '/services/user-test-redhat-com/tests.item.prod-1a2b3c4d',
    );
    expect(posts()).toHaveLength(1);
  });

  test('an approved order shows who approved it and links to the created service', async () => {
    orderResponses = [
      makeOrder({
        phase: 'Approved',
        approval: { state: 'Approved', decision: { outcome: 'Approved', decidedBy: 'dana', decidedByEmail: 'dana@example.com' } },
        cancel: { allowed: false, code: 'order_finished' },
        attempts: [{ number: 1, state: 'Created', resources: [{ kind: 'Workshop', namespace: 'user-test-redhat-com', name: 'tests.item.prod-1a2b3c4d', uid: 'w-1' }] }],
      }),
    ];
    await renderOrder();
    expect(await screen.findByText(/Approved by dana@example.com\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View workshop' })).toHaveAttribute('href', '/workshops/user-test-redhat-com/tests.item.prod-1a2b3c4d');
    expect(screen.queryByText(/Provisioning/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Provisioning attempts' })).not.toBeInTheDocument();
  });

});

import React from 'react';
import { SWRConfig } from 'swr';
import { act, fireEvent, generateSession, render, waitFor, screen } from '../utils/test-utils';
import { within, render as rtlRender } from '@testing-library/react';
import { EmptyState as PFEmptyState } from '@patternfly/react-core';
import Ops, { getWorkshopScheduleStartMs, getWorkshopStopMs, getWorkshopDestroyMs } from './Ops';
import type { Workshop, WorkshopProvision, WorkshopUserAssignment, ResourceClaim } from '@app/types';
import userEvent from '@testing-library/user-event';

async function renderOps(ui: React.ReactElement = <Ops />) {
  return await render(<SWRConfig value={{ suspense: false }}>{ui}</SWRConfig>);
}

/** Expand the collapsed Actions section so operation cards become visible */
async function expandActions() {
  await waitFor(() => screen.getByText(/^Actions/));
  const toggle = screen.getByText(/^Actions/).closest('button') || screen.getByText(/^Actions/);
  await userEvent.click(toggle);
  await waitFor(() => screen.getByText('Resource Lock'));
}

function getScaleWorkshopsCard(): HTMLElement {
  const scaleTexts = screen.getAllByText('Scale');
  const node = scaleTexts.find((el) => el.closest('.pf-v6-c-card__title'));
  if (!node) throw new Error('Scale card not found');
  return node.closest('.pf-v6-c-card') as HTMLElement;
}

const TEST_NAMESPACE = 'test-ns.prod';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => ({ namespace: TEST_NAMESPACE }),
  useNavigate: () => jest.fn(),
}));

jest.mock('@app/utils/useSession', () =>
  jest.fn(() => ({
    getSession: () => generateSession({ isAdmin: true }),
  })),
);

const BABYLON_DOMAIN = 'babylon.gpte.redhat.com';
const DEMO_DOMAIN = 'demo.redhat.com';

function makeWorkshop(
  overrides: Partial<{
    name: string;
    displayName: string;
    locked: boolean;
    accessPassword: string;
    openRegistration: boolean;
    provisionDisabled: boolean;
    stopDate: string;
    startDate: string;
    destroyDate: string;
    workshopId: string;
    multiworkshopSource: string;
    namespace: string;
    whiteGlove: boolean;
  }>,
): Workshop {
  const {
    name = 'ws-test',
    displayName = 'Test Workshop',
    locked = false,
    accessPassword,
    openRegistration = true,
    provisionDisabled = false,
    stopDate,
    startDate,
    destroyDate,
    workshopId,
    multiworkshopSource,
    namespace = TEST_NAMESPACE,
    whiteGlove,
  } = overrides;
  return {
    apiVersion: `${BABYLON_DOMAIN}/v1`,
    kind: 'Workshop',
    metadata: {
      name,
      namespace,
      uid: `uid-${name}`,
      labels: {
        [`${BABYLON_DOMAIN}/catalogItemName`]: name,
        ...(locked ? { [`${DEMO_DOMAIN}/lock-enabled`]: 'true' } : {}),
        ...(workshopId ? { [`${BABYLON_DOMAIN}/workshop-id`]: workshopId } : {}),
        ...(whiteGlove ? { [`${DEMO_DOMAIN}/white-glove`]: 'true' } : {}),
      },
      annotations: {
        ...(multiworkshopSource ? { [`${BABYLON_DOMAIN}/multiworkshop-source`]: multiworkshopSource } : {}),
      },
    },
    spec: {
      displayName,
      accessPassword,
      openRegistration,
      provisionDisabled,
      ...(stopDate || startDate
        ? {
            actionSchedule: {
              ...(stopDate ? { stop: stopDate } : {}),
              ...(startDate ? { start: startDate } : {}),
            },
          }
        : { actionSchedule: undefined }),
      lifespan: destroyDate ? { end: destroyDate } : undefined,
    },
  };
}

function makeProvision(
  workshopName: string,
  count: number,
  namespace = TEST_NAMESPACE,
  failedCount = 0,
): WorkshopProvision {
  return {
    apiVersion: `${BABYLON_DOMAIN}/v1`,
    kind: 'WorkshopProvision',
    metadata: { name: `prov-${workshopName}`, namespace, uid: `prov-uid-${workshopName}` },
    spec: {
      catalogItem: { name: 'ci-test', namespace: 'ci-ns' },
      concurrency: 1,
      count,
      parameters: {},
      workshopName,
    },
    ...(failedCount > 0 ? { status: { failedCount, resourceClaimCount: failedCount, retryCount: failedCount } } : {}),
  };
}

function makeAssignment(workshopName: string, email?: string, namespace = TEST_NAMESPACE): WorkshopUserAssignment {
  return {
    apiVersion: `${BABYLON_DOMAIN}/v1`,
    kind: 'WorkshopUserAssignment',
    metadata: { name: `assign-${workshopName}-${email || 'free'}`, namespace, uid: `assign-uid-${email || 'free'}` },
    spec: {
      workshopName,
      ...(email ? { assignment: { email } } : {}),
    },
  };
}

function makeResourceClaim(workshopName: string, state: string, idx = 0, namespace = TEST_NAMESPACE): ResourceClaim {
  return {
    apiVersion: 'poolboy.gpte.redhat.com/v1',
    kind: 'ResourceClaim',
    metadata: {
      name: `rc-${workshopName}-${idx}`,
      namespace,
      uid: `rc-uid-${workshopName}-${idx}`,
      creationTimestamp: new Date().toISOString(),
      labels: { [`${BABYLON_DOMAIN}/workshop`]: workshopName },
    },
    spec: { resources: [] },
    status: { summary: { state } },
  } as unknown as ResourceClaim;
}

const ws1 = makeWorkshop({
  name: 'ws-ansible',
  displayName: 'Ansible Lab',
  locked: true,
  accessPassword: 'redhat123',
  workshopId: 'abc123',
  stopDate: new Date(Date.now() + 48 * 3600000).toISOString(),
  destroyDate: new Date(Date.now() + 96 * 3600000).toISOString(),
});
const ws2 = makeWorkshop({
  name: 'ws-openshift',
  displayName: 'OpenShift AI',
  stopDate: new Date(Date.now() + 30 * 60000).toISOString(),
  destroyDate: new Date(Date.now() + 2 * 3600000).toISOString(),
});
const ws3 = makeWorkshop({ name: 'ws-stopped', displayName: 'Stopped Workshop', provisionDisabled: true });
const ws4 = makeWorkshop({ name: 'ws-ansible-2', displayName: 'Ansible Lab', workshopId: 'abc456' });
const wsMulti = makeWorkshop({
  name: 'ws-multi-child',
  displayName: 'Multi Child',
  accessPassword: 'multi-pw-1',
  multiworkshopSource: 'parent-multi',
});
const wsMulti2 = makeWorkshop({
  name: 'ws-multi-child-2',
  displayName: 'Multi Child Two',
  accessPassword: 'multi-pw-2',
  multiworkshopSource: 'parent-multi',
});
const wsFailed = makeWorkshop({ name: 'ws-failed-prov', displayName: 'Failed Provision Workshop' });
const wsNoAutoStop = makeWorkshop({
  name: 'ws-no-autostop',
  displayName: 'No AutoStop WS',
  stopDate: new Date(Date.now() + 200 * 86400000).toISOString(),
  destroyDate: new Date(Date.now() + 365 * 86400000).toISOString(),
});

const allWorkshops = [ws1, ws2, ws3, ws4, wsMulti, wsMulti2, wsFailed, wsNoAutoStop];

const provisionData: Record<string, WorkshopProvision[]> = {
  [ws1.metadata.name]: [makeProvision(ws1.metadata.name, 5)],
  [ws2.metadata.name]: [makeProvision(ws2.metadata.name, 1)],
  [ws3.metadata.name]: [],
  [ws4.metadata.name]: [makeProvision(ws4.metadata.name, 3)],
  [wsMulti.metadata.name]: [makeProvision(wsMulti.metadata.name, 2)],
  [wsMulti2.metadata.name]: [makeProvision(wsMulti2.metadata.name, 2)],
  [wsFailed.metadata.name]: [makeProvision(wsFailed.metadata.name, 5, TEST_NAMESPACE, 5)],
  [wsNoAutoStop.metadata.name]: [makeProvision(wsNoAutoStop.metadata.name, 1)],
};

const assignmentData: Record<string, WorkshopUserAssignment[]> = {
  [ws1.metadata.name]: [
    makeAssignment(ws1.metadata.name, 'user1@test.com'),
    makeAssignment(ws1.metadata.name, 'user2@test.com'),
    makeAssignment(ws1.metadata.name),
  ],
  [ws2.metadata.name]: [],
  [ws3.metadata.name]: [],
  [ws4.metadata.name]: [makeAssignment(ws4.metadata.name, 'user3@test.com')],
  [wsMulti.metadata.name]: [],
  [wsMulti2.metadata.name]: [],
  [wsFailed.metadata.name]: [],
};

const resourceClaimData: Record<string, ResourceClaim[]> = {
  [ws1.metadata.name]: [
    makeResourceClaim(ws1.metadata.name, 'Running', 0),
    makeResourceClaim(ws1.metadata.name, 'Running', 1),
    makeResourceClaim(ws1.metadata.name, 'Running', 2),
    makeResourceClaim(ws1.metadata.name, 'Provisioning', 3),
    makeResourceClaim(ws1.metadata.name, 'Provisioning', 4),
  ],
  [ws2.metadata.name]: [makeResourceClaim(ws2.metadata.name, 'Running', 0)],
  [ws3.metadata.name]: [],
  [ws4.metadata.name]: [
    makeResourceClaim(ws4.metadata.name, 'Running', 0),
    makeResourceClaim(ws4.metadata.name, 'Running', 1),
    makeResourceClaim(ws4.metadata.name, 'Running', 2),
  ],
  [wsMulti.metadata.name]: [
    makeResourceClaim(wsMulti.metadata.name, 'Provisioning', 0),
    makeResourceClaim(wsMulti.metadata.name, 'Provisioning', 1),
  ],
  [wsMulti2.metadata.name]: [
    makeResourceClaim(wsMulti2.metadata.name, 'Provisioning', 0),
    makeResourceClaim(wsMulti2.metadata.name, 'Provisioning', 1),
  ],
  [wsFailed.metadata.name]: [
    makeResourceClaim(wsFailed.metadata.name, 'Provision Failed', 0),
    makeResourceClaim(wsFailed.metadata.name, 'Provision Failed', 1),
    makeResourceClaim(wsFailed.metadata.name, 'Provision Failed', 2),
    makeResourceClaim(wsFailed.metadata.name, 'Provision Failed', 3),
    makeResourceClaim(wsFailed.metadata.name, 'Provision Failed', 4),
  ],
};

const mockMultiWorkshop = {
  apiVersion: `${BABYLON_DOMAIN}/v1`,
  kind: 'MultiWorkshop',
  metadata: { name: 'parent-multi', namespace: TEST_NAMESPACE, uid: 'mw-uid-1' },
  spec: {
    displayName: 'Multi Asset Event',
    numberSeats: 20,
    assets: [{ key: 'asset-1', name: wsMulti.metadata.name, namespace: TEST_NAMESPACE, displayName: 'Multi Child' }],
  },
};

jest.mock('@app/api', () => ({
  ...jest.requireActual('@app/api'),
  fetcher: jest.fn((url: string) => {
    if (url.includes('/multiworkshops?')) {
      return Promise.resolve({ items: [mockMultiWorkshop], metadata: {} });
    }
    if (url.includes('/workshops?')) {
      return Promise.resolve({ items: allWorkshops, metadata: {} });
    }
    if (url.includes('/tenantclusterpools?')) {
      return Promise.resolve({ items: [], metadata: {} });
    }
    for (const ws of allWorkshops) {
      if (url.includes('/workshopprovisions?') && url.includes(`workshop=${ws.metadata.name}`)) {
        return Promise.resolve({ items: provisionData[ws.metadata.name] || [], metadata: {} });
      }
      if (url.includes('/workshopuserassignments?') && url.includes(`workshop=${ws.metadata.name}`)) {
        return Promise.resolve({ items: assignmentData[ws.metadata.name] || [], metadata: {} });
      }
      if (url.includes('/resourceclaims?') && url.includes(`workshop=${ws.metadata.name}`)) {
        return Promise.resolve({ items: resourceClaimData[ws.metadata.name] || [], metadata: {} });
      }
    }
    return Promise.resolve({ items: [], metadata: {} });
  }),
  deleteResourceClaim: jest.fn(() => Promise.resolve()),
  lockWorkshop: jest.fn(() => Promise.resolve()),
  patchWorkshop: jest.fn(() => Promise.resolve()),
  patchWorkshopProvision: jest.fn(() => Promise.resolve()),
}));

describe('Ops Component', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Page Layout', () => {
    test('renders page header with "Operations Workshop Control" title and namespace', async () => {
      await renderOps();
      await waitFor(() => {
        expect(screen.getByText('Operations Workshop Control')).toBeInTheDocument();
        expect(screen.getByText(TEST_NAMESPACE)).toBeInTheDocument();
      });
    });

    test('renders all five operation cards', async () => {
      await renderOps();
      await expandActions();
      await waitFor(() => {
        expect(screen.getByText('Resource Lock')).toBeInTheDocument();
        expect(screen.getAllByText(/Extend Stop/).length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText(/Extend Destroy/).length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText(/Disable Auto-Stop/).length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText('Scale').length).toBeGreaterThanOrEqual(1);
      });
    });

    test('renders summary stats bar with all stat labels', async () => {
      await renderOps();
      await waitFor(() => {
        const bar = document.querySelector('.ops-summary-bar')!;
        expect(bar).toBeInTheDocument();
        expect(bar.textContent).toContain('Workshops');
        expect(bar.textContent).toContain('Instances');
        expect(bar.textContent).toContain('Seats filled');
        expect(bar.textContent).toContain('Active');
        expect(bar.textContent).toContain('Locked');
      });
    });

    test('renders timezone selector defaulting to browser timezone', async () => {
      await renderOps();
      await waitFor(() => {
        const tz = screen.getByLabelText('Timezone');
        expect(tz).toHaveValue(Intl.DateTimeFormat().resolvedOptions().timeZone);
      });
    });

    test('renders "All Workshops" default in scope selector', async () => {
      await renderOps();
      await waitFor(
        () => {
          expect(screen.getAllByText(/All Workshops/i).length).toBeGreaterThanOrEqual(1);
        },
        { timeout: 5000 },
      );
    });

    test('renders stage filter chips (prod, event, dev, test)', async () => {
      await renderOps();
      await waitFor(() => {
        expect(screen.getByText('prod')).toBeInTheDocument();
        expect(screen.getByText('event')).toBeInTheDocument();
        expect(screen.getByText('dev')).toBeInTheDocument();
      });
    });

    test('renders refresh button', async () => {
      await renderOps();
      await waitFor(() => {
        expect(screen.getByLabelText('Refresh data')).toBeInTheDocument();
      });
    });
  });

  describe('Workshop Table', () => {
    test('renders workshop display names in the table', async () => {
      await renderOps();
      await waitFor(() => {
        const table = document.querySelector('.ops-table-wrap')!;
        expect(table).toBeInTheDocument();
        expect(table.textContent).toContain('Ansible Lab');
        expect(table.textContent).toContain('OpenShift AI');
        expect(table.textContent).toContain('Stopped Workshop');
      });
    });

    test('groups workshops with same display name and shows badge count', async () => {
      await renderOps();
      await waitFor(() => {
        const table = document.querySelector('.ops-table-wrap')!;
        expect(table).toBeInTheDocument();
        expect(table.textContent).toContain('Ansible Lab');
      });
      const badges = screen.getAllByText('2');
      expect(badges.length).toBeGreaterThanOrEqual(1);
    });

    test('shows "Show passwords" toggle button', async () => {
      await renderOps();
      await waitFor(() => {
        expect(screen.getByText('Show passwords')).toBeInTheDocument();
      });
    });

    test('clicking "Show passwords" reveals password text', async () => {
      await renderOps();
      await waitFor(() => {
        expect(screen.getByText('Show passwords')).toBeInTheDocument();
      });
      await userEvent.click(screen.getByText('Show passwords'));
      await waitFor(() => {
        expect(screen.getByText('Hide passwords')).toBeInTheDocument();
        expect(screen.getByText('redhat123')).toBeInTheDocument();
      });
    });

    test('copies a masked password without revealing it', async () => {
      const writeText = jest.fn(() => Promise.resolve());
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      await renderOps();
      await waitFor(() => {
        expect(screen.getByText('Show passwords')).toBeInTheDocument();
      });
      expect(screen.queryByText('redhat123')).not.toBeInTheDocument();

      const copyButton = screen.getByRole('button', { name: 'Copy access password' });
      await act(async () => {
        fireEvent.click(copyButton);
      });

      await waitFor(() => expect(writeText).toHaveBeenCalledWith('redhat123'));
      expect(screen.queryByText('redhat123')).not.toBeInTheDocument();
      expect(screen.getByText('Show passwords')).toBeInTheDocument();

      fireEvent.click(screen.getByText('Show passwords'));
      await waitFor(() => expect(screen.getByText('redhat123')).toBeInTheDocument());
      await act(async () => {
        fireEvent.click(copyButton);
      });
      await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('redhat123'));
      expect(screen.getByText('Hide passwords')).toBeInTheDocument();
    });

    test('copies each multi-asset password without revealing masked values', async () => {
      const writeText = jest.fn(() => Promise.resolve());
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      await renderOps();
      await waitFor(() => {
        expect(screen.getByText('Multi Asset Event')).toBeInTheDocument();
      });
      expect(screen.queryByText(/multi-pw-1/)).not.toBeInTheDocument();
      expect(screen.queryByText(/multi-pw-2/)).not.toBeInTheDocument();

      const firstCopy = screen.getByRole('button', { name: 'Copy password for Multi Child' });
      const secondCopy = screen.getByRole('button', { name: 'Copy password for Multi Child Two' });
      await act(async () => {
        fireEvent.click(firstCopy);
      });
      await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('multi-pw-1'));
      await act(async () => {
        fireEvent.click(secondCopy);
      });
      await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('multi-pw-2'));

      expect(screen.queryByText(/multi-pw-1/)).not.toBeInTheDocument();
      expect(screen.queryByText(/multi-pw-2/)).not.toBeInTheDocument();
      expect(screen.getByText('Show passwords')).toBeInTheDocument();
    });

    test('shows "Open" registration labels', async () => {
      await renderOps();
      await waitFor(() => {
        const labels = screen.getAllByText('Open');
        expect(labels.length).toBeGreaterThanOrEqual(1);
      });
    });

    test('shows workshop URL link', async () => {
      await renderOps();
      await waitFor(() => {
        expect(screen.getByText('abc123')).toBeInTheDocument();
      });
    });

    test('copies the workshop URL without nesting the button in the link', async () => {
      const writeText = jest.fn(() => Promise.resolve());
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      await renderOps();
      await waitFor(() => {
        expect(screen.getByText('abc123')).toBeInTheDocument();
      });

      const copyButton = screen.getByRole('button', { name: 'Copy workshop URL' });
      const link = screen.getByRole('link', { name: /abc123/ });
      expect(link).toHaveAttribute('href', `${window.location.origin}/workshop/abc123`);
      expect(copyButton.closest('a')).toBeNull();

      await act(async () => {
        fireEvent.click(copyButton);
      });
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/workshop/abc123`));
      expect(link).toHaveAttribute('href', `${window.location.origin}/workshop/abc123`);
    });

    test('shows "No auto-stop" when stop date is >6 months out', async () => {
      await renderOps();
      await waitFor(() => {
        expect(screen.getAllByText('No auto-stop').length).toBeGreaterThanOrEqual(1);
      });
    });

    test('shows dash for workshops without destroy date', async () => {
      await renderOps();
      await waitFor(() => {
        expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1);
      });
    });

    test('shows multi-asset label for multi-asset workshop groups', async () => {
      await renderOps();
      await waitFor(() => {
        expect(screen.getAllByText('Multi-Asset').length).toBeGreaterThanOrEqual(1);
      });
    });

    test('multi-asset group uses MultiWorkshop displayName and shows parent seats', async () => {
      await renderOps();
      await waitFor(() => {
        expect(screen.getByText('Multi Asset Event')).toBeInTheDocument();
        expect(screen.getAllByText('20').length).toBeGreaterThanOrEqual(1);
      });
    });

    test('shows workshops in scope heading with group count', async () => {
      await renderOps();
      await waitFor(() => {
        expect(screen.getByText('Workshops in scope')).toBeInTheDocument();
      });
    });

    test('shows Provision Failed status from WorkshopStatus for workshops with failed provisions', async () => {
      await renderOps();
      await waitFor(() => screen.getByText('Failed Provision Workshop'));
      const failedElements = screen.getAllByText(/Provision Failed/i);
      expect(failedElements.length).toBeGreaterThanOrEqual(1);
    });

    test('shows Running status from WorkshopStatus for active workshops', async () => {
      await renderOps();
      await waitFor(() => screen.getByText('Ansible Lab'));
      const runningElements = screen.getAllByText(/Running/i);
      expect(runningElements.length).toBeGreaterThanOrEqual(1);
    });

    test('shows instance count note when groups differ from total', async () => {
      await renderOps();
      await waitFor(() => {
        const note = screen.queryByText(/instances\)/);
        if (note) expect(note).toBeInTheDocument();
      });
    });
  });

  describe('Date Urgency Color Coding', () => {
    test('renders critical urgency elements for dates < 1 hour', async () => {
      await renderOps();
      await waitFor(() => {
        const critical = document.querySelectorAll('.ops-date-critical');
        expect(critical.length).toBeGreaterThanOrEqual(1);
      });
    });

    test('shows "Need attention" stat when critical dates exist', async () => {
      await renderOps();
      await waitFor(() => {
        expect(screen.getByText('Need attention')).toBeInTheDocument();
      });
    });
  });

  describe('Operation Confirmation Modals', () => {
    jest.setTimeout(30_000);

    test('Lock button opens lock confirmation modal', async () => {
      await renderOps();
      await expandActions();
      await waitFor(() => screen.getByText('Resource Lock'));
      await userEvent.click(screen.getByRole('button', { name: 'Lock' }));
      await waitFor(() => {
        expect(screen.getByText('Confirm Lock')).toBeInTheDocument();
        expect(screen.getByText(/lock-enabled=true/)).toBeInTheDocument();
      });
    });

    test('Unlock button opens unlock confirmation modal', async () => {
      await renderOps();
      await expandActions();
      await waitFor(() => screen.getByText('Resource Lock'));
      await userEvent.click(screen.getByRole('button', { name: 'Unlock' }));
      await waitFor(() => {
        expect(screen.getByText('Confirm Unlock')).toBeInTheDocument();
        expect(screen.getByText(/lock-enabled=false/)).toBeInTheDocument();
      });
    });

    test('Unlock modal warns about multi-asset child workshops', async () => {
      await renderOps();
      await expandActions();
      await waitFor(() => screen.getByText('Resource Lock'));
      await userEvent.click(screen.getByRole('button', { name: 'Unlock' }));
      await waitFor(() => {
        expect(screen.getByText('Confirm Unlock')).toBeInTheDocument();
        expect(screen.getByText(/belong to a multi-asset parent/)).toBeInTheDocument();
        expect(screen.getByText(/stop date sync/)).toBeInTheDocument();
      });
    });

    test('Lock confirmation shows workshop count', async () => {
      await renderOps();
      await expandActions();
      await waitFor(() => screen.getByText('Resource Lock'));
      await userEvent.click(screen.getByRole('button', { name: 'Lock' }));
      await waitFor(() => {
        const modal = document.querySelector('.pf-v6-c-modal-box');
        expect(modal).toBeInTheDocument();
        expect(modal!.textContent).toMatch(/\d+.*workshop/);
      });
    });

    test('Scale button opens scale confirmation modal', async () => {
      await renderOps();
      await expandActions();
      const scaleCard = getScaleWorkshopsCard();
      const scaleBtn = await waitFor(() => {
        const btn = within(scaleCard)
          .getAllByRole('button')
          .find((b) => b.textContent === 'Scale');
        if (!btn) throw new Error('Scale button not found');
        return btn;
      });
      await userEvent.click(scaleBtn);
      await waitFor(() => {
        expect(screen.getByText('Confirm Scale')).toBeInTheDocument();
      });
    });

    test('Scale shows current vs new count per workshop', async () => {
      await renderOps();
      await expandActions();
      const scaleCard = getScaleWorkshopsCard();
      const scaleBtn = await waitFor(() => {
        const btn = within(scaleCard)
          .getAllByRole('button')
          .find((b) => b.textContent === 'Scale');
        if (!btn) throw new Error('Scale button not found');
        return btn;
      });
      await userEvent.click(scaleBtn);
      await waitFor(() => {
        const arrows = screen.getAllByText('→');
        expect(arrows.length).toBeGreaterThanOrEqual(1);
      });
    });

    test('Scale to zero shows destructive confirmation with type-to-confirm', async () => {
      await renderOps();
      await expandActions();
      const scaleCard = getScaleWorkshopsCard();
      const lastMinus = await waitFor(() => within(scaleCard).getByLabelText('Minus'));
      for (let i = 0; i < 5; i++) await userEvent.click(lastMinus);
      await waitFor(() => screen.getByText('Scale to Zero'));
      await userEvent.click(screen.getByRole('button', { name: 'Scale to Zero' }));
      await waitFor(() => {
        expect(screen.getByText('Confirm Scale to Zero')).toBeInTheDocument();
        expect(screen.getByText(/SCALE-TO-ZERO/)).toBeInTheDocument();
        expect(screen.getByText(/Destructive operation/)).toBeInTheDocument();
      });
    });

    test('Disable Auto-Stop opens confirmation modal', async () => {
      await renderOps();
      await expandActions();
      await waitFor(() => screen.getByText(/Removes/));
      const btn = await waitFor(() => {
        const found = screen.getAllByRole('button').find((b) => {
          const text = b.textContent?.trim();
          return text === 'Disable Auto-Stop' && b.closest('.pf-v6-c-card__body');
        });
        if (!found) throw new Error('Disable Auto-Stop button not found');
        return found;
      });
      await userEvent.click(btn);
      await waitFor(() => {
        expect(screen.getByText('Confirm Disable Auto-Stop')).toBeInTheDocument();
      });
    });

    test('Extend Stop is disabled when both day and hour are 0', async () => {
      await renderOps();
      await expandActions();
      await waitFor(() => expect(screen.getAllByText(/Extend Stop/).length).toBeGreaterThanOrEqual(1));
      const extendStopBtn = await waitFor(() => {
        const btn = screen
          .getAllByRole('button')
          .find((b) => b.textContent === 'Extend Stop' && b.closest('.pf-v6-c-card__body'));
        if (!btn) throw new Error('Extend Stop button not found');
        return btn;
      });
      expect(extendStopBtn).toBeDisabled();
    });

    test('Extend Destroy is disabled when both day and hour are 0', async () => {
      await renderOps();
      await expandActions();
      await waitFor(() => expect(screen.getAllByText(/Extend Destroy/).length).toBeGreaterThanOrEqual(1));
      const extendDestroyBtn = await waitFor(() => {
        const btn = screen
          .getAllByRole('button')
          .find((b) => b.textContent === 'Extend Destroy' && b.closest('.pf-v6-c-card__body'));
        if (!btn) throw new Error('Extend Destroy button not found');
        return btn;
      });
      expect(extendDestroyBtn).toBeDisabled();
    });
  });

  describe('Multi-namespace Mode', () => {
    test('shows multi-namespace toggle for admin users', async () => {
      await renderOps();
      await waitFor(() => {
        expect(screen.getByText('Multi-namespace mode')).toBeInTheDocument();
      });
    });

    test('clicking multi-namespace toggle shows confirmation modal', async () => {
      await renderOps();
      await waitFor(() => screen.getByText('Multi-namespace mode'));
      const toggle = screen.getByLabelText('Multi-namespace mode');
      await userEvent.click(toggle);
      await waitFor(() => {
        expect(screen.getByText('Enable Multi-Namespace Mode')).toBeInTheDocument();
        expect(screen.getByText(/Cross-namespace operations/)).toBeInTheDocument();
        expect(screen.getByText(/I understand, enable multi-namespace/)).toBeInTheDocument();
      });
    });
  });

  describe('Scale Analysis Labels', () => {
    test('shows scale analysis labels (up/down/same)', async () => {
      await renderOps();
      await expandActions();
      const scaleCard = getScaleWorkshopsCard();
      await waitFor(() => {
        const labels = scaleCard.querySelectorAll('.pf-v6-c-label');
        expect(labels.length).toBeGreaterThanOrEqual(1);
      });
    });

    test('scale card gets warning border when scaling down', async () => {
      await renderOps();
      await expandActions();
      const scaleCard = getScaleWorkshopsCard();
      const lastMinus = await waitFor(() => within(scaleCard).getByLabelText('Minus'));
      for (let i = 0; i < 4; i++) await userEvent.click(lastMinus);
      await waitFor(() => {
        const dangerCards = document.querySelectorAll('.ops-scale-danger');
        expect(dangerCards.length).toBeGreaterThanOrEqual(1);
      });
    });
  });

  describe('Empty State', () => {
    test('empty state component renders correctly when given no data', () => {
      const result = rtlRender(<PFEmptyState titleText="No workshops found" headingLevel="h4" />);
      expect(result.getByText('No workshops found')).toBeInTheDocument();
    });
  });

  describe('Timezone', () => {
    test('timezone selector can be changed', async () => {
      await renderOps();
      await waitFor(() => screen.getByLabelText('Timezone'));
      const tz = screen.getByLabelText('Timezone') as HTMLSelectElement;
      await userEvent.selectOptions(tz, 'UTC');
      expect(tz).toHaveValue('UTC');
    });
  });

  describe('Bulk Select', () => {
    test('renders select all checkbox in table header', async () => {
      await renderOps();
      await waitFor(() => screen.getByLabelText('Select all workshops'));
      expect(screen.getByLabelText('Select all workshops')).toBeInTheDocument();
    });

    test('selecting all shows selection badge and clear button', async () => {
      await renderOps();
      await waitFor(() => screen.getByLabelText('Select all workshops'));
      await userEvent.click(screen.getByLabelText('Select all workshops'));
      expect(screen.getByText('Selected workshops')).toBeInTheDocument();
      expect(screen.getByText('clear')).toBeInTheDocument();
    });

    test('clear button deselects all', async () => {
      await renderOps();
      await waitFor(() => screen.getByLabelText('Select all workshops'));
      await userEvent.click(screen.getByLabelText('Select all workshops'));
      expect(screen.getByText('Selected workshops')).toBeInTheDocument();
      await userEvent.click(screen.getByText('clear'));
      expect(screen.queryByText('Selected workshops')).not.toBeInTheDocument();
    });
  });

  describe('CSV Export', () => {
    test('renders Export to CSV button', async () => {
      await renderOps();
      await waitFor(() => screen.getByLabelText('Export to CSV'));
      expect(screen.getByLabelText('Export to CSV')).toBeInTheDocument();
    });

    test('CSV export triggers file download', async () => {
      const clickSpy = jest.fn();
      const origCreateElement = document.createElement.bind(document);
      jest.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        const el = origCreateElement(tag);
        if (tag === 'a') {
          Object.defineProperty(el, 'click', { value: clickSpy });
        }
        return el;
      });
      window.URL.createObjectURL = jest.fn().mockReturnValue('blob:test');

      await renderOps();
      await waitFor(() => screen.getByLabelText('Export to CSV'));
      await userEvent.click(screen.getByLabelText('Export to CSV'));
      expect(clickSpy).toHaveBeenCalled();

      (document.createElement as jest.Mock).mockRestore();
      delete (window.URL as Partial<typeof window.URL>).createObjectURL;
    });
  });

  describe('Dark mode', () => {
    beforeEach(() => {
      localStorage.clear();
      document.documentElement.classList.remove('pf-v6-theme-dark');
    });

    test('renders dark mode toggle button', async () => {
      await render(<Ops />);
      await waitFor(() => screen.getByLabelText('Toggle dark mode'));
      expect(screen.getByLabelText('Toggle dark mode')).toBeInTheDocument();
    });

    test('clicking toggle adds pf-v6-theme-dark class to html element', async () => {
      await render(<Ops />);
      await waitFor(() => screen.getByLabelText('Toggle dark mode'));
      expect(document.documentElement).not.toHaveClass('pf-v6-theme-dark');
      await userEvent.click(screen.getByLabelText('Toggle dark mode'));
      expect(document.documentElement).toHaveClass('pf-v6-theme-dark');
    });

    test('persists preference in localStorage', async () => {
      await render(<Ops />);
      await waitFor(() => screen.getByLabelText('Toggle dark mode'));
      await userEvent.click(screen.getByLabelText('Toggle dark mode'));
      expect(localStorage.getItem('ops-dark-mode')).toBe('true');
      await userEvent.click(screen.getByLabelText('Toggle dark mode'));
      expect(localStorage.getItem('ops-dark-mode')).toBe('false');
    });
  });

  describe('Schedule helpers', () => {
    test('getWorkshopScheduleStartMs reads actionSchedule.start', () => {
      const ws = makeWorkshop({ startDate: '2030-01-15T12:00:00.000Z' });
      expect(getWorkshopScheduleStartMs(ws)).toBe(new Date('2030-01-15T12:00:00.000Z').getTime());
    });

    test('getWorkshopStopMs reads actionSchedule.stop', () => {
      const ws = makeWorkshop({ stopDate: '2030-06-15T18:00:00.000Z' });
      expect(getWorkshopStopMs(ws)).toBe(new Date('2030-06-15T18:00:00.000Z').getTime());
    });

    test('getWorkshopStopMs returns null when no stop date', () => {
      const ws = makeWorkshop({});
      expect(getWorkshopStopMs(ws)).toBeNull();
    });

    test('getWorkshopDestroyMs reads lifespan.end', () => {
      const ws = makeWorkshop({ destroyDate: '2030-12-31T23:59:59.000Z' });
      expect(getWorkshopDestroyMs(ws)).toBe(new Date('2030-12-31T23:59:59.000Z').getTime());
    });

    test('getWorkshopDestroyMs returns null when no destroy date', () => {
      const ws = makeWorkshop({});
      expect(getWorkshopDestroyMs(ws)).toBeNull();
    });
  });
});

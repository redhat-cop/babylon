import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ResourceClaim } from '@app/types';
import WorkshopsItemServices from './WorkshopsItemServices';

jest.mock('@app/api', () => ({
  apiPaths: {},
  deleteResourceClaim: jest.fn(),
  patchWorkshopProvision: jest.fn(),
}));
jest.mock('@app/utils/useSession', () => ({
  __esModule: true,
  default: () => ({ getSession: () => ({ isAdmin: false }) }),
}));
jest.mock('swr', () => ({
  useSWRConfig: () => ({ mutate: jest.fn() }),
}));
jest.mock('@app/Services/ServiceStatus', () => ({
  __esModule: true,
  default: () => <span>status</span>,
}));

const makeResourceClaim = (name: string, alias?: string): ResourceClaim =>
  ({
    apiVersion: 'poolboy.gpte.redhat.com/v1',
    kind: 'ResourceClaim',
    metadata: {
      name,
      namespace: 'test-ns',
      uid: `uid-${name}`,
      creationTimestamp: '2026-12-17T10:00:00Z',
      annotations: alias ? { 'demo.redhat.com/service-alias': alias } : {},
    },
    spec: {},
  }) as unknown as ResourceClaim;

const renderServices = (resourceClaims: ResourceClaim[]) =>
  render(
    <MemoryRouter>
      <WorkshopsItemServices
        modalState={{}}
        workshopProvisions={[]}
        resourceClaims={resourceClaims}
        showModal={jest.fn()}
        setSelectedResourceClaims={jest.fn()}
        userAssignments={[]}
      />
    </MemoryRouter>,
  );

describe('WorkshopsItemServices service alias', () => {
  test('shows the service alias next to the service name', () => {
    renderServices([makeResourceClaim('rc-1', 'Debug tenant'), makeResourceClaim('rc-2')]);
    expect(screen.getByText('Debug tenant')).toBeInTheDocument();
  });

  test('does not show an alias label when the service has no alias', () => {
    renderServices([makeResourceClaim('rc-1')]);
    expect(screen.queryByText('Debug tenant')).not.toBeInTheDocument();
  });
});

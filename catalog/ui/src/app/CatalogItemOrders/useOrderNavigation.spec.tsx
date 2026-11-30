import React from 'react';
import fetchMock from 'jest-fetch-mock';
import { renderHook, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import useSession from '@app/utils/useSession';
import useOrderNavigation from './useOrderNavigation';

jest.mock('@app/utils/useSession', () => ({ __esModule: true, default: jest.fn() }));

const testWindow = window as unknown as { sessionPromiseInstance?: Promise<{ token: string }> };

function respond(items: unknown[], status = 200) {
  fetchMock.mockResponse(async () => ({
    status,
    body: JSON.stringify(status === 200 ? { items, incomplete: false } : { error: 'x', message: 'x' }),
    headers: { 'Content-Type': 'application/json' },
  }));
}

function renderNavigationState() {
  return renderHook(() => useOrderNavigation(), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{children}</SWRConfig>
    ),
  });
}

function requestedUrls(): string[] {
  return fetchMock.mock.calls.map(([request]) => (typeof request === 'string' ? request : (request as Request).url));
}

describe('useOrderNavigation', () => {
  beforeEach(() => {
    fetchMock.resetMocks();
    testWindow.sessionPromiseInstance = Promise.resolve({ token: 'test-token' });
    (useSession as jest.Mock).mockReturnValue({ getSession: () => ({ authUser: 'nav-user' }) });
  });

  afterEach(() => {
    delete testWindow.sessionPromiseInstance;
  });

  it('asks for at most one pending request the user may decide', async () => {
    respond([{ uid: 'uid-9' }]);
    const { result } = renderNavigationState();
    await waitFor(() => expect(result.current).toEqual({ hasPendingApprovals: true }));
    expect(requestedUrls()).toEqual([expect.stringContaining('/api/catalog-item-order-approvals?state=pending&limit=1')]);
  });

  it('shows nothing without pending requests or when the API fails', async () => {
    respond([]);
    const empty = renderNavigationState();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(empty.result.current).toEqual({ hasPendingApprovals: false });
    empty.unmount();

    fetchMock.resetMocks();
    respond([], 503);
    const failing = renderNavigationState();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(failing.result.current).toEqual({ hasPendingApprovals: false });
  });
});

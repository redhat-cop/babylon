import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SWRConfig } from 'swr';
import type { CatalogItemOrder } from '@app/CatalogItemOrders/types';
import renderOrderRow from './renderOrderRow';

jest.mock('@app/api', () => ({
  ...jest.requireActual('@app/api'),
  silentFetcher: () => Promise.resolve(null),
}));

function order(overrides: Partial<CatalogItemOrder> = {}): CatalogItemOrder {
  return {
    id: 'user-test/order-1',
    name: 'order-1',
    namespace: 'user-test',
    uid: 'uid-1',
    phase: 'PendingApproval',
    orderType: 'service',
    catalogItem: { namespace: 'babylon-catalog-test', name: 'tests.item.prod' },
    submittedAt: '2026-11-30T10:00:00Z',
    request: { parameters: {} },
    approval: { state: 'Pending', requestedAt: '2026-11-30T10:00:00Z' },
    attempts: [],
    cancel: { allowed: true },
    ...overrides,
  };
}

function renderRow(o: CatalogItemOrder, isAdmin = false, onCancel = jest.fn()) {
  const { cells } = renderOrderRow({ order: o, isAdmin, onCancel });
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <MemoryRouter>
        <table>
          <tbody>
            <tr>
              {cells.map((cell, index) => (
                <td key={String(cell.key)} data-testid={`cell-${index}`}>
                  {cell}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </MemoryRouter>
    </SWRConfig>,
  );
  return { cells, onCancel };
}

describe('renderOrderRow', () => {
  test('shows a pending order like a service: Pending Approval, "-" where there is no data', () => {
    const { cells } = renderRow(order());
    expect(cells).toHaveLength(6);
    expect(screen.getByRole('link', { name: 'tests.item.prod' })).toHaveAttribute('href', '/orders/user-test/order-1');
    expect(screen.getByText('Pending Approval')).toBeInTheDocument();
    // Auto-stop and auto-destroy are unknown until the service exists.
    expect(within(screen.getByTestId('cell-3')).getByText('-')).toBeInTheDocument();
    expect(within(screen.getByTestId('cell-4')).getByText('-')).toBeInTheDocument();
  });

  test('administrators also get "-" for GUID and cluster', () => {
    const { cells } = renderRow(order(), true);
    expect(cells).toHaveLength(8);
    for (const index of [1, 2, 5, 6]) {
      expect(within(screen.getByTestId(`cell-${index}`)).getByText('-')).toBeInTheDocument();
    }
  });

  test('start and stop are disabled, and delete cancels the order', () => {
    const { onCancel } = renderRow(order());
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onCancel).toHaveBeenCalledWith(expect.objectContaining({ name: 'order-1' }));
  });

  test('delete is disabled once the order can no longer be cancelled', () => {
    renderRow(
      order({
        phase: 'Approved',
        approval: { state: 'Approved', requestedAt: 'x' },
        cancel: { allowed: false, code: 'dispatch_started', message: 'Resources are being created' },
      }),
    );
    expect(screen.getByRole('button', { name: 'Resources are being created' })).toBeDisabled();
    expect(screen.queryByText('Pending Approval')).not.toBeInTheDocument();
  });
});

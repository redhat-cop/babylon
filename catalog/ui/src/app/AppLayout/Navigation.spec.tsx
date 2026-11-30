import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Navigation from './Navigation';
import useWhatsNew from '@app/WhatsNew/useWhatsNew';
import useSession from '@app/utils/useSession';

jest.mock('@app/WhatsNew/useWhatsNew', () => ({ __esModule: true, default: jest.fn(() => ({})) }));

const mockOrderNavigation = jest.fn(() => ({ hasPendingApprovals: false }));
jest.mock('@app/CatalogItemOrders/useOrderNavigation', () => ({ __esModule: true, default: () => mockOrderNavigation() }));

jest.mock('@app/utils/useSession', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('@app/utils/useInterfaceConfig', () => ({
  __esModule: true,
  default: () => ({ white_glove_enabled: true }),
}));

function renderNavigation(isAdmin: boolean, userInterface = 'rhpds') {
  (useSession as jest.Mock).mockReturnValue({
    getSession: () => ({ isAdmin, userInterface, email: 'nav-user', userNamespace: { name: 'test' } }),
  });
  return render(<MemoryRouter initialEntries={['/whats-new']}><Navigation /></MemoryRouter>);
}

it('places the active What\'s New link between White Glove Requests and Admin', () => {
  renderNavigation(true);
  const link = screen.getByRole('link', { name: "What's New" });
  expect(link).toHaveAttribute('href', '/whats-new');
  expect(link).toHaveClass('pf-m-current');
  expect(link.closest('li').previousElementSibling).toHaveTextContent('White Glove Requests');
  expect(link.closest('li').nextElementSibling).toHaveTextContent('Admin');
});

it('shows What\'s New to non-admins', () => {
  renderNavigation(false);
  expect(screen.getByRole('link', { name: "What's New" })).toHaveAttribute('href', '/whats-new');
});

it('preserves the partner interface exclusion', () => {
  renderNavigation(true, 'rhdp-partners');
  expect(screen.queryByRole('link', { name: "What's New" })).not.toBeInTheDocument();
});

it('shows the badge and opens the newest page once before returning to the parent', () => {
  localStorage.clear();
  (useWhatsNew as jest.Mock).mockReturnValue({ data: { children: [{
    id: 'latest', createdAt: new Date(Date.now() - 1000).toISOString(),
  }] } });
  renderNavigation(true);
  expect(screen.getByText('New')).toBeInTheDocument();
  const link = screen.getByRole('link', { name: /What's New/ });
  expect(link).toHaveAttribute('href', '/whats-new/latest');
  fireEvent.click(link);
  expect(screen.queryByText('New')).not.toBeInTheDocument();
  expect(link).toHaveAttribute('href', '/whats-new');
  expect(localStorage.getItem('whats-new-read:nav-user')).toBe('latest');
});

describe('catalog item order navigation', () => {
  function renderAt(path: string, isAdmin = false, hasPendingApprovals = false) {
    mockOrderNavigation.mockReturnValue({ hasPendingApprovals });
    (useSession as jest.Mock).mockReturnValue({
      getSession: () => ({ isAdmin, userInterface: 'rhpds', email: 'nav-user', userNamespace: { name: 'test' } }),
    });
    return render(<MemoryRouter initialEntries={[path]}><Navigation /></MemoryRouter>);
  }

  it('has no Orders entry: orders in progress are listed on My Services', () => {
    renderAt('/orders/test/order-1');
    expect(screen.queryByRole('link', { name: 'Orders' })).not.toBeInTheDocument();
    const myServices = screen.getByRole('link', { name: 'My Services' });
    expect(myServices).toHaveAttribute('href', '/services/test');
    expect(myServices).toHaveClass('pf-m-current');
  });

  it('shows Approvals only with a pending request or while it is open', () => {
    const { unmount } = renderAt('/services/test');
    expect(screen.queryByRole('link', { name: 'Approvals' })).not.toBeInTheDocument();
    unmount();
    const second = renderAt('/services/test', false, true);
    expect(screen.getByRole('link', { name: 'Approvals' })).toHaveAttribute('href', '/approvals');
    expect(screen.queryByRole('link', { name: 'Order Approvals' })).not.toBeInTheDocument();
    second.unmount();
    renderAt('/approvals/uid-1');
    expect(screen.getByRole('link', { name: 'Approvals' })).toHaveClass('pf-m-current');
  });

  it('shows the admin view only with pending requests or while it is open', () => {
    // The Admin group is collapsed outside admin pages, so its links are hidden.
    const { unmount } = renderAt('/services/test', true);
    expect(screen.queryByRole('link', { name: 'Order Approvals', hidden: true })).not.toBeInTheDocument();
    unmount();
    const second = renderAt('/services/test', true, true);
    expect(screen.getByRole('link', { name: 'Order Approvals', hidden: true })).toHaveAttribute('href', '/admin/approvals');
    second.unmount();
    renderAt('/admin/approvals', true);
    expect(screen.getByRole('link', { name: 'Order Approvals' })).toHaveClass('pf-m-current');
  });
});

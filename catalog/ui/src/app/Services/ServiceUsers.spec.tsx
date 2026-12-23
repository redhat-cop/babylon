import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ServiceUsers from './ServiceUsers';
import type { ResourceClaim } from '@app/types';

const resourceClaim = {
  apiVersion: 'poolboy.gpte.redhat.com/v1',
  kind: 'ResourceClaim',
  metadata: {
    name: 'rc-test',
    namespace: 'test-ns',
    annotations: {},
  },
  spec: {},
  status: {
    summary: {
      provision_data: {
        users: {
          alice: {
            admin_password: 'admin-pw',
            console_url: 'https://console.example.com',
            lab_ui_url: 'https://lab.example.com',
            region: 'us-east-1',
          },
        },
      },
    },
  },
} as unknown as ResourceClaim;

describe('ServiceUsers', () => {
  const writeText = jest.fn(() => Promise.resolve());

  beforeEach(() => {
    writeText.mockClear();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  test('adds copy buttons for password keys and URLs only', async () => {
    render(<ServiceUsers resourceClaim={resourceClaim} />);

    expect(screen.getByRole('button', { name: 'Copy admin_password' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy console_url' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy lab URL for alice' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy region' })).not.toBeInTheDocument();

    const passwordCopy = screen.getByRole('button', { name: 'Copy admin_password' });
    await act(async () => {
      fireEvent.click(passwordCopy);
    });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('admin-pw'));

    const linkCopy = screen.getByRole('button', { name: 'Copy console_url' });
    expect(linkCopy.closest('a')).toBeNull();
    const link = screen.getByRole('link', { name: 'https://console.example.com' });
    expect(link).toHaveAttribute('href', 'https://console.example.com');
    await act(async () => {
      fireEvent.click(linkCopy);
    });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://console.example.com'));
  });
});

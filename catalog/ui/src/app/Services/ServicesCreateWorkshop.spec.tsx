import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ServicesCreateWorkshop from './ServicesCreateWorkshop';
import type { ResourceClaim } from '@app/types';

const resourceClaim = {
  apiVersion: 'poolboy.gpte.redhat.com/v1',
  kind: 'ResourceClaim',
  metadata: { name: 'rc-test', namespace: 'test-ns' },
  spec: {},
} as unknown as ResourceClaim;

describe('ServicesCreateWorkshop', () => {
  const writeText = jest.fn(() => Promise.resolve());

  beforeEach(() => {
    writeText.mockClear();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  test('copies the generated workshop access password', async () => {
    render(<ServicesCreateWorkshop resourceClaim={resourceClaim} setOnConfirmCb={jest.fn()} />);

    const passwordInput = screen.getByLabelText('Access Password');
    const generatedPassword = (passwordInput as HTMLInputElement).value;
    expect(generatedPassword).not.toBe('');

    const copyButton = screen.getByRole('button', { name: 'Copy access password' });
    await act(async () => {
      fireEvent.click(copyButton);
    });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(generatedPassword));
  });

  test('copies the edited workshop access password', async () => {
    render(<ServicesCreateWorkshop resourceClaim={resourceClaim} setOnConfirmCb={jest.fn()} />);

    const passwordInput = screen.getByLabelText('Access Password');
    fireEvent.change(passwordInput, { target: { value: 'new-password' } });

    const copyButton = screen.getByRole('button', { name: 'Copy access password' });
    await act(async () => {
      fireEvent.click(copyButton);
    });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('new-password'));
  });
});

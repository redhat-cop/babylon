import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { WorkshopBar } from './WorkshopBar';
import type { WorkshopWithResourceClaims } from '@app/types';

jest.mock('../Ops', () => ({
  dateUrgency: jest.fn(() => null),
  relativeTime: jest.fn(() => 'in 1 hour'),
}));

const workshop = {
  apiVersion: 'babylon.gpte.redhat.com/v1',
  kind: 'Workshop',
  metadata: {
    name: 'ws-test',
    namespace: 'test-ns',
    labels: {},
    annotations: {},
  },
  spec: {
    displayName: 'Test Workshop',
    accessPassword: 'workshop-pw',
    openRegistration: true,
  },
  resourceClaims: [],
} as unknown as WorkshopWithResourceClaims;

function renderWorkshopBar(onClick = jest.fn()) {
  const result = render(
    <MemoryRouter>
      <WorkshopBar
        workshop={workshop}
        viewStart={new Date(Date.now() - 3600000)}
        viewEnd={new Date(Date.now() + 3600000)}
        isSelected={false}
        onSelect={jest.fn()}
        onClick={onClick}
        getSeats={() => null}
        getProvisionProgress={() => null}
        getCurrentCount={() => null}
        multiWorkshopsByName={new Map()}
        isMultiNs={false}
        timezone="UTC"
      />
    </MemoryRouter>,
  );
  const bar = result.container.querySelector('.timeline-bar') as HTMLElement;
  return { ...result, bar, onClick };
}

describe('WorkshopBar', () => {
  const writeText = jest.fn(() => Promise.resolve());

  beforeEach(() => {
    writeText.mockClear();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  test('copies the password from the tooltip without triggering the bar click', async () => {
    const { bar, onClick } = renderWorkshopBar();

    fireEvent.mouseEnter(bar);
    const copyButton = await screen.findByRole('button', { name: 'Copy access password' }, { timeout: 3000 });
    copyButton.focus();
    expect(copyButton).toHaveFocus();

    await act(async () => {
      fireEvent.click(copyButton);
    });

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('workshop-pw'));
    expect(onClick).not.toHaveBeenCalled();
  });

  test('provides a keyboard-focusable copy button on the bar', async () => {
    const { onClick } = renderWorkshopBar();

    const copyButton = screen.getByRole('button', { name: 'Copy password for ws-test' });
    copyButton.focus();
    expect(copyButton).toHaveFocus();

    await act(async () => {
      fireEvent.click(copyButton);
    });

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('workshop-pw'));
    expect(onClick).not.toHaveBeenCalled();
  });
});

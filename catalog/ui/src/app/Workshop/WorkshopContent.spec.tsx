import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import WorkshopContent from './WorkshopContent';
import type { WorkshopDetails } from './workshopApi';

const workshop: WorkshopDetails = {
  accessPasswordRequired: true,
  name: 'workshop-test',
  namespace: 'test-ns',
  displayName: 'Test Workshop',
  description: '',
  template: 'null',
  assignment: {
    workshopName: 'workshop-test',
    labUserInterface: {
      url: 'https://lab.example.com',
    },
    data: {
      admin_password: 'lab-password',
      lab_url: 'https://lab.example.com/details',
      region: 'us-east-1',
    },
  },
};

describe('WorkshopContent', () => {
  const writeText = jest.fn(() => Promise.resolve());

  beforeEach(() => {
    writeText.mockClear();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  test('copies password-like and URL assignment values while leaving other data unchanged', async () => {
    render(<WorkshopContent workshop={workshop} />);

    expect(screen.getByRole('button', { name: 'Copy admin_password' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy lab_url' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy Lab User Interface URL' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy region' })).not.toBeInTheDocument();

    const passwordCopy = screen.getByRole('button', { name: 'Copy admin_password' });
    await act(async () => {
      fireEvent.click(passwordCopy);
    });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('lab-password'));

    const linkCopy = screen.getByRole('button', { name: 'Copy lab_url' });
    expect(linkCopy.closest('a')).toBeNull();
    await act(async () => {
      fireEvent.click(linkCopy);
    });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://lab.example.com/details'));

    const labUiCopy = screen.getByRole('button', { name: 'Copy Lab User Interface URL' });
    expect(labUiCopy.closest('a')).toBeNull();
    expect(screen.getByRole('link', { name: 'https://lab.example.com' })).toHaveAttribute(
      'href',
      'https://lab.example.com',
    );
    await act(async () => {
      fireEvent.click(labUiCopy);
    });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://lab.example.com'));
  });
});

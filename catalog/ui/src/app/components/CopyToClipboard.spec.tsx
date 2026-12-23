import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import CopyToClipboard from './CopyToClipboard';

describe('CopyToClipboard', () => {
  const writeText = jest.fn(() => Promise.resolve());

  beforeEach(() => {
    writeText.mockClear();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  test('copies the exact text and shows confirmation in textarea mode', async () => {
    render(<CopyToClipboard text="https://example.com/workshop" />);

    const button = screen.getByRole('button', { name: 'Copy to clipboard' });
    expect(screen.getByRole('textbox')).toHaveValue('https://example.com/workshop');

    await act(async () => {
      fireEvent.click(button);
    });

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://example.com/workshop'));
    expect(screen.getByRole('textbox')).toHaveValue('https://example.com/workshop');
  });

  test('renders an icon-only button with the provided accessible label', async () => {
    render(<CopyToClipboard text="s3cret" label="Copy access password" variant="icon" />);

    const button = screen.getByRole('button', { name: 'Copy access password' });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    button.focus();
    expect(button).toHaveFocus();

    await act(async () => {
      fireEvent.click(button);
    });

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('s3cret'));
  });

  test('shows the copied confirmation in the tooltip', async () => {
    render(<CopyToClipboard text="s3cret" label="Copy access password" variant="icon" />);

    const button = screen.getByRole('button', { name: 'Copy access password' });
    fireEvent.mouseEnter(button);
    expect(await screen.findByText('Copy access password', {}, { timeout: 3000 })).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(button);
    });

    expect(await screen.findByText('Copied', {}, { timeout: 3000 })).toBeInTheDocument();
  });

  test('does not propagate clicks to the parent container', () => {
    const onParentClick = jest.fn();
    render(
      <div onClick={onParentClick}>
        <CopyToClipboard text="value" label="Copy value" variant="icon" />
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy value' }));
    expect(onParentClick).not.toHaveBeenCalled();
  });
});

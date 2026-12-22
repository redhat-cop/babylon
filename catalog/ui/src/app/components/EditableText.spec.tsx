import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import EditableText from './EditableText';

describe('EditableText password', () => {
  const writeText = jest.fn(() => Promise.resolve());

  beforeEach(() => {
    writeText.mockClear();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  test('masks the value and copies the underlying password without entering edit mode', async () => {
    const onChange = jest.fn();
    render(
      <EditableText aria-label="Edit Access Password" componentType="Password" onChange={onChange} value="s3cret" />,
    );

    expect(screen.getByText('********')).toBeInTheDocument();
    expect(screen.queryByText('s3cret')).not.toBeInTheDocument();

    const copyButton = screen.getByRole('button', { name: 'Copy access password' });
    await act(async () => {
      fireEvent.click(copyButton);
    });

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('s3cret'));
    expect(screen.getByText('********')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  test('does not render a copy button when the password is empty', () => {
    render(<EditableText componentType="Password" onChange={jest.fn()} value="" />);

    expect(screen.queryByRole('button', { name: 'Copy access password' })).not.toBeInTheDocument();
    expect(screen.getByText('- none -')).toBeInTheDocument();
  });
});

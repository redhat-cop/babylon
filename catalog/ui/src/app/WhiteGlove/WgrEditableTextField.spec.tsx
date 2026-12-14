import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import WgrEditableTextField from './WgrEditableTextField';

function type(el: HTMLElement, value: string) {
  fireEvent.change(el, { target: { value } });
}

describe('WgrEditableTextField', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('keeps typed text while the saved value is stale, then saves once with the full text', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    render(<WgrEditableTextField multiline id="notes" value="" onSave={onSave} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;

    fireEvent.focus(field);
    for (const v of ['S', 'Se', 'See', 'See https://example.com/agenda']) {
      type(field, v);
      act(() => {
        jest.advanceTimersByTime(300);
      });
    }
    // The server value is still '' but nothing typed was lost.
    expect(field.value).toBe('See https://example.com/agenda');
    expect(onSave).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith('See https://example.com/agenda');
  });

  test('accepts long notes with links (no length limit)', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const longNote = `Agenda and customer requirements: ${'https://docs.example.com/workshop/agenda?section=prereqs '.repeat(8)}`;
    expect(longNote.length).toBeGreaterThan(400);
    render(<WgrEditableTextField multiline id="notes" value="" onSave={onSave} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;

    fireEvent.focus(field);
    type(field, longNote);
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(field.value).toBe(longNote);
    expect(onSave).toHaveBeenCalledWith(longNote);
  });

  test('a polled server value does not overwrite text being typed', () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const { rerender } = render(<WgrEditableTextField id="title" value="Old" onSave={onSave} />);
    const field = screen.getByRole('textbox') as HTMLInputElement;

    fireEvent.focus(field);
    type(field, 'Old title, edited');
    rerender(<WgrEditableTextField id="title" value="Old" onSave={onSave} />);
    expect(field.value).toBe('Old title, edited');
  });

  test('adopts server updates while not editing', () => {
    const onSave = jest.fn();
    const { rerender } = render(<WgrEditableTextField id="title" value="Old" onSave={onSave} />);
    rerender(<WgrEditableTextField id="title" value="Changed by another admin" onSave={onSave} />);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Changed by another admin');
    expect(onSave).not.toHaveBeenCalled();
  });

  test('is read-only when disabled', () => {
    render(<WgrEditableTextField multiline id="notes" value="Ops only" onSave={jest.fn()} isDisabled />);
    expect(screen.getByRole('textbox')).toBeDisabled();
  });
});

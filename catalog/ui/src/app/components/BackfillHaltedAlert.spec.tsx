import React from 'react';
import { render, screen } from '@testing-library/react';
import BackfillHaltedAlert, { hasFailureThresholdHalt } from './BackfillHaltedAlert';

const threshold = {
  reason: 'FailureThreshold',
  message: '36 of 60 provisions failed (60%), at or above the 60% failure threshold.',
};
const backoff = {
  reason: 'PreProvisionFailureBackoff',
  message: 'Backfill resumes at 2026-12-08T18:10:00Z.',
};

describe('BackfillHaltedAlert', () => {
  test('renders nothing without halts', () => {
    const { container } = render(<BackfillHaltedAlert halts={undefined} kind="workshop" />);
    expect(container).toBeEmptyDOMElement();
  });

  test('renders nothing for an empty or all-null map', () => {
    const { container } = render(<BackfillHaltedAlert halts={{ 'wp-a': null }} kind="workshop" />);
    expect(container).toBeEmptyDOMElement();
  });

  test('shows a warning with the operator message for the failure threshold', () => {
    render(<BackfillHaltedAlert halts={{ 'wp-a': threshold }} kind="workshop" />);
    expect(screen.getByText('Provisioning halted: too many failed instances')).toBeInTheDocument();
    expect(screen.getByText(threshold.message)).toBeInTheDocument();
    expect(screen.queryByText('wp-a')).not.toBeInTheDocument();
    expect(screen.queryByText(/infrastructure failure/)).not.toBeInTheDocument();
  });

  test('shows an info alert for pre-provision backoff', () => {
    render(<BackfillHaltedAlert halts={{ item: backoff }} kind="self-paced lab" />);
    expect(screen.getByText('Provisioning paused after an infrastructure failure')).toBeInTheDocument();
    expect(screen.getByText(/for this self-paced lab failed before provisioning started/)).toBeInTheDocument();
    expect(screen.queryByText(/too many failed instances/)).not.toBeInTheDocument();
  });

  test('names each provision when several are halted', () => {
    render(<BackfillHaltedAlert halts={{ 'wp-a': threshold, 'wp-b': backoff }} kind="workshop" />);
    expect(screen.getByText('wp-a')).toBeInTheDocument();
    expect(screen.getByText('wp-b')).toBeInTheDocument();
    expect(screen.getByText('Provisioning halted: too many failed instances')).toBeInTheDocument();
    expect(screen.getByText('Provisioning paused after an infrastructure failure')).toBeInTheDocument();
  });
});

describe('hasFailureThresholdHalt', () => {
  test('is true only for the failure threshold reason', () => {
    expect(hasFailureThresholdHalt(undefined)).toBe(false);
    expect(hasFailureThresholdHalt({ a: backoff })).toBe(false);
    expect(hasFailureThresholdHalt({ a: null, b: threshold })).toBe(true);
  });
});

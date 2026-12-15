import { useSyncExternalStore } from 'react';

/**
 * Shared clock for status that depends on the current time (scheduled, waiting to start/stop, ...).
 *
 * SWR only re-renders when fetched data changes, so a status derived from `Date.now()` freezes when
 * a scheduled time passes but the backing object is not modified. Components calling this hook
 * re-render on every tick so time-based state stays current.
 *
 * A single interval is shared by all subscribers, so it is cheap to use in list rows.
 */
const TICK_MS = 10_000;

let now = Date.now();
let intervalId: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (intervalId === null) {
    now = Date.now();
    intervalId = setInterval(() => {
      now = Date.now();
      listeners.forEach((l) => l());
    }, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
  };
}

function getSnapshot() {
  return now;
}

export default function useNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

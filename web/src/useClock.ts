/**
 * The shared tick behind every relative label.
 *
 * One interval serves every mounted panel, and it is cleared when the last one
 * unmounts. Text updates are not motion, so reduce-motion changes nothing here.
 */
import { useEffect, useRef, useState } from 'react';
import { clockNow } from './time.ts';

const TICK_MS = 30_000;

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null) {
    timer = setInterval(() => {
      for (const notify of listeners) notify();
    }, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** The corrected clock, refreshed every half minute. */
export function useServerNow(): number {
  const [now, setNow] = useState(clockNow);
  useEffect(() => subscribe(() => setNow(clockNow())), []);
  return now;
}

/**
 * Reloads a panel after one of its reset instants passes, so a boundary ends in
 * the new period instead of a frozen countdown. One call per boundary, delayed a
 * little and jittered, so open panels do not all ask at the same second. A
 * target that is already past when first seen does nothing: the panel loaded
 * after it, so its data is already the new period.
 */
export function useResetRefresh(targets: readonly (number | null | undefined)[], reload: () => void): void {
  const now = useServerNow();
  const seenFuture = useRef(new Set<number>());
  const fired = useRef(new Set<number>());
  const callback = useRef(reload);
  callback.current = reload;
  const list = useRef(targets);
  list.current = targets;
  const key = targets.filter((target): target is number => typeof target === 'number').join(',');

  useEffect(() => {
    const timers: number[] = [];
    for (const target of list.current) {
      if (typeof target !== 'number' || !Number.isFinite(target)) continue;
      if (now < target) {
        seenFuture.current.add(target);
        continue;
      }
      if (!seenFuture.current.has(target) || fired.current.has(target)) continue;
      fired.current.add(target);
      seenFuture.current.delete(target);
      const delay = 1500 + Math.round(Math.random() * 2500);
      timers.push(window.setTimeout(() => callback.current(), delay));
    }
    return () => {
      for (const id of timers) window.clearTimeout(id);
    };
  }, [now, key]);
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CalendarEvent, CalendarView } from '../domain';
import { errorMessage } from '../lib/error';
import { ipc } from '../lib/ipc';
import { shiftDate, viewRange } from '../lib/date';

type Range = { start: Date; end: Date };
const MAX_ENTRIES = 16;

function keyOf(range: Range) {
  return `${String(range.start.getTime())}|${String(range.end.getTime())}`;
}

/** One copy per event, even when it is on two of your calendars. */
function unique(events: CalendarEvent[]): CalendarEvent[] {
  const seen = new Set<string>();
  return events.filter((event) => {
    if (seen.has(event.id)) return false;
    seen.add(event.id);
    return true;
  });
}

/**
 * Loads the events of the visible range with a small cache, and prefetches
 * the ranges either side so moving back and forth never waits.
 */
export function useRangeEvents(
  enabled: boolean,
  view: CalendarView,
  date: Date,
  weekStartsOn: number,
  customDays: number,
  onError: (message: string) => void,
) {
  const cache = useRef(new Map<string, CalendarEvent[]>());
  const [events, setEventsState] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [version, setVersion] = useState(0);
  const current = useRef('');
  const errorRef = useRef(onError);
  useEffect(() => {
    errorRef.current = onError;
  });

  const range = viewRange(view, date, weekStartsOn, customDays);
  const key = keyOf(range);

  const remember = (entryKey: string, list: CalendarEvent[]) => {
    cache.current.delete(entryKey);
    cache.current.set(entryKey, list);
    while (cache.current.size > MAX_ENTRIES) {
      const oldest = cache.current.keys().next().value;
      if (oldest === undefined) break;
      cache.current.delete(oldest);
    }
  };

  useEffect(() => {
    if (!enabled) return;
    current.current = key;
    const [start, end] = key.split('|').map((value) => new Date(Number(value)));
    const cached = cache.current.get(key);
    if (cached) setEventsState(cached);
    setLoading(!cached);
    let cancelled = false;
    ipc
      .getEvents(start.toISOString(), end.toISOString())
      .then((list) => {
        const deduped = unique(list);
        remember(key, deduped);
        if (!cancelled) setEventsState(deduped);
      })
      .catch((reason: unknown) => {
        if (!cancelled)
          errorRef.current(errorMessage(reason, 'Could not load events.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    // Prefetch the neighbouring ranges once the visible one has loaded.
    const prefetch = setTimeout(() => {
      for (const direction of [-1, 1] as const) {
        const next = viewRange(
          view,
          shiftDate(date, view, direction, customDays),
          weekStartsOn,
          customDays,
        );
        const nextKey = keyOf(next);
        if (cache.current.has(nextKey)) continue;
        void ipc
          .getEvents(next.start.toISOString(), next.end.toISOString())
          .then((list) => remember(nextKey, unique(list)))
          .catch(() => undefined);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(prefetch);
    };
    // The key captures the range; view/date only feed the prefetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key, version]);

  /** Applies a local change now; other cached ranges are refetched later. */
  const setEvents = useCallback(
    (update: (events: CalendarEvent[]) => CalendarEvent[]) => {
      setEventsState((previous) => {
        const next = update(previous);
        const keep = current.current;
        for (const entry of [...cache.current.keys()])
          if (entry !== keep) cache.current.delete(entry);
        cache.current.set(keep, next);
        return next;
      });
    },
    [],
  );

  /** Drops the cache and reloads the visible range in place. */
  const refresh = useCallback(() => {
    const keep = cache.current.get(current.current);
    cache.current.clear();
    if (keep) cache.current.set(current.current, keep);
    setVersion((value) => value + 1);
  }, []);

  return { events, setEvents, loading, refresh, range };
}

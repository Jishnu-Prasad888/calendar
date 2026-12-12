import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { CalendarEvent } from '../domain';
import { eventBounds, openingScrollMinutes } from '../lib/date';

/** Events that arrive this long after opening no longer move the grid. */
const SETTLE_MS = 3000;

/**
 * Scrolls a time grid to the current time when it opens and whenever
 * `request` changes. Events and the final window size arrive a moment later,
 * so the position is refined until then, unless the user takes over first.
 */
export function useScrollToNow(
  scroller: RefObject<HTMLDivElement | null>,
  events: readonly CalendarEvent[],
  minutePx: number,
  rangeKey: string,
  request: number,
) {
  const pending = useRef<{ settlesAt?: number } | undefined>(undefined);
  const last = useRef<{
    request: number;
    minutePx: number;
    rangeKey: string;
  }>(undefined);
  const apply = useRef<() => void>(() => undefined);

  useLayoutEffect(() => {
    const previous = last.current;
    last.current = { request, minutePx, rangeKey };
    if (previous?.request !== request || previous.minutePx !== minutePx)
      pending.current = {};
    // Moving to another week keeps the scroll position.
    else if (previous.rangeKey !== rangeKey) pending.current = undefined;

    apply.current = () => {
      const element = scroller.current;
      const state = pending.current;
      // The height is 0 while another page is shown.
      if (!element || !state || element.clientHeight === 0) return;
      if (state.settlesAt !== undefined && Date.now() > state.settlesAt) {
        pending.current = undefined;
        return;
      }
      if (events.length > 0) state.settlesAt ??= Date.now() + SETTLE_MS;
      element.scrollTop =
        openingScrollMinutes(
          new Date(),
          element.clientHeight / minutePx,
          events.map(eventBounds),
        ) * minutePx;
    };
    apply.current();
  }, [scroller, events, minutePx, rangeKey, request]);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => apply.current());
    observer.observe(element);
    const takeOver = () => {
      pending.current = undefined;
    };
    const inputs = ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const;
    for (const type of inputs)
      element.addEventListener(type, takeOver, { passive: true });
    return () => {
      observer.disconnect();
      for (const type of inputs) element.removeEventListener(type, takeOver);
    };
  }, [scroller]);
}

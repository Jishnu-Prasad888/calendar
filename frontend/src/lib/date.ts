import type { CalendarEvent, CalendarView } from '../domain';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
const DAY_MS = 86_400_000;

export function dateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${String(year)}-${month}-${day}`;
}

/** Parses YYYY-MM-DD as local midnight. */
export function parseDateKey(key: string): Date {
  const [year, month, day] = key.slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function localDateTimeValue(value: string): string {
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function toIsoFromLocal(value: string): string {
  return new Date(value).toISOString();
}

/** RFC 3339 with the local UTC offset, as Google Calendar sends. */
export function toLocalIso(date: Date): string {
  const pad = (value: number) => String(Math.abs(value)).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  return `${dateKey(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`;
}

export function addDays(date: Date, amount: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + amount);
  return result;
}

export function addMonths(date: Date, amount: number): Date {
  const result = new Date(date.getFullYear(), date.getMonth() + amount, 1);
  const last = new Date(
    result.getFullYear(),
    result.getMonth() + 1,
    0,
  ).getDate();
  result.setDate(Math.min(date.getDate(), last));
  result.setHours(date.getHours(), date.getMinutes(), 0, 0);
  return result;
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function endOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
}

export function startOfWeek(date: Date, weekStartsOn: number): Date {
  const result = startOfDay(date);
  const distance = (result.getDay() - weekStartsOn + 7) % 7;
  result.setDate(result.getDate() - distance);
  return result;
}

export function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function datesInMonth(date: Date): Date[] {
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  return Array.from({ length: last.getDate() }, (_, index) =>
    addDays(first, index),
  );
}

/** The 6×7 (or 5×7) grid of days shown for a month. */
export function monthGrid(date: Date, weekStartsOn: number): Date[][] {
  const first = startOfWeek(startOfMonth(date), weekStartsOn);
  const lastOfMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  const weeks: Date[][] = [];
  let cursor = first;
  while (weeks.length < 6) {
    const week = Array.from({ length: 7 }, (_, index) =>
      addDays(cursor, index),
    );
    weeks.push(week);
    cursor = addDays(cursor, 7);
    if (cursor > lastOfMonth && weeks.length >= 4) break;
  }
  return weeks;
}

export function rangesOverlap(
  start: string,
  end: string,
  rangeStart: string,
  rangeEnd: string,
): boolean {
  return (
    new Date(start).getTime() < new Date(rangeEnd).getTime() &&
    new Date(end).getTime() > new Date(rangeStart).getTime()
  );
}

export function daysBetween(start: Date, end: Date): number {
  return Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY_MS));
}

/** ISO 8601 week number. */
export function weekNumber(date: Date): number {
  const target = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()),
  );
  const day = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
}

/** An event's bounds as local Dates; all-day ends are exclusive midnights. */
export function eventBounds(
  event: Pick<CalendarEvent, 'start' | 'end' | 'allDay'>,
): {
  start: Date;
  end: Date;
} {
  if (event.allDay) {
    return { start: parseDateKey(event.start), end: parseDateKey(event.end) };
  }
  return { start: new Date(event.start), end: new Date(event.end) };
}

/** True for timed events that last 24 hours or more; they render as all-day. */
export function isLongEvent(event: CalendarEvent): boolean {
  if (event.allDay) return true;
  const { start, end } = eventBounds(event);
  return end.getTime() - start.getTime() >= DAY_MS;
}

/** The visible range for a view anchored at date. */
export function viewRange(
  view: CalendarView,
  date: Date,
  weekStartsOn: number,
  customDays: number,
): { start: Date; end: Date } {
  switch (view) {
    case 'day':
      return { start: startOfDay(date), end: endOfDay(date) };
    case 'week': {
      const start = startOfWeek(date, weekStartsOn);
      return { start, end: addDays(start, 7) };
    }
    case 'multi-day': {
      const start = startOfDay(date);
      return { start, end: addDays(start, customDays) };
    }
    case 'month': {
      const grid = monthGrid(date, weekStartsOn);
      return { start: grid[0][0], end: addDays(grid[grid.length - 1][6], 1) };
    }
    case 'year':
      return {
        start: new Date(date.getFullYear(), 0, 1),
        end: new Date(date.getFullYear() + 1, 0, 1),
      };
    case 'schedule': {
      const start = startOfDay(date);
      return { start, end: addDays(start, 60) };
    }
  }
}

export function shiftDate(
  date: Date,
  view: CalendarView,
  direction: -1 | 1,
  customDays: number,
): Date {
  switch (view) {
    case 'day':
      return addDays(date, direction);
    case 'week':
      return addDays(date, direction * 7);
    case 'multi-day':
      return addDays(date, direction * customDays);
    case 'month':
      return addMonths(date, direction);
    case 'year':
      return new Date(date.getFullYear() + direction, date.getMonth(), 1);
    case 'schedule':
      return addDays(date, direction * 30);
  }
}

const DAY_MINUTES = 24 * 60;
/** Space kept between the current time and the edge of the grid. */
const NOW_MARGIN = 45;
/** How much of an event has to show for it to count as visible. */
const EVENT_PEEK = 30;

/**
 * Minutes from midnight that a time grid should first scroll to. The current
 * time sits a third of the way down. If that shows no events, the grid moves
 * towards the nearest one as far as the current time can stay visible.
 */
export function openingScrollMinutes(
  now: Date,
  viewport: number,
  events: readonly { start: Date; end: Date }[],
): number {
  const current = now.getHours() * 60 + now.getMinutes();
  const clamp = (value: number) =>
    Math.max(0, Math.min(value, DAY_MINUTES - viewport));
  const base = clamp(current - viewport / 3);
  const margin = Math.min(NOW_MARGIN, viewport / 3);

  let shift: number | undefined;
  for (const { start, end } of events) {
    const top = start.getHours() * 60 + start.getMinutes();
    const bottom = Math.min(
      DAY_MINUTES,
      top + (end.getTime() - start.getTime()) / 60_000,
    );
    const peek = Math.min(EVENT_PEEK, bottom - top);
    let needed = 0;
    if (bottom - peek < base) needed = bottom - peek - base;
    else if (top + peek > base + viewport)
      needed = top + peek - base - viewport;
    if (shift === undefined || Math.abs(needed) < Math.abs(shift))
      shift = needed;
  }
  if (!shift) return base;
  const earliest = current + margin - viewport;
  const latest = current - margin;
  return clamp(Math.max(earliest, Math.min(base + shift, latest)));
}

/** Rounds a date to the nearest step minutes. */
export function roundToMinutes(date: Date, step: number): Date {
  const result = new Date(date);
  const minutes = result.getHours() * 60 + result.getMinutes();
  const rounded = Math.round(minutes / step) * step;
  result.setHours(0, rounded, 0, 0);
  return result;
}

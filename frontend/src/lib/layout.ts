import type { CalendarEvent } from '../domain';
import { eventBounds } from './date';

export type PositionedEvent = {
  event: CalendarEvent;
  start: Date;
  end: Date;
  /** Minutes from the day's midnight, clipped to the day. */
  top: number;
  bottom: number;
  /** Left edge and width as fractions of the column. */
  left: number;
  width: number;
  /** Stack order: later-starting events sit on top, like Google Calendar. */
  z: number;
};

const MIN_HEIGHT_MINUTES = 15;

/**
 * Lays out timed events for one day the way Google Calendar does: events in
 * an overlapping cluster share the column, and each one stretches to the
 * right across columns that are free beside it. Events that start at least
 * 45 minutes after an overlapping one cascade over it instead of shrinking.
 */
export function layoutDay(
  events: readonly CalendarEvent[],
  dayStart: Date,
): PositionedEvent[] {
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);
  const items = events
    .map((event) => {
      const { start, end } = eventBounds(event);
      const top = Math.max(0, (start.getTime() - dayStart.getTime()) / 60000);
      const rawBottom = Math.min(
        24 * 60,
        (end.getTime() - dayStart.getTime()) / 60000,
      );
      const bottom = Math.max(rawBottom, top + MIN_HEIGHT_MINUTES);
      return { event, start, end, top, bottom };
    })
    .filter((item) => item.end > dayStart && item.start < dayEnd)
    .sort(
      (a, b) =>
        a.top - b.top ||
        b.bottom - a.bottom ||
        a.event.title.localeCompare(b.event.title),
    );

  const result: PositionedEvent[] = [];
  let cluster: typeof items = [];
  let clusterEnd = -1;

  const flush = () => {
    if (cluster.length === 0) return;
    // Greedy column assignment; an event that starts well after the one it
    // would sit beside cascades on top of it rather than taking a column.
    const columns: (typeof items)[] = [];
    const placed: {
      item: (typeof items)[number];
      column: number;
      cascade: number;
    }[] = [];
    for (const item of cluster) {
      let column = columns.findIndex(
        (col) => (col.at(-1)?.bottom ?? 0) <= item.top,
      );
      let cascade = 0;
      if (column < 0) {
        // Cascade when the overlap starts 45+ minutes into an earlier event.
        const host = placed
          .filter(
            (p) => p.item.bottom > item.top && item.top - p.item.top >= 45,
          )
          .sort((a, b) => b.item.top - a.item.top)
          .at(0);
        if (host) {
          cascade = host.cascade + 1;
          column = host.column;
        } else {
          column = columns.length;
          columns.push([]);
        }
      }
      columns[column] ??= [];
      columns[column].push(item);
      placed.push({ item, column, cascade });
    }
    const count = columns.length;
    for (const p of placed) {
      // Expand right into columns with nothing overlapping.
      let span = 1;
      for (let next = p.column + 1; next < count; next += 1) {
        const blocked = columns[next].some(
          (other) => other.top < p.item.bottom && other.bottom > p.item.top,
        );
        if (blocked) break;
        span += 1;
      }
      const indent = p.cascade * 0.12;
      const left = p.column / count + indent / count;
      const width = Math.min(
        1 - left,
        (span / count) * (p.column + span === count ? 1 : 1.7) - indent / count,
      );
      result.push({
        event: p.item.event,
        start: p.item.start,
        end: p.item.end,
        top: p.item.top,
        bottom: p.item.bottom,
        left,
        width: Math.max(width, 1 / count - indent / count),
        z: Math.round(p.item.top) + p.cascade,
      });
    }
    cluster = [];
    clusterEnd = -1;
  };

  for (const item of items) {
    if (cluster.length > 0 && item.top >= clusterEnd) flush();
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.bottom);
  }
  flush();
  return result;
}

export type AllDaySegment = {
  event: CalendarEvent;
  /** First and last column index (inclusive) within the row. */
  startColumn: number;
  endColumn: number;
  row: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
};

/**
 * Packs multi-day and all-day events into rows across a range of days,
 * longest first, as in Google Calendar's all-day area and month view.
 */
export function layoutSpans(
  events: readonly CalendarEvent[],
  days: readonly Date[],
): AllDaySegment[] {
  if (days.length === 0) return [];
  const first = days[0];
  const end = new Date(days[days.length - 1]);
  end.setDate(end.getDate() + 1);
  const dayIndex = (date: Date) =>
    Math.round(
      (new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() -
        first.getTime()) /
        86_400_000,
    );
  const segments = events
    .map((event) => {
      const bounds = eventBounds(event);
      const lastMoment = new Date(bounds.end.getTime() - 1);
      const startColumn = Math.max(0, dayIndex(bounds.start));
      const endColumn = Math.min(days.length - 1, dayIndex(lastMoment));
      return {
        event,
        startColumn,
        endColumn,
        continuesBefore: bounds.start < first,
        continuesAfter: bounds.end > end,
        length: bounds.end.getTime() - bounds.start.getTime(),
        startTime: bounds.start.getTime(),
        long:
          event.allDay ||
          bounds.end.getTime() - bounds.start.getTime() >= 86_400_000,
      };
    })
    .filter(
      (segment) =>
        segment.endColumn >= segment.startColumn &&
        segment.endColumn >= 0 &&
        segment.startColumn < days.length,
    )
    .sort(
      (a, b) =>
        a.startColumn - b.startColumn ||
        Number(b.long) - Number(a.long) ||
        (a.long ? b.length - a.length : 0) ||
        a.startTime - b.startTime ||
        a.event.title.localeCompare(b.event.title),
    );
  const rows: boolean[][] = [];
  return segments.map(
    ({ event, startColumn, endColumn, continuesBefore, continuesAfter }) => {
      const segment = {
        event,
        startColumn,
        endColumn,
        continuesBefore,
        continuesAfter,
      };
      let row = 0;
      for (; ; row += 1) {
        rows[row] ??= [];
        let free = true;
        for (
          let column = segment.startColumn;
          column <= segment.endColumn;
          column += 1
        ) {
          if (rows[row][column]) {
            free = false;
            break;
          }
        }
        if (free) break;
      }
      for (
        let column = segment.startColumn;
        column <= segment.endColumn;
        column += 1
      ) {
        rows[row][column] = true;
      }
      return { ...segment, row };
    },
  );
}

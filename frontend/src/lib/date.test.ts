import { describe, expect, it } from 'vitest';
import type { CalendarEvent } from '../domain';
import {
  dateKey,
  eventBounds,
  isLongEvent,
  openingScrollMinutes,
  shiftDate,
  viewRange,
} from './date';
import { formFromDraft, formToPatch, withEnd, withStart } from './eventForm';
import { parseTime, setTimeFormat, timeRange } from './format';
import { layoutDay, layoutSpans } from './layout';
import { describeRecurrence, formatRule, parseRule } from './rrule';

function event(
  id: string,
  start: Date | string,
  end: Date | string,
  allDay = false,
): CalendarEvent {
  return {
    id,
    accountId: 'account',
    calendarId: 'primary',
    title: id,
    start: typeof start === 'string' ? start : start.toISOString(),
    end: typeof end === 'string' ? end : end.toISOString(),
    allDay,
    color: '#1a73e8',
    status: 'confirmed',
    readOnly: false,
    attendees: [],
    reminders: [],
    privacy: 'default',
    availability: 'busy',
  };
}

const at = (hours: number, minutes = 0) =>
  new Date(2026, 9, 21, hours, minutes);

describe('date ranges', () => {
  const wednesday = new Date(2026, 9, 21, 15, 10);

  it('computes the range each view loads', () => {
    expect(dateKey(viewRange('week', wednesday, 0, 4).start)).toBe(
      '2026-10-18',
    );
    expect(dateKey(viewRange('week', wednesday, 1, 4).start)).toBe(
      '2026-10-19',
    );
    expect(dateKey(viewRange('multi-day', wednesday, 0, 4).end)).toBe(
      '2026-10-25',
    );
    const month = viewRange('month', wednesday, 0, 4);
    expect(dateKey(month.start)).toBe('2026-09-27');
    expect(dateKey(month.end)).toBe('2026-11-01');
  });

  it('steps by the view size', () => {
    expect(dateKey(shiftDate(wednesday, 'week', 1, 4))).toBe('2026-10-28');
    expect(dateKey(shiftDate(wednesday, 'multi-day', -1, 4))).toBe(
      '2026-10-17',
    );
    expect(dateKey(shiftDate(new Date(2026, 0, 31), 'month', 1, 4))).toBe(
      '2026-02-28',
    );
  });

  it('treats all-day dates as local days and spots multi-day events', () => {
    const allDay = event('a', '2026-10-21', '2026-10-22', true);
    expect(eventBounds(allDay).start.getDate()).toBe(21);
    expect(isLongEvent(allDay)).toBe(true);
    expect(isLongEvent(event('b', at(9), at(10)))).toBe(false);
    expect(isLongEvent(event('c', at(9), new Date(2026, 9, 22, 10)))).toBe(
      true,
    );
  });

  describe('opening scroll position', () => {
    const viewport = 12 * 60;
    const scroll = (now: Date, events: [Date, Date][] = []) =>
      openingScrollMinutes(
        now,
        viewport,
        events.map(([start, end]) => ({ start, end })),
      );

    it('keeps the current time in view all day', () => {
      for (let hour = 0; hour < 24; hour++) {
        const top = scroll(at(hour));
        expect(top).toBeGreaterThanOrEqual(0);
        expect(top).toBeLessThanOrEqual(hour * 60);
        expect(top + viewport).toBeGreaterThan(hour * 60);
      }
      expect(scroll(at(14))).toBe(10 * 60);
    });

    it('stays put when an event is already visible', () => {
      expect(scroll(at(14), [[at(15), at(16)]])).toBe(10 * 60);
    });

    it('moves towards the nearest event that is out of view', () => {
      expect(
        scroll(at(14), [
          [at(2), at(3)],
          [at(8), at(9)],
        ]),
      ).toBe(8 * 60 + 30);
    });

    it('never gives up the current time to show an event', () => {
      expect(scroll(at(21), [[at(1), at(2)]])).toBe(9 * 60 + 45);
    });
  });
});

describe('layout', () => {
  it('splits overlapping events and stretches into free columns', () => {
    const items = layoutDay(
      [
        event('a', at(9), at(11)),
        event('b', at(9), at(10)),
        event('c', at(10), at(11)),
      ],
      new Date(2026, 9, 21),
    );
    const byId = Object.fromEntries(items.map((item) => [item.event.id, item]));
    // Like Google Calendar, a left column overlaps its neighbour a little.
    expect(byId.a.left).toBe(0);
    expect(byId.a.width).toBeGreaterThan(0.5);
    expect(byId.a.width).toBeLessThan(1);
    expect(byId.b.left).toBeCloseTo(0.5);
    expect(byId.c.left).toBeCloseTo(0.5);
  });

  it('cascades an event that starts 45+ minutes into another', () => {
    const items = layoutDay(
      [event('long', at(9), at(12)), event('late', at(10), at(11))],
      new Date(2026, 9, 21),
    );
    const late = items.find((item) => item.event.id === 'late');
    expect(late?.left).toBeGreaterThan(0);
    expect(late?.z).toBeGreaterThan(
      items.find((item) => item.event.id === 'long')?.z ?? 0,
    );
  });

  it('packs all-day spans into rows', () => {
    const days = Array.from(
      { length: 7 },
      (_, index) => new Date(2026, 9, 18 + index),
    );
    const segments = layoutSpans(
      [
        event('trip', '2026-10-19', '2026-10-23', true),
        event('holiday', '2026-10-20', '2026-10-21', true),
        event('later', '2026-10-24', '2026-10-25', true),
      ],
      days,
    );
    const row = (id: string) =>
      segments.find((segment) => segment.event.id === id)?.row;
    expect(row('trip')).toBe(0);
    expect(row('holiday')).toBe(1);
    expect(row('later')).toBe(0);
  });
});

describe('format', () => {
  it('reads typed times', () => {
    expect(parseTime('9')).toBe(9 * 60);
    expect(parseTime('9:30pm')).toBe(21 * 60 + 30);
    expect(parseTime('930a')).toBe(9 * 60 + 30);
    expect(parseTime('12am')).toBe(0);
    expect(parseTime('25:00')).toBeUndefined();
  });

  it('shortens ranges within the same half of the day', () => {
    setTimeFormat('12h');
    expect(timeRange(at(9), at(10))).toBe('9 – 10am');
    expect(timeRange(at(11, 30), at(13))).toBe('11:30am – 1pm');
    setTimeFormat('');
  });
});

describe('recurrence', () => {
  it('round-trips rules and describes them like Google Calendar', () => {
    const line = 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
    const rule = parseRule(line);
    expect(rule && formatRule(rule)).toBe(line);
    expect(describeRecurrence([line], at(9))).toBe('Every weekday');
    expect(describeRecurrence(['RRULE:FREQ=DAILY;COUNT=5'], at(9))).toBe(
      'Daily, 5 times',
    );
  });
});

describe('event form', () => {
  const calendar = {
    id: 'primary',
    accountId: 'account',
    name: 'Me',
    color: '#039be5',
    accessRole: 'owner',
    primary: true,
    readOnly: false,
    visible: true,
    timeZone: 'UTC',
    defaultReminders: [{ method: 'popup' as const, minutes: 10 }],
  };

  it('keeps the duration when the start moves and the order when the end does', () => {
    const form = formFromDraft(
      { start: at(9).toISOString(), end: at(10).toISOString(), allDay: false },
      calendar,
    );
    expect(form.reminders).toEqual(calendar.defaultReminders);
    const moved = withStart(form, at(14));
    expect(moved.end).toEqual(at(15));
    const reversed = withEnd(moved, at(13));
    expect(reversed.start).toEqual(at(12));
  });

  it('patches only the fields that changed', () => {
    const form = formFromDraft(
      { start: at(9).toISOString(), end: at(10).toISOString(), allDay: false },
      calendar,
    );
    expect(formToPatch(form, { ...form, title: ' Sync ' })).toEqual({
      title: 'Sync',
    });
    expect(formToPatch(form, { ...form, location: '' })).toEqual({});
    expect(formToPatch({ ...form, location: 'Room' }, form)).toEqual({
      location: null,
    });
  });
});

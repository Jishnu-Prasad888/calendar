import { memo, useEffect, useMemo, useRef } from 'react';
import { CalendarCheck, Repeat2, Video } from 'lucide-react';
import type { CalendarEvent } from '../../domain';
import {
  addDays,
  dateKey,
  eventBounds,
  sameDay,
  startOfDay,
} from '../../lib/date';
import { shortTime, timeRange } from '../../lib/format';
import { anchorOf, type Anchor } from '../ui/layers';
import { chipState, chipStyle, eventTitle } from './shared';

type ScheduleViewProps = {
  date: Date;
  days: number;
  events: readonly CalendarEvent[];
  dimPast: boolean;
  calendarColor: (calendarId: string) => string;
  selectedEventId?: string;
  onOpen: (event: CalendarEvent, anchor: Anchor) => void;
  onDayClick: (date: Date) => void;
  /** Search results show a year next to each date and no empty state art. */
  variant?: 'schedule' | 'search';
  emptyText?: string;
};

type Row = {
  day: Date;
  events: { event: CalendarEvent; start: Date; end: Date }[];
};

/** Google Calendar's agenda: one row per day that has events. */
export const ScheduleView = memo(function ScheduleView({
  date,
  days,
  events,
  dimPast,
  calendarColor,
  selectedEventId,
  onOpen,
  onDayClick,
  variant = 'schedule',
  emptyText,
}: ScheduleViewProps) {
  const now = Date.now();
  const todayRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => {
    const first = startOfDay(date);
    const last = addDays(first, days);
    const byDay = new Map<string, Row>();
    for (const event of events) {
      const { start, end } = eventBounds(event);
      // Multi-day events appear on each of their days.
      let day = startOfDay(
        start < first && variant === 'schedule' ? first : start,
      );
      while (day < end && (variant === 'search' || day < last)) {
        const key = dateKey(day);
        const row = byDay.get(key) ?? { day, events: [] };
        row.events.push({ event, start, end });
        byDay.set(key, row);
        day = addDays(day, 1);
        if (variant === 'search') break;
      }
    }
    return [...byDay.values()]
      .sort((a, b) => a.day.getTime() - b.day.getTime())
      .map((row) => ({
        ...row,
        events: row.events.sort(
          (a, b) =>
            Number(b.event.allDay) - Number(a.event.allDay) ||
            a.start.getTime() - b.start.getTime(),
        ),
      }));
  }, [date, days, events, variant]);

  useEffect(() => {
    todayRef.current?.scrollIntoView({ block: 'start' });
  }, [date]);

  if (rows.length === 0) {
    return (
      <div className="schedule-view schedule-view--empty">
        <CalendarCheck size={56} strokeWidth={1.2} />
        <p>{emptyText ?? 'Nothing planned. Enjoy your free time!'}</p>
      </div>
    );
  }

  const today = new Date();
  const thisYear = today.getFullYear();
  return (
    <div className="schedule-view" role="list">
      {rows.map((row) => {
        const isToday = sameDay(row.day, today);
        return (
          <div
            key={dateKey(row.day)}
            ref={isToday ? todayRef : undefined}
            className="schedule-day"
            role="listitem"
            data-today={isToday}
          >
            <button
              type="button"
              className="schedule-day__date"
              onClick={() => onDayClick(row.day)}
            >
              <span className="schedule-day__number">{row.day.getDate()}</span>
              <span className="schedule-day__meta">
                {row.day
                  .toLocaleDateString(undefined, { month: 'short' })
                  .toUpperCase()}
                {row.day.getFullYear() !== thisYear || variant === 'search'
                  ? ` ${String(row.day.getFullYear())}`
                  : ''}
                ,{' '}
                {row.day
                  .toLocaleDateString(undefined, { weekday: 'short' })
                  .toUpperCase()}
              </span>
            </button>
            <div className="schedule-day__events">
              {row.events.map(({ event, start, end }) => {
                const state = chipState(event, now, dimPast);
                const allDayish =
                  event.allDay ||
                  (start < row.day && end > addDays(row.day, 1));
                return (
                  <button
                    key={event.id}
                    type="button"
                    className="schedule-event"
                    data-selected={event.id === selectedEventId}
                    style={chipStyle(event, calendarColor(event.calendarId))}
                    {...state}
                    onClick={(click) =>
                      onOpen(event, anchorOf(click.currentTarget))
                    }
                  >
                    <span className="schedule-event__dot" />
                    <span className="schedule-event__time">
                      {allDayish
                        ? 'All day'
                        : start < row.day
                          ? `Until ${shortTime(end)}`
                          : end > addDays(row.day, 1)
                            ? `${shortTime(start)} –`
                            : timeRange(start, end)}
                    </span>
                    <span className="schedule-event__title">
                      {eventTitle(event)}
                      {(event.recurrence ?? event.recurringEventId) && (
                        <Repeat2 size={13} aria-label="Repeats" />
                      )}
                      {event.meetLink && (
                        <Video size={13} aria-label="Has video call" />
                      )}
                    </span>
                    {event.location && (
                      <span className="schedule-event__location">
                        {event.location}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
});

import { memo, useMemo, useState } from 'react';
import type { CalendarEvent } from '../../domain';
import {
  addDays,
  dateKey,
  eventBounds,
  monthGrid,
  sameDay,
} from '../../lib/date';
import { anchorOf, type Anchor } from '../ui/layers';
import { DayEventsPopover } from './MonthView';

type YearViewProps = {
  date: Date;
  weekStartsOn: number;
  events: readonly CalendarEvent[];
  dimPast: boolean;
  calendarColor: (calendarId: string) => string;
  onOpen: (event: CalendarEvent, anchor: Anchor) => void;
  onDayClick: (date: Date) => void;
};

export const YearView = memo(function YearView({
  date,
  weekStartsOn,
  events,
  dimPast,
  calendarColor,
  onOpen,
  onDayClick,
}: YearViewProps) {
  const [selected, setSelected] = useState<{ day: Date; anchor: Anchor }>();
  const busyDays = useMemo(() => {
    const set = new Set<string>();
    for (const event of events) {
      const { start, end } = eventBounds(event);
      for (
        let day = new Date(
          start.getFullYear(),
          start.getMonth(),
          start.getDate(),
        );
        day < end;
        day = addDays(day, 1)
      ) {
        set.add(dateKey(day));
        if (set.size > 4000) break;
      }
    }
    return set;
  }, [events]);
  const year = date.getFullYear();
  const today = new Date();
  const weekdays = monthGrid(new Date(year, 0, 1), weekStartsOn)[0];
  return (
    <div className="year-view">
      {Array.from({ length: 12 }, (_, month) => {
        const monthDate = new Date(year, month, 1);
        const weeks = monthGrid(monthDate, weekStartsOn);
        while (weeks.length < 6)
          weeks.push(weeks[weeks.length - 1].map((day) => addDays(day, 7)));
        return (
          <section
            key={month}
            className="year-month"
            aria-label={monthDate.toLocaleDateString(undefined, {
              month: 'long',
              year: 'numeric',
            })}
          >
            <h3>
              {monthDate.toLocaleDateString(undefined, { month: 'long' })}
            </h3>
            <div className="year-month__grid">
              {weekdays.map((day) => (
                <span
                  key={day.getDay()}
                  className="year-month__weekday"
                  aria-hidden="true"
                >
                  {day.toLocaleDateString(undefined, { weekday: 'narrow' })}
                </span>
              ))}
              {weeks.flat().map((day) => {
                const inMonth = day.getMonth() === month;
                const key = dateKey(day);
                return (
                  <button
                    key={`${String(month)}-${key}`}
                    type="button"
                    className="year-month__day"
                    data-outside={!inMonth}
                    data-today={inMonth && sameDay(day, today)}
                    data-busy={inMonth && busyDays.has(key)}
                    tabIndex={inMonth ? 0 : -1}
                    aria-label={day.toLocaleDateString(undefined, {
                      weekday: 'long',
                      month: 'long',
                      day: 'numeric',
                    })}
                    onClick={(click) =>
                      setSelected({
                        day,
                        anchor: anchorOf(click.currentTarget),
                      })
                    }
                  >
                    {day.getDate()}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
      {selected && (
        <DayEventsPopover
          day={selected.day}
          anchor={selected.anchor}
          events={events}
          now={Date.now()}
          dimPast={dimPast}
          calendarColor={calendarColor}
          onClose={() => setSelected(undefined)}
          onOpen={onOpen}
          onDayClick={onDayClick}
        />
      )}
    </div>
  );
});

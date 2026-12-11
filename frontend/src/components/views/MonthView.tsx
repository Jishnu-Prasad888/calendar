import { useNow } from '../../hooks/useNow';
import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { X } from 'lucide-react';
import type { CalendarEvent } from '../../domain';
import {
  addDays,
  dateKey,
  eventBounds,
  isLongEvent,
  monthGrid,
  sameDay,
  weekNumber,
} from '../../lib/date';
import { shortTime } from '../../lib/format';
import { layoutSpans } from '../../lib/layout';
import { Popover } from '../ui/Popover';
import { anchorOf, hasOpenLayer, type Anchor } from '../ui/layers';
import {
  chipState,
  chipStyle,
  draftEvent,
  eventTitle,
  type Draft,
} from './shared';
import type { ViewHandlers } from './TimeGrid';

type MonthViewProps = ViewHandlers & {
  date: Date;
  weekStartsOn: number;
  events: readonly CalendarEvent[];
  draft?: Draft;
  draftColor: string;
  draftTitle: string;
  dimPast: boolean;
  showWeekNumbers: boolean;
  showWeekends: boolean;
  calendarColor: (calendarId: string) => string;
  selectedEventId?: string;
};

const ROW_HEIGHT = 22;
const HEADER_HEIGHT = 30;

type Drag =
  | {
      kind: 'create';
      from: Date;
      to: Date;
      moved: boolean;
      x: number;
      y: number;
    }
  | {
      kind: 'move';
      event: CalendarEvent;
      grab: Date;
      over: Date;
      moved: boolean;
      x: number;
      y: number;
      element: HTMLElement;
    };

export const MonthView = memo(function MonthView({
  date,
  weekStartsOn,
  events,
  draft,
  draftColor,
  draftTitle,
  dimPast,
  showWeekNumbers,
  showWeekends,
  calendarColor,
  selectedEventId,
  onCreate,
  onOpen,
  onMove,
  onDayClick,
}: MonthViewProps) {
  const grid = useRef<HTMLDivElement>(null);
  const [capacity, setCapacity] = useState(4);
  const [drag, setDrag] = useState<Drag>();
  const [more, setMore] = useState<{ day: Date; anchor: Anchor }>();
  const now = useNow(60_000);
  const weeks = useMemo(() => {
    const all = monthGrid(date, weekStartsOn);
    return showWeekends
      ? all
      : all.map((week) =>
          week.filter((day) => day.getDay() !== 0 && day.getDay() !== 6),
        );
  }, [date, weekStartsOn, showWeekends]);
  const columns = weeks[0]?.length ?? 7;

  // How many event rows fit in a cell decides when "N more" appears.
  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return;
    const measure = () => {
      const rowHeight = element.clientHeight / weeks.length;
      setCapacity(
        Math.max(1, Math.floor((rowHeight - HEADER_HEIGHT - 4) / ROW_HEIGHT)),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [weeks.length]);

  const shown = useMemo(() => {
    const list = [...events];
    if (drag?.kind === 'move' && drag.moved) {
      const delta = Math.round(
        (drag.over.getTime() - drag.grab.getTime()) / 86_400_000,
      );
      const bounds = eventBounds(drag.event);
      const index = list.findIndex((event) => event.id === drag.event.id);
      const start = addDays(bounds.start, delta);
      const end = addDays(bounds.end, delta);
      list[index] = {
        ...drag.event,
        start: drag.event.allDay ? dateKey(start) : start.toISOString(),
        end: drag.event.allDay ? dateKey(end) : end.toISOString(),
      };
    }
    if (drag?.kind === 'create' && drag.moved) {
      const [lo, hi] =
        drag.from <= drag.to ? [drag.from, drag.to] : [drag.to, drag.from];
      list.push(
        draftEvent(
          { start: dateKey(lo), end: dateKey(addDays(hi, 1)), allDay: true },
          draftColor,
          draftTitle,
        ),
      );
    } else if (draft && !drag) {
      list.push(draftEvent(draft, draftColor, draftTitle));
    }
    return list;
  }, [events, drag, draft, draftColor, draftTitle]);

  const dayAt = (clientX: number, clientY: number): Date | undefined => {
    const rect = grid.current?.getBoundingClientRect();
    if (!rect) return undefined;
    const row = Math.floor(((clientY - rect.top) / rect.height) * weeks.length);
    const column = Math.floor(((clientX - rect.left) / rect.width) * columns);
    return weeks[Math.min(weeks.length - 1, Math.max(0, row))]?.[
      Math.min(columns - 1, Math.max(0, column))
    ];
  };

  const onDown = (pointer: ReactPointerEvent<HTMLDivElement>) => {
    if (pointer.button !== 0) return;
    const target = pointer.target as HTMLElement;
    if (target.closest('button')) return;
    if (hasOpenLayer()) return;
    const day = dayAt(pointer.clientX, pointer.clientY);
    if (!day) return;
    grid.current?.setPointerCapture(pointer.pointerId);
    setDrag({
      kind: 'create',
      from: day,
      to: day,
      moved: false,
      x: pointer.clientX,
      y: pointer.clientY,
    });
  };
  const onMovePointer = (pointer: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const day = dayAt(pointer.clientX, pointer.clientY);
    if (!day) return;
    const moved =
      drag.moved ||
      Math.hypot(pointer.clientX - drag.x, pointer.clientY - drag.y) > 4;
    if (drag.kind === 'create') setDrag({ ...drag, to: day, moved });
    else if (!drag.event.readOnly) setDrag({ ...drag, over: day, moved });
  };
  const onUp = (pointer: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag;
    setDrag(undefined);
    if (!current) return;
    if (current.kind === 'create') {
      const [lo, hi] =
        current.from <= current.to
          ? [current.from, current.to]
          : [current.to, current.from];
      const cell = grid.current?.querySelector<HTMLElement>(
        `[data-day="${dateKey(lo)}"]`,
      );
      onCreate(
        { start: dateKey(lo), end: dateKey(addDays(hi, 1)), allDay: true },
        cell
          ? anchorOf(cell)
          : {
              top: pointer.clientY,
              left: pointer.clientX,
              width: 0,
              height: 0,
            },
      );
      return;
    }
    if (!current.moved) {
      onOpen(current.event, anchorOf(current.element));
      return;
    }
    const delta = Math.round(
      (current.over.getTime() - current.grab.getTime()) / 86_400_000,
    );
    if (delta === 0) return;
    const bounds = eventBounds(current.event);
    onMove(
      current.event,
      addDays(bounds.start, delta),
      addDays(bounds.end, delta),
      current.event.allDay,
    );
  };

  const startMove = (
    pointer: ReactPointerEvent<HTMLElement>,
    event: CalendarEvent,
  ) => {
    if (pointer.button !== 0 || event.id === '__draft__') return;
    pointer.stopPropagation();
    const day = dayAt(pointer.clientX, pointer.clientY);
    if (!day) return;
    grid.current?.setPointerCapture(pointer.pointerId);
    setDrag({
      kind: 'move',
      event,
      grab: day,
      over: day,
      moved: false,
      x: pointer.clientX,
      y: pointer.clientY,
      element: pointer.currentTarget,
    });
  };

  const today = new Date();
  const weekdayNames = weeks[0] ?? [];

  return (
    <div
      className="month-view"
      style={{ '--columns': columns } as React.CSSProperties}
    >
      <div className="month-view__weekdays" aria-hidden="true">
        {weekdayNames.map((day) => (
          <span key={day.getDay()}>
            {day.toLocaleDateString(undefined, { weekday: 'short' })}
          </span>
        ))}
      </div>
      <div
        ref={grid}
        className="month-view__grid"
        style={{
          gridTemplateRows: `repeat(${String(weeks.length)}, minmax(0, 1fr))`,
        }}
        data-dragging={drag?.moved ? drag.kind : undefined}
        onPointerDown={onDown}
        onPointerMove={onMovePointer}
        onPointerUp={onUp}
        onPointerCancel={() => setDrag(undefined)}
      >
        {weeks.map((week) => {
          const weekEnd = addDays(week[week.length - 1], 1);
          const weekEvents = shown.filter((event) => {
            const { start, end } = eventBounds(event);
            return start < weekEnd && end > week[0];
          });
          const spans = layoutSpans(weekEvents, week);
          // Rows beyond capacity collapse into "N more"; one row is kept
          // for the link when anything overflows.
          const overflowing = week.map((_, column) =>
            spans.filter(
              (span) => span.startColumn <= column && span.endColumn >= column,
            ),
          );
          const limit = (column: number) =>
            overflowing[column].length > capacity ? capacity - 1 : capacity;
          return (
            <div
              key={dateKey(week[0])}
              className="month-week"
              style={{
                gridTemplateColumns: `repeat(${String(columns)}, minmax(0, 1fr))`,
              }}
            >
              {week.map((day, column) => {
                const inMonth = day.getMonth() === date.getMonth();
                const isToday = sameDay(day, today);
                const first = day.getDate() === 1;
                return (
                  <div
                    key={dateKey(day)}
                    className="month-cell"
                    data-day={dateKey(day)}
                    data-outside={!inMonth}
                    data-today={isToday}
                    style={{ gridColumn: column + 1 }}
                  >
                    <button
                      type="button"
                      className="month-cell__date"
                      aria-label={day.toLocaleDateString(undefined, {
                        weekday: 'long',
                        month: 'long',
                        day: 'numeric',
                      })}
                      onClick={() => onDayClick(day)}
                    >
                      {first
                        ? day.toLocaleDateString(undefined, {
                            month: 'short',
                            day: 'numeric',
                          })
                        : day.getDate()}
                    </button>
                    {showWeekNumbers && column === 0 && (
                      <span className="week-number week-number--month">
                        {weekNumber(day)}
                      </span>
                    )}
                  </div>
                );
              })}
              <div
                className="month-week__events"
                style={{
                  gridTemplateColumns: `repeat(${String(columns)}, minmax(0, 1fr))`,
                }}
              >
                {spans.map((span) => {
                  const hidden = [];
                  for (
                    let column = span.startColumn;
                    column <= span.endColumn;
                    column += 1
                  ) {
                    if (span.row >= limit(column)) hidden.push(column);
                  }
                  if (hidden.length > 0) return null;
                  const event = span.event;
                  const solid = isLongEvent(event);
                  return (
                    <button
                      key={`${event.id}-${String(span.startColumn)}`}
                      type="button"
                      className={solid ? 'chip chip--span' : 'chip chip--dot'}
                      data-before={span.continuesBefore}
                      data-after={span.continuesAfter}
                      data-selected={event.id === selectedEventId}
                      style={{
                        ...chipStyle(event, calendarColor(event.calendarId)),
                        gridColumn: `${String(span.startColumn + 1)} / ${String(span.endColumn + 2)}`,
                        gridRow: span.row + 1,
                      }}
                      {...chipState(event, now, dimPast)}
                      onPointerDown={(pointer) => startMove(pointer, event)}
                      onKeyDown={(key) => {
                        if (key.key === 'Enter' || key.key === ' ') {
                          key.preventDefault();
                          onOpen(event, anchorOf(key.currentTarget));
                        }
                      }}
                    >
                      {!solid && <span className="chip__dot" />}
                      {!solid && (
                        <span className="chip__time">
                          {shortTime(new Date(event.start))}
                        </span>
                      )}
                      <span className="chip__title">{eventTitle(event)}</span>
                    </button>
                  );
                })}
                {week.map((day, column) => {
                  const total = overflowing[column].length;
                  const visible = overflowing[column].filter((span) => {
                    for (
                      let c = span.startColumn;
                      c <= span.endColumn;
                      c += 1
                    ) {
                      if (span.row >= limit(c)) return false;
                    }
                    return true;
                  }).length;
                  const hiddenCount = total - visible;
                  if (hiddenCount <= 0) return null;
                  return (
                    <button
                      key={`more-${dateKey(day)}`}
                      type="button"
                      className="more-link"
                      style={{
                        gridColumn: column + 1,
                        gridRow: limit(column) + 1,
                      }}
                      onClick={(click) =>
                        setMore({
                          day,
                          anchor: anchorOf(
                            click.currentTarget
                              .closest('.month-week')
                              ?.querySelector(`[data-day="${dateKey(day)}"]`) ??
                              click.currentTarget,
                          ),
                        })
                      }
                    >
                      {hiddenCount} more
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      {more && (
        <DayEventsPopover
          day={more.day}
          anchor={more.anchor}
          events={shown}
          now={now}
          dimPast={dimPast}
          calendarColor={calendarColor}
          onClose={() => setMore(undefined)}
          onOpen={onOpen}
          onDayClick={onDayClick}
        />
      )}
    </div>
  );
});

/** The card that lists one day's events ("N more" and year view). */
export function DayEventsPopover({
  day,
  anchor,
  events,
  now,
  dimPast,
  calendarColor,
  onClose,
  onOpen,
  onDayClick,
}: {
  day: Date;
  anchor: Anchor;
  events: readonly CalendarEvent[];
  now: number;
  dimPast: boolean;
  calendarColor: (calendarId: string) => string;
  onClose: () => void;
  onOpen: (event: CalendarEvent, anchor: Anchor) => void;
  onDayClick: (date: Date) => void;
}) {
  const next = addDays(day, 1);
  const list = events
    .filter((event) => {
      const { start, end } = eventBounds(event);
      return start < next && end > day && event.id !== '__draft__';
    })
    .sort(
      (a, b) =>
        Number(isLongEvent(b)) - Number(isLongEvent(a)) ||
        eventBounds(a).start.getTime() - eventBounds(b).start.getTime(),
    );
  return (
    <Popover
      anchor={{
        ...anchor,
        top: anchor.top - 8,
        height: anchor.height + 16,
        left: anchor.left - 8,
        width: anchor.width + 16,
      }}
      label={day.toLocaleDateString(undefined, {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
      })}
      className="day-popover"
      onClose={onClose}
    >
      <button
        type="button"
        className="icon-button icon-button--small day-popover__close"
        aria-label="Close"
        onClick={onClose}
      >
        <X size={18} />
      </button>
      <header>
        <span>
          {day
            .toLocaleDateString(undefined, { weekday: 'short' })
            .toUpperCase()}
        </span>
        <button
          type="button"
          className="day-popover__date"
          data-today={sameDay(day, new Date())}
          onClick={() => {
            onClose();
            onDayClick(day);
          }}
        >
          {day.getDate()}
        </button>
      </header>
      <div className="day-popover__list">
        {list.length === 0 && (
          <p className="day-popover__empty">
            There are no events scheduled on this day.
          </p>
        )}
        {list.map((event) => {
          const solid = isLongEvent(event);
          return (
            <button
              key={event.id}
              type="button"
              className={solid ? 'chip chip--span' : 'chip chip--dot'}
              style={chipStyle(event, calendarColor(event.calendarId))}
              {...chipState(event, now, dimPast)}
              onClick={(click) => onOpen(event, anchorOf(click.currentTarget))}
            >
              {!solid && <span className="chip__dot" />}
              {!solid && (
                <span className="chip__time">
                  {shortTime(new Date(event.start))}
                </span>
              )}
              <span className="chip__title">{eventTitle(event)}</span>
            </button>
          );
        })}
      </div>
    </Popover>
  );
}

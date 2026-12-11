import { useNow } from '../../hooks/useNow';
import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { ChevronDown, ChevronUp, Repeat2 } from 'lucide-react';
import type { CalendarEvent } from '../../domain';
import {
  addDays,
  dateKey,
  eventBounds,
  isLongEvent,
  sameDay,
  startOfDay,
  toLocalIso,
  weekNumber,
} from '../../lib/date';
import { hourLabel, shortTime, timeRange } from '../../lib/format';
import { layoutDay, layoutSpans } from '../../lib/layout';
import { anchorOf, hasOpenLayer, type Anchor } from '../ui/layers';
import {
  chipState,
  chipStyle,
  draftEvent,
  eventTitle,
  type Draft,
} from './shared';

export type ViewHandlers = {
  onCreate: (draft: Draft, anchor: Anchor) => void;
  onOpen: (event: CalendarEvent, anchor: Anchor) => void;
  onMove: (
    event: CalendarEvent,
    start: Date,
    end: Date,
    allDay: boolean,
  ) => void;
  onDayClick: (date: Date) => void;
};

type TimeGridProps = ViewHandlers & {
  days: readonly Date[];
  events: readonly CalendarEvent[];
  draft?: Draft;
  draftColor: string;
  draftTitle: string;
  hourHeight: number;
  dimPast: boolean;
  showWeekNumbers: boolean;
  defaultMinutes: number;
  calendarColor: (calendarId: string) => string;
  selectedEventId?: string;
};

const SNAP = 15;
const DRAG_THRESHOLD = 4;
const ALL_DAY_ROWS = 3;

type Interaction =
  | {
      kind: 'create';
      day: number;
      startMinute: number;
      currentMinute: number;
      currentDay: number;
      moved: boolean;
      x: number;
      y: number;
    }
  | {
      kind: 'move' | 'resize';
      event: CalendarEvent;
      grabMinute: number;
      grabDay: number;
      deltaMinutes: number;
      deltaDays: number;
      moved: boolean;
      x: number;
      y: number;
      element: HTMLElement;
    }
  | {
      kind: 'all-day-create';
      day: number;
      currentDay: number;
      moved: boolean;
      x: number;
    }
  | {
      kind: 'all-day-move';
      event: CalendarEvent;
      grabDay: number;
      deltaDays: number;
      moved: boolean;
      x: number;
      element: HTMLElement;
    };

export const TimeGrid = memo(function TimeGrid({
  days,
  events,
  draft,
  draftColor,
  draftTitle,
  hourHeight,
  dimPast,
  showWeekNumbers,
  defaultMinutes,
  calendarColor,
  selectedEventId,
  onCreate,
  onOpen,
  onMove,
  onDayClick,
}: TimeGridProps) {
  const now = useNow();
  const scroller = useRef<HTMLDivElement>(null);
  const columns = useRef<HTMLDivElement>(null);
  const allDayRow = useRef<HTMLDivElement>(null);
  const [interaction, setInteraction] = useState<Interaction>();
  const [allDayExpanded, setAllDayExpanded] = useState(false);
  const minutePx = hourHeight / 60;

  // Open a little before the current time, as Google Calendar does.
  const firstDayKey = days.length > 0 ? dateKey(days[0]) : '';
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const current = new Date();
    const minutes = Math.max(0, current.getHours() * 60 - 90);
    element.scrollTop = Math.min(minutes, 7 * 60) * minutePx;
    // Only on first mount and when the hour height changes.
  }, [minutePx]);
  void firstDayKey;

  const { timed, long } = useMemo(() => {
    const timedEvents: CalendarEvent[] = [];
    const longEvents: CalendarEvent[] = [];
    for (const event of events) {
      if (isLongEvent(event)) longEvents.push(event);
      else timedEvents.push(event);
    }
    return { timed: timedEvents, long: longEvents };
  }, [events]);

  // Live preview of the drag: the moved event or the new draft.
  const preview = useMemo((): {
    timed: CalendarEvent[];
    long: CalendarEvent[];
    hiddenId?: string;
  } => {
    const extraTimed: CalendarEvent[] = [];
    const extraLong: CalendarEvent[] = [];
    let hiddenId: string | undefined;
    const i = interaction;
    if (i?.kind === 'create' && i.moved) {
      const lo = Math.min(i.startMinute, i.currentMinute);
      const hi = Math.max(i.startMinute, i.currentMinute);
      const day = days[i.day];
      const start = atMinute(day, lo);
      const end = atMinute(day, Math.max(hi, lo + SNAP));
      extraTimed.push(
        draftEvent(
          { start: start.toISOString(), end: end.toISOString(), allDay: false },
          draftColor,
          draftTitle,
        ),
      );
    } else if (i?.kind === 'all-day-create' && i.moved) {
      const lo = Math.min(i.day, i.currentDay);
      const hi = Math.max(i.day, i.currentDay);
      extraLong.push(
        draftEvent(
          {
            start: dateKey(days[lo]),
            end: dateKey(addDays(days[hi], 1)),
            allDay: true,
          },
          draftColor,
          draftTitle,
        ),
      );
    } else if (
      (i?.kind === 'move' ||
        i?.kind === 'resize' ||
        i?.kind === 'all-day-move') &&
      i.moved
    ) {
      hiddenId = i.event.id;
      const moved = movedBounds(i);
      const copy: CalendarEvent = {
        ...i.event,
        id: `${i.event.id}__preview`,
        start: i.event.allDay
          ? dateKey(moved.start)
          : moved.start.toISOString(),
        end: i.event.allDay ? dateKey(moved.end) : moved.end.toISOString(),
      };
      if (isLongEvent(copy)) extraLong.push(copy);
      else extraTimed.push(copy);
    } else if (draft && !i) {
      const chip = draftEvent(draft, draftColor, draftTitle);
      if (isLongEvent(chip)) extraLong.push(chip);
      else extraTimed.push(chip);
    }
    return { timed: extraTimed, long: extraLong, hiddenId };
  }, [interaction, days, draft, draftColor, draftTitle]);

  const timedByDay = useMemo(
    () =>
      days.map((day) =>
        layoutDay(
          [...timed, ...preview.timed].filter(
            (event) => event.id !== preview.hiddenId,
          ),
          day,
        ),
      ),
    [days, timed, preview],
  );
  const spans = useMemo(
    () =>
      layoutSpans(
        [...long, ...preview.long].filter(
          (event) => event.id !== preview.hiddenId,
        ),
        days,
      ),
    [days, long, preview],
  );
  const rowCount = spans.reduce((max, span) => Math.max(max, span.row + 1), 0);
  const collapsed = !allDayExpanded && rowCount > ALL_DAY_ROWS;
  const visibleRows = collapsed ? ALL_DAY_ROWS - 1 : rowCount;
  const hiddenPerDay = days.map(
    (_, column) =>
      spans.filter(
        (span) =>
          span.row >= visibleRows &&
          span.startColumn <= column &&
          span.endColumn >= column,
      ).length,
  );

  function movedBounds(
    i: Extract<Interaction, { kind: 'move' | 'resize' | 'all-day-move' }>,
  ) {
    const bounds = eventBounds(i.event);
    if (i.kind === 'all-day-move') {
      return {
        start: addDays(bounds.start, i.deltaDays),
        end: addDays(bounds.end, i.deltaDays),
      };
    }
    if (i.kind === 'resize') {
      const end = new Date(bounds.end.getTime() + i.deltaMinutes * 60_000);
      const minEnd = new Date(bounds.start.getTime() + SNAP * 60_000);
      return { start: bounds.start, end: end < minEnd ? minEnd : end };
    }
    const shift = i.deltaMinutes * 60_000;
    const start = addDays(
      new Date(bounds.start.getTime() + shift),
      i.deltaDays,
    );
    const end = addDays(new Date(bounds.end.getTime() + shift), i.deltaDays);
    return { start, end };
  }

  const pointerToGrid = (clientX: number, clientY: number) => {
    const rect = columns.current?.getBoundingClientRect();
    if (!rect) return { day: 0, minute: 0 };
    const width = rect.width / days.length;
    const day = Math.min(
      days.length - 1,
      Math.max(0, Math.floor((clientX - rect.left) / width)),
    );
    const minute = Math.min(
      24 * 60,
      Math.max(0, (clientY - rect.top) / minutePx),
    );
    return { day, minute };
  };
  const pointerToDay = (clientX: number) => {
    const rect = allDayRow.current?.getBoundingClientRect();
    if (!rect) return 0;
    const width = rect.width / days.length;
    return Math.min(
      days.length - 1,
      Math.max(0, Math.floor((clientX - rect.left) / width)),
    );
  };
  const snap = (minute: number, mode: 'floor' | 'round' = 'round') =>
    (mode === 'floor' ? Math.floor(minute / SNAP) : Math.round(minute / SNAP)) *
    SNAP;

  const startCreate = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.target !== event.currentTarget) return;
    // A click that only closes an open card doesn't also start a new event.
    if (hasOpenLayer()) return;
    const { day, minute } = pointerToGrid(event.clientX, event.clientY);
    event.currentTarget.setPointerCapture(event.pointerId);
    const startMinute = snap(minute, 'floor');
    setInteraction({
      kind: 'create',
      day,
      startMinute,
      currentMinute: startMinute + SNAP,
      currentDay: day,
      moved: false,
      x: event.clientX,
      y: event.clientY,
    });
  };

  const startEventDrag = (
    pointer: ReactPointerEvent<HTMLElement>,
    event: CalendarEvent,
    kind: 'move' | 'resize',
  ) => {
    if (pointer.button !== 0) return;
    pointer.stopPropagation();
    const element =
      pointer.currentTarget.closest<HTMLElement>('.chip') ??
      pointer.currentTarget;
    const { day, minute } = pointerToGrid(pointer.clientX, pointer.clientY);
    columns.current?.setPointerCapture(pointer.pointerId);
    setInteraction({
      kind,
      event,
      grabMinute: minute,
      grabDay: day,
      deltaMinutes: 0,
      deltaDays: 0,
      moved: false,
      x: pointer.clientX,
      y: pointer.clientY,
      element,
    });
  };

  const onColumnsMove = (pointer: ReactPointerEvent<HTMLDivElement>) => {
    const i = interaction;
    if (!i || (i.kind !== 'create' && i.kind !== 'move' && i.kind !== 'resize'))
      return;
    const moved =
      i.moved ||
      Math.hypot(pointer.clientX - i.x, pointer.clientY - i.y) > DRAG_THRESHOLD;
    const { day, minute } = pointerToGrid(pointer.clientX, pointer.clientY);
    if (i.kind === 'create') {
      const current =
        minute >= i.startMinute
          ? snap(minute + SNAP / 2, 'floor')
          : snap(minute, 'floor');
      setInteraction({
        ...i,
        moved,
        currentMinute:
          current === i.startMinute ? i.startMinute + SNAP : current,
        currentDay: day,
      });
    } else {
      const canMove = !i.event.readOnly;
      if (!canMove) return;
      setInteraction({
        ...i,
        moved,
        deltaMinutes: snap(minute - i.grabMinute),
        deltaDays: i.kind === 'move' ? day - i.grabDay : 0,
      });
    }
  };

  const onColumnsUp = (pointer: ReactPointerEvent<HTMLDivElement>) => {
    const i = interaction;
    if (!i) return;
    setInteraction(undefined);
    if (i.kind === 'create') {
      const day = days[i.day];
      let lo: number;
      let hi: number;
      if (i.moved) {
        lo = Math.min(i.startMinute, i.currentMinute);
        hi = Math.max(i.startMinute, i.currentMinute, lo + SNAP);
      } else {
        // A click starts on the half hour below the pointer.
        lo = Math.floor(i.startMinute / 30) * 30;
        hi = lo + defaultMinutes;
      }
      const start = atMinute(day, lo);
      const end = atMinute(day, hi);
      const column = columns.current?.children[i.day] as
        HTMLElement | undefined;
      const rect = column?.getBoundingClientRect();
      onCreate(
        { start: toLocalIso(start), end: toLocalIso(end), allDay: false },
        rect
          ? {
              top: rect.top + lo * minutePx,
              left: rect.left,
              width: rect.width,
              height: (hi - lo) * minutePx,
            }
          : {
              top: pointer.clientY,
              left: pointer.clientX,
              width: 0,
              height: 0,
            },
      );
    } else if (i.kind === 'move' || i.kind === 'resize') {
      if (!i.moved) {
        onOpen(i.event, anchorOf(i.element));
        return;
      }
      const { start, end } = movedBounds(i);
      const bounds = eventBounds(i.event);
      if (
        start.getTime() === bounds.start.getTime() &&
        end.getTime() === bounds.end.getTime()
      )
        return;
      onMove(i.event, start, end, false);
    }
  };

  const onAllDayDown = (pointer: ReactPointerEvent<HTMLDivElement>) => {
    if (pointer.button !== 0 || pointer.target !== pointer.currentTarget)
      return;
    if (hasOpenLayer()) return;
    pointer.currentTarget.setPointerCapture(pointer.pointerId);
    const day = pointerToDay(pointer.clientX);
    setInteraction({
      kind: 'all-day-create',
      day,
      currentDay: day,
      moved: false,
      x: pointer.clientX,
    });
  };
  const onAllDayMove = (pointer: ReactPointerEvent<HTMLDivElement>) => {
    const i = interaction;
    if (!i || (i.kind !== 'all-day-create' && i.kind !== 'all-day-move'))
      return;
    const moved = i.moved || Math.abs(pointer.clientX - i.x) > DRAG_THRESHOLD;
    const day = pointerToDay(pointer.clientX);
    if (i.kind === 'all-day-create')
      setInteraction({ ...i, moved, currentDay: day });
    else if (!i.event.readOnly)
      setInteraction({ ...i, moved, deltaDays: day - i.grabDay });
  };
  const onAllDayUp = () => {
    const i = interaction;
    if (!i) return;
    setInteraction(undefined);
    if (i.kind === 'all-day-create') {
      const lo = Math.min(i.day, i.currentDay);
      const hi = Math.max(i.day, i.currentDay);
      const rect = allDayRow.current?.getBoundingClientRect();
      const width = rect ? rect.width / days.length : 0;
      onCreate(
        {
          start: dateKey(days[lo]),
          end: dateKey(addDays(days[hi], 1)),
          allDay: true,
        },
        rect
          ? {
              top: rect.top,
              left: rect.left + lo * width,
              width: (hi - lo + 1) * width,
              height: 24,
            }
          : { top: 0, left: 0, width: 0, height: 0 },
      );
    } else if (i.kind === 'all-day-move') {
      if (!i.moved || i.deltaDays === 0) {
        if (!i.moved) onOpen(i.event, anchorOf(i.element));
        return;
      }
      const { start, end } = movedBounds(i);
      onMove(i.event, start, end, i.event.allDay);
    }
  };

  const today = new Date(now);
  const nowMinute = today.getHours() * 60 + today.getMinutes();
  const gridTemplate = `repeat(${String(days.length)}, minmax(0, 1fr))`;

  return (
    <div
      className="time-grid"
      data-dragging={interaction?.moved ? interaction.kind : undefined}
      style={
        {
          '--hour': `${String(hourHeight)}px`,
          '--days': days.length,
        } as React.CSSProperties
      }
    >
      <div className="time-grid__head">
        <div className="time-grid__corner">
          {showWeekNumbers && days.length > 0 && (
            <span className="week-number" title="Week number">
              W{weekNumber(days[0])}
            </span>
          )}
          <span className="time-grid__zone">{gmtOffset()}</span>
        </div>
        <div
          className="time-grid__days"
          style={{ gridTemplateColumns: gridTemplate }}
        >
          {days.map((day) => {
            const isToday = sameDay(day, today);
            const past = day < startOfDay(today);
            return (
              <div
                key={dateKey(day)}
                className="day-head"
                data-today={isToday}
                data-past={past}
              >
                <span className="day-head__weekday">
                  {day.toLocaleDateString(undefined, { weekday: 'short' })}
                </span>
                <button
                  type="button"
                  className="day-head__date"
                  aria-label={day.toLocaleDateString(undefined, {
                    weekday: 'long',
                    month: 'long',
                    day: 'numeric',
                  })}
                  onClick={() => onDayClick(day)}
                >
                  {day.getDate()}
                </button>
              </div>
            );
          })}
        </div>
        <div className="time-grid__all-day-gutter">
          {rowCount > ALL_DAY_ROWS && (
            <button
              type="button"
              className="icon-button icon-button--small"
              aria-label={
                allDayExpanded
                  ? 'Collapse all-day events'
                  : 'Show all all-day events'
              }
              aria-expanded={allDayExpanded}
              onClick={() => setAllDayExpanded((value) => !value)}
            >
              {allDayExpanded ? (
                <ChevronUp size={18} />
              ) : (
                <ChevronDown size={18} />
              )}
            </button>
          )}
        </div>
        <div
          ref={allDayRow}
          className="time-grid__all-day"
          style={{
            gridTemplateColumns: gridTemplate,
            minHeight: `${String(Math.max(1, visibleRows + (collapsed ? 1 : 0)) * 24 + 4)}px`,
          }}
          onPointerDown={onAllDayDown}
          onPointerMove={onAllDayMove}
          onPointerUp={onAllDayUp}
          onPointerCancel={() => setInteraction(undefined)}
        >
          {days.map((day, column) => (
            <i
              key={dateKey(day)}
              className="time-grid__all-day-cell"
              style={{ gridColumn: column + 1 }}
              aria-hidden="true"
            />
          ))}
          {spans
            .filter((span) => span.row < visibleRows)
            .map((span) => (
              <button
                key={span.event.id}
                type="button"
                className="chip chip--span"
                data-selected={span.event.id === selectedEventId}
                data-before={span.continuesBefore}
                data-after={span.continuesAfter}
                data-timed={!span.event.allDay}
                style={{
                  ...chipStyle(
                    span.event,
                    calendarColor(span.event.calendarId),
                  ),
                  gridColumn: `${String(span.startColumn + 1)} / ${String(span.endColumn + 2)}`,
                  gridRow: span.row + 1,
                }}
                {...chipState(span.event, now, dimPast)}
                onPointerDown={(pointer) => {
                  if (pointer.button !== 0 || span.event.id === '__draft__')
                    return;
                  pointer.stopPropagation();
                  allDayRow.current?.setPointerCapture(pointer.pointerId);
                  setInteraction({
                    kind: 'all-day-move',
                    event: span.event,
                    grabDay: pointerToDay(pointer.clientX),
                    deltaDays: 0,
                    moved: false,
                    x: pointer.clientX,
                    element: pointer.currentTarget,
                  });
                }}
                onKeyDown={(key) => {
                  if (key.key === 'Enter' || key.key === ' ') {
                    key.preventDefault();
                    onOpen(span.event, anchorOf(key.currentTarget));
                  }
                }}
              >
                {!span.event.allDay && <span className="chip__dot" />}
                {!span.event.allDay && (
                  <span className="chip__time">
                    {shortTime(new Date(span.event.start))}
                  </span>
                )}
                <span className="chip__title">{eventTitle(span.event)}</span>
              </button>
            ))}
          {collapsed &&
            hiddenPerDay.map((count, column) =>
              count > 0 ? (
                <button
                  key={`more-${String(column)}`}
                  type="button"
                  className="more-link"
                  style={{ gridColumn: column + 1, gridRow: visibleRows + 1 }}
                  onClick={() => setAllDayExpanded(true)}
                >
                  {count} more
                </button>
              ) : null,
            )}
        </div>
      </div>
      <div ref={scroller} className="time-grid__scroller">
        <div className="time-grid__body">
          <div className="time-grid__gutter" aria-hidden="true">
            {Array.from({ length: 24 }, (_, hour) => (
              <span key={hour} style={{ top: hour * hourHeight }}>
                {hour === 0 ? '' : hourLabel(hour)}
              </span>
            ))}
          </div>
          <div
            ref={columns}
            className="time-grid__columns"
            style={{ gridTemplateColumns: gridTemplate }}
            onPointerMove={onColumnsMove}
            onPointerUp={onColumnsUp}
            onPointerCancel={() => setInteraction(undefined)}
          >
            {days.map((day, column) => {
              const isToday = sameDay(day, today);
              return (
                <div
                  key={dateKey(day)}
                  className="time-grid__column"
                  data-today={isToday}
                  onPointerDown={startCreate}
                >
                  {timedByDay[column].map((item) => {
                    const height = (item.bottom - item.top) * minutePx;
                    const short = height < 2.6 * 16;
                    const multiDay = !sameDay(
                      item.start,
                      new Date(item.end.getTime() - 1),
                    );
                    return (
                      <button
                        key={item.event.id}
                        type="button"
                        className="chip chip--timed"
                        data-short={short}
                        data-selected={item.event.id === selectedEventId}
                        style={{
                          ...chipStyle(
                            item.event,
                            calendarColor(item.event.calendarId),
                          ),
                          top: item.top * minutePx,
                          height: Math.max(height - 1, 12),
                          left: `calc(${String(item.left * 100)}% + 0px)`,
                          width: `calc(${String(item.width * 100)}% - ${item.left + item.width >= 0.999 ? '10' : '2'}px)`,
                          zIndex: item.z,
                        }}
                        {...chipState(item.event, now, dimPast)}
                        onPointerDown={(pointer) => {
                          if (item.event.id === '__draft__') return;
                          startEventDrag(pointer, item.event, 'move');
                        }}
                        onKeyDown={(key) => {
                          if (key.key === 'Enter' || key.key === ' ') {
                            key.preventDefault();
                            onOpen(item.event, anchorOf(key.currentTarget));
                          }
                        }}
                      >
                        <span className="chip__title">
                          {eventTitle(item.event)}
                          {short && (
                            <span className="chip__time">
                              , {shortTime(item.start)}
                            </span>
                          )}
                        </span>
                        {!short && (
                          <span className="chip__time">
                            {multiDay
                              ? `${shortTime(item.start)} – ${item.end.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${shortTime(item.end)}`
                              : timeRange(item.start, item.end)}
                            {item.event.recurrence ||
                            item.event.recurringEventId ? (
                              <Repeat2 size={11} aria-label="Repeats" />
                            ) : null}
                          </span>
                        )}
                        {!short && height > 64 && item.event.location && (
                          <span className="chip__location">
                            {item.event.location}
                          </span>
                        )}
                        {!item.event.readOnly &&
                          item.event.id !== '__draft__' && (
                            <span
                              className="chip__resize"
                              aria-hidden="true"
                              onPointerDown={(pointer) =>
                                startEventDrag(pointer, item.event, 'resize')
                              }
                            />
                          )}
                      </button>
                    );
                  })}
                  {isToday && (
                    <div
                      className="now-line"
                      style={{ top: nowMinute * minutePx }}
                      aria-hidden="true"
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
});

function gmtOffset(): string {
  const offset = -new Date().getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const hours = Math.floor(Math.abs(offset) / 60);
  const minutes = Math.abs(offset) % 60;
  return `GMT${sign}${String(hours).padStart(2, '0')}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`;
}

/** Local wall-clock time minutes after the day's midnight (DST-safe). */
function atMinute(day: Date, minute: number): Date {
  const result = new Date(day);
  result.setHours(0, minute, 0, 0);
  return result;
}

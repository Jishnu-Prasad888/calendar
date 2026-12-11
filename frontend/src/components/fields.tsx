import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import type { CalendarSource } from '../domain';
import { PALETTE, EVENT_COLOR_ORDER } from '../lib/colors';
import {
  addMonths,
  dateKey,
  monthGrid,
  sameDay,
  startOfMonth,
} from '../lib/date';
import { longTime, parseTime, uses12Hour } from '../lib/format';
import { Popover } from './ui/Popover';
import { anchorOf, type Anchor } from './ui/layers';

/** A month grid for picking a day; shared by the sidebar and date fields. */
export function MonthPicker({
  value,
  month,
  weekStartsOn,
  onMonthChange,
  onSelect,
  marked,
  rangeStart,
  rangeEnd,
  compact = false,
}: {
  value?: Date;
  month: Date;
  weekStartsOn: number;
  onMonthChange: (month: Date) => void;
  onSelect: (date: Date) => void;
  marked?: ReadonlySet<string>;
  rangeStart?: Date;
  rangeEnd?: Date;
  compact?: boolean;
}) {
  const weeks = monthGrid(month, weekStartsOn);
  while (weeks.length < 6) {
    const last = weeks[weeks.length - 1];
    weeks.push(
      last.map(
        (day) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + 7),
      ),
    );
  }
  const today = new Date();
  return (
    <div className="month-picker" data-compact={compact}>
      <header>
        <strong>
          {month.toLocaleDateString(undefined, {
            month: 'long',
            year: 'numeric',
          })}
        </strong>
        <span>
          <button
            type="button"
            className="icon-button icon-button--small"
            aria-label="Previous month"
            onClick={() => onMonthChange(addMonths(startOfMonth(month), -1))}
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            className="icon-button icon-button--small"
            aria-label="Next month"
            onClick={() => onMonthChange(addMonths(startOfMonth(month), 1))}
          >
            <ChevronRight size={18} />
          </button>
        </span>
      </header>
      <div className="month-picker__grid" role="grid">
        {weeks[0].map((day) => (
          <span
            key={day.getDay()}
            className="month-picker__weekday"
            aria-hidden="true"
          >
            {day.toLocaleDateString(undefined, { weekday: 'narrow' })}
          </span>
        ))}
        {weeks.flat().map((day) => {
          const inRange =
            rangeStart && rangeEnd && day >= rangeStart && day < rangeEnd;
          return (
            <button
              key={dateKey(day)}
              type="button"
              className="month-picker__day"
              data-outside={day.getMonth() !== month.getMonth()}
              data-today={sameDay(day, today)}
              data-selected={value ? sameDay(day, value) : false}
              data-range={inRange ? true : undefined}
              data-marked={marked?.has(dateKey(day)) ? true : undefined}
              aria-label={day.toLocaleDateString(undefined, {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
                year: 'numeric',
              })}
              onClick={() => onSelect(day)}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A date button that opens a month picker, as in Google Calendar. */
export function DateField({
  value,
  onChange,
  weekStartsOn,
  label,
  withYear = false,
}: {
  value: Date;
  onChange: (date: Date) => void;
  weekStartsOn: number;
  label: string;
  withYear?: boolean;
}) {
  const [anchor, setAnchor] = useState<Anchor>();
  const [month, setMonth] = useState(startOfMonth(value));
  return (
    <>
      <button
        type="button"
        className="field-button"
        aria-label={`${label}: ${value.toLocaleDateString()}`}
        aria-haspopup="dialog"
        onClick={(event) => {
          setMonth(startOfMonth(value));
          setAnchor(anchorOf(event.currentTarget));
        }}
      >
        {withYear || value.getFullYear() !== new Date().getFullYear()
          ? value.toLocaleDateString(undefined, {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            })
          : value.toLocaleDateString(undefined, {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
            })}
      </button>
      {anchor && (
        <Popover
          anchor={anchor}
          placement="below"
          label={label}
          className="picker-popover"
          onClose={() => setAnchor(undefined)}
        >
          <MonthPicker
            value={value}
            month={month}
            weekStartsOn={weekStartsOn}
            onMonthChange={setMonth}
            onSelect={(day) => {
              const next = new Date(value);
              next.setFullYear(
                day.getFullYear(),
                day.getMonth(),
                day.getDate(),
              );
              onChange(next);
              setAnchor(undefined);
            }}
          />
        </Popover>
      )}
    </>
  );
}

function durationLabel(minutes: number): string {
  if (minutes < 60) return `${String(minutes)} mins`;
  const hours = minutes / 60;
  return `${Number.isInteger(hours) ? String(hours) : hours.toFixed(1).replace(/\.0$/, '')} hr${hours === 1 ? '' : 's'}`;
}

/**
 * A typeable time with a 15-minute list. With `from`, it is an end time and
 * each option shows the resulting duration ("10:30am (1.5 hrs)").
 */
export function TimeField({
  value,
  onChange,
  label,
  from,
}: {
  value: Date;
  onChange: (date: Date) => void;
  label: string;
  from?: Date;
}) {
  const [text, setText] = useState<string>();
  const [anchor, setAnchor] = useState<Anchor>();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const options = useMemo(() => {
    const base =
      from && sameDay(from, value)
        ? from
        : new Date(value.getFullYear(), value.getMonth(), value.getDate());
    const startMinute =
      from && sameDay(from, value)
        ? from.getHours() * 60 + from.getMinutes()
        : 0;
    const result: { date: Date; label: string }[] = [];
    for (let minute = startMinute; minute < 24 * 60; minute += 15) {
      const date = new Date(base);
      date.setHours(0, minute, 0, 0);
      const duration = from
        ? (date.getTime() - from.getTime()) / 60000
        : undefined;
      result.push({
        date,
        label:
          duration !== undefined
            ? `${longTime(date)} (${durationLabel(duration)})`
            : longTime(date),
      });
    }
    return result;
  }, [from, value]);

  useEffect(() => {
    if (!anchor) return;
    const selected =
      list.current?.querySelector<HTMLElement>('[data-selected="true"]') ??
      list.current?.querySelector<HTMLElement>('[data-near="true"]');
    selected?.scrollIntoView({ block: 'center' });
  }, [anchor]);

  const commit = () => {
    if (text === undefined) return;
    const minutes = parseTime(text);
    setText(undefined);
    if (minutes === undefined) return;
    const next = new Date(value);
    next.setHours(0, minutes, 0, 0);
    onChange(next);
  };
  const display = value.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: uses12Hour(),
  });
  const current = value.getHours() * 60 + value.getMinutes();

  return (
    <>
      <input
        ref={input}
        className="field-button field-button--time"
        aria-label={label}
        value={text ?? display}
        onFocus={(event) => {
          event.currentTarget.select();
          setAnchor(anchorOf(event.currentTarget));
        }}
        onClick={(event) => setAnchor(anchorOf(event.currentTarget))}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
            setAnchor(undefined);
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 15 : -15;
            const next = new Date(value);
            next.setMinutes(next.getMinutes() + step);
            onChange(next);
          }
        }}
        size={Math.max(6, display.length)}
      />
      {anchor && (
        <Popover
          anchor={anchor}
          placement="below"
          label={`${label} options`}
          role="listbox"
          className="time-popover"
          autoFocus={false}
          onClose={() => {
            commit();
            setAnchor(undefined);
          }}
        >
          <div ref={list} className="time-popover__list">
            {options.map((option) => {
              const minute =
                option.date.getHours() * 60 + option.date.getMinutes();
              return (
                <button
                  key={option.date.getTime()}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={minute === current}
                  data-selected={minute === current}
                  data-near={Math.abs(minute - current) < 15}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setText(undefined);
                    onChange(option.date);
                    setAnchor(undefined);
                    input.current?.blur();
                  }}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </Popover>
      )}
    </>
  );
}

/** The calendar chooser with each calendar's color, as in GCal's editor. */
export function CalendarSelect({
  calendars,
  value,
  onChange,
  accountEmail,
}: {
  calendars: readonly CalendarSource[];
  value: string;
  onChange: (calendarId: string) => void;
  accountEmail?: (accountId: string) => string | undefined;
}) {
  const [anchor, setAnchor] = useState<Anchor>();
  const selected = calendars.find((calendar) => calendar.id === value);
  const multipleAccounts =
    new Set(calendars.map((calendar) => calendar.accountId)).size > 1;
  return (
    <>
      <button
        type="button"
        className="field-button field-button--select"
        aria-haspopup="listbox"
        aria-label="Calendar"
        onClick={(event) => setAnchor(anchorOf(event.currentTarget))}
      >
        <i className="color-dot" style={{ background: selected?.color }} />
        <span>{selected?.name ?? 'Choose a calendar'}</span>
        <ChevronDown size={16} />
      </button>
      {anchor && (
        <Popover
          anchor={anchor}
          placement="below"
          role="listbox"
          label="Calendars"
          className="menu"
          onClose={() => setAnchor(undefined)}
        >
          {calendars.map((calendar) => (
            <button
              key={calendar.id}
              type="button"
              role="option"
              aria-selected={calendar.id === value}
              className="menu__item"
              onClick={() => {
                onChange(calendar.id);
                setAnchor(undefined);
              }}
            >
              <span className="menu__icon">
                <i
                  className="color-dot"
                  style={{ background: calendar.color }}
                />
              </span>
              <span className="menu__label">
                {calendar.name}
                {multipleAccounts && (
                  <small>{accountEmail?.(calendar.accountId)}</small>
                )}
              </span>
              {calendar.id === value && <Check size={16} />}
            </button>
          ))}
        </Popover>
      )}
    </>
  );
}

/** Google Calendar's eleven event colors plus the calendar default. */
export function ColorPalette({
  value,
  calendarColor,
  onChange,
}: {
  value?: string;
  calendarColor: string;
  onChange: (colorId: string | null) => void;
}) {
  return (
    <div className="color-palette" role="radiogroup" aria-label="Event color">
      {EVENT_COLOR_ORDER.map((id) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          aria-label={PALETTE[id].name}
          title={PALETTE[id].name}
          style={{ background: PALETTE[id].color }}
          onClick={() => onChange(id)}
        >
          {value === id && <Check size={14} />}
        </button>
      ))}
      <button
        type="button"
        role="radio"
        aria-checked={!value}
        aria-label="Calendar color"
        title="Calendar color"
        style={{ background: calendarColor }}
        onClick={() => onChange(null)}
      >
        {!value && <Check size={14} />}
      </button>
    </div>
  );
}

import { useState } from 'react';
import {
  DAY_CODES,
  formatRule,
  parseRule,
  weekdayPosition,
  type DayCode,
  type Frequency,
  type Rule,
} from '../lib/rrule';
import { addMonths, dateKey } from '../lib/date';
import { DateField } from './fields';
import { Dialog } from './ui/Dialog';

const ordinals = ['first', 'second', 'third', 'fourth', 'fifth'];

/** Google Calendar's "Custom recurrence" dialog. */
export function RecurrenceDialog({
  start,
  value,
  weekStartsOn,
  onDone,
  onCancel,
}: {
  start: Date;
  value?: string;
  weekStartsOn: number;
  onDone: (rule: string) => void;
  onCancel: () => void;
}) {
  const initial: Rule = parseRule(value ?? '') ?? {
    freq: 'WEEKLY',
    interval: 1,
    byDay: [DAY_CODES[start.getDay()]],
  };
  const [freq, setFreq] = useState<Frequency>(initial.freq);
  const [interval, setInterval] = useState(initial.interval);
  const [byDay, setByDay] = useState<DayCode[]>(
    initial.byDay.length > 0 && initial.freq === 'WEEKLY'
      ? initial.byDay
      : [DAY_CODES[start.getDay()]],
  );
  const [monthly, setMonthly] = useState<'day' | 'weekday' | 'last'>(
    initial.freq === 'MONTHLY' && initial.setPos
      ? initial.setPos === -1
        ? 'last'
        : 'weekday'
      : 'day',
  );
  const [ends, setEnds] = useState<'never' | 'on' | 'after'>(
    initial.count ? 'after' : initial.until ? 'on' : 'never',
  );
  const [until, setUntil] = useState(() => {
    if (initial.until) {
      return new Date(
        Number(initial.until.slice(0, 4)),
        Number(initial.until.slice(4, 6)) - 1,
        Number(initial.until.slice(6, 8)),
      );
    }
    return addMonths(start, 3);
  });
  const [count, setCount] = useState(initial.count ?? 13);
  const nth = Math.ceil(start.getDate() / 7);
  const isLast = weekdayPosition(start) === -1;
  const weekday = start.toLocaleDateString(undefined, { weekday: 'long' });
  const orderedDays = Array.from(
    { length: 7 },
    (_, index) => DAY_CODES[(index + weekStartsOn) % 7],
  );

  const build = (): string => {
    const rule: Rule = { freq, interval: Math.max(1, interval), byDay: [] };
    if (freq === 'WEEKLY')
      rule.byDay = byDay.length > 0 ? byDay : [DAY_CODES[start.getDay()]];
    if (freq === 'MONTHLY' && monthly !== 'day') {
      rule.byDay = [DAY_CODES[start.getDay()]];
      rule.setPos = monthly === 'last' ? -1 : nth;
    }
    if (ends === 'after') rule.count = Math.max(1, count);
    if (ends === 'on') rule.until = dateKey(until).replace(/-/g, '');
    return formatRule(rule);
  };

  return (
    <Dialog
      label="Custom recurrence"
      title="Custom recurrence"
      className="recurrence-dialog"
      onClose={onCancel}
      actions={
        <>
          <button type="button" className="text-button" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="text-button text-button--strong"
            onClick={() => onDone(build())}
          >
            Done
          </button>
        </>
      }
    >
      <div className="recurrence-row">
        <span>Repeat every</span>
        <input
          type="number"
          className="number-input"
          min={1}
          max={99}
          aria-label="Interval"
          value={interval}
          onChange={(event) => setInterval(Number(event.target.value) || 1)}
        />
        <select
          className="filled-select"
          aria-label="Frequency"
          value={freq}
          onChange={(event) => setFreq(event.target.value as Frequency)}
        >
          <option value="DAILY">{interval === 1 ? 'day' : 'days'}</option>
          <option value="WEEKLY">{interval === 1 ? 'week' : 'weeks'}</option>
          <option value="MONTHLY">{interval === 1 ? 'month' : 'months'}</option>
          <option value="YEARLY">{interval === 1 ? 'year' : 'years'}</option>
        </select>
      </div>
      {freq === 'WEEKLY' && (
        <div className="recurrence-block">
          <span>Repeat on</span>
          <div className="weekday-toggles">
            {orderedDays.map((code) => {
              const index = DAY_CODES.indexOf(code);
              const label = new Date(2023, 0, 1 + index).toLocaleDateString(
                undefined,
                { weekday: 'narrow' },
              );
              const full = new Date(2023, 0, 1 + index).toLocaleDateString(
                undefined,
                { weekday: 'long' },
              );
              const on = byDay.includes(code);
              return (
                <button
                  key={code}
                  type="button"
                  aria-pressed={on}
                  aria-label={full}
                  onClick={() =>
                    setByDay((days) =>
                      on ? days.filter((day) => day !== code) : [...days, code],
                    )
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {freq === 'MONTHLY' && (
        <div className="recurrence-block">
          <select
            className="filled-select"
            aria-label="Monthly on"
            value={monthly}
            onChange={(event) =>
              setMonthly(event.target.value as typeof monthly)
            }
          >
            <option value="day">Monthly on day {start.getDate()}</option>
            {nth <= 4 && (
              <option value="weekday">
                Monthly on the {ordinals[nth - 1]} {weekday}
              </option>
            )}
            {isLast && (
              <option value="last">Monthly on the last {weekday}</option>
            )}
          </select>
        </div>
      )}
      <fieldset className="recurrence-block recurrence-ends">
        <legend>Ends</legend>
        <label className="radio">
          <input
            type="radio"
            name="ends"
            checked={ends === 'never'}
            onChange={() => setEnds('never')}
          />
          <span>Never</span>
        </label>
        <label className="radio">
          <input
            type="radio"
            name="ends"
            checked={ends === 'on'}
            onChange={() => setEnds('on')}
          />
          <span>On</span>
          <span
            className="recurrence-ends__control"
            data-disabled={ends !== 'on'}
            onClickCapture={() => setEnds('on')}
          >
            <DateField
              label="End date"
              value={until}
              weekStartsOn={weekStartsOn}
              withYear
              onChange={setUntil}
            />
          </span>
        </label>
        <label className="radio">
          <input
            type="radio"
            name="ends"
            checked={ends === 'after'}
            onChange={() => setEnds('after')}
          />
          <span>After</span>
          <span
            className="recurrence-ends__control"
            data-disabled={ends !== 'after'}
          >
            <input
              type="number"
              className="number-input"
              min={1}
              max={730}
              aria-label="Occurrences"
              value={count}
              onFocus={() => setEnds('after')}
              onChange={(event) => setCount(Number(event.target.value) || 1)}
            />
            <span>occurrence{count === 1 ? '' : 's'}</span>
          </span>
        </label>
      </fieldset>
    </Dialog>
  );
}

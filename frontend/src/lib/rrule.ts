/** Recurrence presets and descriptions, matching Google Calendar's wording. */

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;
export type DayCode = (typeof DAY_CODES)[number];

export type Frequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

export type Rule = {
  freq: Frequency;
  interval: number;
  byDay: DayCode[];
  /** For monthly-by-weekday: 1..4 or -1 for last. */
  setPos?: number;
  byMonthDay?: number;
  count?: number;
  until?: string; // YYYYMMDD or YYYYMMDDTHHMMSSZ
};

function weekdayName(index: number, style: 'long' | 'short' = 'long'): string {
  return new Date(2023, 0, 1 + index).toLocaleDateString(undefined, {
    weekday: style,
  });
}

const ordinals = ['first', 'second', 'third', 'fourth', 'fifth'];

/** 1..5 for the nth weekday of the month, or -1 when it is the last one. */
export function weekdayPosition(date: Date): number {
  const nth = Math.ceil(date.getDate() / 7);
  const nextWeek = new Date(date);
  nextWeek.setDate(date.getDate() + 7);
  return nextWeek.getMonth() !== date.getMonth() && nth >= 4 ? -1 : nth;
}

export type Preset = { label: string; rule: string };

/** The options of Google Calendar's "Does not repeat" menu for a date. */
export function recurrencePresets(date: Date): Preset[] {
  const day = DAY_CODES[date.getDay()];
  const position = weekdayPosition(date);
  const nth = Math.ceil(date.getDate() / 7);
  const monthName = date.toLocaleDateString(undefined, { month: 'long' });
  const presets: Preset[] = [
    { label: 'Does not repeat', rule: '' },
    { label: 'Daily', rule: 'RRULE:FREQ=DAILY' },
    {
      label: `Weekly on ${weekdayName(date.getDay())}`,
      rule: `RRULE:FREQ=WEEKLY;BYDAY=${day}`,
    },
    {
      label: `Monthly on the ${ordinals[nth - 1] ?? 'last'} ${weekdayName(date.getDay())}`,
      rule: `RRULE:FREQ=MONTHLY;BYDAY=${String(nth)}${day}`,
    },
  ];
  if (position === -1) {
    presets.push({
      label: `Monthly on the last ${weekdayName(date.getDay())}`,
      rule: `RRULE:FREQ=MONTHLY;BYDAY=-1${day}`,
    });
  }
  presets.push(
    {
      label: `Annually on ${monthName} ${String(date.getDate())}`,
      rule: 'RRULE:FREQ=YEARLY',
    },
    {
      label: 'Every weekday (Monday to Friday)',
      rule: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
    },
  );
  return presets;
}

export function parseRule(line: string): Rule | undefined {
  if (!line.startsWith('RRULE:')) return undefined;
  const parts = Object.fromEntries(
    line
      .slice(6)
      .split(';')
      .map((part) => part.split('=') as [string, string]),
  );
  const freq = parts.FREQ as Frequency | undefined;
  if (!freq || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) {
    return undefined;
  }
  const rule: Rule = {
    freq,
    interval: Number(parts.INTERVAL) || 1,
    byDay: [],
  };
  if (parts.BYDAY) {
    for (const value of parts.BYDAY.split(',')) {
      const match = /^(-?\d)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(value);
      if (!match) continue;
      if (match[1]) rule.setPos = Number(match[1]);
      rule.byDay.push(match[2] as DayCode);
    }
  }
  if (parts.BYSETPOS) rule.setPos = Number(parts.BYSETPOS);
  if (parts.BYMONTHDAY) rule.byMonthDay = Number(parts.BYMONTHDAY);
  if (parts.COUNT) rule.count = Number(parts.COUNT);
  if (parts.UNTIL) rule.until = parts.UNTIL;
  return rule;
}

export function formatRule(rule: Rule): string {
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval > 1) parts.push(`INTERVAL=${String(rule.interval)}`);
  if (rule.byDay.length > 0) {
    parts.push(
      `BYDAY=${rule.byDay
        .map((day) =>
          rule.freq === 'MONTHLY' && rule.setPos
            ? `${String(rule.setPos)}${day}`
            : day,
        )
        .join(',')}`,
    );
  }
  if (rule.byMonthDay) parts.push(`BYMONTHDAY=${String(rule.byMonthDay)}`);
  if (rule.count) parts.push(`COUNT=${String(rule.count)}`);
  else if (rule.until) parts.push(`UNTIL=${rule.until}`);
  return `RRULE:${parts.join(';')}`;
}

function untilDate(value: string): Date {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6)) - 1;
  const day = Number(value.slice(6, 8));
  return new Date(year, month, day);
}

function joinDays(days: DayCode[]): string {
  const ordered = DAY_CODES.filter((day) => days.includes(day));
  if (ordered.join(',') === 'MO,TU,WE,TH,FR') return 'weekday';
  const names = ordered.map((day) => weekdayName(DAY_CODES.indexOf(day)));
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** "Weekly on Monday", "Every 2 weeks on Monday and Wednesday, 10 times". */
export function describeRecurrence(
  rules: readonly string[] | undefined,
  start: Date,
): string {
  const rule = rules?.map(parseRule).find(Boolean);
  if (!rule) return '';
  const unit = {
    DAILY: 'day',
    WEEKLY: 'week',
    MONTHLY: 'month',
    YEARLY: 'year',
  }[rule.freq];
  let text =
    rule.interval > 1
      ? `Every ${String(rule.interval)} ${unit}s`
      : {
          DAILY: 'Daily',
          WEEKLY: 'Weekly',
          MONTHLY: 'Monthly',
          YEARLY: 'Annually',
        }[rule.freq];
  if (rule.freq === 'WEEKLY') {
    const days =
      rule.byDay.length > 0 ? rule.byDay : [DAY_CODES[start.getDay()]];
    const joined = joinDays(days);
    text =
      joined === 'weekday' && rule.interval === 1
        ? 'Every weekday'
        : `${text} on ${joined === 'weekday' ? 'weekdays' : joined}`;
  } else if (rule.freq === 'MONTHLY') {
    if (rule.setPos && rule.byDay.length > 0) {
      const pos =
        rule.setPos === -1 ? 'last' : (ordinals[rule.setPos - 1] ?? '');
      text += ` on the ${pos} ${weekdayName(DAY_CODES.indexOf(rule.byDay[0]))}`;
    } else {
      text += ` on day ${String(rule.byMonthDay ?? start.getDate())}`;
    }
  } else if (rule.freq === 'YEARLY') {
    text += ` on ${start.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`;
  }
  if (rule.count) text += `, ${String(rule.count)} times`;
  else if (rule.until) {
    text += `, until ${untilDate(rule.until).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })}`;
  }
  return text;
}

export { DAY_CODES, weekdayName };

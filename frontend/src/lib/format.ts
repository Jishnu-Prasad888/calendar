import type { CalendarEvent, CalendarView } from '../domain';
import { addDays, eventBounds, sameDay } from './date';

export type TimeFormat = '' | '12h' | '24h';

let timeFormat: TimeFormat = '';

/** Set from preferences; every formatter below follows it. */
export function setTimeFormat(value: TimeFormat) {
  timeFormat = value;
}

function hour12(): boolean | undefined {
  return timeFormat === '' ? undefined : timeFormat === '12h';
}

export function uses12Hour(): boolean {
  if (timeFormat !== '') return timeFormat === '12h';
  return (
    new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions()
      .hourCycle !== 'h23'
  );
}

/** "9am", "9:30am", "14:30" – Google Calendar's compact times. */
export function shortTime(date: Date): string {
  if (!uses12Hour()) {
    return date.toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
  const hours = date.getHours() % 12 || 12;
  const minutes = date.getMinutes();
  const suffix = date.getHours() < 12 ? 'am' : 'pm';
  return minutes === 0
    ? `${String(hours)}${suffix}`
    : `${String(hours)}:${String(minutes).padStart(2, '0')}${suffix}`;
}

/** "9:00 AM" style, used in pickers. */
export function longTime(date: Date): string {
  return date.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: hour12(),
  });
}

/** Hour labels in the time grid gutter: "9 AM" / "09:00". */
export function hourLabel(hour: number): string {
  const date = new Date(2000, 0, 1, hour);
  if (!uses12Hour()) return `${String(hour).padStart(2, '0')}:00`;
  return date.toLocaleTimeString(undefined, { hour: 'numeric', hour12: true });
}

/** "9 – 10am", "9:30am – 12:15pm", like Google Calendar. */
export function timeRange(start: Date, end: Date): string {
  if (!uses12Hour()) return `${shortTime(start)} – ${shortTime(end)}`;
  const sameHalf = start.getHours() < 12 === end.getHours() < 12;
  const startText = shortTime(start);
  return sameHalf && sameDay(start, end)
    ? `${startText.replace(/am|pm/, '')} – ${shortTime(end)}`
    : `${startText} – ${shortTime(end)}`;
}

export function longDate(date: Date): string {
  return date.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

export function mediumDate(date: Date, withYear = false): string {
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  });
}

/** The when line of the event details popover. */
export function eventWhen(event: CalendarEvent): string {
  const { start, end } = eventBounds(event);
  const thisYear = start.getFullYear() === new Date().getFullYear();
  if (event.allDay) {
    const last = addDays(end, -1);
    if (sameDay(start, last)) return longDate(start);
    return `${mediumDate(start, !thisYear)} – ${mediumDate(last, !thisYear)}`;
  }
  if (
    sameDay(start, end) ||
    (end.getHours() === 0 &&
      end.getMinutes() === 0 &&
      sameDay(start, addDays(end, -1)))
  ) {
    return `${longDate(start)} · ${timeRange(start, end)}`;
  }
  return `${mediumDate(start, !thisYear)}, ${shortTime(start)} – ${mediumDate(end, !thisYear)}, ${shortTime(end)}`;
}

/** The title in the top bar for the visible range. */
export function viewTitle(
  date: Date,
  view: CalendarView,
  weekStart: Date,
  days: number,
): string {
  if (view === 'day') {
    return date.toLocaleDateString(undefined, {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
  }
  if (view === 'year') return String(date.getFullYear());
  if (view === 'month' || view === 'schedule') {
    return date.toLocaleDateString(undefined, {
      month: 'long',
      year: 'numeric',
    });
  }
  const last = addDays(weekStart, days - 1);
  if (weekStart.getMonth() === last.getMonth()) {
    return weekStart.toLocaleDateString(undefined, {
      month: 'long',
      year: 'numeric',
    });
  }
  if (weekStart.getFullYear() === last.getFullYear()) {
    return `${weekStart.toLocaleDateString(undefined, { month: 'short' })} – ${last.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`;
  }
  return `${weekStart.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })} – ${last.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`;
}

export function reminderLabel(minutes: number, allDay = false): string {
  if (allDay && minutes % 1440 !== 0 && minutes > 0) {
    // All-day reminders are "N days before at HH:MM".
    const days = Math.ceil(minutes / 1440);
    const at = new Date(2000, 0, 1);
    at.setMinutes(days * 1440 - minutes);
    return `${days === 1 ? 'The day' : `${String(days)} days`} before at ${shortTime(at)}`;
  }
  if (minutes === 0) return allDay ? 'On the day at 12am' : 'At time of event';
  const units: [number, string][] = [
    [10080, 'week'],
    [1440, 'day'],
    [60, 'hour'],
    [1, 'minute'],
  ];
  for (const [size, unit] of units) {
    if (minutes % size === 0) {
      const count = minutes / size;
      return `${String(count)} ${unit}${count === 1 ? '' : 's'} before`;
    }
  }
  return `${String(minutes)} minutes before`;
}

export function relativeSync(
  value: string | undefined,
  now = new Date(),
): string {
  if (!value) return 'Not synced yet';
  const minutes = Math.round(
    (now.getTime() - new Date(value).getTime()) / 60000,
  );
  if (minutes < 1) return 'Synced just now';
  if (minutes < 60) return `Synced ${String(minutes)} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Synced ${String(hours)} h ago`;
  return `Synced ${new Date(value).toLocaleDateString()}`;
}

const viewLabels: Record<CalendarView, string> = {
  day: 'Day',
  week: 'Week',
  month: 'Month',
  year: 'Year',
  schedule: 'Schedule',
  'multi-day': 'days',
};

/** Name of a view in the view menu, e.g. "Week" or "4 days". */
export function viewLabel(view: CalendarView, customDays: number): string {
  return view === 'multi-day' ? `${String(customDays)} days` : viewLabels[view];
}

/** Parses "9", "9:30", "9.30pm", "21:15", "930a" into minutes past midnight. */
export function parseTime(text: string): number | undefined {
  const value = text.trim().toLowerCase().replace(/\s+/g, '');
  const match = /^(\d{1,2})(?:[:.h]?(\d{2}))?(a|am|p|pm)?$/.exec(value);
  if (!match) return undefined;
  let hours = Number(match[1]);
  const minutes = Number(match.at(2) ?? 0);
  const suffix = match[3];
  if (minutes > 59) return undefined;
  if (suffix) {
    if (hours < 1 || hours > 12) return undefined;
    if (suffix.startsWith('p') && hours !== 12) hours += 12;
    if (suffix.startsWith('a') && hours === 12) hours = 0;
  } else if (hours > 23) {
    return undefined;
  }
  return hours * 60 + minutes;
}

import type {
  CalendarEvent,
  CalendarSource,
  EventAvailability,
  EventInput,
  EventPatch,
  EventPrivacy,
  EventReminder,
} from '../domain';
import { addDays, dateKey, parseDateKey, toLocalIso } from './date';

/** What the quick-create card and the full editor edit. */
export type EventForm = {
  title: string;
  description: string;
  location: string;
  start: Date;
  /** Exclusive end for timed events; the last day (inclusive) for all-day. */
  end: Date;
  allDay: boolean;
  calendarId: string;
  colorId?: string;
  recurrence: string[];
  attendees: string[];
  useDefaultReminders: boolean;
  reminders: EventReminder[];
  googleMeet: boolean;
  availability: EventAvailability;
  privacy: EventPrivacy;
  guestsCanModify: boolean;
  guestsCanInviteOthers: boolean;
  guestsCanSeeOtherGuests: boolean;
};

export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function formFromDraft(
  draft: { start: string; end: string; allDay: boolean },
  calendar: CalendarSource | undefined,
): EventForm {
  const start = draft.allDay
    ? parseDateKey(draft.start)
    : new Date(draft.start);
  const end = draft.allDay
    ? addDays(parseDateKey(draft.end), -1)
    : new Date(draft.end);
  return {
    title: '',
    description: '',
    location: '',
    start,
    end,
    allDay: draft.allDay,
    calendarId: calendar?.id ?? '',
    recurrence: [],
    attendees: [],
    useDefaultReminders: true,
    reminders: [...(calendar?.defaultReminders ?? [])],
    googleMeet: false,
    availability: draft.allDay ? 'free' : 'busy',
    privacy: 'default',
    guestsCanModify: false,
    guestsCanInviteOthers: true,
    guestsCanSeeOtherGuests: true,
  };
}

export function formFromEvent(event: CalendarEvent): EventForm {
  const start = event.allDay
    ? parseDateKey(event.start)
    : new Date(event.start);
  const end = event.allDay
    ? addDays(parseDateKey(event.end), -1)
    : new Date(event.end);
  return {
    title: event.title,
    description: event.description ?? '',
    location: event.location ?? '',
    start,
    end,
    allDay: event.allDay,
    calendarId: event.calendarId,
    colorId: event.colorId,
    recurrence: [...(event.recurrence ?? [])],
    attendees: event.attendees
      .filter((attendee) => !attendee.resource)
      .map((attendee) => attendee.email),
    useDefaultReminders: event.useDefaultReminders ?? false,
    reminders: [...event.reminders],
    googleMeet: Boolean(event.googleMeet),
    availability: event.availability ?? 'busy',
    privacy: event.privacy ?? 'default',
    guestsCanModify: event.guestsCanModify ?? false,
    guestsCanInviteOthers: event.guestsCanInviteOthers ?? true,
    guestsCanSeeOtherGuests: event.guestsCanSeeOtherGuests ?? true,
  };
}

function timing(form: EventForm) {
  return form.allDay
    ? {
        start: dateKey(form.start),
        end: dateKey(addDays(form.end, 1)),
        allDay: true,
      }
    : {
        start: toLocalIso(form.start),
        end: toLocalIso(form.end),
        allDay: false,
        timeZone: localZone(),
      };
}

export function formToInput(form: EventForm): EventInput {
  return {
    calendarId: form.calendarId,
    title: form.title.trim(),
    description: form.description.trim() || undefined,
    location: form.location.trim() || undefined,
    ...timing(form),
    attendees: form.attendees,
    useDefaultReminders: form.useDefaultReminders,
    reminders: form.useDefaultReminders ? undefined : form.reminders,
    recurrence: form.recurrence.length > 0 ? form.recurrence : undefined,
    privacy: form.privacy,
    availability: form.availability,
    googleMeet: form.googleMeet || undefined,
    colorId: form.colorId,
    guestsCanModify: form.guestsCanModify,
    guestsCanInviteOthers: form.guestsCanInviteOthers,
    guestsCanSeeOtherGuests: form.guestsCanSeeOtherGuests,
  };
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Only the fields that changed, so saving never overwrites other edits. */
export function formToPatch(before: EventForm, after: EventForm): EventPatch {
  const patch: EventPatch = {};
  if (after.title.trim() !== before.title.trim())
    patch.title = after.title.trim();
  if (after.description.trim() !== before.description.trim()) {
    patch.description = after.description.trim() || null;
  }
  if (after.location.trim() !== before.location.trim()) {
    patch.location = after.location.trim() || null;
  }
  const beforeTiming = timing(before);
  const afterTiming = timing(after);
  if (!same(beforeTiming, afterTiming)) Object.assign(patch, afterTiming);
  if (!same(before.attendees, after.attendees))
    patch.attendees = after.attendees;
  if (
    before.useDefaultReminders !== after.useDefaultReminders ||
    !same(before.reminders, after.reminders)
  ) {
    patch.useDefaultReminders = after.useDefaultReminders;
    if (!after.useDefaultReminders) patch.reminders = after.reminders;
  }
  if (!same(before.recurrence, after.recurrence))
    patch.recurrence = after.recurrence;
  if (before.privacy !== after.privacy) patch.privacy = after.privacy;
  if (before.availability !== after.availability)
    patch.availability = after.availability;
  if (before.googleMeet !== after.googleMeet)
    patch.googleMeet = after.googleMeet;
  if (before.colorId !== after.colorId) patch.colorId = after.colorId ?? null;
  if (before.guestsCanModify !== after.guestsCanModify)
    patch.guestsCanModify = after.guestsCanModify;
  if (before.guestsCanInviteOthers !== after.guestsCanInviteOthers) {
    patch.guestsCanInviteOthers = after.guestsCanInviteOthers;
  }
  if (before.guestsCanSeeOtherGuests !== after.guestsCanSeeOtherGuests) {
    patch.guestsCanSeeOtherGuests = after.guestsCanSeeOtherGuests;
  }
  return patch;
}

/** Changing the start keeps the duration, as in Google Calendar. */
export function withStart(form: EventForm, start: Date): EventForm {
  const duration = form.end.getTime() - form.start.getTime();
  return { ...form, start, end: new Date(start.getTime() + duration) };
}

/** An end before the start moves the start back, keeping the order valid. */
export function withEnd(form: EventForm, end: Date): EventForm {
  if (
    end.getTime() < form.start.getTime() ||
    (!form.allDay && end.getTime() === form.start.getTime())
  ) {
    const duration = form.end.getTime() - form.start.getTime();
    return {
      ...form,
      end,
      start: new Date(
        end.getTime() - Math.max(duration, form.allDay ? 0 : 15 * 60_000),
      ),
    };
  }
  return { ...form, end };
}

export function toggleAllDay(
  form: EventForm,
  allDay: boolean,
  defaultMinutes: number,
): EventForm {
  if (allDay === form.allDay) return form;
  if (allDay) {
    const start = new Date(
      form.start.getFullYear(),
      form.start.getMonth(),
      form.start.getDate(),
    );
    const endMoment = new Date(form.end.getTime() - 1);
    const end = new Date(
      endMoment.getFullYear(),
      endMoment.getMonth(),
      endMoment.getDate(),
    );
    return {
      ...form,
      allDay,
      start,
      end: end < start ? start : end,
      availability: 'free',
    };
  }
  const start = new Date(form.start);
  const now = new Date();
  start.setHours(now.getHours() + 1, 0, 0, 0);
  return {
    ...form,
    allDay,
    start,
    end: new Date(start.getTime() + defaultMinutes * 60_000),
    availability: 'busy',
  };
}

/** Guests other than you, so "N guests" and send-update prompts are accurate. */
export function otherGuests(
  event: CalendarEvent | undefined,
  form?: EventForm,
): number {
  if (form) return form.attendees.length;
  return (
    event?.attendees.filter((attendee) => !attendee.self && !attendee.resource)
      .length ?? 0
  );
}

export function isRecurring(event: CalendarEvent): boolean {
  return Boolean(
    event.recurringEventId ?? (event.recurrence && event.recurrence.length > 0),
  );
}

export const EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

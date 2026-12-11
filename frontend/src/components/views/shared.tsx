import type { CSSProperties } from 'react';
import type { AttendeeResponse, CalendarEvent } from '../../domain';
import { eventTextColor } from '../../lib/color';

/** The signed-in person's response, if they are a guest. */
export function selfResponse(
  event: CalendarEvent,
): AttendeeResponse | undefined {
  return event.attendees.find((attendee) => attendee.self)?.responseStatus;
}

export type Draft = { start: string; end: string; allDay: boolean };

/** A new event being created: the placeholder chip shown in views. */
export function draftEvent(
  draft: Draft,
  color: string,
  title: string,
): CalendarEvent {
  return {
    id: '__draft__',
    calendarId: '',
    accountId: '',
    title,
    start: draft.start,
    end: draft.end,
    allDay: draft.allDay,
    color,
    status: 'confirmed',
    readOnly: false,
    attendees: [],
    reminders: [],
  };
}

/**
 * Chip colors, following Google Calendar: solid for accepted events,
 * outlined for invitations not yet answered, faded and struck through when
 * declined, hatched when tentative.
 */
export function chipStyle(
  event: CalendarEvent,
  fallback: string,
): CSSProperties {
  const color = event.color ?? fallback;
  return {
    '--chip': color,
    '--chip-text': eventTextColor(color),
  } as CSSProperties;
}

export function chipState(event: CalendarEvent, now: number, dimPast: boolean) {
  const response = selfResponse(event);
  const end = event.allDay
    ? new Date(`${event.end}T00:00:00`).getTime()
    : new Date(event.end).getTime();
  return {
    'data-response': response === 'accepted' ? undefined : response,
    'data-past': dimPast && end <= now ? true : undefined,
    'data-pending': event.pending ? true : undefined,
    'data-draft': event.id === '__draft__' ? true : undefined,
  };
}

export const NO_TITLE = '(No title)';

export function eventTitle(event: CalendarEvent): string {
  return event.title.trim() || NO_TITLE;
}

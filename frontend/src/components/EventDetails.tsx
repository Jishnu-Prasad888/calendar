import { useState, type ReactNode } from 'react';
import {
  AlignLeft,
  Bell,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  LockKeyhole,
  Mail,
  MapPin,
  MoreVertical,
  Pencil,
  Trash2,
  UsersRound,
  Video,
  X,
} from 'lucide-react';
import type {
  AttendeeResponse,
  CalendarEvent,
  CalendarSource,
  EventAttendee,
} from '../domain';
import { eventBounds } from '../lib/date';
import { eventWhen, reminderLabel } from '../lib/format';
import { describeRecurrence } from '../lib/rrule';
import { ColorPalette } from './fields';
import { Menu } from './ui/Menu';
import { Popover } from './ui/Popover';
import { anchorOf, type Anchor } from './ui/layers';
import { eventTitle, selfResponse } from './views/shared';

type EventDetailsProps = {
  event: CalendarEvent;
  anchor: Anchor;
  calendar?: CalendarSource;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onRespond: (response: AttendeeResponse) => void;
  onColor: (colorId: string | null) => void;
  onOpenUrl: (url: string) => void;
  onCopy: (text: string, what: string) => void;
};

/** Turns plain text and Google's light HTML into safe paragraphs with links. */
export function RichDescription({
  text,
  onOpenUrl,
}: {
  text: string;
  onOpenUrl: (url: string) => void;
}) {
  const plain = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(
      /<a\s[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi,
      (_, href: string, label: string) =>
        label.replace(/<[^>]+>/g, '') === href
          ? href
          : `${label.replace(/<[^>]+>/g, '')} (${href})`,
    )
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const parts: ReactNode[] = [];
  const pattern = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|(mailto:[^\s]+)/g;
  let last = 0;
  for (const match of plain.matchAll(pattern)) {
    if (match.index > last) parts.push(plain.slice(last, match.index));
    const url = match[0];
    parts.push(
      <a
        key={`${String(match.index)}-${url}`}
        href={url}
        onClick={(event) => {
          event.preventDefault();
          onOpenUrl(url);
        }}
      >
        {url.replace(/^mailto:/, '')}
      </a>,
    );
    last = match.index + url.length;
  }
  parts.push(plain.slice(last));
  return <div className="rich-description">{parts}</div>;
}

function initials(attendee: EventAttendee): string {
  const source = attendee.displayName ?? attendee.email;
  return source.slice(0, 1).toUpperCase();
}

const responseLabel: Record<AttendeeResponse, string> = {
  accepted: 'Yes',
  declined: 'No',
  tentative: 'Maybe',
  needsAction: 'Awaiting',
};

function avatarColor(email: string): string {
  let hash = 0;
  for (const char of email) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  const palette = [
    '#1a73e8',
    '#d93025',
    '#188038',
    '#e37400',
    '#9334e6',
    '#007b83',
    '#c5221f',
    '#3367d6',
  ];
  return palette[Math.abs(hash) % palette.length];
}

export function GuestList({
  attendees,
  compact = false,
}: {
  attendees: readonly EventAttendee[];
  compact?: boolean;
}) {
  const people = attendees.filter((attendee) => !attendee.resource);
  const counts = people.reduce<Record<AttendeeResponse, number>>(
    (total, attendee) => ({
      ...total,
      [attendee.responseStatus]: total[attendee.responseStatus] + 1,
    }),
    { accepted: 0, declined: 0, tentative: 0, needsAction: 0 },
  );
  const summary = [
    counts.accepted && `${String(counts.accepted)} yes`,
    counts.declined && `${String(counts.declined)} no`,
    counts.tentative && `${String(counts.tentative)} maybe`,
    counts.needsAction && `${String(counts.needsAction)} awaiting`,
  ].filter(Boolean);
  const sorted = [...people].sort(
    (a, b) => Number(Boolean(b.organizer)) - Number(Boolean(a.organizer)),
  );
  return (
    <div className="guest-list">
      <div className="guest-list__summary">
        <strong>
          {people.length} guest{people.length === 1 ? '' : 's'}
        </strong>
        <small>{summary.join(', ')}</small>
      </div>
      <ul>
        {sorted.slice(0, compact ? 8 : undefined).map((attendee) => (
          <li key={attendee.email} data-response={attendee.responseStatus}>
            <span
              className="avatar"
              style={{ background: avatarColor(attendee.email) }}
              aria-hidden="true"
            >
              {initials(attendee)}
              {attendee.responseStatus === 'accepted' && (
                <Check size={10} className="avatar__badge avatar__badge--yes" />
              )}
              {attendee.responseStatus === 'declined' && (
                <X size={10} className="avatar__badge avatar__badge--no" />
              )}
            </span>
            <span className="guest-list__name">
              <span>
                {attendee.displayName ?? attendee.email}
                {attendee.self && ' (you)'}
              </span>
              {(attendee.organizer === true || attendee.optional === true) && (
                <small>{attendee.organizer ? 'Organizer' : 'Optional'}</small>
              )}
            </span>
            <span className="sr-only">
              {responseLabel[attendee.responseStatus]}
            </span>
          </li>
        ))}
        {compact && sorted.length > 8 && (
          <li className="guest-list__more">and {sorted.length - 8} more</li>
        )}
      </ul>
    </div>
  );
}

/** The card shown when an event is clicked. */
export function EventDetails({
  event,
  anchor,
  calendar,
  onClose,
  onEdit,
  onDelete,
  onDuplicate,
  onRespond,
  onColor,
  onOpenUrl,
  onCopy,
}: EventDetailsProps) {
  const [menu, setMenu] = useState<Anchor>();
  const [rsvpMenu, setRsvpMenu] = useState<Anchor>();
  const response = selfResponse(event);
  const canEdit = !event.readOnly;
  const isGuest = response !== undefined && event.isOrganizer === false;
  const recurrence = describeRecurrence(
    event.recurrence,
    eventBounds(event).start,
  );
  const guests = event.attendees.filter((attendee) => !attendee.resource);
  const rooms = event.attendees.filter((attendee) => attendee.resource);
  const color = event.color ?? calendar?.color ?? 'var(--accent)';

  return (
    <Popover
      anchor={anchor}
      label={eventTitle(event)}
      className="event-details"
      onClose={onClose}
    >
      <header className="event-details__toolbar">
        {canEdit && (
          <button
            type="button"
            className="icon-button"
            aria-label="Edit event"
            title="Edit event"
            onClick={onEdit}
          >
            <Pencil size={18} />
          </button>
        )}
        {(canEdit || isGuest) && (
          <button
            type="button"
            className="icon-button"
            aria-label="Delete event"
            title="Delete event"
            onClick={onDelete}
          >
            <Trash2 size={18} />
          </button>
        )}
        {guests.length > 1 && (
          <button
            type="button"
            className="icon-button"
            aria-label="Email guests"
            title="Email guests"
            onClick={() =>
              onOpenUrl(
                `mailto:${guests
                  .filter((guest) => !guest.self)
                  .map((guest) => guest.email)
                  .join(',')}?subject=${encodeURIComponent(event.title)}`,
              )
            }
          >
            <Mail size={18} />
          </button>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label="Options"
          title="Options"
          aria-haspopup="menu"
          onClick={(click) => setMenu(anchorOf(click.currentTarget))}
        >
          <MoreVertical size={18} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Close"
          title="Close"
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </header>

      <div className="event-details__body">
        <div className="detail-row detail-row--title">
          <i
            className="color-square"
            style={{ background: color }}
            aria-hidden="true"
          />
          <div>
            <h2 data-declined={response === 'declined'}>{eventTitle(event)}</h2>
            <p>{eventWhen(event)}</p>
            {recurrence && <p>{recurrence}</p>}
          </div>
        </div>

        {event.meetLink && (
          <div className="detail-row">
            <Video size={20} aria-hidden="true" />
            <div className="detail-row__meet">
              <button
                type="button"
                className="filled-button"
                onClick={() => onOpenUrl(event.meetLink ?? '')}
              >
                Join with Google Meet
              </button>
              <span>
                <small>{event.meetLink.replace(/^https:\/\//, '')}</small>
                <button
                  type="button"
                  className="icon-button icon-button--small"
                  aria-label="Copy meeting link"
                  title="Copy meeting link"
                  onClick={() => onCopy(event.meetLink ?? '', 'Meeting link')}
                >
                  <Copy size={14} />
                </button>
              </span>
            </div>
          </div>
        )}
        {event.googleMeet && !event.meetLink && (
          <div className="detail-row">
            <Video size={20} aria-hidden="true" />
            <span className="muted">
              Video conferencing will be added when the event syncs
            </span>
          </div>
        )}

        {event.location && (
          <div className="detail-row">
            <MapPin size={20} aria-hidden="true" />
            <button
              type="button"
              className="link-button"
              onClick={() =>
                /^https?:\/\//.test(event.location ?? '')
                  ? onOpenUrl(event.location ?? '')
                  : onOpenUrl(
                      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(event.location ?? '')}`,
                    )
              }
            >
              {event.location}
            </button>
          </div>
        )}

        {rooms.length > 0 && (
          <div className="detail-row">
            <BriefcaseBusiness size={20} aria-hidden="true" />
            <span>
              {rooms.map((room) => room.displayName ?? room.email).join(', ')}
            </span>
          </div>
        )}

        {guests.length > 0 && event.guestsCanSeeOtherGuests !== false && (
          <div className="detail-row">
            <UsersRound size={20} aria-hidden="true" />
            <GuestList attendees={guests} compact />
          </div>
        )}

        {event.description && (
          <div className="detail-row">
            <AlignLeft size={20} aria-hidden="true" />
            <RichDescription text={event.description} onOpenUrl={onOpenUrl} />
          </div>
        )}

        {event.reminders.length > 0 && (
          <div className="detail-row">
            <Bell size={20} aria-hidden="true" />
            <div>
              {event.reminders.map((reminder) => (
                <p key={`${reminder.method}-${String(reminder.minutes)}`}>
                  {reminderLabel(reminder.minutes, event.allDay)}
                  {reminder.method === 'email' && ' by email'}
                </p>
              ))}
            </div>
          </div>
        )}

        <div className="detail-row">
          <CalendarDays size={20} aria-hidden="true" />
          <div>
            <p>{calendar?.name ?? 'Calendar'}</p>
            {event.organizer && !event.isOrganizer && (
              <small className="muted">
                Created by:{' '}
                {event.organizer.displayName ?? event.organizer.email}
              </small>
            )}
          </div>
        </div>

        {(event.privacy === 'private' ||
          event.privacy === 'confidential' ||
          event.availability === 'free') && (
          <div className="detail-row">
            <LockKeyhole size={20} aria-hidden="true" />
            <span className="muted">
              {[
                event.privacy === 'private' || event.privacy === 'confidential'
                  ? 'Private'
                  : '',
                event.availability === 'free' ? 'Free' : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
        )}
        {event.pending && (
          <p className="event-details__pending">Waiting to sync with Google…</p>
        )}
      </div>

      {response !== undefined && (
        <footer className="event-details__rsvp">
          <span>Going?</span>
          <div className="rsvp-buttons">
            {(['accepted', 'declined', 'tentative'] as const).map((value) => (
              <button
                key={value}
                type="button"
                className="rsvp-chip"
                aria-pressed={response === value}
                onClick={() => onRespond(value)}
              >
                {response === value && <Check size={16} />}
                {responseLabel[value]}
              </button>
            ))}
            <button
              type="button"
              className="icon-button icon-button--small"
              aria-label="More response options"
              onClick={(click) => setRsvpMenu(anchorOf(click.currentTarget))}
            >
              <ChevronDown size={16} />
            </button>
          </div>
        </footer>
      )}

      {menu && (
        <Menu
          anchor={menu}
          label="Event options"
          className="event-options-menu"
          onClose={() => setMenu(undefined)}
          header={
            canEdit ? (
              <ColorPalette
                value={event.colorId}
                calendarColor={calendar?.color ?? '#039be5'}
                onChange={(colorId) => {
                  setMenu(undefined);
                  onColor(colorId);
                }}
              />
            ) : undefined
          }
          items={[
            {
              label: 'Duplicate',
              icon: <Copy size={18} />,
              onSelect: onDuplicate,
            },
            ...(event.htmlLink
              ? [
                  {
                    label: 'Open in browser',
                    icon: <ExternalLink size={18} />,
                    onSelect: () => onOpenUrl(event.htmlLink ?? ''),
                  },
                ]
              : []),
            {
              label: 'Copy details',
              icon: <Copy size={18} />,
              onSelect: () =>
                onCopy(
                  `${eventTitle(event)}\n${eventWhen(event)}${event.location ? `\n${event.location}` : ''}${event.meetLink ? `\n${event.meetLink}` : ''}`,
                  'Event details',
                ),
            },
          ]}
        />
      )}
      {rsvpMenu && (
        <Menu
          anchor={rsvpMenu}
          label="Response options"
          onClose={() => setRsvpMenu(undefined)}
          items={[
            {
              label: 'Yes',
              checked: response === 'accepted',
              onSelect: () => onRespond('accepted'),
            },
            {
              label: 'No',
              checked: response === 'declined',
              onSelect: () => onRespond('declined'),
            },
            {
              label: 'Maybe',
              checked: response === 'tentative',
              onSelect: () => onRespond('tentative'),
            },
          ]}
        />
      )}
    </Popover>
  );
}

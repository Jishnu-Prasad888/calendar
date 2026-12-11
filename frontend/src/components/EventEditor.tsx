import { useMemo, useRef, useState } from 'react';
import {
  AlignLeft,
  Bell,
  BriefcaseBusiness,
  CalendarDays,
  Eye,
  MapPin,
  Plus,
  Video,
  X,
} from 'lucide-react';
import type { CalendarEvent, CalendarSource, EventReminder } from '../domain';
import {
  EMAIL_PATTERN,
  toggleAllDay,
  withEnd,
  withStart,
  type EventForm,
} from '../lib/eventForm';
import { EVENT_COLORS } from '../lib/colors';
import { describeRecurrence, recurrencePresets } from '../lib/rrule';
import { CalendarSelect, ColorPalette, DateField, TimeField } from './fields';
import { GuestList } from './EventDetails';
import { RecurrenceDialog } from './RecurrenceDialog';
import { Popover } from './ui/Popover';
import { anchorOf, type Anchor } from './ui/layers';

type EventEditorProps = {
  /** The event being edited; undefined when creating. */
  event?: CalendarEvent;
  initial: EventForm;
  calendars: readonly CalendarSource[];
  weekStartsOn: number;
  defaultMinutes: number;
  knownPeople: readonly string[];
  selfEmail?: string;
  accountEmail: (accountId: string) => string | undefined;
  busy: boolean;
  onSave: (form: EventForm) => void;
  onClose: (form: EventForm) => void;
};

const UNITS = [
  { value: 1, label: 'minutes' },
  { value: 60, label: 'hours' },
  { value: 1440, label: 'days' },
  { value: 10080, label: 'weeks' },
] as const;

function splitMinutes(minutes: number): { amount: number; unit: number } {
  for (const unit of [10080, 1440, 60]) {
    if (minutes > 0 && minutes % unit === 0)
      return { amount: minutes / unit, unit };
  }
  return { amount: minutes, unit: 1 };
}

/** The full-page editor behind "More options" and the edit pencil. */
export function EventEditor({
  event,
  initial,
  calendars,
  weekStartsOn,
  defaultMinutes,
  knownPeople,
  selfEmail,
  accountEmail,
  busy,
  onSave,
  onClose,
}: EventEditorProps) {
  const [form, setForm] = useState(initial);
  const [guestText, setGuestText] = useState('');
  const [guestError, setGuestError] = useState<string>();
  const [customRepeat, setCustomRepeat] = useState(false);
  const [colorAnchor, setColorAnchor] = useState<Anchor>();
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const titleRef = useRef<HTMLInputElement>(null);
  const writable = calendars.filter((calendar) => !calendar.readOnly);
  const calendar = calendars.find((item) => item.id === form.calendarId);
  const presets = recurrencePresets(form.start);
  const currentRule =
    form.recurrence.find((line) => line.startsWith('RRULE:')) ?? '';
  const preset = presets.find((item) => item.rule === currentRule);
  const isGuestOnly = event?.isOrganizer === false && !event.guestsCanModify;
  const color = form.colorId
    ? EVENT_COLORS[form.colorId]?.color
    : calendar?.color;

  const suggestions = useMemo(() => {
    const query = guestText.trim().toLowerCase();
    if (query.length < 1) return [];
    return knownPeople
      .filter(
        (email) =>
          email.toLowerCase().includes(query) &&
          !form.attendees.includes(email) &&
          email !== selfEmail,
      )
      .slice(0, 6);
  }, [guestText, knownPeople, form.attendees, selfEmail]);

  const addGuests = (text: string) => {
    const emails = text
      .split(/[\s,;]+/)
      .map((value) => value.trim())
      .filter(Boolean);
    const invalid = emails.filter((email) => !EMAIL_PATTERN.test(email));
    const valid = emails.filter(
      (email) => EMAIL_PATTERN.test(email) && !form.attendees.includes(email),
    );
    if (valid.length > 0) {
      // You join the guest list automatically when inviting others.
      const withSelf =
        form.attendees.length === 0 && selfEmail && !valid.includes(selfEmail)
          ? [selfEmail, ...valid]
          : valid;
      setForm({ ...form, attendees: [...form.attendees, ...withSelf] });
    }
    setGuestError(
      invalid.length > 0
        ? `“${invalid.join(', ')}” isn’t a valid email address`
        : undefined,
    );
    setGuestText(invalid.join(', '));
    setSuggestionIndex(0);
  };

  const setReminder = (index: number, reminder: EventReminder | undefined) => {
    const reminders = [...form.reminders];
    if (reminder) reminders[index] = reminder;
    else reminders.splice(index, 1);
    setForm({ ...form, reminders, useDefaultReminders: false });
  };

  const save = () => {
    if (!form.calendarId) return;
    onSave(form);
  };

  return (
    <div
      className="event-editor"
      role="dialog"
      aria-label={event ? 'Edit event' : 'New event'}
      onKeyDown={(key) => {
        if ((key.ctrlKey || key.metaKey) && key.key.toLowerCase() === 's') {
          key.preventDefault();
          save();
        }
      }}
    >
      <header className="event-editor__header">
        <button
          type="button"
          className="icon-button"
          aria-label="Discard changes"
          title="Discard changes"
          onClick={() => onClose(form)}
        >
          <X size={22} />
        </button>
        <input
          ref={titleRef}
          className="event-editor__title"
          aria-label="Title"
          placeholder="Add title"
          autoFocus
          disabled={isGuestOnly}
          value={form.title}
          onChange={(change) =>
            setForm({ ...form, title: change.target.value })
          }
          onKeyDown={(key) => {
            if (key.key === 'Enter') {
              key.preventDefault();
              save();
            }
          }}
        />
        <button
          type="button"
          className="filled-button event-editor__save"
          disabled={busy || !calendar || calendar.readOnly}
          onClick={save}
        >
          Save
        </button>
      </header>

      <div className="event-editor__timing">
        <div className="event-editor__dates">
          <DateField
            label="Start date"
            value={form.start}
            weekStartsOn={weekStartsOn}
            onChange={(date) => setForm(withStart(form, date))}
          />
          {!form.allDay && (
            <TimeField
              label="Start time"
              value={form.start}
              onChange={(date) => setForm(withStart(form, date))}
            />
          )}
          <span className="event-editor__to">to</span>
          {!form.allDay && (
            <TimeField
              label="End time"
              value={form.end}
              from={form.start}
              onChange={(date) => setForm(withEnd(form, date))}
            />
          )}
          <DateField
            label="End date"
            value={form.end}
            weekStartsOn={weekStartsOn}
            onChange={(date) => setForm(withEnd(form, date))}
          />
        </div>
        <div className="event-editor__date-options">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.allDay}
              disabled={isGuestOnly}
              onChange={(change) =>
                setForm(
                  toggleAllDay(form, change.target.checked, defaultMinutes),
                )
              }
            />
            <span>All day</span>
          </label>
          <span className="muted event-editor__zone">
            {Intl.DateTimeFormat()
              .resolvedOptions()
              .timeZone.replace(/_/g, ' ')}
          </span>
          <select
            className="filled-select"
            aria-label="Repeat"
            disabled={
              isGuestOnly ||
              Boolean(event?.recurringEventId && !event.recurrence)
            }
            value={preset ? preset.rule : currentRule ? '__current' : ''}
            onChange={(change) => {
              const value = change.target.value;
              if (value === '__custom') setCustomRepeat(true);
              else if (value !== '__current') {
                setForm({
                  ...form,
                  recurrence: [
                    ...form.recurrence.filter(
                      (line) => !line.startsWith('RRULE:'),
                    ),
                    ...(value ? [value] : []),
                  ],
                });
              }
            }}
          >
            {presets.map((item) => (
              <option key={item.label} value={item.rule}>
                {item.label}
              </option>
            ))}
            {!preset && currentRule && (
              <option value="__current">
                {describeRecurrence([currentRule], form.start)}
              </option>
            )}
            <option value="__custom">Custom…</option>
          </select>
        </div>
      </div>

      <div className="event-editor__columns">
        <section className="event-editor__details" aria-label="Event details">
          <h3 className="tab-heading">Event details</h3>
          <div className="editor-row">
            <Video size={20} aria-hidden="true" />
            {form.googleMeet ? (
              <div className="editor-meet">
                {event?.meetLink ? (
                  <a
                    href={event.meetLink}
                    onClick={(click) => click.preventDefault()}
                  >
                    Join with Google Meet{' '}
                    <small>{event.meetLink.replace('https://', '')}</small>
                  </a>
                ) : (
                  <span>Google Meet video conferencing will be added</span>
                )}
                <button
                  type="button"
                  className="icon-button icon-button--small"
                  aria-label="Remove video conferencing"
                  onClick={() => setForm({ ...form, googleMeet: false })}
                >
                  <X size={16} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="tonal-button"
                disabled={isGuestOnly}
                onClick={() => setForm({ ...form, googleMeet: true })}
              >
                Add Google Meet video conferencing
              </button>
            )}
          </div>
          <div className="editor-row">
            <MapPin size={20} aria-hidden="true" />
            <input
              className="filled-input"
              aria-label="Location"
              placeholder="Add location"
              disabled={isGuestOnly}
              value={form.location}
              onChange={(change) =>
                setForm({ ...form, location: change.target.value })
              }
            />
          </div>
          <div className="editor-row editor-row--top">
            <Bell size={20} aria-hidden="true" />
            <div className="reminder-editor">
              {form.reminders.map((reminder, index) => {
                const { amount, unit } = splitMinutes(reminder.minutes);
                return (
                  <div key={index} className="reminder-editor__row">
                    <select
                      className="filled-select"
                      aria-label="Notification type"
                      value={reminder.method}
                      onChange={(change) =>
                        setReminder(index, {
                          ...reminder,
                          method: change.target
                            .value as EventReminder['method'],
                        })
                      }
                    >
                      <option value="popup">Notification</option>
                      <option value="email">Email</option>
                    </select>
                    <input
                      type="number"
                      className="number-input"
                      min={0}
                      max={unit === 1 ? 40320 : Math.floor(40320 / unit)}
                      aria-label="Amount"
                      value={amount}
                      onChange={(change) =>
                        setReminder(index, {
                          ...reminder,
                          minutes: Math.min(
                            40320,
                            Math.max(0, Number(change.target.value) || 0) *
                              unit,
                          ),
                        })
                      }
                    />
                    <select
                      className="filled-select"
                      aria-label="Unit"
                      value={unit}
                      onChange={(change) =>
                        setReminder(index, {
                          ...reminder,
                          minutes: Math.min(
                            40320,
                            amount * Number(change.target.value),
                          ),
                        })
                      }
                    >
                      {UNITS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="icon-button icon-button--small"
                      aria-label="Remove notification"
                      onClick={() => setReminder(index, undefined)}
                    >
                      <X size={16} />
                    </button>
                  </div>
                );
              })}
              {form.reminders.length < 5 && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    setForm({
                      ...form,
                      useDefaultReminders: false,
                      reminders: [
                        ...form.reminders,
                        {
                          method: 'popup',
                          minutes: form.allDay ? 1440 - 9 * 60 : 30,
                        },
                      ],
                    })
                  }
                >
                  Add notification
                </button>
              )}
            </div>
          </div>
          <div className="editor-row">
            <CalendarDays size={20} aria-hidden="true" />
            <div className="editor-calendar">
              {event ? (
                <span className="field-button field-button--static">
                  <i
                    className="color-dot"
                    style={{ background: calendar?.color }}
                  />
                  {calendar?.name}
                </span>
              ) : (
                <CalendarSelect
                  calendars={writable}
                  value={form.calendarId}
                  accountEmail={accountEmail}
                  onChange={(calendarId) => {
                    const next = calendars.find(
                      (item) => item.id === calendarId,
                    );
                    setForm({
                      ...form,
                      calendarId,
                      reminders: form.useDefaultReminders
                        ? [...(next?.defaultReminders ?? [])]
                        : form.reminders,
                    });
                  }}
                />
              )}
              <button
                type="button"
                className="color-button"
                aria-label="Event color"
                title={
                  form.colorId
                    ? EVENT_COLORS[form.colorId]?.name
                    : 'Calendar color'
                }
                onClick={(click) =>
                  setColorAnchor(anchorOf(click.currentTarget))
                }
              >
                <i style={{ background: color }} />
              </button>
            </div>
          </div>
          <div className="editor-row">
            <BriefcaseBusiness size={20} aria-hidden="true" />
            <div className="editor-inline">
              <select
                className="filled-select"
                aria-label="Show as"
                value={form.availability}
                onChange={(change) =>
                  setForm({
                    ...form,
                    availability: change.target
                      .value as EventForm['availability'],
                  })
                }
              >
                <option value="busy">Busy</option>
                <option value="free">Free</option>
              </select>
              <Eye size={18} aria-hidden="true" className="muted" />
              <select
                className="filled-select"
                aria-label="Visibility"
                value={form.privacy}
                onChange={(change) =>
                  setForm({
                    ...form,
                    privacy: change.target.value as EventForm['privacy'],
                  })
                }
              >
                <option value="default">Default visibility</option>
                <option value="public">Public</option>
                <option value="private">Private</option>
              </select>
            </div>
          </div>
          <div className="editor-row editor-row--top">
            <AlignLeft size={20} aria-hidden="true" />
            <textarea
              className="filled-input editor-description"
              aria-label="Description"
              placeholder="Add description"
              rows={8}
              disabled={isGuestOnly}
              value={form.description.replace(/<br\s*\/?>/gi, '\n')}
              onChange={(change) =>
                setForm({ ...form, description: change.target.value })
              }
            />
          </div>
        </section>

        <aside className="event-editor__guests" aria-label="Guests">
          <h3 className="tab-heading">Guests</h3>
          {(!isGuestOnly || event.guestsCanInviteOthers) && (
            <div className="guest-input">
              <input
                className="filled-input"
                aria-label="Add guests"
                placeholder="Add guests"
                value={guestText}
                onChange={(change) => {
                  setGuestText(change.target.value);
                  setSuggestionIndex(0);
                  setGuestError(undefined);
                }}
                onKeyDown={(key) => {
                  if (key.key === 'ArrowDown' && suggestions.length > 0) {
                    key.preventDefault();
                    setSuggestionIndex(
                      (index) => (index + 1) % suggestions.length,
                    );
                  } else if (key.key === 'ArrowUp' && suggestions.length > 0) {
                    key.preventDefault();
                    setSuggestionIndex(
                      (index) =>
                        (index - 1 + suggestions.length) % suggestions.length,
                    );
                  } else if (
                    key.key === 'Enter' ||
                    key.key === ',' ||
                    key.key === 'Tab'
                  ) {
                    if (!guestText.trim()) return;
                    key.preventDefault();
                    addGuests(suggestions[suggestionIndex] ?? guestText);
                  }
                }}
                onBlur={() =>
                  guestText.trim() &&
                  EMAIL_PATTERN.test(guestText.trim()) &&
                  addGuests(guestText)
                }
              />
              {suggestions.length > 0 && (
                <ul className="guest-suggestions" role="listbox">
                  {suggestions.map((email, index) => (
                    <li key={email}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={index === suggestionIndex}
                        onPointerDown={(pointer) => pointer.preventDefault()}
                        onClick={() => addGuests(email)}
                      >
                        {email}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {guestError && <p className="form-error">{guestError}</p>}
            </div>
          )}
          {form.attendees.length > 0 && (
            <>
              <GuestList
                attendees={form.attendees.map(
                  (email) =>
                    event?.attendees.find(
                      (attendee) => attendee.email === email,
                    ) ?? {
                      email,
                      responseStatus: 'needsAction',
                      self: email === selfEmail,
                      organizer: !event && email === selfEmail,
                    },
                )}
              />
              {!isGuestOnly && (
                <ul className="guest-remove-list">
                  {form.attendees
                    .filter((email) => email !== selfEmail)
                    .map((email) => (
                      <li key={email}>
                        <span>{email}</span>
                        <button
                          type="button"
                          className="icon-button icon-button--small"
                          aria-label={`Remove ${email}`}
                          onClick={() =>
                            setForm({
                              ...form,
                              attendees: form.attendees.filter(
                                (item) => item !== email,
                              ),
                            })
                          }
                        >
                          <X size={16} />
                        </button>
                      </li>
                    ))}
                </ul>
              )}
            </>
          )}
          {!isGuestOnly && (
            <fieldset className="guest-permissions">
              <legend>Guest permissions</legend>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={form.guestsCanModify}
                  onChange={(change) =>
                    setForm({ ...form, guestsCanModify: change.target.checked })
                  }
                />
                <span>Modify event</span>
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={form.guestsCanModify || form.guestsCanInviteOthers}
                  disabled={form.guestsCanModify}
                  onChange={(change) =>
                    setForm({
                      ...form,
                      guestsCanInviteOthers: change.target.checked,
                    })
                  }
                />
                <span>Invite others</span>
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={form.guestsCanModify || form.guestsCanSeeOtherGuests}
                  disabled={form.guestsCanModify}
                  onChange={(change) =>
                    setForm({
                      ...form,
                      guestsCanSeeOtherGuests: change.target.checked,
                    })
                  }
                />
                <span>See guest list</span>
              </label>
            </fieldset>
          )}
          {form.attendees.length === 0 && (
            <p className="muted guest-empty">
              <Plus size={16} aria-hidden="true" /> Invite people by email.
              They’ll get an invitation from Google.
            </p>
          )}
        </aside>
      </div>

      {customRepeat && (
        <RecurrenceDialog
          start={form.start}
          value={currentRule}
          weekStartsOn={weekStartsOn}
          onCancel={() => setCustomRepeat(false)}
          onDone={(rule) => {
            setCustomRepeat(false);
            setForm({
              ...form,
              recurrence: [
                ...form.recurrence.filter((line) => !line.startsWith('RRULE:')),
                rule,
              ],
            });
          }}
        />
      )}
      {colorAnchor && (
        <Popover
          anchor={colorAnchor}
          placement="below"
          label="Event color"
          className="color-popover"
          onClose={() => setColorAnchor(undefined)}
        >
          <ColorPalette
            value={form.colorId}
            calendarColor={calendar?.color ?? '#039be5'}
            onChange={(colorId) => {
              setForm({ ...form, colorId: colorId ?? undefined });
              setColorAnchor(undefined);
            }}
          />
        </Popover>
      )}
    </div>
  );
}

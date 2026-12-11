import { useState } from 'react';
import {
  AlignLeft,
  CalendarDays,
  Clock3,
  MapPin,
  UsersRound,
  Video,
  X,
} from 'lucide-react';
import type { CalendarSource, TaskList } from '../domain';
import { sameDay } from '../lib/date';
import {
  toggleAllDay,
  withEnd,
  withStart,
  type EventForm,
} from '../lib/eventForm';
import {
  longDate,
  mediumDate,
  reminderLabel,
  shortTime,
  timeRange,
} from '../lib/format';
import { recurrencePresets } from '../lib/rrule';
import { CalendarSelect, DateField, TimeField } from './fields';
import { Popover } from './ui/Popover';
import { type Anchor } from './ui/layers';

export type QuickCreateMode = 'event' | 'task';

type QuickCreateProps = {
  anchor: Anchor;
  form: EventForm;
  calendars: readonly CalendarSource[];
  taskLists: readonly TaskList[];
  weekStartsOn: number;
  defaultMinutes: number;
  accountEmail: (accountId: string) => string | undefined;
  onChange: (form: EventForm) => void;
  onSave: () => void;
  onSaveTask: (title: string, due: Date, notes: string, listId: string) => void;
  onMoreOptions: () => void;
  onClose: () => void;
};

/** Google Calendar's quick event card, opened by clicking the grid. */
export function QuickCreate({
  anchor,
  form,
  calendars,
  taskLists,
  weekStartsOn,
  defaultMinutes,
  accountEmail,
  onChange,
  onSave,
  onSaveTask,
  onMoreOptions,
  onClose,
}: QuickCreateProps) {
  const [mode, setMode] = useState<QuickCreateMode>('event');
  const [editingTime, setEditingTime] = useState(false);
  const [notes, setNotes] = useState('');
  const [taskListId, setTaskListId] = useState(taskLists[0]?.id ?? '');
  const [expanded, setExpanded] = useState<
    'guests' | 'location' | 'description'
  >();
  const calendar = calendars.find((item) => item.id === form.calendarId);
  const presets = recurrencePresets(form.start);
  const repeat = presets.find(
    (preset) => preset.rule === (form.recurrence[0] ?? ''),
  );

  const timeText = form.allDay
    ? sameDay(form.start, form.end)
      ? longDate(form.start)
      : `${longDate(form.start)} – ${longDate(form.end)}`
    : sameDay(form.start, new Date(form.end.getTime() - 1))
      ? `${longDate(form.start)} · ${timeRange(form.start, form.end)}`
      : `${mediumDate(form.start)}, ${shortTime(form.start)} – ${mediumDate(form.end)}, ${shortTime(form.end)}`;

  const submit = () => {
    if (mode === 'task') {
      if (!taskListId) return;
      onSaveTask(form.title, form.start, notes, taskListId);
    } else {
      onSave();
    }
  };

  return (
    <Popover
      anchor={anchor}
      label="Create event"
      className="quick-create"
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <header className="quick-create__bar">
          <button
            type="button"
            className="icon-button icon-button--small"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>
        <div className="quick-create__body">
          <input
            className="title-input"
            data-autofocus
            aria-label="Title"
            placeholder={mode === 'task' ? 'Add title' : 'Add title and time'}
            value={form.title}
            onChange={(event) =>
              onChange({ ...form, title: event.target.value })
            }
          />
          <div className="segmented" role="tablist" aria-label="Type">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'event'}
              onClick={() => setMode('event')}
            >
              Event
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'task'}
              disabled={taskLists.length === 0}
              title={
                taskLists.length === 0
                  ? 'Connect Google Tasks to add tasks'
                  : undefined
              }
              onClick={() => setMode('task')}
            >
              Task
            </button>
          </div>

          <div className="qc-row">
            <Clock3 size={20} aria-hidden="true" />
            {editingTime || mode === 'task' ? (
              <div className="qc-time-editor">
                <div className="qc-time-editor__fields">
                  <DateField
                    label="Start date"
                    value={form.start}
                    weekStartsOn={weekStartsOn}
                    onChange={(date) => onChange(withStart(form, date))}
                  />
                  {mode === 'event' && !form.allDay && (
                    <>
                      <TimeField
                        label="Start time"
                        value={form.start}
                        onChange={(date) => onChange(withStart(form, date))}
                      />
                      <span>–</span>
                      <TimeField
                        label="End time"
                        value={form.end}
                        from={form.start}
                        onChange={(date) => onChange(withEnd(form, date))}
                      />
                    </>
                  )}
                  {mode === 'event' &&
                    (form.allDay || !sameDay(form.start, form.end)) && (
                      <>
                        {form.allDay && <span>–</span>}
                        <DateField
                          label="End date"
                          value={form.end}
                          weekStartsOn={weekStartsOn}
                          onChange={(date) => onChange(withEnd(form, date))}
                        />
                      </>
                    )}
                </div>
                {mode === 'event' && (
                  <div className="qc-time-editor__options">
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={form.allDay}
                        onChange={(event) =>
                          onChange(
                            toggleAllDay(
                              form,
                              event.target.checked,
                              defaultMinutes,
                            ),
                          )
                        }
                      />
                      <span>All day</span>
                    </label>
                    <select
                      className="plain-select"
                      aria-label="Repeat"
                      value={repeat?.rule ?? form.recurrence.at(0) ?? ''}
                      onChange={(event) =>
                        onChange({
                          ...form,
                          recurrence: event.target.value
                            ? [event.target.value]
                            : [],
                        })
                      }
                    >
                      {presets.map((preset) => (
                        <option key={preset.label} value={preset.rule}>
                          {preset.label}
                        </option>
                      ))}
                      {!repeat && form.recurrence[0] && (
                        <option value={form.recurrence[0]}>Custom</option>
                      )}
                    </select>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                className="qc-row__text qc-row__text--button"
                onClick={() => setEditingTime(true)}
              >
                <span>{timeText}</span>
                <small>{repeat?.rule ? repeat.label : 'Does not repeat'}</small>
              </button>
            )}
          </div>

          {mode === 'event' ? (
            <>
              <div className="qc-row">
                <UsersRound size={20} aria-hidden="true" />
                {expanded === 'guests' || form.attendees.length > 0 ? (
                  <input
                    className="qc-input"
                    aria-label="Guests"
                    placeholder="Add guests (comma separated)"
                    autoFocus={expanded === 'guests'}
                    defaultValue={form.attendees.join(', ')}
                    onBlur={(event) =>
                      onChange({
                        ...form,
                        attendees: event.target.value
                          .split(/[\s,;]+/)
                          .map((value) => value.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                ) : (
                  <button
                    type="button"
                    className="qc-row__text qc-row__text--button"
                    onClick={() => setExpanded('guests')}
                  >
                    Add guests
                  </button>
                )}
              </div>
              <div className="qc-row">
                <Video size={20} aria-hidden="true" />
                {form.googleMeet ? (
                  <span className="qc-row__text qc-meet">
                    <span>Google Meet video conferencing added</span>
                    <button
                      type="button"
                      className="icon-button icon-button--small"
                      aria-label="Remove video conferencing"
                      onClick={() => onChange({ ...form, googleMeet: false })}
                    >
                      <X size={16} />
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="tonal-button"
                    onClick={() => onChange({ ...form, googleMeet: true })}
                  >
                    Add Google Meet video conferencing
                  </button>
                )}
              </div>
              <div className="qc-row">
                <MapPin size={20} aria-hidden="true" />
                {expanded === 'location' || form.location ? (
                  <input
                    className="qc-input"
                    aria-label="Location"
                    placeholder="Add location"
                    autoFocus={expanded === 'location'}
                    value={form.location}
                    onChange={(event) =>
                      onChange({ ...form, location: event.target.value })
                    }
                  />
                ) : (
                  <button
                    type="button"
                    className="qc-row__text qc-row__text--button"
                    onClick={() => setExpanded('location')}
                  >
                    Add location
                  </button>
                )}
              </div>
              <div className="qc-row">
                <AlignLeft size={20} aria-hidden="true" />
                {expanded === 'description' || form.description ? (
                  <textarea
                    className="qc-input"
                    aria-label="Description"
                    placeholder="Add description"
                    rows={3}
                    autoFocus={expanded === 'description'}
                    value={form.description}
                    onChange={(event) =>
                      onChange({ ...form, description: event.target.value })
                    }
                  />
                ) : (
                  <button
                    type="button"
                    className="qc-row__text qc-row__text--button"
                    onClick={() => setExpanded('description')}
                  >
                    Add description
                  </button>
                )}
              </div>
              <div className="qc-row qc-row--calendar">
                <CalendarDays size={20} aria-hidden="true" />
                <div className="qc-row__stack">
                  <CalendarSelect
                    calendars={calendars}
                    value={form.calendarId}
                    accountEmail={accountEmail}
                    onChange={(calendarId) => {
                      const next = calendars.find(
                        (item) => item.id === calendarId,
                      );
                      onChange({
                        ...form,
                        calendarId,
                        reminders: form.useDefaultReminders
                          ? [...(next?.defaultReminders ?? [])]
                          : form.reminders,
                      });
                    }}
                  />
                  <small>
                    {form.availability === 'busy' ? 'Busy' : 'Free'} · Default
                    visibility
                    {form.reminders.length > 0 &&
                      ` · Notify ${reminderLabel(form.reminders[0].minutes, form.allDay)}`}
                  </small>
                </div>
              </div>
              {calendar?.readOnly && (
                <p className="form-error">
                  You can’t add events to this calendar.
                </p>
              )}
            </>
          ) : (
            <>
              <div className="qc-row">
                <AlignLeft size={20} aria-hidden="true" />
                <textarea
                  className="qc-input"
                  aria-label="Description"
                  placeholder="Add description"
                  rows={2}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                />
              </div>
              <div className="qc-row">
                <CalendarDays size={20} aria-hidden="true" />
                <select
                  className="plain-select"
                  aria-label="Task list"
                  value={taskListId}
                  onChange={(event) => setTaskListId(event.target.value)}
                >
                  {taskLists.map((list) => (
                    <option key={list.id} value={list.id}>
                      {list.title}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>
        <footer className="quick-create__footer">
          {mode === 'event' && (
            <button
              type="button"
              className="text-button"
              onClick={onMoreOptions}
            >
              More options
            </button>
          )}
          <button
            type="submit"
            className="filled-button"
            disabled={mode === 'event' && (!calendar || calendar.readOnly)}
          >
            Save
          </button>
        </footer>
      </form>
    </Popover>
  );
}

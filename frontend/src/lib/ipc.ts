/* eslint-disable @typescript-eslint/require-await -- Demo commands deliberately mirror async IPC. */
import { Events } from '@wailsio/runtime';
import * as Service from '../../bindings/github.com/Jishnu-Prasad888/calendar/calendarservice';
import type {
  Account,
  AppSnapshot,
  CalendarEvent,
  EventInput,
  IpcClient,
  KeepNote,
  KeepNoteInput,
  OAuthConfiguration,
  Preferences,
  SyncState,
  Task,
  TaskInput,
  TaskList,
} from '../domain';
import { addDays, dateKey, rangesOverlap } from './date';
import { PALETTE, EVENT_COLORS } from './colors';

export const LOCAL_BACKGROUND_PREFIX = 'local:';

/** File extension sent with an imported background image. */
export function imageExtension(file: File): string {
  const fromName = /\.([a-z0-9]+)$/i.exec(file.name)?.[1];
  return (fromName ?? file.type.replace(/^image\//, '')).toLowerCase();
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function backgroundImageUrl(value: string): string {
  return value.startsWith(LOCAL_BACKGROUND_PREFIX)
    ? `/backgrounds/${value.slice(LOCAL_BACKGROUND_PREFIX.length)}`
    : value;
}

// Bindings return generated model classes; the app works with plain types of
// the same shape.
const as = <T>(promise: PromiseLike<unknown>): Promise<T> =>
  Promise.resolve(promise) as Promise<T>;
const done = (promise: PromiseLike<unknown>): Promise<void> =>
  Promise.resolve(promise).then(() => undefined);

export function createWailsClient(): IpcClient {
  return {
    bootstrap: () => as<AppSnapshot>(Service.Bootstrap()),
    getEvents: (start, end) =>
      as<CalendarEvent[]>(Service.GetEvents(start, end)),
    searchEvents: (query) => as<CalendarEvent[]>(Service.SearchEvents(query)),
    getTaskLists: () => as<TaskList[]>(Service.GetTaskLists()),
    createTask: (input) => as<Task>(Service.CreateTask(input)),
    updateTask: (taskId, input) => as<Task>(Service.UpdateTask(taskId, input)),
    deleteTask: (taskId, listId) => done(Service.DeleteTask(taskId, listId)),
    getKeepNotes: () => as<KeepNote[]>(Service.GetKeepNotes()),
    createKeepNote: (input) =>
      as<KeepNote>(Service.CreateKeepNote(input as never)),
    updateKeepNote: (id, input) =>
      as<KeepNote>(Service.UpdateKeepNote(id, input as never)),
    deleteKeepNote: (id) => done(Service.DeleteKeepNote(id)),
    startGoogleAuth: (loginHint = '') => {
      const call = Service.StartGoogleAuth(loginHint);
      return {
        done: as<Account>(call),
        cancel: () => {
          void call.cancel();
          void Service.CancelGoogleAuth();
        },
      };
    },
    removeAccount: (id) => done(Service.RemoveAccount(id)),
    syncNow: () => as<SyncState>(Service.SyncNow()),
    createEvent: (input, sendUpdates = '') =>
      as<CalendarEvent>(Service.CreateEvent(input as never, sendUpdates)),
    updateEvent: (event, patch, scope = 'this', sendUpdates = '') =>
      as<CalendarEvent>(
        Service.UpdateEvent(
          event.accountId,
          event.calendarId,
          event.id,
          patch,
          scope,
          sendUpdates,
        ),
      ),
    moveEventToCalendar: (event, calendarId) =>
      as<CalendarEvent>(
        Service.MoveEventToCalendar(
          event.accountId,
          event.calendarId,
          event.id,
          calendarId,
        ),
      ),
    deleteEvent: (event, scope = 'this', sendUpdates = '') =>
      as<number>(
        Service.DeleteEvent(
          event.accountId,
          event.calendarId,
          event.id,
          scope,
          sendUpdates,
        ),
      ),
    undoDelete: (token) => done(Service.UndoDelete(token)),
    respondToEvent: (event, response, scope = 'this') =>
      as<CalendarEvent>(
        Service.RespondToEvent(
          event.accountId,
          event.calendarId,
          event.id,
          response,
          scope,
        ),
      ),
    updatePreferences: (input) =>
      as<Preferences>(Service.UpdatePreferences(input as never)),
    setCalendarVisibility: (id, visible) =>
      as<Preferences>(Service.SetCalendarVisibility(id, visible)),
    importBackgroundImage: async (file) =>
      as<string>(
        Service.ImportBackgroundImage(
          toBase64(await file.arrayBuffer()),
          imageExtension(file),
        ),
      ),
    backgroundImageUrl,
    updateGoogleOAuthConfiguration: (clientId, clientSecret = '') =>
      as<OAuthConfiguration>(
        Service.UpdateGoogleOAuthConfiguration(clientId, clientSecret),
      ),
    importOAuthClientFile: (contents) =>
      as<OAuthConfiguration>(Service.ImportOAuthClientFile(contents)),
    openUrl: (url) => done(Service.OpenURL(url)),
    on: (name, handler) =>
      Events.On(name, (event: { data: unknown }) => {
        handler(event.data as never);
      }),
  };
}

// ---- Demo client ------------------------------------------------------------

type DemoStore = {
  snapshot: AppSnapshot;
  events: CalendarEvent[];
  taskLists: readonly TaskList[];
  keepNotes: KeepNote[];
  backgroundImages: Map<string, Blob>;
  nextId: number;
  listeners: Map<string, Set<(data: unknown) => void>>;
};

function atTime(date: Date, hour: number, minute = 0): string {
  const value = new Date(date);
  value.setHours(hour, minute, 0, 0);
  return value.toISOString();
}

function allDayRange(date: Date, days = 1): { start: string; end: string } {
  return { start: dateKey(date), end: dateKey(addDays(date, days)) };
}

export const demoPreferences: Preferences = {
  googleClientId: 'demo.apps.googleusercontent.com',
  theme: 'system',
  surfaceColor: '#f8fafd',
  accentColor: '#0b57d0',
  weekStartsOn: 0,
  defaultView: 'week',
  autostart: false,
  selectedCalendarIds: [],
  hiddenCalendarIds: [],
  showTasks: true,
  syncIntervalMinutes: 5,
  notificationsEnabled: true,
  runInBackground: true,
  surfaceTransparency: 0,
  surfaceBlur: 8,
  backgroundImage: '',
  showWeekends: true,
  showDeclinedEvents: true,
  showWeekNumbers: false,
  dimPastEvents: true,
  timeFormat: '',
  defaultEventMinutes: 60,
  customViewDays: 4,
  keyboardShortcuts: true,
  density: 'comfortable',
};

const base = {
  accountId: 'account-primary',
  allDay: false,
  status: 'confirmed' as const,
  readOnly: false,
  attendees: [],
  reminders: [{ method: 'popup' as const, minutes: 10 }],
  isOrganizer: true,
  privacy: 'default' as const,
  availability: 'busy' as const,
};

export function createDemoStore(today = new Date()): DemoStore {
  const tomorrow = addDays(today, 1);
  return {
    snapshot: {
      accounts: [
        {
          id: 'account-primary',
          email: 'alex.morgan@example.com',
          displayName: 'Alex Morgan',
          connected: true,
          needsReauth: false,
        },
      ],
      calendars: [
        {
          id: 'primary',
          accountId: 'account-primary',
          name: 'Alex Morgan',
          color: '#039be5',
          accessRole: 'owner',
          primary: true,
          readOnly: false,
          visible: true,
          defaultReminders: [{ method: 'popup', minutes: 10 }],
        },
        {
          id: 'team',
          accountId: 'account-primary',
          name: 'Product & Design',
          color: '#8e24aa',
          accessRole: 'writer',
          primary: false,
          readOnly: false,
          visible: true,
          defaultReminders: [],
        },
        {
          id: 'holidays',
          accountId: 'account-primary',
          name: 'Holidays',
          color: '#0b8043',
          accessRole: 'reader',
          primary: false,
          readOnly: true,
          visible: true,
          defaultReminders: [],
        },
      ],
      preferences: demoPreferences,
      oauthConfiguration: {
        clientId: 'demo.apps.googleusercontent.com',
        clientSecretConfigured: true,
      },
      syncState: {
        status: 'idle',
        lastSyncedAt: new Date(today.getTime() - 8 * 60_000).toISOString(),
      },
    },
    events: [
      {
        ...base,
        id: 'event-focus',
        calendarId: 'primary',
        title: 'Focus time',
        start: atTime(today, 9),
        end: atTime(today, 10, 30),
        color: '#039be5',
        etag: 'demo-1',
      },
      {
        ...base,
        id: 'event-standup',
        calendarId: 'team',
        title: 'Standup',
        start: atTime(today, 10),
        end: atTime(today, 10, 15),
        color: '#8e24aa',
        recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'],
        googleMeet: true,
        meetLink: 'https://meet.google.com/abc-defg-hij',
        etag: 'demo-6',
      },
      {
        ...base,
        id: 'event-review',
        calendarId: 'team',
        title: 'Design review',
        description: 'Final pass on the desktop calendar experience.',
        location: 'Studio room',
        start: atTime(tomorrow, 13),
        end: atTime(tomorrow, 14),
        color: '#8e24aa',
        isOrganizer: false,
        organizer: { email: 'sam@example.com', displayName: 'Sam Rivera' },
        attendees: [
          {
            email: 'alex.morgan@example.com',
            displayName: 'Alex Morgan',
            responseStatus: 'needsAction',
            self: true,
          },
          {
            email: 'sam@example.com',
            displayName: 'Sam Rivera',
            responseStatus: 'accepted',
            organizer: true,
          },
        ],
        etag: 'demo-2',
      },
      {
        ...base,
        id: 'event-lunch',
        calendarId: 'primary',
        title: 'Lunch with Priya',
        colorId: '5',
        start: atTime(today, 12, 30),
        end: atTime(today, 13, 30),
        color: PALETTE['5'].color,
        etag: 'demo-3',
      },
      {
        ...base,
        id: 'event-conference',
        calendarId: 'primary',
        title: 'Product conference',
        ...allDayRange(addDays(today, 3), 2),
        allDay: true,
        color: '#039be5',
        etag: 'demo-4',
      },
      {
        ...base,
        id: 'event-holiday',
        calendarId: 'holidays',
        title: 'Regional holiday',
        ...allDayRange(addDays(today, 8)),
        allDay: true,
        color: '#0b8043',
        readOnly: true,
        reminders: [],
        availability: 'free',
        etag: 'demo-5',
      },
    ],
    taskLists: [
      {
        id: 'tasks-work',
        title: 'My Tasks',
        tasks: [
          {
            id: 'task-1',
            title: 'Prepare launch notes',
            notes: 'Include desktop keyboard shortcuts.',
            due: dateKey(addDays(today, 1)),
            completed: false,
            updatedAt: today.toISOString(),
          },
          {
            id: 'task-3',
            title: 'Book train tickets',
            completed: true,
            updatedAt: addDays(today, -1).toISOString(),
          },
        ],
      },
    ],
    keepNotes: [
      {
        id: 'note-welcome',
        kind: 'text',
        title: 'Welcome to Notes',
        body: 'Capture ideas here. Notes are stored locally on this device.',
        items: [],
        color: '#fff8b8',
        pinned: true,
        archived: false,
        createdAt: today.toISOString(),
        updatedAt: today.toISOString(),
      },
    ],
    backgroundImages: new Map(),
    nextId: 100,
    listeners: new Map(),
  };
}

function copyEvent(event: CalendarEvent): CalendarEvent {
  return structuredClone(event);
}

function findWritableEvent(store: DemoStore, event: CalendarEvent) {
  const found = store.events.find(
    (item) => item.id === event.id && item.calendarId === event.calendarId,
  );
  if (!found) throw new Error('Event was not found.');
  if (found.readOnly) throw new Error('This event is read-only.');
  return found;
}

export function createDemoClient(store = createDemoStore()): IpcClient {
  const emit = (name: string, data: unknown) =>
    store.listeners.get(name)?.forEach((handler) => handler(data));
  const calendarColor = (id: string) =>
    store.snapshot.calendars.find((item) => item.id === id)?.color;
  return {
    bootstrap: async () => structuredClone(store.snapshot),
    getEvents: async (rangeStart, rangeEnd) =>
      store.events
        .filter((event) =>
          rangesOverlap(
            event.allDay ? `${event.start}T00:00:00` : event.start,
            event.allDay ? `${event.end}T00:00:00` : event.end,
            rangeStart,
            rangeEnd,
          ),
        )
        .map(copyEvent),
    searchEvents: async (query) => {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      return store.events
        .filter((event) => {
          const text =
            `${event.title} ${event.description ?? ''} ${event.location ?? ''}`.toLowerCase();
          return words.every((word) => text.includes(word));
        })
        .map(copyEvent);
    },
    getTaskLists: async () => structuredClone(store.taskLists),
    createTask: async (input: TaskInput) => {
      const list = store.taskLists.find((item) => item.id === input.taskListId);
      if (!list) throw new Error('Task list was not found.');
      const task: Task = {
        id: `task-${String(store.nextId++)}`,
        title: input.title,
        notes: input.notes,
        due: input.due,
        completed: input.completed,
        updatedAt: new Date().toISOString(),
      };
      store.taskLists = store.taskLists.map((item) =>
        item.id === list.id ? { ...item, tasks: [...item.tasks, task] } : item,
      );
      return { ...task };
    },
    updateTask: async (taskId, input) => {
      const list = store.taskLists.find((item) => item.id === input.taskListId);
      const task = list?.tasks.find((item) => item.id === taskId);
      if (!list || !task) throw new Error('Task was not found.');
      const updated: Task = {
        ...task,
        title: input.title,
        notes: input.notes,
        due: input.due,
        completed: input.completed,
        updatedAt: new Date().toISOString(),
      };
      store.taskLists = store.taskLists.map((item) =>
        item.id === list.id
          ? {
              ...item,
              tasks: item.tasks.map((current) =>
                current.id === taskId ? updated : current,
              ),
            }
          : item,
      );
      return { ...updated };
    },
    deleteTask: async (taskId, taskListId) => {
      const list = store.taskLists.find((item) => item.id === taskListId);
      if (!list?.tasks.some((item) => item.id === taskId)) {
        throw new Error('Task was not found.');
      }
      store.taskLists = store.taskLists.map((item) =>
        item.id === taskListId
          ? { ...item, tasks: item.tasks.filter((task) => task.id !== taskId) }
          : item,
      );
    },
    getKeepNotes: async () => structuredClone(store.keepNotes),
    createKeepNote: async (input: KeepNoteInput) => {
      const now = new Date().toISOString();
      const note: KeepNote = {
        ...input,
        id: `note-${String(store.nextId++)}`,
        createdAt: now,
        updatedAt: now,
      };
      store.keepNotes.push(note);
      return { ...note };
    },
    updateKeepNote: async (noteId, input) => {
      const index = store.keepNotes.findIndex((note) => note.id === noteId);
      if (index < 0) throw new Error('Note was not found.');
      const note: KeepNote = {
        ...store.keepNotes[index],
        ...input,
        updatedAt: new Date().toISOString(),
      };
      store.keepNotes[index] = note;
      return { ...note };
    },
    deleteKeepNote: async (noteId) => {
      const index = store.keepNotes.findIndex((note) => note.id === noteId);
      if (index < 0) throw new Error('Note was not found.');
      store.keepNotes.splice(index, 1);
    },
    startGoogleAuth: () => {
      let cancelled = false;
      let rejectDone: (reason: Error) => void = () => undefined;
      const done = new Promise<Account>((resolve, reject) => {
        rejectDone = reject;
        emit('auth-progress', {
          stage: 'browser',
          url: 'https://accounts.google.com/o/oauth2/v2/auth?demo',
        });
        setTimeout(() => {
          if (cancelled) return;
          emit('auth-progress', { stage: 'exchanging' });
          const account: Account = {
            id: `account-${String(store.nextId++)}`,
            email: 'new.account@example.com',
            displayName: 'New account',
            connected: true,
            needsReauth: false,
          };
          const fresh = createDemoStore();
          store.snapshot = {
            ...store.snapshot,
            accounts: [...store.snapshot.accounts, account],
            calendars:
              store.snapshot.calendars.length > 0
                ? store.snapshot.calendars
                : fresh.snapshot.calendars,
          };
          if (store.events.length === 0) store.events = fresh.events;
          emit('auth-progress', { stage: 'syncing', email: account.email });
          setTimeout(() => {
            emit('auth-progress', { stage: 'done', email: account.email });
          }, 300);
          resolve({ ...account });
        }, 1200);
      });
      return {
        done,
        cancel: () => {
          cancelled = true;
          emit('auth-progress', { stage: 'cancelled' });
          rejectDone(new Error('cancelled'));
        },
      };
    },
    removeAccount: async (accountId) => {
      store.snapshot = {
        ...store.snapshot,
        accounts: store.snapshot.accounts.filter(
          (account) => account.id !== accountId,
        ),
        calendars: store.snapshot.calendars.filter(
          (calendar) => calendar.accountId !== accountId,
        ),
      };
    },
    syncNow: async () => {
      const syncState: SyncState = {
        status: 'idle',
        lastSyncedAt: new Date().toISOString(),
      };
      store.snapshot = { ...store.snapshot, syncState };
      return { ...syncState };
    },
    createEvent: async (input: EventInput) => {
      const calendar = store.snapshot.calendars.find(
        (item) => item.id === input.calendarId,
      );
      if (!calendar || calendar.readOnly) {
        throw new Error('Choose a calendar you can edit.');
      }
      const event: CalendarEvent = {
        ...base,
        ...input,
        id: `event-${String(store.nextId++)}`,
        accountId: calendar.accountId,
        color: input.colorId
          ? EVENT_COLORS[input.colorId]?.color
          : calendar.color,
        attendees: (input.attendees ?? []).map((email) => ({
          email,
          responseStatus: 'needsAction',
        })),
        reminders: input.useDefaultReminders
          ? calendar.defaultReminders
          : (input.reminders ?? []),
        meetLink: input.googleMeet
          ? `https://meet.google.com/demo-${String(store.nextId)}`
          : undefined,
        etag: `demo-${String(store.nextId)}`,
      };
      store.events.push(event);
      return copyEvent(event);
    },
    updateEvent: async (target, patch) => {
      const event = findWritableEvent(store, target);
      const { description, location, colorId, attendees, ...changes } = patch;
      Object.assign(event, changes);
      if (attendees) {
        event.attendees = attendees.map((email) => ({
          email,
          responseStatus:
            event.attendees.find((attendee) => attendee.email === email)
              ?.responseStatus ?? 'needsAction',
        }));
      }
      if (description !== undefined)
        event.description = description ?? undefined;
      if (location !== undefined) event.location = location ?? undefined;
      if (colorId !== undefined) {
        event.colorId = colorId ?? undefined;
        event.color = colorId
          ? EVENT_COLORS[colorId]?.color
          : calendarColor(event.calendarId);
      }
      if (patch.googleMeet === true && !event.meetLink) {
        event.meetLink = `https://meet.google.com/demo-${String(store.nextId++)}`;
      } else if (patch.googleMeet === false) event.meetLink = undefined;
      event.etag = `demo-${String(store.nextId++)}`;
      return copyEvent(event);
    },
    moveEventToCalendar: async (target, calendarId) => {
      const event = findWritableEvent(store, target);
      event.calendarId = calendarId;
      if (!event.colorId) event.color = calendarColor(calendarId);
      return copyEvent(event);
    },
    deleteEvent: async (target) => {
      findWritableEvent(store, target);
      const removed = store.events.filter(
        (event) =>
          event.id === target.id && event.calendarId === target.calendarId,
      );
      store.events = store.events.filter((event) => !removed.includes(event));
      const token = store.nextId++;
      deletedForUndo.set(token, removed);
      return token;
    },
    undoDelete: async (token) => {
      const removed = deletedForUndo.get(token);
      if (!removed) throw new Error('This can’t be undone.');
      store.events.push(...removed);
      deletedForUndo.delete(token);
    },
    respondToEvent: async (target, response) => {
      const event = store.events.find((item) => item.id === target.id);
      if (!event) throw new Error('Event was not found.');
      event.attendees = event.attendees.map((attendee) =>
        attendee.self ? { ...attendee, responseStatus: response } : attendee,
      );
      return copyEvent(event);
    },
    updatePreferences: async (input) => {
      store.snapshot = { ...store.snapshot, preferences: { ...input } };
      return { ...input };
    },
    setCalendarVisibility: async (calendarId, visible) => {
      const preferences = store.snapshot.preferences;
      const without = (list: readonly string[]) =>
        list.filter((id) => id !== calendarId);
      const next: Preferences = {
        ...preferences,
        hiddenCalendarIds: visible
          ? without(preferences.hiddenCalendarIds)
          : [...without(preferences.hiddenCalendarIds), calendarId],
        selectedCalendarIds: visible
          ? [...without(preferences.selectedCalendarIds), calendarId]
          : without(preferences.selectedCalendarIds),
      };
      store.snapshot = {
        ...store.snapshot,
        preferences: next,
        calendars: store.snapshot.calendars.map((calendar) =>
          calendar.id === calendarId ? { ...calendar, visible } : calendar,
        ),
      };
      return next;
    },
    importBackgroundImage: async (file) => {
      const name = `demo-${String(store.nextId++)}.${imageExtension(file)}`;
      store.backgroundImages.set(name, file);
      return LOCAL_BACKGROUND_PREFIX + name;
    },
    backgroundImageUrl: (value) => {
      const image = store.backgroundImages.get(
        value.slice(LOCAL_BACKGROUND_PREFIX.length),
      );
      return value.startsWith(LOCAL_BACKGROUND_PREFIX)
        ? image
          ? URL.createObjectURL(image)
          : ''
        : value;
    },
    updateGoogleOAuthConfiguration: async (clientId, clientSecret) => {
      const configuration: OAuthConfiguration = {
        clientId,
        clientSecretConfigured:
          Boolean(clientSecret) ||
          store.snapshot.oauthConfiguration.clientSecretConfigured,
      };
      store.snapshot = {
        ...store.snapshot,
        preferences: {
          ...store.snapshot.preferences,
          googleClientId: clientId,
        },
        oauthConfiguration: configuration,
      };
      return configuration;
    },
    importOAuthClientFile: async (contents) => {
      const parsed = JSON.parse(contents) as {
        installed?: { client_id: string; client_secret: string };
      };
      if (!parsed.installed) {
        throw new Error(
          'That file doesn’t contain a Desktop app OAuth client.',
        );
      }
      const configuration = {
        clientId: parsed.installed.client_id,
        clientSecretConfigured: true,
      };
      store.snapshot = { ...store.snapshot, oauthConfiguration: configuration };
      return configuration;
    },
    openUrl: async (url) => {
      window.open(url, '_blank', 'noopener');
    },
    on: (name, handler) => {
      const set = store.listeners.get(name) ?? new Set();
      set.add(handler as (data: unknown) => void);
      store.listeners.set(name, set);
      return () => set.delete(handler as (data: unknown) => void);
    },
  };
}

const deletedForUndo = new Map<number, CalendarEvent[]>();

type BridgeWindow = Window & {
  webkit?: { messageHandlers?: unknown };
  chrome?: { webview?: unknown };
};

/** True when running inside the desktop app's webview. */
function hasNativeBridge(): boolean {
  const w = window as BridgeWindow;
  return Boolean(w.webkit?.messageHandlers ?? w.chrome?.webview);
}

export const isDemo =
  new URLSearchParams(window.location.search).has('demo') ||
  (import.meta.env.DEV && !hasNativeBridge());

/** `?demo=first-run` starts the demo signed out, to try onboarding. */
function demoStore(): DemoStore {
  const store = createDemoStore();
  if (new URLSearchParams(window.location.search).get('demo') !== 'first-run')
    return store;
  store.snapshot = {
    ...store.snapshot,
    accounts: [],
    calendars: [],
    oauthConfiguration: { clientId: '', clientSecretConfigured: false },
  };
  store.events = [];
  return store;
}

export const ipc: IpcClient = isDemo
  ? createDemoClient(demoStore())
  : createWailsClient();

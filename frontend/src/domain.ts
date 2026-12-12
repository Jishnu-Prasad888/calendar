export type ThemeMode = 'light' | 'dark' | 'system';
export type CalendarView =
  'month' | 'week' | 'day' | 'year' | 'schedule' | 'multi-day';

export type Account = {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string;
  connected: boolean;
  needsReauth: boolean;
};

export type EventReminder = {
  method: 'popup' | 'email';
  minutes: number;
};

export type CalendarSource = {
  id: string;
  accountId: string;
  name: string;
  description?: string;
  color: string;
  backgroundColor?: string;
  accessRole: string;
  primary: boolean;
  readOnly: boolean;
  visible: boolean;
  timeZone?: string;
  defaultReminders: readonly EventReminder[];
};

export type Preferences = {
  googleClientId: string;
  theme: ThemeMode;
  surfaceColor: string;
  accentColor: string;
  weekStartsOn: 0 | 1 | 6;
  defaultView: CalendarView;
  autostart: boolean;
  selectedCalendarIds: readonly string[];
  hiddenCalendarIds: readonly string[];
  showTasks: boolean;
  syncIntervalMinutes: number;
  notificationsEnabled: boolean;
  runInBackground: boolean;
  /** Percent of surface transparency, 0 (solid) to 80. */
  surfaceTransparency: number;
  /** Background blur radius in pixels, 0 to 40. */
  surfaceBlur: number;
  /** Empty, an http(s) image URL, or `local:<name>` for an imported file. */
  backgroundImage: string;
  showWeekends: boolean;
  showDeclinedEvents: boolean;
  showWeekNumbers: boolean;
  dimPastEvents: boolean;
  /** '' follows the system locale. */
  timeFormat: '' | '12h' | '24h';
  defaultEventMinutes: number;
  customViewDays: number;
  keyboardShortcuts: boolean;
  density: 'comfortable' | 'compact';
};

export type SyncState = {
  status: 'idle' | 'syncing' | 'offline' | 'error';
  lastSyncedAt?: string;
  message?: string;
};

export type OAuthConfiguration = {
  clientId: string;
  clientSecretConfigured: boolean;
};

export type AppSnapshot = {
  accounts: readonly Account[];
  calendars: readonly CalendarSource[];
  preferences: Preferences;
  oauthConfiguration: OAuthConfiguration;
  syncState: SyncState;
};

export type AttendeeResponse =
  'needsAction' | 'accepted' | 'declined' | 'tentative';

export type EventAttendee = {
  email: string;
  displayName?: string;
  responseStatus: AttendeeResponse;
  self?: boolean;
  organizer?: boolean;
  optional?: boolean;
  resource?: boolean;
};

export type EventStatus = 'confirmed' | 'tentative' | 'cancelled';
export type EventPrivacy = 'default' | 'public' | 'private' | 'confidential';
export type EventAvailability = 'busy' | 'free';

export type CalendarEvent = {
  id: string;
  calendarId: string;
  accountId: string;
  title: string;
  description?: string;
  location?: string;
  start: string;
  end: string;
  allDay: boolean;
  timeZone?: string;
  color?: string;
  colorId?: string;
  status: EventStatus;
  readOnly: boolean;
  attendees: readonly EventAttendee[];
  reminders: readonly EventReminder[];
  useDefaultReminders?: boolean;
  recurrence?: readonly string[];
  recurringEventId?: string;
  privacy?: EventPrivacy;
  availability?: EventAvailability;
  /** True when the event has, or has requested, a Google Meet conference. */
  googleMeet?: boolean;
  /** Join URL, present once Google has created the meeting. */
  meetLink?: string;
  htmlLink?: string;
  organizer?: { email?: string; displayName?: string; self?: boolean };
  isOrganizer?: boolean;
  guestsCanModify?: boolean;
  guestsCanInviteOthers?: boolean;
  guestsCanSeeOtherGuests?: boolean;
  eventType?: string;
  etag?: string;
  pending?: boolean;
};

export type EventInput = {
  calendarId: string;
  title: string;
  description?: string;
  location?: string;
  start: string;
  end: string;
  allDay: boolean;
  timeZone?: string;
  attendees?: readonly string[];
  reminders?: readonly EventReminder[];
  useDefaultReminders?: boolean;
  recurrence?: readonly string[];
  privacy?: EventPrivacy;
  availability?: EventAvailability;
  /** Adds a Google Meet conference when true. */
  googleMeet?: boolean;
  colorId?: string;
  guestsCanModify?: boolean;
  guestsCanInviteOthers?: boolean;
  guestsCanSeeOtherGuests?: boolean;
};

/** A partial update; null clears description, location and colorId. */
export type EventPatch = Partial<
  Omit<EventInput, 'calendarId' | 'description' | 'location' | 'colorId'>
> & {
  description?: string | null;
  location?: string | null;
  colorId?: string | null;
};

/** Which events of a recurring series a change applies to. */
export type RecurringScope = 'this' | 'following' | 'all';
/** Whether Google emails guests about a change. */
export type SendUpdates = 'all' | 'none' | '';

export type Task = {
  id: string;
  title: string;
  notes?: string;
  due?: string;
  completed: boolean;
  updatedAt: string;
};

export type TaskInput = Pick<Task, 'title' | 'notes' | 'due' | 'completed'> & {
  taskListId: string;
};

export type TaskList = {
  id: string;
  title: string;
  tasks: readonly Task[];
};

export type KeepNoteKind = 'text' | 'checklist';

export type KeepNoteItem = {
  id: string;
  text: string;
  checked: boolean;
  indent: number;
};

export type KeepNote = {
  id: string;
  kind: KeepNoteKind;
  title: string;
  body: string;
  items: readonly KeepNoteItem[];
  color: string;
  pinned: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
};

export type KeepNoteInput = Pick<
  KeepNote,
  'kind' | 'title' | 'body' | 'items' | 'color' | 'pinned' | 'archived'
>;

export type PreferenceInput = Partial<Preferences>;

export type AuthProgress = {
  stage:
    | 'browser'
    | 'exchanging'
    | 'profile'
    | 'syncing'
    | 'done'
    | 'error'
    | 'cancelled';
  url?: string;
  email?: string;
  message?: string;
};

/** A running sign-in that can be cancelled. */
export type SignIn = {
  done: Promise<Account>;
  cancel: () => void;
};

export type IpcClient = {
  bootstrap: () => Promise<AppSnapshot>;
  getEvents: (rangeStart: string, rangeEnd: string) => Promise<CalendarEvent[]>;
  searchEvents: (query: string) => Promise<CalendarEvent[]>;
  getTaskLists: () => Promise<readonly TaskList[]>;
  createTask: (input: TaskInput) => Promise<Task>;
  updateTask: (taskId: string, input: TaskInput) => Promise<Task>;
  deleteTask: (taskId: string, taskListId: string) => Promise<void>;
  getKeepNotes: () => Promise<KeepNote[]>;
  createKeepNote: (input: KeepNoteInput) => Promise<KeepNote>;
  updateKeepNote: (noteId: string, input: KeepNoteInput) => Promise<KeepNote>;
  deleteKeepNote: (noteId: string) => Promise<void>;
  startGoogleAuth: (loginHint?: string) => SignIn;
  removeAccount: (accountId: string) => Promise<void>;
  syncNow: () => Promise<SyncState>;
  createEvent: (
    input: EventInput,
    sendUpdates?: SendUpdates,
  ) => Promise<CalendarEvent>;
  updateEvent: (
    event: CalendarEvent,
    patch: EventPatch,
    scope?: RecurringScope,
    sendUpdates?: SendUpdates,
  ) => Promise<CalendarEvent>;
  moveEventToCalendar: (
    event: CalendarEvent,
    calendarId: string,
  ) => Promise<CalendarEvent>;
  /** Returns a token for undoDelete; 0 when there is nothing to undo. */
  deleteEvent: (
    event: CalendarEvent,
    scope?: RecurringScope,
    sendUpdates?: SendUpdates,
  ) => Promise<number>;
  undoDelete: (token: number) => Promise<void>;
  respondToEvent: (
    event: CalendarEvent,
    response: AttendeeResponse,
    scope?: RecurringScope,
  ) => Promise<CalendarEvent>;
  updatePreferences: (input: Preferences) => Promise<Preferences>;
  setCalendarVisibility: (
    calendarId: string,
    visible: boolean,
  ) => Promise<Preferences>;
  /** Copies a picked image into app data and returns its preference value. */
  importBackgroundImage: (file: File) => Promise<string>;
  /** URL that shows a background preference value. */
  backgroundImageUrl: (value: string) => string;
  updateGoogleOAuthConfiguration: (
    clientId: string,
    clientSecret?: string,
  ) => Promise<OAuthConfiguration>;
  importOAuthClientFile: (contents: string) => Promise<OAuthConfiguration>;
  openUrl: (url: string) => Promise<void>;
  /** Subscribes to a backend event; returns an unsubscribe function. */
  on: <K extends keyof BackendEvents>(
    event: K,
    handler: (data: BackendEvents[K]) => void,
  ) => () => void;
};

/** Events the Go backend emits, with their payloads. */
export type BackendEvents = {
  'sync-state-changed': SyncState;
  'data-changed': string[];
  'app-error': string;
  'tray-action': string;
  'window-shown': string;
  'open-event': {
    accountId?: string;
    calendarId?: string;
    eventId?: string;
  } | null;
  'auth-progress': AuthProgress;
};

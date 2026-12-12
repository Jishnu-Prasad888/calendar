import {
  Activity,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { CalendarPlus, CircleAlert, RefreshCw } from 'lucide-react';
import type {
  Account,
  AppSnapshot,
  AttendeeResponse,
  CalendarEvent,
  CalendarSource,
  CalendarView,
  EventPatch,
  KeepNote,
  KeepNoteInput,
  OAuthConfiguration,
  PreferenceInput,
  RecurringScope,
  SendUpdates,
  SyncState,
  TaskInput,
  TaskList,
} from './domain';
import { EventDetails } from './components/EventDetails';
import { EventEditor } from './components/EventEditor';
import { LoadingState } from './components/LoadingState';
import {
  ConfirmDialog,
  ScopeDialog,
  SendUpdatesDialog,
} from './components/Prompts';
import { QuickCreate } from './components/QuickCreate';
import { ShortcutsDialog } from './components/ShortcutsDialog';
import { Sidebar } from './components/Sidebar';
import {
  Onboarding,
  ReauthBanner,
  SignInDialog,
} from './components/signin/SignIn';
import { useSignIn } from './components/signin/useSignIn';
import { TopBar, type AppPage } from './components/TopBar';
import { Dialog } from './components/ui/Dialog';
import { hasOpenLayer, type Anchor } from './components/ui/layers';
import { Snackbar } from './components/ui/Snackbar';
import { useToasts } from './hooks/useToasts';
import { MonthView } from './components/views/MonthView';
import { ScheduleView } from './components/views/ScheduleView';
import { selfResponse, type Draft } from './components/views/shared';
import { TimeGrid } from './components/views/TimeGrid';
import { YearView } from './components/views/YearView';
import { useAppearance, useBackgroundImage } from './hooks/useAppearance';
import { useRangeEvents } from './hooks/useRangeEvents';
import { EVENT_COLORS } from './lib/colors';
import {
  addDays,
  dateKey,
  eventBounds,
  parseDateKey,
  shiftDate,
  startOfDay,
  startOfWeek,
  toLocalIso,
} from './lib/date';
import { errorMessage } from './lib/error';
import {
  formFromDraft,
  formFromEvent,
  formToInput,
  formToPatch,
  isRecurring,
  localZone,
  type EventForm,
} from './lib/eventForm';
import { setTimeFormat, viewTitle } from './lib/format';
import { isIcsFile, parseIcs } from './lib/ics';
import { ipc } from './lib/ipc';
import { preloadable } from './lib/preloadable';

const [KeepPage, preloadKeepPage] = preloadable(() =>
  import('./components/KeepPage').then((module) => module.KeepPage),
);
const [SettingsPage, preloadSettingsPage] = preloadable(() =>
  import('./components/SettingsPage').then((module) => module.SettingsPage),
);
const [TasksPage, preloadTasksPage] = preloadable(() =>
  import('./components/TasksPage').then((module) => module.TasksPage),
);

type Overlay =
  | { kind: 'create'; form: EventForm; anchor: Anchor }
  | { kind: 'details'; event: CalendarEvent; anchor: Anchor }
  | { kind: 'editor'; event?: CalendarEvent; initial: EventForm };

/** Keeps a visited page's state while hidden. */
function PageActivity({
  active,
  label,
  children,
}: {
  active: boolean;
  label: string;
  children: ReactNode;
}) {
  return (
    <Activity mode={active ? 'visible' : 'hidden'}>
      <Suspense fallback={<LoadingState label={label} />}>{children}</Suspense>
    </Activity>
  );
}

function nextHalfHour(base: Date): Date {
  const start = new Date(base);
  const now = new Date();
  if (dateKey(base) === dateKey(now)) {
    start.setHours(now.getHours(), now.getMinutes() < 30 ? 30 : 60, 0, 0);
  } else {
    start.setHours(9, 0, 0, 0);
  }
  return start;
}

function centerAnchor(): Anchor {
  return {
    top: window.innerHeight / 2 - 160,
    left: window.innerWidth / 2 - 220,
    width: 0,
    height: 0,
  };
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement ||
  (target instanceof HTMLElement && target.isContentEditable);

export function App() {
  const [snapshot, setSnapshot] = useState<AppSnapshot>();
  const [fatalError, setFatalError] = useState<string>();
  const [onboarding, setOnboarding] = useState(false);
  const [page, setPage] = useState<AppPage>('calendar');
  const [visited, setVisited] = useState<ReadonlySet<AppPage>>(
    () => new Set(['calendar']),
  );
  if (!visited.has(page)) setVisited(new Set(visited).add(page));
  const [view, setView] = useState<CalendarView>('week');
  const [date, setDate] = useState(() => startOfDay(new Date()));
  const [scrollRequest, setScrollRequest] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(
    () => window.innerWidth > 1000,
  );
  const [overlay, setOverlay] = useState<Overlay>();
  const [prompt, setPrompt] = useState<ReactNode>();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [goToOpen, setGoToOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<CalendarEvent[]>();
  const [taskLists, setTaskLists] = useState<readonly TaskList[]>([]);
  const [tasksLoading, setTasksLoading] = useState(true);
  const [tasksError, setTasksError] = useState<string>();
  const [keepNotes, setKeepNotes] = useState<KeepNote[]>([]);
  const [keepLoading, setKeepLoading] = useState(true);
  const [keepError, setKeepError] = useState<string>();
  const [fileDrag, setFileDrag] = useState(false);
  const [reconnecting, setReconnecting] = useState<string>();
  const [version, setVersion] = useState('');
  const [pendingOpen, setPendingOpen] = useState<string>();
  const { toast, show: showToast, hide: hideToast } = useToasts();
  const undoRef = useRef<(() => void) | undefined>(undefined);

  const preferences = snapshot?.preferences;
  setTimeFormat(preferences?.timeFormat ?? '');
  useAppearance(preferences);
  useBackgroundImage(preferences?.backgroundImage, ipc.backgroundImageUrl);

  const customDays = preferences?.customViewDays ?? 4;
  const weekStartsOn = preferences?.weekStartsOn ?? 0;
  const ready = snapshot !== undefined && !onboarding;
  const toastError = useCallback(
    (message: string) => showToast(message, { duration: 8000 }),
    [showToast],
  );
  const { events, setEvents, loading, refresh, range } = useRangeEvents(
    ready && page !== 'search',
    view,
    date,
    weekStartsOn,
    customDays,
    toastError,
  );

  // ---- Bootstrap and backend events ---------------------------------------

  const reload = useCallback(async () => {
    const value = await ipc.bootstrap();
    setSnapshot(value);
    return value;
  }, []);

  useEffect(() => {
    let active = true;
    ipc
      .bootstrap()
      .then((value) => {
        if (!active) return;
        setSnapshot(value);
        setView(value.preferences.defaultView);
        setOnboarding(value.accounts.length === 0);
        const idle = () =>
          void Promise.all([
            preloadTasksPage(),
            preloadKeepPage(),
            preloadSettingsPage(),
          ]);
        if ('requestIdleCallback' in window)
          requestIdleCallback(idle, { timeout: 2500 });
        else setTimeout(idle, 400);
      })
      .catch((reason: unknown) => {
        if (active)
          setFatalError(errorMessage(reason, 'Could not open Calendar.'));
      });
    void import('../bindings/github.com/Jishnu-Prasad888/calendar/calendarservice')
      .then((service) => service.AppVersion())
      .then(setVersion)
      .catch(() => setVersion('dev'));
    return () => {
      active = false;
    };
  }, []);

  const loadTasks = useCallback(() => {
    ipc
      .getTaskLists()
      .then((lists) => {
        setTaskLists(lists);
        setTasksError(undefined);
      })
      .catch((reason: unknown) =>
        setTasksError(errorMessage(reason, 'Could not load tasks.')),
      )
      .finally(() => setTasksLoading(false));
  }, []);
  useEffect(() => {
    if (ready && snapshot.accounts.length > 0) loadTasks();
    // Once per sign-in state.
  }, [ready, snapshot?.accounts.length, loadTasks]);

  const onSyncState = useEffectEvent((syncState: SyncState) => {
    setSnapshot((current) => (current ? { ...current, syncState } : current));
  });
  const onDataChanged = useEffectEvent((kinds: string[]) => {
    if (kinds.includes('accounts') || kinds.includes('calendars'))
      void reload();
    if (kinds.includes('events')) {
      refresh();
      if (searchQuery)
        void ipc.searchEvents(searchQuery).then(setSearchResults);
    }
    if (kinds.includes('tasks')) loadTasks();
  });
  const onAppError = useEffectEvent((message: string) => toastError(message));
  const onTray = useEffectEvent((action: string) => {
    if (action === 'new-event') openEditorForNew(nextHalfHour(new Date()));
  });
  const onWindowShown = useEffectEvent(() => {
    // Don't move the calendar under an open editor or card.
    if (overlay) return;
    setDate(startOfDay(new Date()));
    setScrollRequest((value) => value + 1);
  });
  const onOpenEvent = useEffectEvent((data: { eventId?: string } | null) => {
    if (!data?.eventId) return;
    setPage('calendar');
    setDate(startOfDay(new Date()));
    setPendingOpen(data.eventId);
  });
  useEffect(() => {
    const offs = [
      ipc.on('sync-state-changed', (value) => onSyncState(value)),
      ipc.on('data-changed', (value) => onDataChanged(value)),
      ipc.on('app-error', (value) => onAppError(value)),
      ipc.on('tray-action', (value) => onTray(value)),
      ipc.on('window-shown', () => onWindowShown()),
      ipc.on('open-event', (value) => onOpenEvent(value)),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  // Notes load the first time the Notes page is shown.
  const keepVisited = visited.has('keep');
  useEffect(() => {
    if (!keepVisited) return;
    ipc
      .getKeepNotes()
      .then((notes) => {
        setKeepNotes(notes);
        setKeepError(undefined);
      })
      .catch((reason: unknown) =>
        setKeepError(errorMessage(reason, 'Could not load notes.')),
      )
      .finally(() => setKeepLoading(false));
  }, [keepVisited]);

  // A reminder click opens its event once today's events have loaded.
  if (pendingOpen && !loading) {
    const event = events.find((item) => item.id === pendingOpen);
    if (event) {
      setPendingOpen(undefined);
      setOverlay({ kind: 'details', event, anchor: centerAnchor() });
    }
  }

  // ---- Derived data -------------------------------------------------------

  const calendars = useMemo(() => snapshot?.calendars ?? [], [snapshot]);
  const calendarById = useMemo(
    () => new Map(calendars.map((calendar) => [calendar.id, calendar])),
    [calendars],
  );
  const calendarColor = useCallback(
    (id: string) => calendarById.get(id)?.color ?? '#039be5',
    [calendarById],
  );
  const writable = calendars.filter((calendar) => !calendar.readOnly);
  const defaultCalendar =
    writable.find((calendar) => calendar.primary) ?? writable.at(0);
  const accountEmail = useCallback(
    (id: string) =>
      snapshot?.accounts.find((account) => account.id === id)?.email,
    [snapshot],
  );
  const selfEmail = (event?: CalendarEvent) =>
    event
      ? accountEmail(event.accountId)
      : defaultCalendar
        ? accountEmail(defaultCalendar.accountId)
        : snapshot?.accounts.at(0)?.email;

  const visibleEvents = useMemo(() => {
    const showDeclined = preferences?.showDeclinedEvents ?? true;
    return events.filter((event) => {
      const calendar = calendarById.get(event.calendarId);
      if (calendar && !calendar.visible) return false;
      if (!showDeclined && selfResponse(event) === 'declined') return false;
      return event.status !== 'cancelled';
    });
  }, [events, calendarById, preferences?.showDeclinedEvents]);

  const busyDays = useMemo(() => {
    const set = new Set<string>();
    for (const event of visibleEvents)
      set.add(event.allDay ? event.start : dateKey(new Date(event.start)));
    return set;
  }, [visibleEvents]);

  const knownPeople = useMemo(() => {
    const set = new Set<string>();
    for (const event of events)
      for (const attendee of event.attendees)
        if (!attendee.resource) set.add(attendee.email);
    return [...set].sort();
  }, [events]);

  const days = useMemo(() => {
    if (view === 'day') return [date];
    if (view === 'multi-day')
      return Array.from({ length: customDays }, (_, index) =>
        addDays(date, index),
      );
    const start = startOfWeek(date, weekStartsOn);
    const week = Array.from({ length: 7 }, (_, index) => addDays(start, index));
    return preferences?.showWeekends === false
      ? week.filter((day) => day.getDay() !== 0 && day.getDay() !== 6)
      : week;
  }, [view, date, customDays, weekStartsOn, preferences?.showWeekends]);

  // ---- Small helpers --------------------------------------------------------

  const ask = <T,>(
    render: (resolve: (value: T | undefined) => void) => ReactNode,
  ) =>
    new Promise<T | undefined>((resolve) => {
      const done = (value: T | undefined) => {
        setPrompt(undefined);
        resolve(value);
      };
      setPrompt(render(done));
    });
  const askScope = (title: string, scopes: RecurringScope[]) =>
    ask<RecurringScope>((done) => (
      <ScopeDialog
        title={title}
        scopes={scopes}
        onDone={done}
        onCancel={() => done(undefined)}
      />
    ));
  const askSend = (kind: 'invite' | 'update' | 'cancel') =>
    ask<SendUpdates>((done) => (
      <SendUpdatesDialog
        kind={kind}
        onDone={done}
        onCancel={() => done(undefined)}
      />
    ));

  /** Guests besides you, which is when Google asks about emailing them. */
  const hasOtherGuests = (
    event: CalendarEvent | undefined,
    attendees?: readonly string[],
  ) => {
    const me = selfEmail(event);
    const list =
      attendees ??
      event?.attendees
        .filter((attendee) => !attendee.resource)
        .map((attendee) => attendee.email) ??
      [];
    return list.some((email) => email !== me);
  };

  const replaceEvent = (updated: CalendarEvent, previousId = updated.id) =>
    setEvents((list) =>
      list.map((item) => (item.id === previousId ? updated : item)),
    );

  const withUndo = (message: string, undo?: () => void) => {
    undoRef.current = undo;
    showToast(message, undo ? { action: { label: 'Undo', run: undo } } : {});
  };

  const updatePreferences = (input: PreferenceInput) => {
    if (!snapshot) return;
    const previous = snapshot.preferences;
    const next = { ...previous, ...input };
    setSnapshot({ ...snapshot, preferences: next });
    ipc
      .updatePreferences(next)
      .then((saved) => {
        setSnapshot((current) =>
          current ? { ...current, preferences: saved } : current,
        );
        if ('showDeclinedEvents' in input || 'hiddenCalendarIds' in input)
          void reload();
      })
      .catch((reason: unknown) => {
        setSnapshot((current) =>
          current ? { ...current, preferences: previous } : current,
        );
        toastError(errorMessage(reason, 'Could not save settings.'));
      });
  };

  // ---- Navigation -----------------------------------------------------------

  const changeView = (next: CalendarView) => {
    setPage('calendar');
    setSearchOpen(false);
    setView(next);
    setOverlay(undefined);
    if (preferences && preferences.defaultView !== next)
      updatePreferences({ defaultView: next });
  };
  const navigate = (direction: -1 | 1) => {
    setOverlay(undefined);
    setDate((current) => shiftDate(current, view, direction, customDays));
  };
  const goToday = () => {
    setPage('calendar');
    setOverlay(undefined);
    setDate(startOfDay(new Date()));
    setScrollRequest((value) => value + 1);
  };
  const showDay = (day: Date) => {
    setPage('calendar');
    setDate(startOfDay(day));
    setView('day');
  };

  // ---- Creating -------------------------------------------------------------

  const openCreate = (draft: Draft, anchor: Anchor) => {
    if (!defaultCalendar) {
      toastError(
        snapshot?.accounts.length
          ? 'None of your calendars can be edited.'
          : 'Connect a Google account to add events.',
      );
      return;
    }
    setOverlay({
      kind: 'create',
      form: formFromDraft(draft, defaultCalendar),
      anchor,
    });
  };
  function openEditorForNew(start: Date) {
    if (!defaultCalendar) {
      toastError('Connect a Google account to add events.');
      return;
    }
    const minutes = preferences?.defaultEventMinutes ?? 60;
    setPage('calendar');
    setOverlay({
      kind: 'editor',
      initial: formFromDraft(
        {
          start: toLocalIso(start),
          end: toLocalIso(new Date(start.getTime() + minutes * 60_000)),
          allDay: false,
        },
        defaultCalendar,
      ),
    });
  }

  const createFromForm = async (form: EventForm): Promise<boolean> => {
    const input = formToInput(form);
    let sendUpdates: SendUpdates = '';
    if (hasOtherGuests(undefined, input.attendees)) {
      const answer = await askSend('invite');
      if (answer === undefined) return false;
      sendUpdates = answer;
    }
    try {
      const created = await ipc.createEvent(input, sendUpdates);
      setEvents((list) => [...list, created]);
      setOverlay(undefined);
      withUndo('Event saved', () => {
        setEvents((list) => list.filter((item) => item.id !== created.id));
        void ipc.deleteEvent(created).catch(() => refresh());
      });
      // Jump to an event created outside the visible range.
      const { start } = eventBounds(created);
      if (start < range.start || start >= range.end) setDate(startOfDay(start));
      return true;
    } catch (reason) {
      toastError(errorMessage(reason, 'Could not save the event.'));
      return false;
    }
  };

  const createTask = async (
    title: string,
    due: Date,
    notes: string,
    taskListId: string,
  ) => {
    try {
      const task = await ipc.createTask({
        taskListId,
        title: title.trim() || 'Untitled task',
        notes: notes || undefined,
        due: dateKey(due),
        completed: false,
      });
      setTaskLists((lists) =>
        lists.map((list) =>
          list.id === taskListId
            ? { ...list, tasks: [...list.tasks, task] }
            : list,
        ),
      );
      setOverlay(undefined);
      showToast('Task created');
    } catch (reason) {
      toastError(errorMessage(reason, 'Could not create the task.'));
    }
  };

  // ---- Changing -------------------------------------------------------------

  /** Applies a patch with the recurring scope and guest email questions. */
  const updateEvent = async (
    event: CalendarEvent,
    patch: EventPatch,
    options: { optimistic?: Partial<CalendarEvent>; scopeTitle?: string } = {},
  ) => {
    let scope: RecurringScope = 'this';
    if (isRecurring(event)) {
      const forceAll = patch.recurrence !== undefined;
      const answer =
        forceAll && event.recurrence
          ? 'all'
          : await askScope(
              options.scopeTitle ?? 'Edit recurring event',
              forceAll ? ['all'] : ['this', 'all'],
            );
      if (!answer) return false;
      scope = answer;
    }
    let sendUpdates: SendUpdates = '';
    const guestFieldsOnly = Object.keys(patch).every((key) =>
      ['colorId', 'reminders', 'useDefaultReminders'].includes(key),
    );
    if (
      !guestFieldsOnly &&
      event.isOrganizer !== false &&
      hasOtherGuests(event, patch.attendees)
    ) {
      const answer = await askSend('update');
      if (answer === undefined) return false;
      sendUpdates = answer;
    }
    const original = event;
    if (options.optimistic)
      replaceEvent({ ...event, ...options.optimistic, pending: true });
    try {
      const updated = await ipc.updateEvent(event, patch, scope, sendUpdates);
      if (scope === 'all') refresh();
      else replaceEvent(updated, event.id);
      return true;
    } catch (reason) {
      replaceEvent(original);
      toastError(errorMessage(reason, 'Could not save your changes.'));
      return false;
    }
  };

  const moveEvent = (
    event: CalendarEvent,
    start: Date,
    end: Date,
    allDay: boolean,
  ) => {
    const patch: EventPatch = allDay
      ? { start: dateKey(start), end: dateKey(end), allDay: true }
      : {
          start: toLocalIso(start),
          end: toLocalIso(end),
          allDay: false,
          timeZone: event.timeZone ?? localZone(),
        };
    void updateEvent(event, patch, {
      optimistic: { start: patch.start, end: patch.end, allDay },
    });
  };

  const saveEditor = async (
    event: CalendarEvent | undefined,
    initial: EventForm,
    form: EventForm,
  ) => {
    if (!event) {
      await createFromForm(form);
      return;
    }
    const patch = formToPatch(initial, form);
    if (Object.keys(patch).length === 0) {
      setOverlay(undefined);
      return;
    }
    const color = form.colorId
      ? EVENT_COLORS[form.colorId]?.color
      : calendarColor(event.calendarId);
    const ok = await updateEvent(event, patch, {
      optimistic: {
        title: form.title,
        location: form.location,
        description: form.description,
        color,
        colorId: form.colorId,
      },
    });
    if (ok) {
      setOverlay(undefined);
      showToast('Event saved');
    }
  };

  const deleteEvent = async (event: CalendarEvent) => {
    let scope: RecurringScope = 'this';
    if (isRecurring(event)) {
      const answer = await askScope('Delete recurring event', [
        'this',
        'following',
        'all',
      ]);
      if (!answer) return;
      scope = answer;
    }
    let sendUpdates: SendUpdates = '';
    if (event.isOrganizer !== false && hasOtherGuests(event)) {
      const answer = await askSend('cancel');
      if (answer === undefined) return;
      sendUpdates = answer;
    }
    setOverlay(undefined);
    const series = event.recurringEventId ?? event.id;
    const start = eventBounds(event).start;
    const removed = (item: CalendarEvent) =>
      item.id === event.id ||
      (scope === 'all' &&
        (item.recurringEventId === series || item.id === series)) ||
      (scope === 'following' &&
        item.recurringEventId === series &&
        eventBounds(item).start >= start);
    const before = events;
    setEvents((list) => list.filter((item) => !removed(item)));
    try {
      const token = await ipc.deleteEvent(event, scope, sendUpdates);
      withUndo(
        scope === 'this' ? 'Event deleted' : 'Events deleted',
        token
          ? () => {
              setEvents(() => before);
              ipc
                .undoDelete(token)
                .then(refresh)
                .catch((reason: unknown) => {
                  refresh();
                  toastError(
                    errorMessage(reason, 'It’s too late to undo that.'),
                  );
                });
            }
          : undefined,
      );
    } catch (reason) {
      setEvents(() => before);
      toastError(errorMessage(reason, 'Could not delete the event.'));
    }
  };

  const respond = async (event: CalendarEvent, response: AttendeeResponse) => {
    let scope: RecurringScope = 'this';
    if (isRecurring(event)) {
      const answer = await askScope('RSVP to recurring event', ['this', 'all']);
      if (!answer) return;
      scope = answer;
    }
    const optimistic: CalendarEvent = {
      ...event,
      attendees: event.attendees.map((attendee) =>
        attendee.self ? { ...attendee, responseStatus: response } : attendee,
      ),
    };
    replaceEvent(optimistic);
    setOverlay((current) =>
      current?.kind === 'details' && current.event.id === event.id
        ? { ...current, event: optimistic }
        : current,
    );
    try {
      const updated = await ipc.respondToEvent(event, response, scope);
      if (scope === 'all') refresh();
      else replaceEvent(updated);
    } catch (reason) {
      replaceEvent(event);
      toastError(errorMessage(reason, 'Could not send your response.'));
    }
  };

  const setColor = async (event: CalendarEvent, colorId: string | null) => {
    const color = colorId
      ? EVENT_COLORS[colorId]?.color
      : calendarColor(event.calendarId);
    setOverlay(undefined);
    await updateEvent(
      event,
      { colorId },
      { optimistic: { colorId: colorId ?? undefined, color } },
    );
  };

  const closeEditor = (
    initial: EventForm,
    form: EventForm,
    event?: CalendarEvent,
  ) => {
    const changed = event
      ? Object.keys(formToPatch(initial, form)).length > 0
      : form.title.trim() !== '' || form.description.trim() !== '';
    if (!changed) {
      setOverlay(undefined);
      return;
    }
    void ask<boolean>((done) => (
      <ConfirmDialog
        message="Discard unsaved changes?"
        confirm="Discard"
        cancel="Keep editing"
        onConfirm={() => done(true)}
        onCancel={() => done(undefined)}
      />
    )).then((discard) => {
      if (discard) setOverlay(undefined);
    });
  };

  // ---- Accounts and sync ----------------------------------------------------

  const signIn = useSignIn(() => {
    void reload().then(() => refresh());
  });
  const startSignIn = (account?: Account) => {
    setReconnecting(account?.email);
    signIn.start(account?.email);
  };
  const removeAccount = (account: Account) => {
    ipc
      .removeAccount(account.id)
      .then(reload)
      .then((value) => {
        refresh();
        if (value.accounts.length === 0) setOnboarding(true);
        showToast(`Removed ${account.email}`);
      })
      .catch((reason: unknown) =>
        toastError(errorMessage(reason, 'Could not remove the account.')),
      );
  };
  const syncNow = () => {
    setSnapshot((current) =>
      current
        ? { ...current, syncState: { ...current.syncState, status: 'syncing' } }
        : current,
    );
    ipc
      .syncNow()
      .then((syncState) => {
        setSnapshot((current) =>
          current ? { ...current, syncState } : current,
        );
        if (syncState.status === 'error' && syncState.message)
          toastError(syncState.message);
        refresh();
      })
      .catch((reason: unknown) => {
        setSnapshot((current) =>
          current
            ? {
                ...current,
                syncState: { ...current.syncState, status: 'error' },
              }
            : current,
        );
        toastError(errorMessage(reason, 'Sync failed.'));
      });
  };
  const toggleCalendar = (calendar: CalendarSource) => {
    const visible = !calendar.visible;
    setSnapshot((current) =>
      current
        ? {
            ...current,
            calendars: current.calendars.map((item) =>
              item.id === calendar.id ? { ...item, visible } : item,
            ),
          }
        : current,
    );
    ipc
      .setCalendarVisibility(calendar.id, visible)
      .then((saved) =>
        setSnapshot((current) =>
          current ? { ...current, preferences: saved } : current,
        ),
      )
      .catch((reason: unknown) => {
        setSnapshot((current) =>
          current
            ? {
                ...current,
                calendars: current.calendars.map((item) =>
                  item.id === calendar.id
                    ? { ...item, visible: !visible }
                    : item,
                ),
              }
            : current,
        );
        toastError(errorMessage(reason, 'Could not change the calendar.'));
      });
  };
  const showOnly = (calendar: CalendarSource) => {
    for (const item of calendars) {
      if ((item.id === calendar.id) !== item.visible) toggleCalendar(item);
    }
  };
  const onConfigured = (oauthConfiguration: OAuthConfiguration) =>
    setSnapshot((current) =>
      current
        ? {
            ...current,
            oauthConfiguration,
            preferences: {
              ...current.preferences,
              googleClientId: oauthConfiguration.clientId,
            },
          }
        : current,
    );

  // ---- Search ---------------------------------------------------------------

  const runSearch = (query: string) => {
    setSearchQuery(query);
    if (!query) {
      setPage('calendar');
      setSearchResults(undefined);
      return;
    }
    setPage('search');
    setSearchResults(undefined);
    ipc
      .searchEvents(query)
      .then(setSearchResults)
      .catch((reason: unknown) =>
        toastError(errorMessage(reason, 'Search failed.')),
      );
  };

  // ---- Keyboard shortcuts ---------------------------------------------------

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!ready || event.defaultPrevented) return;
    // Ctrl+Z works anywhere outside text fields; other shortcuts need no modifier.
    if (
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      event.key.toLowerCase() === 'z' &&
      !isTyping(event.target)
    ) {
      if (undoRef.current) {
        event.preventDefault();
        const undo = undoRef.current;
        undoRef.current = undefined;
        undo();
        hideToast();
      }
      return;
    }
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      isTyping(event.target)
    )
      return;
    if (preferences?.keyboardShortcuts === false) return;
    if (prompt || shortcutsOpen || goToOpen) return;
    const editing = overlay?.kind === 'editor';
    if (editing) return;
    const selected = overlay?.kind === 'details' ? overlay.event : undefined;
    // While a popover is open only its own keys and Escape apply.
    if (hasOpenLayer() && !selected) return;
    const key = event.key;
    const run = (action: () => void) => {
      event.preventDefault();
      action();
    };
    switch (key) {
      case 'c':
        return run(() => openEditorForNew(nextHalfHour(date)));
      case 't':
        return run(goToday);
      case 'd':
      case '1':
        return run(() => changeView('day'));
      case 'w':
      case '2':
        return run(() => changeView('week'));
      case 'm':
      case '3':
        return run(() => changeView('month'));
      case 'x':
      case '4':
        return run(() => changeView('multi-day'));
      case 'y':
        return run(() => changeView('year'));
      case 'a':
        return run(() => changeView('schedule'));
      case 'j':
      case 'n':
        return page === 'calendar' ? run(() => navigate(1)) : undefined;
      case 'k':
      case 'p':
        return page === 'calendar' ? run(() => navigate(-1)) : undefined;
      case 'g':
        return run(() => setGoToOpen(true));
      case '/':
        return run(() => setSearchOpen(true));
      case '?':
        return run(() => setShortcutsOpen(true));
      case 'r':
        return run(syncNow);
      case 's':
        return run(() =>
          setPage(page === 'settings' ? 'calendar' : 'settings'),
        );
      case 'z':
        if (undoRef.current) {
          const undo = undoRef.current;
          undoRef.current = undefined;
          return run(() => {
            undo();
            hideToast();
          });
        }
        return;
      case 'e':
        if (selected && !selected.readOnly)
          return run(() =>
            setOverlay({
              kind: 'editor',
              event: selected,
              initial: formFromEvent(selected),
            }),
          );
        return;
      case 'Delete':
      case 'Backspace':
        if (
          selected &&
          (!selected.readOnly || selfResponse(selected) !== undefined)
        )
          return run(() => void deleteEvent(selected));
        return;
      case 'Escape':
        if (page !== 'calendar')
          return run(() => {
            setPage('calendar');
            setSearchOpen(false);
          });
        return;
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  // ---- .ics drop import -----------------------------------------------------

  const importIcs = useEffectEvent(async (files: readonly File[]) => {
    const calendar = defaultCalendar;
    if (!calendar) {
      toastError(
        'Connect a Google account with an editable calendar to import events.',
      );
      return;
    }
    const icsFiles = files.filter(isIcsFile);
    if (icsFiles.length === 0) {
      toastError('Drop an .ics calendar file to import its events.');
      return;
    }
    try {
      const parsed = (
        await Promise.all(
          icsFiles.map(async (file) => parseIcs(await file.text())),
        )
      ).flat();
      if (parsed.length === 0) {
        toastError('No events were found in that file.');
        return;
      }
      const created: CalendarEvent[] = [];
      let failed = 0;
      for (const item of parsed) {
        try {
          created.push(
            await ipc.createEvent({ ...item, calendarId: calendar.id }),
          );
        } catch {
          failed += 1;
        }
      }
      refresh();
      const first = created.at(0);
      if (first) {
        setPage('calendar');
        setDate(
          startOfDay(
            first.allDay ? parseDateKey(first.start) : new Date(first.start),
          ),
        );
      }
      const added = `${String(created.length)} event${created.length === 1 ? '' : 's'}`;
      showToast(
        failed > 0
          ? `Added ${added} to ${calendar.name}; ${String(failed)} couldn’t be imported`
          : `Added ${added} to ${calendar.name}`,
      );
    } catch (reason) {
      toastError(errorMessage(reason, 'Could not read the calendar file.'));
    }
  });
  useEffect(() => {
    if (!ready) return;
    const carriesFiles = (event: DragEvent) =>
      event.dataTransfer?.types.includes('Files') === true;
    let depth = 0;
    const enter = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth += 1;
      setFileDrag(true);
    };
    const over = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const leave = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setFileDrag(false);
    };
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setFileDrag(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length > 0) void importIcs(files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [ready]);

  // ---- Rendering ------------------------------------------------------------

  if (fatalError) {
    return (
      <main className="boot-state">
        <CircleAlert size={36} />
        <h1>Calendar couldn’t start</h1>
        <p>{fatalError}</p>
        <button
          type="button"
          className="filled-button"
          onClick={() => window.location.reload()}
        >
          <RefreshCw size={16} /> Try again
        </button>
      </main>
    );
  }
  if (!snapshot || !preferences) {
    return (
      <main className="boot-state">
        <span className="brand__mark brand__mark--large" aria-hidden="true">
          <span>{new Date().getDate()}</span>
        </span>
        <div className="loading-bar" />
      </main>
    );
  }
  if (onboarding) {
    return (
      <>
        <Onboarding
          configuration={snapshot.oauthConfiguration}
          onConfigured={onConfigured}
          onSignedIn={() => void reload()}
          onFinish={() => {
            void reload().then(() => {
              setOnboarding(false);
              refresh();
            });
          }}
        />
        <Snackbar toast={toast} onHide={hideToast} />
      </>
    );
  }

  const draft =
    overlay?.kind === 'create' ? formToInput(overlay.form) : undefined;
  const draftColor =
    overlay?.kind === 'create'
      ? overlay.form.colorId
        ? (EVENT_COLORS[overlay.form.colorId]?.color ??
          calendarColor(overlay.form.calendarId))
        : calendarColor(overlay.form.calendarId)
      : '#039be5';
  const draftTitle =
    overlay?.kind === 'create' ? overlay.form.title.trim() || '(No title)' : '';
  const selectedEventId =
    overlay?.kind === 'details' ? overlay.event.id : undefined;
  const hourHeight = preferences.density === 'compact' ? 40 : 48;
  const viewHandlers = {
    onCreate: openCreate,
    onOpen: (event: CalendarEvent, anchor: Anchor) =>
      setOverlay({ kind: 'details', event, anchor }),
    onMove: moveEvent,
    onDayClick: showDay,
  };
  const title =
    page === 'calendar'
      ? viewTitle(date, view, days[0] ?? date, days.length)
      : page === 'tasks'
        ? 'Tasks'
        : page === 'keep'
          ? 'Notes'
          : page === 'settings'
            ? 'Settings'
            : 'Search';

  return (
    <div
      className="app-shell"
      data-sidebar={sidebarOpen ? 'open' : 'closed'}
      data-page={page}
    >
      <TopBar
        page={page}
        title={title}
        view={view}
        customDays={customDays}
        showWeekends={preferences.showWeekends}
        showDeclined={preferences.showDeclinedEvents}
        accounts={snapshot.accounts}
        syncState={snapshot.syncState}
        searchQuery={searchQuery}
        searchOpen={searchOpen}
        onSearchOpen={(open) => {
          setSearchOpen(open);
          if (!open && page === 'search') setPage('calendar');
        }}
        onSearch={runSearch}
        onMenu={() => setSidebarOpen((open) => !open)}
        onToday={goToday}
        onNavigate={navigate}
        onViewChange={changeView}
        onToggleWeekends={() =>
          updatePreferences({ showWeekends: !preferences.showWeekends })
        }
        onToggleDeclined={() =>
          updatePreferences({
            showDeclinedEvents: !preferences.showDeclinedEvents,
          })
        }
        onPage={(next) => {
          setOverlay(undefined);
          setPage(next);
        }}
        onSync={syncNow}
        onAddAccount={() => startSignIn()}
        onReconnect={startSignIn}
        onRemoveAccount={(account) =>
          void ask<boolean>((done) => (
            <ConfirmDialog
              title={`Sign out of ${account.email}?`}
              message="Its calendars disappear from this app and access is revoked. Nothing is deleted from Google."
              confirm="Sign out"
              danger
              onConfirm={() => done(true)}
              onCancel={() => done(undefined)}
            />
          )).then((yes) => yes && removeAccount(account))
        }
        onShortcuts={() => setShortcutsOpen(true)}
      />
      <ReauthBanner accounts={snapshot.accounts} onReconnect={startSignIn} />
      <Sidebar
        open={sidebarOpen}
        page={page}
        date={date}
        rangeStart={range.start}
        rangeEnd={range.end}
        weekStartsOn={weekStartsOn}
        calendars={calendars}
        busyDays={busyDays}
        onDate={(day) => {
          setPage('calendar');
          setOverlay(undefined);
          setDate(startOfDay(day));
        }}
        onCreateEvent={() =>
          openCreate(
            {
              start: toLocalIso(nextHalfHour(date)),
              end: toLocalIso(
                new Date(
                  nextHalfHour(date).getTime() +
                    preferences.defaultEventMinutes * 60_000,
                ),
              ),
              allDay: false,
            },
            centerAnchor(),
          )
        }
        onCreateTask={() => {
          setPage('tasks');
        }}
        onToggleCalendar={toggleCalendar}
        onOnly={showOnly}
        onPage={(next) => {
          setOverlay(undefined);
          setPage(next);
        }}
      />
      <main className="main-surface">
        {loading && (
          <div
            className="loading-bar loading-bar--top"
            aria-label="Loading events"
          />
        )}
        <div className="view-slot" hidden={page !== 'calendar'}>
          {(view === 'day' || view === 'week' || view === 'multi-day') && (
            <TimeGrid
              days={days}
              events={visibleEvents}
              draft={draft}
              draftColor={draftColor}
              draftTitle={draftTitle}
              hourHeight={hourHeight}
              scrollRequest={scrollRequest}
              dimPast={preferences.dimPastEvents}
              showWeekNumbers={preferences.showWeekNumbers}
              defaultMinutes={preferences.defaultEventMinutes}
              calendarColor={calendarColor}
              selectedEventId={selectedEventId}
              {...viewHandlers}
            />
          )}
          {view === 'month' && (
            <MonthView
              date={date}
              weekStartsOn={weekStartsOn}
              events={visibleEvents}
              draft={draft}
              draftColor={draftColor}
              draftTitle={draftTitle}
              dimPast={preferences.dimPastEvents}
              showWeekNumbers={preferences.showWeekNumbers}
              showWeekends={preferences.showWeekends}
              calendarColor={calendarColor}
              selectedEventId={selectedEventId}
              {...viewHandlers}
            />
          )}
          {view === 'schedule' && (
            <ScheduleView
              date={date}
              days={60}
              events={visibleEvents}
              dimPast={preferences.dimPastEvents}
              calendarColor={calendarColor}
              selectedEventId={selectedEventId}
              onOpen={viewHandlers.onOpen}
              onDayClick={showDay}
            />
          )}
          {view === 'year' && (
            <YearView
              date={date}
              weekStartsOn={weekStartsOn}
              events={visibleEvents}
              dimPast={preferences.dimPastEvents}
              calendarColor={calendarColor}
              onOpen={viewHandlers.onOpen}
              onDayClick={showDay}
            />
          )}
        </div>
        {page === 'search' && (
          <div className="view-slot">
            {searchResults === undefined ? (
              <LoadingState label="Searching…" />
            ) : (
              <ScheduleView
                date={new Date(0)}
                days={0}
                variant="search"
                events={searchResults}
                dimPast={preferences.dimPastEvents}
                calendarColor={calendarColor}
                selectedEventId={selectedEventId}
                emptyText={`No results for “${searchQuery}”`}
                onOpen={viewHandlers.onOpen}
                onDayClick={showDay}
              />
            )}
          </div>
        )}
        {visited.has('tasks') && (
          <PageActivity active={page === 'tasks'} label="Loading tasks…">
            <TasksPage
              taskLists={taskLists}
              loading={tasksLoading}
              error={tasksError}
              onCreate={async (input: TaskInput) => {
                const created = await ipc.createTask(input);
                setTaskLists((lists) =>
                  lists.map((list) =>
                    list.id === input.taskListId
                      ? { ...list, tasks: [...list.tasks, created] }
                      : list,
                  ),
                );
              }}
              onUpdate={async (taskId, input) => {
                const updated = await ipc.updateTask(taskId, input);
                setTaskLists((lists) =>
                  lists.map((list) =>
                    list.id === input.taskListId
                      ? {
                          ...list,
                          tasks: list.tasks.map((task) =>
                            task.id === taskId ? updated : task,
                          ),
                        }
                      : list,
                  ),
                );
              }}
              onDelete={async (taskId, taskListId) => {
                await ipc.deleteTask(taskId, taskListId);
                setTaskLists((lists) =>
                  lists.map((list) =>
                    list.id === taskListId
                      ? {
                          ...list,
                          tasks: list.tasks.filter(
                            (task) => task.id !== taskId,
                          ),
                        }
                      : list,
                  ),
                );
              }}
            />
          </PageActivity>
        )}
        {visited.has('keep') && (
          <PageActivity active={page === 'keep'} label="Loading notes…">
            <KeepPage
              notes={keepNotes}
              loading={keepLoading}
              error={keepError}
              query=""
              onCreate={async (input: KeepNoteInput) => {
                const created = await ipc.createKeepNote(input);
                setKeepNotes((notes) => [created, ...notes]);
              }}
              onUpdate={async (noteId, input) => {
                const updated = await ipc.updateKeepNote(noteId, input);
                setKeepNotes((notes) => [
                  updated,
                  ...notes.filter((note) => note.id !== noteId),
                ]);
              }}
              onDelete={async (noteId) => {
                await ipc.deleteKeepNote(noteId);
                setKeepNotes((notes) =>
                  notes.filter((note) => note.id !== noteId),
                );
              }}
            />
          </PageActivity>
        )}
        {visited.has('settings') && (
          <PageActivity active={page === 'settings'} label="Loading settings…">
            <SettingsPage
              preferences={preferences}
              accounts={snapshot.accounts}
              syncState={snapshot.syncState}
              oauthConfiguration={snapshot.oauthConfiguration}
              version={version}
              onUpdate={updatePreferences}
              onImportBackground={(file) => {
                ipc
                  .importBackgroundImage(file)
                  .then((backgroundImage) =>
                    updatePreferences({ backgroundImage }),
                  )
                  .catch((reason: unknown) =>
                    toastError(
                      errorMessage(reason, 'Could not use that image.'),
                    ),
                  );
              }}
              onConfigured={onConfigured}
              onAddAccount={() => startSignIn()}
              onReconnect={startSignIn}
              onRemove={removeAccount}
              onSync={syncNow}
            />
          </PageActivity>
        )}
        {overlay?.kind === 'editor' && (
          <EventEditor
            key={overlay.event?.id ?? 'new'}
            event={overlay.event}
            initial={overlay.initial}
            calendars={calendars}
            weekStartsOn={weekStartsOn}
            defaultMinutes={preferences.defaultEventMinutes}
            knownPeople={knownPeople}
            selfEmail={selfEmail(overlay.event)}
            accountEmail={accountEmail}
            busy={false}
            onSave={(form) =>
              void saveEditor(overlay.event, overlay.initial, form)
            }
            onClose={(form) =>
              closeEditor(overlay.initial, form, overlay.event)
            }
          />
        )}
      </main>

      {overlay?.kind === 'create' && (
        <QuickCreate
          anchor={overlay.anchor}
          form={overlay.form}
          calendars={writable}
          taskLists={taskLists}
          weekStartsOn={weekStartsOn}
          defaultMinutes={preferences.defaultEventMinutes}
          accountEmail={accountEmail}
          onChange={(form) => setOverlay({ ...overlay, form })}
          onSave={() => void createFromForm(overlay.form)}
          onSaveTask={(title, due, notes, listId) =>
            void createTask(title, due, notes, listId)
          }
          onMoreOptions={() =>
            setOverlay({ kind: 'editor', initial: overlay.form })
          }
          onClose={() => setOverlay(undefined)}
        />
      )}
      {overlay?.kind === 'details' && (
        <EventDetails
          key={overlay.event.id}
          event={overlay.event}
          anchor={overlay.anchor}
          calendar={calendarById.get(overlay.event.calendarId)}
          onClose={() => setOverlay(undefined)}
          onEdit={() =>
            setOverlay({
              kind: 'editor',
              event: overlay.event,
              initial: formFromEvent(overlay.event),
            })
          }
          onDelete={() => void deleteEvent(overlay.event)}
          onDuplicate={() => {
            const form = formFromEvent(overlay.event);
            const calendar = calendarById.get(form.calendarId);
            setOverlay({
              kind: 'editor',
              initial: {
                ...form,
                calendarId:
                  calendar && !calendar.readOnly
                    ? form.calendarId
                    : (defaultCalendar?.id ?? ''),
                recurrence: [],
              },
            });
          }}
          onRespond={(response) => void respond(overlay.event, response)}
          onColor={(colorId) => void setColor(overlay.event, colorId)}
          onOpenUrl={(url) =>
            void ipc
              .openUrl(url)
              .catch((reason: unknown) =>
                toastError(errorMessage(reason, 'Could not open the link.')),
              )
          }
          onCopy={(text, what) =>
            void navigator.clipboard
              .writeText(text)
              .then(() => showToast(`${what} copied`))
          }
        />
      )}

      {signIn.progress.stage !== 'idle' && (
        <SignInDialog
          progress={signIn.progress}
          reconnecting={reconnecting}
          onCancel={signIn.cancel}
          onRetry={() => signIn.start(reconnecting)}
          onContinue={signIn.reset}
        />
      )}
      {shortcutsOpen && (
        <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />
      )}
      {goToOpen && (
        <GoToDate
          initial={date}
          onClose={() => setGoToOpen(false)}
          onGo={(day) => {
            setGoToOpen(false);
            setPage('calendar');
            setDate(startOfDay(day));
          }}
        />
      )}
      {prompt}
      {fileDrag && (
        <div className="file-drop-overlay" aria-hidden="true">
          <div>
            <CalendarPlus size={36} />
            <strong>Drop to add events</strong>
            <span>
              .ics files are added to {defaultCalendar?.name ?? 'your calendar'}
            </span>
          </div>
        </div>
      )}
      <Snackbar toast={toast} onHide={hideToast} />
    </div>
  );
}

function GoToDate({
  initial,
  onGo,
  onClose,
}: {
  initial: Date;
  onGo: (date: Date) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(dateKey(initial));
  return (
    <Dialog
      label="Go to date"
      title="Go to date"
      className="prompt-dialog"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="text-button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="text-button text-button--strong"
            onClick={() => value && onGo(parseDateKey(value))}
          >
            Go
          </button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (value) onGo(parseDateKey(value));
        }}
      >
        <input
          className="filled-input"
          type="date"
          aria-label="Date"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </form>
    </Dialog>
  );
}

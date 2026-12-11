import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDemoClient,
  createDemoStore,
  createWailsClient,
  demoPreferences,
} from './ipc';

const { service, eventsOn } = vi.hoisted(() => ({
  service: {
    GetEvents: vi.fn(),
    UpdateEvent: vi.fn(),
    DeleteEvent: vi.fn(),
    UpdatePreferences: vi.fn(),
    StartGoogleAuth: vi.fn(),
    CancelGoogleAuth: vi.fn(),
  },
  eventsOn: vi.fn(),
}));

vi.mock(
  '../../bindings/github.com/Jishnu-Prasad888/calendar/calendarservice',
  () => service,
);
vi.mock('@wailsio/runtime', () => ({ Events: { On: eventsOn } }));

beforeEach(() => {
  for (const mock of Object.values(service)) mock.mockReset();
  eventsOn.mockReset();
});

const today = new Date('2026-07-20T12:00:00Z');

describe('demo IPC client', () => {
  it('creates, updates and deletes events, with undo', async () => {
    const client = createDemoClient(createDemoStore(today));
    const created = await client.createEvent({
      calendarId: 'primary',
      title: 'Release review',
      start: '2026-07-22T10:00:00Z',
      end: '2026-07-22T11:00:00Z',
      allDay: false,
      attendees: ['alex.morgan@example.com'],
    });
    expect(created.title).toBe('Release review');

    const updated = await client.updateEvent(created, {
      title: 'Release readiness review',
    });
    expect(updated.title).toBe('Release readiness review');

    const range = ['2026-07-22T00:00:00Z', '2026-07-23T00:00:00Z'] as const;
    const token = await client.deleteEvent(updated);
    expect(await client.getEvents(...range)).not.toContainEqual(
      expect.objectContaining({ id: created.id }),
    );
    await client.undoDelete(token);
    expect(await client.getEvents(...range)).toContainEqual(
      expect.objectContaining({ id: created.id }),
    );
  });

  it('protects read-only events and updates preferences', async () => {
    const store = createDemoStore(today);
    const client = createDemoClient(store);
    const holiday = store.events.find((event) => event.readOnly);
    expect(holiday).toBeDefined();
    if (holiday)
      await expect(
        client.updateEvent(holiday, { title: 'Changed' }),
      ).rejects.toThrow('read-only');

    const preferences = await client.updatePreferences({
      ...demoPreferences,
      theme: 'dark',
      weekStartsOn: 1,
    });
    expect(preferences).toMatchObject({ theme: 'dark', weekStartsOn: 1 });
  });

  it('reports sign-in progress through to the first sync', async () => {
    const store = createDemoStore(today);
    const client = createDemoClient(store);
    const stages: string[] = [];
    const off = client.on('auth-progress', (progress) =>
      stages.push(progress.stage),
    );
    const account = await client.startGoogleAuth().done;
    await vi.waitFor(() => expect(stages).toContain('done'));
    off();
    expect(stages.slice(0, 2)).toEqual(['browser', 'exchanging']);
    expect(stages.at(-1)).toBe('done');
    expect((await client.bootstrap()).accounts).toContainEqual(
      expect.objectContaining({ id: account.id }),
    );
  });

  it('creates, updates, and deletes tasks in memory', async () => {
    const client = createDemoClient(createDemoStore(today));
    const created = await client.createTask({
      taskListId: 'tasks-work',
      title: 'Prepare agenda',
      notes: 'Send before lunch',
      due: '2026-07-21',
      completed: false,
    });
    expect(created).toMatchObject({
      title: 'Prepare agenda',
      completed: false,
    });

    const updated = await client.updateTask(created.id, {
      taskListId: 'tasks-work',
      title: 'Prepare final agenda',
      completed: true,
    });
    expect(updated).toMatchObject({
      title: 'Prepare final agenda',
      completed: true,
    });

    await client.deleteTask(created.id, 'tasks-work');
    expect(
      (await client.getTaskLists())
        .find((list) => list.id === 'tasks-work')
        ?.tasks.some((task) => task.id === created.id),
    ).toBe(false);
  });

  it('creates, updates, and deletes local notes', async () => {
    const client = createDemoClient(createDemoStore(today));
    const input = {
      kind: 'text' as const,
      title: 'Idea',
      body: 'Build it',
      items: [],
      color: '#fff8b8',
      pinned: false,
      archived: false,
    };
    const created = await client.createKeepNote(input);
    expect(created.title).toBe('Idea');

    const updated = await client.updateKeepNote(created.id, {
      ...input,
      pinned: true,
    });
    expect(updated.pinned).toBe(true);

    await client.deleteKeepNote(created.id);
    expect(await client.getKeepNotes()).not.toContainEqual(
      expect.objectContaining({ id: created.id }),
    );
  });
});

describe('Wails IPC client', () => {
  it('passes event identity, scope and update mode to the backend', async () => {
    const client = createWailsClient();
    const store = createDemoStore(today);
    const event = store.events[0];
    service.UpdateEvent.mockResolvedValue({ ...event, title: 'New' });
    service.DeleteEvent.mockResolvedValue(7);

    await client.updateEvent(event, { title: 'New' }, 'following', 'all');
    expect(service.UpdateEvent).toHaveBeenCalledWith(
      event.accountId,
      event.calendarId,
      event.id,
      { title: 'New' },
      'following',
      'all',
    );
    expect(await client.deleteEvent(event)).toBe(7);
    expect(service.DeleteEvent).toHaveBeenCalledWith(
      event.accountId,
      event.calendarId,
      event.id,
      'this',
      '',
    );
  });

  it('unwraps event payloads for subscribers', () => {
    const client = createWailsClient();
    const handler = vi.fn();
    client.on('data-changed', handler);
    const callback = eventsOn.mock.calls[0][1] as (event: {
      data: unknown;
    }) => void;
    callback({ data: ['events'] });
    expect(handler).toHaveBeenCalledWith(['events']);
  });

  it('cancels a sign-in both in the call and in the backend', () => {
    const cancel = vi.fn();
    service.StartGoogleAuth.mockReturnValue(
      Object.assign(new Promise(() => undefined), { cancel }),
    );
    service.CancelGoogleAuth.mockResolvedValue(undefined);
    const signIn = createWailsClient().startGoogleAuth('me@example.com');
    expect(service.StartGoogleAuth).toHaveBeenCalledWith('me@example.com');
    signIn.cancel();
    expect(cancel).toHaveBeenCalled();
    expect(service.CancelGoogleAuth).toHaveBeenCalled();
  });
});

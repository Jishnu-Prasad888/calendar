import { useState } from 'react';
import {
  CalendarCheck2,
  ChevronDown,
  MoreVertical,
  NotebookPen,
  Plus,
} from 'lucide-react';
import type { CalendarSource } from '../domain';
import { startOfMonth } from '../lib/date';
import { MonthPicker } from './fields';
import { Menu, type MenuItem } from './ui/Menu';
import { anchorOf, type Anchor } from './ui/layers';
import type { AppPage } from './TopBar';

type SidebarProps = {
  open: boolean;
  page: AppPage;
  date: Date;
  rangeStart: Date;
  rangeEnd: Date;
  weekStartsOn: number;
  calendars: readonly CalendarSource[];
  busyDays: ReadonlySet<string>;
  onDate: (date: Date) => void;
  onCreateEvent: () => void;
  onCreateTask: () => void;
  onToggleCalendar: (calendar: CalendarSource) => void;
  onOnly: (calendar: CalendarSource) => void;
  onPage: (page: AppPage) => void;
};

function CalendarGroup({
  title,
  calendars,
  onToggle,
  onOnly,
}: {
  title: string;
  calendars: readonly CalendarSource[];
  onToggle: (calendar: CalendarSource) => void;
  onOnly: (calendar: CalendarSource) => void;
}) {
  const [open, setOpen] = useState(true);
  const [menu, setMenu] = useState<{
    anchor: Anchor;
    calendar: CalendarSource;
  }>();
  if (calendars.length === 0) return null;
  return (
    <section className="calendar-group">
      <button
        type="button"
        className="calendar-group__header"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>{title}</span>
        <ChevronDown size={20} data-open={open} />
      </button>
      {open && (
        <ul>
          {calendars.map((calendar) => (
            <li key={calendar.id} className="calendar-item">
              <label title={calendar.description ?? calendar.name}>
                <input
                  type="checkbox"
                  checked={calendar.visible}
                  style={{ '--check': calendar.color } as React.CSSProperties}
                  onChange={() => onToggle(calendar)}
                />
                <span>{calendar.name}</span>
              </label>
              <button
                type="button"
                className="icon-button icon-button--small calendar-item__menu"
                aria-label={`Options for ${calendar.name}`}
                onClick={(event) =>
                  setMenu({ anchor: anchorOf(event.currentTarget), calendar })
                }
              >
                <MoreVertical size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {menu && (
        <Menu
          anchor={menu.anchor}
          label={`Options for ${menu.calendar.name}`}
          onClose={() => setMenu(undefined)}
          items={
            [
              {
                label: 'Display this only',
                onSelect: () => onOnly(menu.calendar),
              },
              {
                label: menu.calendar.visible ? 'Hide' : 'Show',
                onSelect: () => onToggle(menu.calendar),
              },
            ] satisfies MenuItem[]
          }
        />
      )}
    </section>
  );
}

export function Sidebar({
  open,
  page,
  date,
  rangeStart,
  rangeEnd,
  weekStartsOn,
  calendars,
  busyDays,
  onDate,
  onCreateEvent,
  onCreateTask,
  onToggleCalendar,
  onOnly,
  onPage,
}: SidebarProps) {
  const [month, setMonth] = useState(startOfMonth(date));
  const [shownFor, setShownFor] = useState(date);
  const [createMenu, setCreateMenu] = useState<Anchor>();
  // Follow navigation in the main view, but keep manual month browsing.
  if (shownFor.getTime() !== date.getTime()) {
    setShownFor(date);
    setMonth(startOfMonth(date));
  }
  const mine = calendars.filter(
    (calendar) => calendar.primary || calendar.accessRole === 'owner',
  );
  const other = calendars.filter(
    (calendar) => !(calendar.primary || calendar.accessRole === 'owner'),
  );

  return (
    <aside
      className="sidebar"
      data-open={open}
      aria-label="Sidebar"
      inert={!open}
    >
      <button
        type="button"
        className="create-button"
        aria-haspopup="menu"
        onClick={(event) => setCreateMenu(anchorOf(event.currentTarget))}
      >
        <Plus size={26} strokeWidth={2.2} className="create-button__plus" />
        <span>Create</span>
        <ChevronDown size={18} />
      </button>
      {createMenu && (
        <Menu
          anchor={createMenu}
          label="Create"
          onClose={() => setCreateMenu(undefined)}
          items={[
            { label: 'Event', hint: 'C', onSelect: onCreateEvent },
            { label: 'Task', onSelect: onCreateTask },
          ]}
        />
      )}
      <MonthPicker
        compact
        value={date}
        month={month}
        weekStartsOn={weekStartsOn}
        rangeStart={page === 'calendar' ? rangeStart : undefined}
        rangeEnd={page === 'calendar' ? rangeEnd : undefined}
        marked={busyDays}
        onMonthChange={setMonth}
        onSelect={onDate}
      />
      <div className="sidebar__calendars">
        <CalendarGroup
          title="My calendars"
          calendars={mine}
          onToggle={onToggleCalendar}
          onOnly={onOnly}
        />
        <CalendarGroup
          title="Other calendars"
          calendars={other}
          onToggle={onToggleCalendar}
          onOnly={onOnly}
        />
      </div>
      <nav className="sidebar__apps" aria-label="Apps">
        <button
          type="button"
          aria-pressed={page === 'tasks'}
          onClick={() => onPage(page === 'tasks' ? 'calendar' : 'tasks')}
        >
          <CalendarCheck2 size={20} /> Tasks
        </button>
        <button
          type="button"
          aria-pressed={page === 'keep'}
          onClick={() => onPage(page === 'keep' ? 'calendar' : 'keep')}
        >
          <NotebookPen size={20} /> Notes
        </button>
      </nav>
    </aside>
  );
}

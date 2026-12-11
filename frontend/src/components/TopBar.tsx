import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  CloudOff,
  LogOut,
  Menu as MenuIcon,
  RefreshCw,
  Search,
  Settings,
  UserPlus,
  X,
} from 'lucide-react';
import type { Account, CalendarView, SyncState } from '../domain';
import { viewLabel } from '../lib/format';
import { relativeSync } from '../lib/format';
import { Menu, type MenuItem } from './ui/Menu';
import { anchorOf, type Anchor } from './ui/layers';

export type AppPage = 'calendar' | 'tasks' | 'keep' | 'settings' | 'search';

const viewKeys: Record<CalendarView, string> = {
  day: 'D',
  week: 'W',
  month: 'M',
  year: 'Y',
  schedule: 'A',
  'multi-day': 'X',
};

type TopBarProps = {
  page: AppPage;
  title: string;
  view: CalendarView;
  customDays: number;
  showWeekends: boolean;
  showDeclined: boolean;
  accounts: readonly Account[];
  syncState: SyncState;
  searchQuery: string;
  searchOpen: boolean;
  onSearchOpen: (open: boolean) => void;
  onSearch: (query: string) => void;
  onMenu: () => void;
  onToday: () => void;
  onNavigate: (direction: -1 | 1) => void;
  onViewChange: (view: CalendarView) => void;
  onToggleWeekends: () => void;
  onToggleDeclined: () => void;
  onPage: (page: AppPage) => void;
  onSync: () => void;
  onAddAccount: () => void;
  onReconnect: (account: Account) => void;
  onRemoveAccount: (account: Account) => void;
  onShortcuts: () => void;
};

function Avatar({ account, size = 32 }: { account?: Account; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (account?.avatarUrl && !failed) {
    return (
      <img
        className="avatar avatar--image"
        src={account.avatarUrl}
        alt=""
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    );
  }
  const letter = ((account ? account.displayName || account.email : '') || '?')
    .slice(0, 1)
    .toUpperCase();
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, fontSize: size * 0.45 }}
      aria-hidden="true"
    >
      {letter}
    </span>
  );
}

export { Avatar };

export function TopBar({
  page,
  title,
  view,
  customDays,
  showWeekends,
  showDeclined,
  accounts,
  syncState,
  searchQuery,
  searchOpen,
  onSearchOpen,
  onSearch,
  onMenu,
  onToday,
  onNavigate,
  onViewChange,
  onToggleWeekends,
  onToggleDeclined,
  onPage,
  onSync,
  onAddAccount,
  onReconnect,
  onRemoveAccount,
  onShortcuts,
}: TopBarProps) {
  const [viewMenu, setViewMenu] = useState<Anchor>();
  const [accountMenu, setAccountMenu] = useState<Anchor>();
  const [draft, setDraft] = useState(searchQuery);
  // Follow the query when it changes from outside (search closed, cleared).
  const [syncedQuery, setSyncedQuery] = useState(searchQuery);
  if (syncedQuery !== searchQuery) {
    setSyncedQuery(searchQuery);
    setDraft(searchQuery);
  }
  const input = useRef<HTMLInputElement>(null);
  const account = accounts.at(0);
  const needsReauth = accounts.some((item) => item.needsReauth);

  useEffect(() => {
    if (searchOpen) input.current?.focus();
  }, [searchOpen]);

  const calendarControls = page === 'calendar';
  const viewItems: MenuItem[] = [
    ...(['day', 'week', 'month', 'year', 'schedule', 'multi-day'] as const).map(
      (value) => ({
        label: viewLabel(value, customDays),
        hint: viewKeys[value],
        onSelect: () => onViewChange(value),
      }),
    ),
    'divider',
    {
      label: 'Show weekends',
      checked: showWeekends,
      onSelect: onToggleWeekends,
    },
    {
      label: 'Show declined events',
      checked: showDeclined,
      onSelect: onToggleDeclined,
    },
  ];

  if (page === 'search' || searchOpen) {
    return (
      <header className="topbar topbar--search">
        <button
          type="button"
          className="icon-button"
          aria-label="Back"
          title="Back"
          onClick={() => {
            onSearchOpen(false);
            onSearch('');
          }}
        >
          <ArrowLeft size={22} />
        </button>
        <form
          className="search-field"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            onSearch(draft.trim());
          }}
        >
          <Search size={20} aria-hidden="true" />
          <input
            ref={input}
            aria-label="Search"
            placeholder="Search"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                onSearchOpen(false);
                onSearch('');
              }
            }}
          />
          {draft && (
            <button
              type="button"
              className="icon-button icon-button--small"
              aria-label="Clear search"
              onClick={() => setDraft('')}
            >
              <X size={18} />
            </button>
          )}
        </form>
      </header>
    );
  }

  return (
    <header className="topbar">
      <div className="topbar__start">
        <button
          type="button"
          className="icon-button"
          aria-label="Main menu"
          title="Main menu"
          onClick={onMenu}
        >
          <MenuIcon size={22} />
        </button>
        <span className="brand">
          <span className="brand__mark" aria-hidden="true">
            <span>{new Date().getDate()}</span>
          </span>
          <span className="brand__name">Calendar</span>
        </span>
      </div>
      <div className="topbar__nav">
        {calendarControls ? (
          <>
            <button
              type="button"
              className="outlined-button"
              title={new Date().toLocaleDateString(undefined, {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
              })}
              onClick={onToday}
            >
              Today
            </button>
            <span className="topbar__arrows">
              <button
                type="button"
                className="icon-button"
                aria-label={`Previous ${viewLabel(view, customDays).toLowerCase()}`}
                title="Previous"
                onClick={() => onNavigate(-1)}
              >
                <ChevronLeft size={22} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={`Next ${viewLabel(view, customDays).toLowerCase()}`}
                title="Next"
                onClick={() => onNavigate(1)}
              >
                <ChevronRight size={22} />
              </button>
            </span>
          </>
        ) : (
          <button
            type="button"
            className="icon-button"
            aria-label="Back to calendar"
            title="Back to calendar"
            onClick={() => onPage('calendar')}
          >
            <ArrowLeft size={22} />
          </button>
        )}
        <h1 className="topbar__title">{title}</h1>
      </div>
      <div className="topbar__tools">
        <button
          type="button"
          className="icon-button"
          aria-label="Search"
          title="Search"
          onClick={() => onSearchOpen(true)}
        >
          <Search size={21} />
        </button>
        <button
          type="button"
          className="icon-button sync-button"
          data-state={syncState.status}
          aria-label={syncState.status === 'syncing' ? 'Syncing' : 'Sync now'}
          title={
            syncState.status === 'offline'
              ? 'Offline — changes will sync later'
              : (syncState.message ?? relativeSync(syncState.lastSyncedAt))
          }
          onClick={onSync}
        >
          {syncState.status === 'offline' ? (
            <CloudOff size={20} />
          ) : (
            <RefreshCw size={20} />
          )}
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts"
          onClick={onShortcuts}
        >
          <CircleHelp size={21} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Settings"
          title="Settings"
          aria-pressed={page === 'settings'}
          onClick={() => onPage(page === 'settings' ? 'calendar' : 'settings')}
        >
          <Settings size={21} />
        </button>
        {calendarControls && (
          <button
            type="button"
            className="outlined-button view-button"
            aria-haspopup="menu"
            aria-expanded={viewMenu !== undefined}
            onClick={(event) => setViewMenu(anchorOf(event.currentTarget))}
          >
            {viewLabel(view, customDays)}
            <ChevronDown size={18} />
          </button>
        )}
        <button
          type="button"
          className="account-button"
          aria-label={account ? `Google account: ${account.email}` : 'Sign in'}
          title={
            account ? `${account.displayName}\n${account.email}` : 'Sign in'
          }
          data-alert={needsReauth}
          onClick={(event) => setAccountMenu(anchorOf(event.currentTarget))}
        >
          <Avatar account={account} />
        </button>
      </div>
      {viewMenu && (
        <Menu
          anchor={viewMenu}
          label="View"
          items={viewItems}
          onClose={() => setViewMenu(undefined)}
        />
      )}
      {accountMenu && (
        <Menu
          anchor={accountMenu}
          label="Accounts"
          className="account-menu"
          onClose={() => setAccountMenu(undefined)}
          header={
            account ? (
              <div className="account-menu__header">
                <Avatar account={account} size={64} />
                <strong>
                  Hi, {account.displayName.split(' ')[0] || account.email}!
                </strong>
                <span>{account.email}</span>
                <small className="muted">
                  {relativeSync(syncState.lastSyncedAt)}
                </small>
              </div>
            ) : (
              <div className="account-menu__header">
                <strong>Not signed in</strong>
              </div>
            )
          }
          items={[
            ...accounts.flatMap((item): MenuItem[] =>
              item.needsReauth
                ? [
                    {
                      label: `Reconnect ${item.email}`,
                      icon: <RefreshCw size={18} />,
                      onSelect: () => onReconnect(item),
                    },
                  ]
                : [],
            ),
            ...accounts.slice(1).map((item): MenuItem => ({
              label: item.email,
              icon: <Avatar account={item} size={24} />,
              onSelect: () => onPage('settings'),
            })),
            {
              label: 'Add another account',
              icon: <UserPlus size={18} />,
              onSelect: onAddAccount,
            },
            'divider',
            {
              label: 'Sync now',
              icon: <RefreshCw size={18} />,
              onSelect: onSync,
            },
            {
              label: 'Manage accounts',
              icon: <Settings size={18} />,
              onSelect: () => onPage('settings'),
            },
            ...(account
              ? [
                  {
                    label: `Sign out of ${account.email}`,
                    icon: <LogOut size={18} />,
                    onSelect: () => onRemoveAccount(account),
                  } satisfies MenuItem,
                ]
              : []),
          ]}
        />
      )}
    </header>
  );
}

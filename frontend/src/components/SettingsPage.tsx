import { useRef, useState, type ReactNode, isValidElement } from 'react';
import {
  FolderOpen,
  ImageIcon,
  Laptop,
  Moon,
  RefreshCw,
  Sun,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  Account,
  OAuthConfiguration,
  PreferenceInput,
  Preferences,
  SyncState,
  ThemeMode,
} from '../domain';
import {
  MAX_SURFACE_BLUR,
  MAX_SURFACE_TRANSPARENCY,
  applySurfaceEffects,
} from '../hooks/useAppearance';
import { relativeSync } from '../lib/format';
import { LOCAL_BACKGROUND_PREFIX } from '../lib/ipc';
import { ClientSetup, SetupSteps } from './signin/SignIn';
import { Avatar } from './TopBar';
import { ConfirmDialog } from './Prompts';

const BACKGROUND_IMAGE_TYPES =
  'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp';

type BackgroundImageSettingProps = {
  value: string;
  onChange: (value: string) => void;
  onImport: (file: File) => void;
};

function isImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

/** Sets the app background from a web address or a file on this device. */
function BackgroundImageSetting({
  value,
  onChange,
  onImport,
}: BackgroundImageSettingProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const isLocal = value.startsWith(LOCAL_BACKGROUND_PREFIX);
  const [draft, setDraft] = useState<string>();
  const url = draft ?? (isLocal ? '' : value);
  const trimmed = url.trim();
  const urlValid = isImageUrl(trimmed);

  const applyUrl = () => {
    if (!urlValid) return;
    setDraft(undefined);
    if (trimmed !== value) onChange(trimmed);
  };

  return (
    <div className="settings-row settings-row--stack">
      <span className="settings-row__label">
        <strong>Background image</strong>
        <small>
          Shown behind the app. Raise Transparency to see more of it.
        </small>
      </span>
      <div className="background-image-controls">
        <span
          className="background-image-preview"
          data-empty={!value}
          aria-label={
            value
              ? isLocal
                ? 'Background image from a file'
                : 'Background image from a URL'
              : 'No background image'
          }
          role="img"
        >
          {!value && <ImageIcon size={18} />}
        </span>
        <form
          className="background-image-url"
          onSubmit={(event) => {
            event.preventDefault();
            applyUrl();
          }}
        >
          <input
            aria-label="Background image URL"
            type="url"
            placeholder={
              isLocal ? 'Using an image file' : 'https://example.com/image.jpg'
            }
            value={url}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button
            type="submit"
            className="outlined-button"
            disabled={!urlValid || trimmed === value}
          >
            Use URL
          </button>
        </form>
        <button
          type="button"
          className="outlined-button"
          onClick={() => fileInput.current?.click()}
        >
          <FolderOpen size={15} /> Choose file
        </button>
        <input
          ref={fileInput}
          className="sr-only"
          type="file"
          accept={BACKGROUND_IMAGE_TYPES}
          tabIndex={-1}
          aria-label="Background image file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) onImport(file);
          }}
        />
        {value && (
          <button
            type="button"
            className="outlined-button"
            onClick={() => {
              setDraft(undefined);
              onChange('');
            }}
          >
            <X size={15} /> Remove
          </button>
        )}
      </div>
    </div>
  );
}

type SliderSettingProps = {
  label: string;
  description: string;
  value: number;
  max: number;
  unit: string;
  onPreview: (value: number) => void;
  onCommit: (value: number) => void;
};

/** Previews while dragging and saves once the slider is released. */
function SliderSetting({
  label,
  description,
  value,
  max,
  unit,
  onPreview,
  onCommit,
}: SliderSettingProps) {
  const [draft, setDraft] = useState<number>();
  const shown = draft ?? value;
  const commit = () => {
    if (draft === undefined) return;
    setDraft(undefined);
    if (draft !== value) onCommit(draft);
  };
  return (
    <label className="settings-row">
      <span className="settings-row__label">
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <span className="slider-control">
        <input
          aria-label={label}
          type="range"
          min="0"
          max={max}
          step="1"
          value={shown}
          onChange={(event) => {
            const next = Number(event.target.value);
            setDraft(next);
            onPreview(next);
          }}
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={commit}
        />
        <output>
          {shown}
          {unit}
        </output>
      </span>
    </label>
  );
}

type SettingsPageProps = {
  preferences: Preferences;
  accounts: readonly Account[];
  syncState: SyncState;
  oauthConfiguration: OAuthConfiguration;
  version: string;
  onUpdate: (input: PreferenceInput) => void;
  onImportBackground: (file: File) => void;
  onConfigured: (configuration: OAuthConfiguration) => void;
  onAddAccount: () => void;
  onReconnect: (account: Account) => void;
  onRemove: (account: Account) => void;
  onSync: () => void;
};

const SECTIONS = [
  ['accounts', 'Accounts'],
  ['general', 'General'],
  ['view', 'View options'],
  ['appearance', 'Appearance'],
  ['notifications', 'Notifications'],
  ['sync', 'Sync & desktop'],
  ['about', 'About'],
] as const;

const themes: readonly { value: ThemeMode; label: string; icon: typeof Sun }[] =
  [
    { value: 'light', label: 'Light', icon: Sun },
    { value: 'dark', label: 'Dark', icon: Moon },
    { value: 'system', label: 'Device default', icon: Laptop },
  ];

const ACCENTS = [
  '#0b57d0',
  '#1e8e3e',
  '#d93025',
  '#e37400',
  '#9334e6',
  '#007b83',
  '#5f6368',
];

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      id={`settings-${id}`}
      className="settings-section"
      aria-labelledby={`settings-${id}-title`}
    >
      <h2 id={`settings-${id}-title`}>{title}</h2>
      {children}
    </section>
  );
}

function Row({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: ReactNode;
}) {
  // A row holding a single select is a <label>, so the select is named by it.
  const single = isValidElement(children) && children.type === 'select';
  const Element = single ? 'label' : 'div';
  return (
    <Element className="settings-row">
      <span className="settings-row__label">
        <strong>{label}</strong>
        {description && <small>{description}</small>}
      </span>
      <span className="settings-row__control">{children}</span>
    </Element>
  );
}

function Toggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="settings-row settings-row--toggle">
      <span className="settings-row__label">
        <strong>{label}</strong>
        {description && <small>{description}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

export function SettingsPage({
  preferences,
  accounts,
  syncState,
  oauthConfiguration,
  version,
  onUpdate,
  onImportBackground,
  onConfigured,
  onAddAccount,
  onReconnect,
  onRemove,
  onSync,
}: SettingsPageProps) {
  const [active, setActive] = useState<string>('accounts');
  const [changeClient, setChangeClient] = useState(false);
  const [removing, setRemoving] = useState<Account>();
  const configured =
    Boolean(oauthConfiguration.clientId) &&
    oauthConfiguration.clientSecretConfigured;

  return (
    <div className="settings-page">
      <nav className="settings-nav" aria-label="Settings sections">
        {SECTIONS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-current={active === id ? 'true' : undefined}
            onClick={() => {
              setActive(id);
              document
                .getElementById(`settings-${id}`)
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      <div
        className="settings-content"
        onScroll={(event) => {
          const top = event.currentTarget.getBoundingClientRect().top;
          let current: string = SECTIONS[0][0];
          for (const [id] of SECTIONS) {
            const element = document.getElementById(`settings-${id}`);
            if (element && element.getBoundingClientRect().top - top < 120)
              current = id;
          }
          if (current !== active) setActive(current);
        }}
      >
        <Section id="accounts" title="Accounts">
          <ul className="account-list">
            {accounts.map((account) => (
              <li key={account.id} className="account-list__item">
                <Avatar account={account} size={40} />
                <span>
                  <strong>{account.displayName || account.email}</strong>
                  <small>{account.email}</small>
                </span>
                {account.needsReauth ? (
                  <button
                    type="button"
                    className="tonal-button tonal-button--warn"
                    onClick={() => onReconnect(account)}
                  >
                    <RefreshCw size={16} /> Reconnect
                  </button>
                ) : (
                  <span className="status-pill">Connected</span>
                )}
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove ${account.email}`}
                  title="Remove account"
                  onClick={() => setRemoving(account)}
                >
                  <Trash2 size={18} />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="outlined-button"
            disabled={!configured}
            onClick={onAddAccount}
          >
            <UserPlus size={18} /> Add account
          </button>
          <div className="settings-subsection">
            <h3>Google Cloud OAuth client</h3>
            {configured && !changeClient ? (
              <Row label="Client ID" description={oauthConfiguration.clientId}>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setChangeClient(true)}
                >
                  Change
                </button>
              </Row>
            ) : (
              <>
                <ClientSetup
                  configuration={oauthConfiguration}
                  onConfigured={(value) => {
                    onConfigured(value);
                    setChangeClient(false);
                  }}
                />
                <details className="settings-guide">
                  <summary>How to create a client</summary>
                  <SetupSteps />
                </details>
              </>
            )}
          </div>
        </Section>

        <Section id="general" title="General">
          <Row label="Start of week">
            <select
              className="filled-select"
              value={preferences.weekStartsOn}
              onChange={(event) =>
                onUpdate({
                  weekStartsOn: Number(event.target.value) as 0 | 1 | 6,
                })
              }
            >
              <option value={6}>Saturday</option>
              <option value={0}>Sunday</option>
              <option value={1}>Monday</option>
            </select>
          </Row>
          <Row label="Time format">
            <select
              className="filled-select"
              value={preferences.timeFormat}
              onChange={(event) =>
                onUpdate({
                  timeFormat: event.target.value as Preferences['timeFormat'],
                })
              }
            >
              <option value="">Device default</option>
              <option value="12h">1:00pm</option>
              <option value="24h">13:00</option>
            </select>
          </Row>
          <Row label="Default event duration">
            <select
              className="filled-select"
              value={preferences.defaultEventMinutes}
              onChange={(event) =>
                onUpdate({ defaultEventMinutes: Number(event.target.value) })
              }
            >
              {[15, 20, 30, 45, 60, 90, 120].map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes < 60
                    ? `${String(minutes)} minutes`
                    : minutes === 60
                      ? '60 minutes'
                      : `${String(minutes)} minutes`}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Default view">
            <select
              className="filled-select"
              value={preferences.defaultView}
              onChange={(event) =>
                onUpdate({
                  defaultView: event.target.value as Preferences['defaultView'],
                })
              }
            >
              <option value="day">Day</option>
              <option value="week">Week</option>
              <option value="month">Month</option>
              <option value="year">Year</option>
              <option value="schedule">Schedule</option>
              <option value="multi-day">Custom view</option>
            </select>
          </Row>
          <Row
            label="Custom view"
            description="Number of days shown in the custom view"
          >
            <select
              className="filled-select"
              value={preferences.customViewDays}
              onChange={(event) =>
                onUpdate({ customViewDays: Number(event.target.value) })
              }
            >
              {[2, 3, 4, 5, 6, 7].map((days) => (
                <option key={days} value={days}>
                  {days} days
                </option>
              ))}
            </select>
          </Row>
          <Toggle
            label="Keyboard shortcuts"
            description="Press ? to see them all"
            checked={preferences.keyboardShortcuts}
            onChange={(keyboardShortcuts) => onUpdate({ keyboardShortcuts })}
          />
        </Section>

        <Section id="view" title="View options">
          <Toggle
            label="Show weekends"
            checked={preferences.showWeekends}
            onChange={(showWeekends) => onUpdate({ showWeekends })}
          />
          <Toggle
            label="Show declined events"
            checked={preferences.showDeclinedEvents}
            onChange={(showDeclinedEvents) => onUpdate({ showDeclinedEvents })}
          />
          <Toggle
            label="Show week numbers"
            checked={preferences.showWeekNumbers}
            onChange={(showWeekNumbers) => onUpdate({ showWeekNumbers })}
          />
          <Toggle
            label="Reduce the brightness of past events"
            checked={preferences.dimPastEvents}
            onChange={(dimPastEvents) => onUpdate({ dimPastEvents })}
          />
          <Row label="Density">
            <select
              className="filled-select"
              value={preferences.density}
              onChange={(event) =>
                onUpdate({
                  density: event.target.value as Preferences['density'],
                })
              }
            >
              <option value="comfortable">Responsive to your screen</option>
              <option value="compact">Compact</option>
            </select>
          </Row>
        </Section>

        <Section id="appearance" title="Appearance">
          <Row label="Theme">
            <span
              className="segmented segmented--icons"
              role="radiogroup"
              aria-label="Theme"
            >
              {themes.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={preferences.theme === value}
                  onClick={() => onUpdate({ theme: value })}
                >
                  <Icon size={16} /> {label}
                </button>
              ))}
            </span>
          </Row>
          <Row label="Accent color">
            <span
              className="accent-swatches"
              role="radiogroup"
              aria-label="Accent color"
            >
              {ACCENTS.map((color) => (
                <button
                  key={color}
                  type="button"
                  role="radio"
                  aria-checked={preferences.accentColor.toLowerCase() === color}
                  aria-label={color}
                  style={{ background: color }}
                  onClick={() => onUpdate({ accentColor: color })}
                />
              ))}
              <input
                type="color"
                aria-label="Custom accent color"
                value={
                  /^#[0-9a-f]{6}$/i.test(preferences.accentColor)
                    ? preferences.accentColor
                    : '#0b57d0'
                }
                onChange={(event) =>
                  onUpdate({ accentColor: event.target.value })
                }
              />
            </span>
          </Row>
          <BackgroundImageSetting
            value={preferences.backgroundImage}
            onChange={(backgroundImage) => onUpdate({ backgroundImage })}
            onImport={onImportBackground}
          />
          <SliderSetting
            label="Transparency"
            description="Lets the background image show through"
            value={preferences.surfaceTransparency}
            max={MAX_SURFACE_TRANSPARENCY}
            unit="%"
            onPreview={(value) =>
              applySurfaceEffects(value, preferences.surfaceBlur)
            }
            onCommit={(surfaceTransparency) =>
              onUpdate({ surfaceTransparency })
            }
          />
          <SliderSetting
            label="Blur"
            description="Softens the background behind panels"
            value={preferences.surfaceBlur}
            max={MAX_SURFACE_BLUR}
            unit="px"
            onPreview={(value) =>
              applySurfaceEffects(preferences.surfaceTransparency, value)
            }
            onCommit={(surfaceBlur) => onUpdate({ surfaceBlur })}
          />
        </Section>

        <Section id="notifications" title="Notifications">
          <Toggle
            label="Desktop notifications"
            description="Event reminders appear as system notifications, even when the window is closed"
            checked={preferences.notificationsEnabled}
            onChange={(notificationsEnabled) =>
              onUpdate({ notificationsEnabled })
            }
          />
        </Section>

        <Section id="sync" title="Sync & desktop">
          <Row
            label="Sync"
            description={
              syncState.status === 'error'
                ? syncState.message
                : relativeSync(syncState.lastSyncedAt)
            }
          >
            <button
              type="button"
              className="outlined-button"
              onClick={onSync}
              disabled={syncState.status === 'syncing'}
            >
              <RefreshCw
                size={16}
                className={syncState.status === 'syncing' ? 'spin' : undefined}
              />{' '}
              Sync now
            </button>
          </Row>
          <Row label="Check Google for changes every">
            <select
              className="filled-select"
              value={preferences.syncIntervalMinutes}
              onChange={(event) =>
                onUpdate({ syncIntervalMinutes: Number(event.target.value) })
              }
            >
              {[1, 2, 5, 10, 15, 30, 60].map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes === 60
                    ? '1 hour'
                    : `${String(minutes)} minute${minutes === 1 ? '' : 's'}`}
                </option>
              ))}
            </select>
          </Row>
          <Toggle
            label="Keep running in the background"
            description="Closing the window keeps reminders and sync going from the system tray"
            checked={preferences.runInBackground}
            onChange={(runInBackground) => onUpdate({ runInBackground })}
          />
          <Toggle
            label="Open at login"
            description="Starts quietly in the tray"
            checked={preferences.autostart}
            onChange={(autostart) => onUpdate({ autostart })}
          />
        </Section>

        <Section id="about" title="About">
          <Row label="Clay Calendar" description={`Version ${version}`}>
            <span />
          </Row>
          <p className="muted settings-note">
            Your data stays on this computer and in your Google account. Sign-in
            tokens are kept in the system keyring.
          </p>
        </Section>
      </div>
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.email}?`}
          message="Its calendars disappear from this app and access is revoked. Nothing is deleted from your Google account."
          confirm="Remove"
          danger
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => {
            onRemove(removing);
            setRemoving(undefined);
          }}
        />
      )}
    </div>
  );
}

# Clay Calendar

A fast desktop client for Google Calendar, built with [Wails v3](https://v3.wails.io) (Go) and React. It targets Linux first, and also builds for Windows and macOS. The release binary is about 15 MB and uses the system WebView.

### Note : THIS PROJECT IS MADE FOR PERSONAL USE BY ME EVERYTHING HERE IS AI GENERATED USE WITH CAUTION

![Week view with a full schedule and the current time marked](assets/screenshots/week.png)

## Features

- Google Calendar's layout and interactions:
  - Day, week, month, year, schedule and custom N-day views.
  - Drag to create, move and resize events.
  - Quick-create card and full-page editor.
  - Event cards with RSVP.
  - "N more" day popovers and keyboard shortcuts (press `?`).
- Event editing:
  - Recurrence, including custom rules, with this / this and following / all scopes.
  - Guests with permissions, plus invite, update and cancel e-mails.
  - Google Meet, colors, multiple reminders, time zones, privacy and availability.
  - Undo for saves and deletes.
- Accounts and sync:
  - Multiple Google accounts and calendars, with per-calendar visibility.
  - Incremental two-way sync with an offline mutation queue.
- A guided first-run sign-in: drop in the OAuth client file, then follow live progress through the browser sign-in, token exchange and first sync.
- Tasks: Google Tasks lists with create, edit and complete.
- Local notes in the style of Keep: checklists, colors, pinning and archive.
- Desktop: native reminder notifications, tray icon, start at login and `.ics` drag-and-drop import.
- Appearance: light, dark and system themes, accent color and background image.

Notes are stored locally in SQLite and do not sync with Google Keep. Google's Keep API only serves Workspace domain administration.

## Screenshots

| Event card with RSVP | Full event editor |
| --- | --- |
| ![Event card showing guests, location and Yes, No and Maybe buttons](assets/screenshots/event-details.png) | ![Full-page editor for a new event](assets/screenshots/editor.png) |

| Month view | Dark theme |
| --- | --- |
| ![Month view of December 2026](assets/screenshots/month.png) | ![Week view in the dark theme](assets/screenshots/week-dark.png) |

| First-run sign-in | Tasks |
| --- | --- |
| ![Welcome screen shown on first run](assets/screenshots/sign-in.png) | ![Tasks page with an open and a completed task](assets/screenshots/tasks.png) |

The screenshots use made-up demo data.

## Google setup

The first-run screen walks through this, with links to each Cloud Console page:

1. Create a project in [Google Cloud Console](https://console.cloud.google.com/projectcreate).
2. Enable the **Google Calendar API** and the **Google Tasks API**.
3. Configure the consent screen. Testing mode is fine for personal use, but add every account you sign in with as a **test user**.
4. Create an OAuth client of type **Desktop app** and download its JSON file.
5. Drop the file onto the app, or paste the client ID and secret.

The app requests `openid`, `email`, `profile`, `https://www.googleapis.com/auth/calendar` and `https://www.googleapis.com/auth/tasks`. Sign-in uses the system browser with PKCE and a loopback redirect. Tokens and the client secret are stored in the system keyring and never reach the web view.

## Development

You need Go 1.26+, Node.js 22+, and the Wails CLI (`go install github.com/wailsapp/wails/v3/cmd/wails3@latest`).

Linux also needs:

- GTK 3 and WebKitGTK 4.1 development packages:
  - Debian/Ubuntu: `libgtk-3-dev libwebkit2gtk-4.1-dev`
  - Fedora: `gtk3-devel webkit2gtk4.1-devel`
- A Secret Service provider, such as GNOME Keyring or KeePassXC.

```bash
wails3 dev            # app with hot reload
wails3 build          # release binary in bin/
wails3 task check     # go vet, go test, and the frontend checks
```

The Taskfile builds Linux with `-tags gtk3`. On systems with GTK 4 and WebKitGTK 6.0, pass `EXTRA_TAGS=` to use Wails' GTK 4 backend.

Frontend-only work runs without Go. `cd frontend && npm run dev`, then open `http://127.0.0.1:9245/?demo`, uses an in-memory demo backend. Use `?demo=first-run` to try the onboarding flow.

## Packaging

```bash
wails3 package        # .deb, .rpm and AppImage on Linux
```

## Architecture

The Go side (`main.go`, `service.go`, `desktop.go` and `internal/`) owns:

- OAuth and the keyring.
- Google HTTP calls.
- Sync and the offline queue.
- SQLite.
- Reminders, the tray and autostart.

The React frontend calls the generated bindings in `frontend/bindings` and listens for backend events:

- `sync-state-changed`
- `data-changed`
- `auth-progress`
- `open-event`

Data lives in the same directory the earlier Tauri build used, so existing local data carries over.

package main

import (
	"log"
	"os"
	"path/filepath"
	"runtime"
	"sync/atomic"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"

	"github.com/Jishnu-Prasad888/calendar/internal/model"
)

const autostartID = "clay-calendar"

// Desktop wraps the window, tray and OS integrations.
type Desktop struct {
	app             *application.App
	window          *application.WebviewWindow
	tray            *application.SystemTray
	notifier        *notifications.NotificationService
	runInBackground atomic.Bool
	quitting        atomic.Bool
	frontendReady   atomic.Bool
}

func (d *Desktop) Emit(name string, data any) {
	if d.app != nil {
		d.app.Event.Emit(name, data)
	}
}

func (d *Desktop) OpenURL(link string) error {
	return d.app.Browser.OpenURL(link)
}

func (d *Desktop) ShowWindow() {
	if d.window == nil {
		return
	}
	wasHidden := !d.window.IsVisible()
	d.window.UnMinimise()
	d.window.Show()
	d.window.Focus()
	if wasHidden {
		// Lets the calendar return to the current time, as on a fresh start.
		d.Emit("window-shown", "")
	}
}

func (d *Desktop) SetRunInBackground(enabled bool) {
	d.runInBackground.Store(enabled)
	if d.tray == nil {
		return
	}
	if enabled {
		d.tray.Show()
	} else {
		d.tray.Hide()
	}
}

func (d *Desktop) SetAutostart(enabled bool) error {
	if !enabled {
		return d.app.Autostart.Disable()
	}
	return d.app.Autostart.EnableWithOptions(application.AutostartOptions{
		Identifier: autostartID,
		Arguments:  []string{"--background"},
	})
}

func (d *Desktop) Notify(id, title, body string, data map[string]any) error {
	return d.notifier.SendNotification(notifications.NotificationOptions{
		ID:    id,
		Title: title,
		Body:  body,
		Data:  data,
	})
}

// reconcileAutostart makes the OS registration match the stored preference.
func (d *Desktop) reconcileAutostart(want bool) {
	enabled, err := d.app.Autostart.IsEnabled()
	if err != nil {
		log.Printf("could not inspect launch-at-startup registration: %v", err)
		return
	}
	if enabled != want {
		if err := d.SetAutostart(want); err != nil {
			log.Printf("could not update launch-at-startup registration: %v", err)
		}
	}
}

func isBackgroundLaunch() bool {
	for _, a := range os.Args[1:] {
		if a == "--background" {
			return true
		}
	}
	return false
}

// dataDir matches the directory the Tauri build used, so existing data is
// picked up.
func dataDir() (string, error) {
	const id = "app.claycalendar.desktop"
	switch runtime.GOOS {
	case "linux", "freebsd", "openbsd", "netbsd":
		base := os.Getenv("XDG_DATA_HOME")
		if base == "" {
			home, err := os.UserHomeDir()
			if err != nil {
				return "", err
			}
			base = filepath.Join(home, ".local", "share")
		}
		return filepath.Join(base, id), nil
	default:
		base, err := os.UserConfigDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(base, id), nil
	}
}

// notifier adapts sync events to frontend events.
type notifier struct{ d *Desktop }

func (n notifier) SyncState(s model.SyncState) { n.d.Emit("sync-state-changed", s) }
func (n notifier) DataChanged(kinds []string)  { n.d.Emit("data-changed", kinds) }
func (n notifier) Error(message string)        { n.d.Emit("app-error", message) }

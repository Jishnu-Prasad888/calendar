package main

import (
	"context"
	"embed"
	_ "embed"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"

	"github.com/Jishnu-Prasad888/calendar/internal/auth"
	"github.com/Jishnu-Prasad888/calendar/internal/google"
	"github.com/Jishnu-Prasad888/calendar/internal/model"
	"github.com/Jishnu-Prasad888/calendar/internal/reminder"
	"github.com/Jishnu-Prasad888/calendar/internal/store"
	"github.com/Jishnu-Prasad888/calendar/internal/syncer"
)

// version is set at build time with -ldflags "-X main.version=...".
var version = "2.0.0"

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/appicon.png
var appIcon []byte

func init() {
	application.RegisterEvent[model.SyncState]("sync-state-changed")
	application.RegisterEvent[[]string]("data-changed")
	application.RegisterEvent[string]("app-error")
	application.RegisterEvent[model.AuthProgress]("auth-progress")
	application.RegisterEvent[map[string]any]("open-event")
	application.RegisterEvent[string]("tray-action")
	application.RegisterEvent[string]("window-shown")
}

func main() {
	dir, err := dataDir()
	if err != nil {
		log.Fatalf("could not find the data directory: %v", err)
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		log.Fatalf("could not create %s: %v", dir, err)
	}
	db, err := store.Open(filepath.Join(dir, "calendar.sqlite3"))
	if err != nil {
		log.Fatalf("could not open the database: %v", err)
	}
	defer db.Close()
	_ = db.ResetStaleSyncing()
	prefs, err := db.Preferences()
	if err != nil {
		log.Fatalf("could not read preferences: %v", err)
	}

	desktop := &Desktop{notifier: notifications.New()}
	desktop.runInBackground.Store(prefs.RunInBackground)
	authSvc := auth.New(prefs.GoogleClientID)
	gclient := google.New(authSvc)
	engine := syncer.New(db, gclient, notifier{desktop})
	authSvc.OnRevoked = func(accountID string) {
		if changed, _ := db.SetNeedsReauth(accountID, true); changed {
			desktop.Emit("data-changed", []string{"accounts"})
		}
	}
	svc := &CalendarService{store: db, auth: authSvc, google: gclient, engine: engine, dataDir: dir, desktop: desktop}

	app := application.New(application.Options{
		Name:        "Clay Calendar",
		Description: "A fast desktop client for Google Calendar",
		Icon:        appIcon,
		Services: []application.Service{
			application.NewServiceWithOptions(svc, application.ServiceOptions{Route: "/backgrounds/"}),
			application.NewService(desktop.notifier),
		},
		Assets: application.AssetOptions{Handler: application.AssetFileServerFS(assets)},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: "app.claycalendar.desktop",
			OnSecondInstanceLaunch: func(application.SecondInstanceData) {
				desktop.ShowWindow()
			},
		},
		Linux: application.LinuxOptions{ProgramName: "clay-calendar"},
		Mac:   application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: false},
	})
	desktop.app = app

	startHidden := isBackgroundLaunch() && prefs.RunInBackground
	desktop.window = app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             "main",
		Title:            "Clay Calendar",
		Width:            1440,
		Height:           900,
		MinWidth:         760,
		MinHeight:        560,
		Hidden:           true,
		BackgroundColour: application.NewRGB(255, 255, 255),
		URL:              "/",
		Linux:            application.LinuxWindow{WebviewGpuPolicy: application.WebviewGpuPolicyOnDemand},
	})
	desktop.window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if desktop.runInBackground.Load() && !desktop.quitting.Load() {
			desktop.window.Hide()
			e.Cancel()
		}
	})
	if !startHidden {
		// Shown once the page has painted, so the window never flashes blank.
		desktop.window.OnWindowEvent(events.Common.WindowRuntimeReady, func(*application.WindowEvent) {
			desktop.ShowWindow()
		})
		// Fallback in case the runtime-ready event is missed.
		time.AfterFunc(2500*time.Millisecond, func() {
			if !desktop.window.IsVisible() {
				desktop.ShowWindow()
			}
		})
	}

	setupTray(app, desktop, engine)
	desktop.SetRunInBackground(prefs.RunInBackground)

	desktop.notifier.OnNotificationResponse(func(result notifications.NotificationResult) {
		desktop.ShowWindow()
		if result.Error == nil {
			desktop.Emit("open-event", result.Response.UserInfo)
		}
	})

	ctx, cancel := context.WithCancel(context.Background())
	app.OnShutdown(func() {
		desktop.quitting.Store(true)
		cancel()
	})
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		desktop.reconcileAutostart(prefs.Autostart)
		go engine.Run(ctx, func() time.Duration {
			p, err := db.Preferences()
			if err != nil {
				return 15 * time.Minute
			}
			return time.Duration(p.SyncIntervalMinutes) * time.Minute
		})
		go reminder.Run(ctx, db, desktop.Notify)
		// Catch up shortly after launch, once the UI is up.
		time.AfterFunc(3*time.Second, engine.SyncSoon)
		svc.pruneBackgrounds(prefs.BackgroundImage)
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

func setupTray(app *application.App, d *Desktop, engine *syncer.Engine) {
	tray := app.SystemTray.New()
	tray.SetIcon(appIcon)
	tray.SetTooltip("Clay Calendar")
	menu := app.NewMenu()
	menu.Add("New event").OnClick(func(*application.Context) {
		d.ShowWindow()
		d.Emit("tray-action", "new-event")
	})
	menu.Add("Open Clay Calendar").OnClick(func(*application.Context) { d.ShowWindow() })
	menu.Add("Sync now").OnClick(func(*application.Context) { engine.SyncSoon() })
	menu.AddSeparator()
	menu.Add("Quit").OnClick(func(*application.Context) {
		d.quitting.Store(true)
		app.Quit()
	})
	tray.SetMenu(menu)
	tray.OnClick(func() {
		if d.window.IsVisible() && d.window.IsFocused() {
			d.window.Hide()
		} else {
			d.ShowWindow()
		}
	})
	d.tray = tray
}

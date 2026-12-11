// Package reminder shows desktop notifications for event reminders.
package reminder

import (
	"context"
	"log"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/Jishnu-Prasad888/calendar/internal/model"
	"github.com/Jishnu-Prasad888/calendar/internal/store"
)

const (
	checkInterval = 20 * time.Second
	grace         = 6 * time.Hour
	retention     = 90 * 24 * time.Hour
)

type Due struct {
	At    time.Time
	Title string
	Body  string
}

// Send displays a notification; id identifies the event for click handling.
type Send func(id, title, body string, data map[string]any) error

func Run(ctx context.Context, s *store.Store, send Send) {
	t := time.NewTicker(checkInterval)
	defer t.Stop()
	for {
		if err := check(s, send, time.Now()); err != nil {
			log.Printf("reminder check failed: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

func check(s *store.Store, send Send, now time.Time) error {
	if err := s.PruneDeliveredReminders(now.Add(-retention)); err != nil {
		return err
	}
	prefs, err := s.Preferences()
	if err != nil || !prefs.NotificationsEnabled {
		return err
	}
	events, err := s.ReminderEvents(now)
	if err != nil {
		return err
	}
	for _, ev := range events {
		if declined(ev.Event) {
			continue
		}
		for _, d := range DueReminders(ev, now, time.Local) {
			key := d.At.UTC().Format(time.RFC3339)
			ok, err := s.ClaimReminder(ev, key)
			if err != nil {
				return err
			}
			if !ok {
				continue
			}
			data := map[string]any{"accountId": ev.AccountID, "calendarId": ev.CalendarID, "eventId": ev.EventID}
			if err := send(ev.EventID+"@"+key, d.Title, d.Body, data); err != nil {
				log.Printf("could not show a reminder: %v", err)
				_ = s.ReleaseReminder(ev, key)
			}
		}
	}
	return nil
}

func declined(event model.JSON) bool {
	for _, a := range model.Arr(event, "attendees") {
		if m, ok := a.(map[string]any); ok && model.Bool(m, "self") && model.Str(m, "responseStatus") == "declined" {
			return true
		}
	}
	return false
}

// Bounds returns an event's real start and end. All-day events start at
// local midnight of their date.
func Bounds(ev store.ReminderEvent, loc *time.Location) (time.Time, time.Time, bool) {
	if !ev.AllDay {
		s, e := time.Unix(ev.StartTS, 0), time.Unix(ev.EndTS, 0)
		return s, e, e.After(s)
	}
	sd, ed := time.Unix(ev.StartTS, 0).UTC(), time.Unix(ev.EndTS, 0).UTC()
	s := time.Date(sd.Year(), sd.Month(), sd.Day(), 0, 0, 0, 0, loc)
	e := time.Date(ed.Year(), ed.Month(), ed.Day(), 0, 0, 0, 0, loc)
	return s, e, e.After(s)
}

func DueReminders(ev store.ReminderEvent, now time.Time, loc *time.Location) []Due {
	start, end, ok := Bounds(ev, loc)
	if !ok || !now.Before(end) {
		return nil
	}
	private := model.Str(ev.Event, "visibility") == "private"
	title := "Private event"
	if !private {
		title = clean(ev.Title, 100)
		if title == "" {
			title = "(No title)"
		}
	}
	var body string
	if ev.AllDay {
		body = "All day · " + start.In(loc).Format("Mon, Jan 2")
	} else {
		body = humanStart(start.In(loc), now.In(loc))
	}
	if !private {
		if loc := clean(ev.Location, 120); loc != "" {
			body += " · " + loc
		}
	}
	var out []Due
	for _, minutes := range PopupMinutes(ev.Event, ev.Calendar) {
		at := start.Add(-time.Duration(minutes) * time.Minute)
		if !at.After(now) && now.Sub(at) <= grace {
			out = append(out, Due{At: at, Title: title, Body: body})
		}
	}
	return out
}

func humanStart(start, now time.Time) string {
	clock := start.Format("3:04 PM")
	mins := int(start.Sub(now).Round(time.Minute).Minutes())
	switch {
	case mins <= 0 && mins > -1:
		return "Now · " + clock
	case mins < 0:
		return "Started at " + clock
	case mins < 60:
		return "In " + plural(mins, "minute") + " · " + clock
	case sameDay(start, now):
		return "Today at " + clock
	case sameDay(start, now.AddDate(0, 0, 1)):
		return "Tomorrow at " + clock
	}
	return start.Format("Mon, Jan 2") + " at " + clock
}

func plural(n int, word string) string {
	if n == 1 {
		return "1 " + word
	}
	return itoa(n) + " " + word + "s"
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b []byte
	for n > 0 {
		b = append([]byte{byte('0' + n%10)}, b...)
		n /= 10
	}
	return string(b)
}

func sameDay(a, b time.Time) bool {
	ay, am, ad := a.Date()
	by, bm, bd := b.Date()
	return ay == by && am == bm && ad == bd
}

// PopupMinutes returns the popup reminder offsets, using the calendar's
// defaults when the event has none of its own.
func PopupMinutes(event, calendar model.JSON) []int {
	rem := model.Obj(event, "reminders")
	var list []any
	if rem == nil || model.Bool(rem, "useDefault") {
		list = model.Arr(calendar, "defaultReminders")
	} else {
		list = model.Arr(rem, "overrides")
	}
	seen := map[int]bool{}
	var out []int
	for _, r := range model.ParseReminders(list) {
		if r.Method == "popup" && r.Minutes >= 0 && !seen[r.Minutes] {
			seen[r.Minutes] = true
			out = append(out, r.Minutes)
		}
	}
	sort.Ints(out)
	return out
}

func clean(s string, max int) string {
	s = strings.TrimSpace(s)
	var b strings.Builder
	n := 0
	for _, r := range s {
		if unicode.IsControl(r) {
			continue
		}
		if n == max {
			break
		}
		b.WriteRune(r)
		n++
	}
	return b.String()
}

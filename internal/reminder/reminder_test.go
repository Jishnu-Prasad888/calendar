package reminder

import (
	"testing"
	"time"

	"github.com/Jishnu-Prasad888/calendar/internal/model"
	"github.com/Jishnu-Prasad888/calendar/internal/store"
)

func TestPopupMinutesUseOverridesOrDefaults(t *testing.T) {
	cal := model.JSON{"defaultReminders": []any{model.JSON{"method": "popup", "minutes": 30.0}, model.JSON{"method": "email", "minutes": 60.0}}}
	over := model.JSON{"reminders": model.JSON{"useDefault": false, "overrides": []any{
		model.JSON{"method": "email", "minutes": 20.0}, model.JSON{"method": "popup", "minutes": 10.0}, model.JSON{"method": "popup", "minutes": 10.0}}}}
	if got := PopupMinutes(over, cal); len(got) != 1 || got[0] != 10 {
		t.Fatal(got)
	}
	if got := PopupMinutes(model.JSON{}, cal); len(got) != 1 || got[0] != 30 {
		t.Fatal(got)
	}
	if got := PopupMinutes(model.JSON{"reminders": model.JSON{"useDefault": false, "overrides": []any{}}}, cal); len(got) != 0 {
		t.Fatal(got)
	}
}

func ev(start, end string, allDay bool, raw model.JSON) store.ReminderEvent {
	layout := time.RFC3339
	if allDay {
		layout = time.DateOnly
	}
	s, _ := time.Parse(layout, start)
	e, _ := time.Parse(layout, end)
	return store.ReminderEvent{Title: "Planning", Location: "Room 2", StartTS: s.Unix(), EndTS: e.Unix(), AllDay: allDay, Event: raw, Calendar: model.JSON{}}
}

func TestTimedAndAllDayReminders(t *testing.T) {
	loc := time.FixedZone("x", 2*3600)
	r := ev("2026-07-29T10:00:00+02:00", "2026-07-29T11:00:00+02:00", false,
		model.JSON{"reminders": model.JSON{"overrides": []any{model.JSON{"method": "popup", "minutes": 10.0}}}})
	now, _ := time.Parse(time.RFC3339, "2026-07-29T09:52:00+02:00")
	due := DueReminders(r, now, loc)
	if len(due) != 1 || !due[0].At.Equal(time.Date(2026, 7, 29, 7, 50, 0, 0, time.UTC)) {
		t.Fatalf("%+v", due)
	}
	allDay := ev("2026-07-30", "2026-07-31", true, model.JSON{})
	start, _, ok := Bounds(allDay, loc)
	if !ok || !start.Equal(time.Date(2026, 7, 29, 22, 0, 0, 0, time.UTC)) {
		t.Fatal(start)
	}
}

func TestGraceButNeverAfterEnd(t *testing.T) {
	r := ev("2026-07-29T09:00:00Z", "2026-07-29T10:00:00Z", false,
		model.JSON{"reminders": model.JSON{"overrides": []any{model.JSON{"method": "popup", "minutes": 120.0}}}})
	during, _ := time.Parse(time.RFC3339, "2026-07-29T09:30:00Z")
	if len(DueReminders(r, during, time.UTC)) != 1 {
		t.Fatal("expected a late reminder during the event")
	}
	ended, _ := time.Parse(time.RFC3339, "2026-07-29T10:00:00Z")
	if len(DueReminders(r, ended, time.UTC)) != 0 {
		t.Fatal("no reminders after the end")
	}
}

func TestPrivateRemindersHideDetails(t *testing.T) {
	r := ev("2026-07-29T10:00:00Z", "2026-07-29T11:00:00Z", false,
		model.JSON{"visibility": "private", "reminders": model.JSON{"overrides": []any{model.JSON{"method": "popup", "minutes": 10.0}}}})
	now, _ := time.Parse(time.RFC3339, "2026-07-29T09:51:00Z")
	due := DueReminders(r, now, time.UTC)
	if due[0].Title != "Private event" || contains(due[0].Body, "Room 2") {
		t.Fatalf("%+v", due[0])
	}
}

func TestDeclinedEventsAreSkipped(t *testing.T) {
	if !declined(model.JSON{"attendees": []any{model.JSON{"self": true, "responseStatus": "declined"}}}) {
		t.Fatal("declined not detected")
	}
}

func contains(s, sub string) bool {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return true
		}
	}
	return false
}

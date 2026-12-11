package syncer

import (
	"testing"
	"time"

	"github.com/Jishnu-Prasad888/calendar/internal/model"
)

func TestRSVPKeepsOtherGuestsAnswers(t *testing.T) {
	remote := model.JSON{"attendees": []any{
		model.JSON{"email": "me@example.com", "self": true, "responseStatus": "needsAction"},
		model.JSON{"email": "sam@example.com", "responseStatus": "accepted"}, // changed since our copy
	}}
	out, err := resolveDynamic(model.JSON{"_rsvp": "declined"}, remote)
	if err != nil {
		t.Fatal(err)
	}
	atts := out["attendees"].([]any)
	if atts[0].(map[string]any)["responseStatus"] != "declined" || atts[1].(map[string]any)["responseStatus"] != "accepted" {
		t.Fatalf("%+v", atts)
	}
	if _, ok := out["_rsvp"]; ok {
		t.Fatal("meta keys must not be sent")
	}
}

func TestSeriesShiftMovesMaster(t *testing.T) {
	remote := model.JSON{"start": model.JSON{"dateTime": "2026-07-06T09:00:00+02:00", "timeZone": "Europe/Berlin"}}
	out, err := resolveDynamic(model.JSON{"_shiftSeconds": 3600.0, "_durationSeconds": 1800.0, "_allDay": false, "_timeZone": "Europe/Berlin", "summary": "x"}, remote)
	if err != nil {
		t.Fatal(err)
	}
	if out["start"].(model.JSON)["dateTime"] != "2026-07-06T10:00:00+02:00" || out["end"].(model.JSON)["dateTime"] != "2026-07-06T10:30:00+02:00" {
		t.Fatalf("%+v", out)
	}
	if out["summary"] != "x" {
		t.Fatal("regular fields kept")
	}
}

func TestTruncateRules(t *testing.T) {
	cut, _ := time.Parse(time.RFC3339, "2026-08-10T09:00:00Z")
	got := truncateRules([]any{"RRULE:FREQ=WEEKLY;COUNT=10;BYDAY=MO", "EXDATE:20260720T090000Z"}, cut, false)
	if got[0] != "RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20260810T085959Z" || got[1] != "EXDATE:20260720T090000Z" {
		t.Fatalf("%v", got)
	}
	remote := model.JSON{"start": model.JSON{"dateTime": "2026-08-10T09:00:00Z"}, "recurrence": []any{"RRULE:FREQ=DAILY"}}
	out, _ := resolveDynamic(model.JSON{"_truncateBefore": "2026-08-10T09:00:00Z"}, remote)
	if out["status"] != "cancelled" {
		t.Fatal("truncating at the first occurrence deletes the series")
	}
}

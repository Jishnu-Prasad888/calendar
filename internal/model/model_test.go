package model

import (
	"testing"
)

func newID() string { return "req1" }

func TestPatchPreservesUnknownFieldsAndClearsValues(t *testing.T) {
	raw := JSON{
		"id": "event", "summary": "Old", "description": "remove", "unknown": JSON{"kept": true},
		"start": JSON{"dateTime": "2026-07-29T09:00:00Z"}, "end": JSON{"dateTime": "2026-07-29T10:00:00Z"},
	}
	patch := EventPatch{"title": "New", "description": nil, "privacy": "private", "availability": "free"}
	gp, err := ApplyPatch(raw, patch, newID)
	if err != nil {
		t.Fatal(err)
	}
	if raw["unknown"].(JSON)["kept"] != true {
		t.Fatal("unknown field dropped")
	}
	if _, ok := raw["description"]; ok {
		t.Fatal("description not cleared locally")
	}
	if v, ok := gp["description"]; !ok || v != nil {
		t.Fatal("description must be sent as null")
	}
	if raw["visibility"] != "private" || raw["transparency"] != "transparent" {
		t.Fatal("privacy/availability not applied")
	}
	if _, ok := gp["unknown"]; ok {
		t.Fatal("patch must only carry changed fields")
	}
}

func TestPatchAddsAndRemovesMeet(t *testing.T) {
	raw := JSON{"id": "event", "summary": "Sync"}
	gp, err := ApplyPatch(raw, EventPatch{"googleMeet": true}, newID)
	if err != nil {
		t.Fatal(err)
	}
	key := gp["conferenceData"].(JSON)["createRequest"].(JSON)["conferenceSolutionKey"].(JSON)["type"]
	if key != "hangoutsMeet" {
		t.Fatalf("got %v", key)
	}
	if _, err := ApplyPatch(raw, EventPatch{"googleMeet": true}, newID); err == nil {
		t.Fatal("asking for a meeting twice should change nothing")
	}
	raw["hangoutLink"] = "https://meet.google.com/abc"
	gp, err = ApplyPatch(raw, EventPatch{"googleMeet": false}, newID)
	if err != nil {
		t.Fatal(err)
	}
	if v, ok := gp["conferenceData"]; !ok || v != nil {
		t.Fatal("conferenceData must be cleared with null")
	}
	if _, ok := raw["hangoutLink"]; ok {
		t.Fatal("hangoutLink should be removed locally")
	}
}

// PATCH merges nested objects, so switching a timed event to all-day must null
// out dateTime explicitly or Google rejects the request.
func TestSwitchingToAllDayNullsDateTime(t *testing.T) {
	raw := JSON{"id": "e", "start": JSON{"dateTime": "2026-07-29T09:00:00Z", "timeZone": "Europe/Berlin"}, "end": JSON{"dateTime": "2026-07-29T10:00:00Z"}}
	gp, err := ApplyPatch(raw, EventPatch{"start": "2026-07-29", "end": "2026-07-30", "allDay": true}, newID)
	if err != nil {
		t.Fatal(err)
	}
	start := gp["start"].(JSON)
	if v, ok := start["dateTime"]; !ok || v != nil {
		t.Fatalf("dateTime must be null, got %#v", start)
	}
	if start["date"] != "2026-07-29" {
		t.Fatal("date not set")
	}
	local := raw["start"].(JSON)
	if _, ok := local["dateTime"]; ok {
		t.Fatal("local copy should not keep dateTime")
	}
}

// Google rejects recurring events without a time zone.
func TestTimedEventsCarryTimeZone(t *testing.T) {
	in := EventInput{CalendarID: "c", Title: "Standup", Start: "2026-07-29T09:00:00+02:00", End: "2026-07-29T09:15:00+02:00",
		TimeZone: "Europe/Berlin", Recurrence: []string{"RRULE:FREQ=DAILY"}, Reminders: []Reminder{}}
	if err := in.Validate(); err != nil {
		t.Fatal(err)
	}
	g := in.ToGoogle("abc")
	if g["start"].(JSON)["timeZone"] != "Europe/Berlin" {
		t.Fatalf("missing zone: %#v", g["start"])
	}
	if _, ok := g["start"].(JSON)["date"]; ok {
		t.Fatal("insert body should not carry null date")
	}
}

func TestEventColorIDsMapToPalette(t *testing.T) {
	cal := &Calendar{Color: "#123456"}
	ev := EventFromGoogle(JSON{"id": "e", "colorId": "11", "start": JSON{"date": "2026-01-01"}, "end": JSON{"date": "2026-01-02"}}, "a", "c", cal, false)
	if ev.Color != "#d50000" {
		t.Fatalf("got %s", ev.Color)
	}
	ev = EventFromGoogle(JSON{"id": "e", "start": JSON{"date": "2026-01-01"}, "end": JSON{"date": "2026-01-02"}}, "a", "c", cal, false)
	if ev.Color != "#123456" || !ev.AllDay {
		t.Fatalf("got %s", ev.Color)
	}
}

func TestDefaultRemindersComeFromCalendar(t *testing.T) {
	cal := &Calendar{DefaultReminders: []Reminder{{Method: "popup", Minutes: 30}}}
	ev := EventFromGoogle(JSON{"id": "e", "reminders": JSON{"useDefault": true}}, "a", "c", cal, false)
	if !ev.UseDefaultReminders || len(ev.Reminders) != 1 || ev.Reminders[0].Minutes != 30 {
		t.Fatalf("%#v", ev.Reminders)
	}
}

func TestGuestFieldsAreLimited(t *testing.T) {
	if err := (EventPatch{"colorId": "3", "reminders": []any{}}).OnlyGuestFields(); err != nil {
		t.Fatal(err)
	}
	if err := (EventPatch{"title": "x"}).OnlyGuestFields(); err == nil {
		t.Fatal("guests must not change the title")
	}
}

func TestValidation(t *testing.T) {
	bad := []EventInput{
		{CalendarID: "", Start: "2026-01-01", End: "2026-01-02", AllDay: true},
		{CalendarID: "c", Start: "2026-01-02", End: "2026-01-01", AllDay: true},
		{CalendarID: "c", Start: "2026-01-01T10:00:00Z", End: "2026-01-01T10:00:00Z"},
		{CalendarID: "c", Start: "2026-01-01", End: "2026-01-02", AllDay: true, Reminders: []Reminder{{Method: "sms", Minutes: 1}}},
	}
	for i, in := range bad {
		if in.Validate() == nil {
			t.Errorf("case %d should fail", i)
		}
	}
	if !IsCSSColor("#fbbc04") || !IsCSSColor("rgb(1, 2, 3)") || !IsCSSColor("red") || IsCSSColor("12") || IsCSSColor("javascript:x") {
		t.Fatal("css color check")
	}
	if IsValidBackground("file:///etc/passwd") || IsValidBackground("local:../calendar.sqlite3") || !IsValidBackground("local:0d5f3a8e-1c2b-4c1e-9b7a-2f6e8d4c3b1a.png") {
		t.Fatal("background check")
	}
}

func TestChecklistValidation(t *testing.T) {
	ok := KeepNoteInput{Kind: "checklist", Title: "Groceries", Color: "#fff", Items: []KeepNoteItem{
		{ID: "00000000-0000-4000-8000-000000000001", Text: "Milk"},
		{ID: "00000000-0000-4000-8000-000000000002", Text: "Bread", Indent: 1},
	}}
	if err := ok.Validate(); err != nil {
		t.Fatal(err)
	}
	ok.Items[1].Indent = 2
	if ok.Validate() == nil {
		t.Fatal("indent jump should fail")
	}
}

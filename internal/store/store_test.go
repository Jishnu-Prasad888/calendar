package store

import (
	"database/sql"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/Jishnu-Prasad888/calendar/internal/model"
)

func memory(t *testing.T) *Store {
	t.Helper()
	s, err := OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	if err := s.UpsertAccount(model.Account{ID: "sub", Email: "a@example.com", DisplayName: "A"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpsertCalendar("sub", model.JSON{"id": "primary", "summary": "Cal", "primary": true, "accessRole": "owner", "backgroundColor": "#123456"}); err != nil {
		t.Fatal(err)
	}
	return s
}

func timed(id, start, end string) model.JSON {
	return model.JSON{"id": id, "summary": id, "start": model.JSON{"dateTime": start}, "end": model.JSON{"dateTime": end}}
}

// The Tauri build compared timestamps as text, which breaks when events are
// stored with different UTC offsets.
func TestRangeQueryUsesRealInstants(t *testing.T) {
	s := memory(t)
	// 23:30 at -05:00 is 04:30 UTC the next day.
	s.UpsertEvent("sub", "primary", timed("late", "2026-07-29T23:30:00-05:00", "2026-07-30T00:30:00-05:00"), false)
	s.UpsertEvent("sub", "primary", timed("early", "2026-07-30T01:00:00+09:00", "2026-07-30T02:00:00+09:00"), false)
	from, _ := time.Parse(time.RFC3339, "2026-07-30T00:00:00Z")
	to, _ := time.Parse(time.RFC3339, "2026-07-31T00:00:00Z")
	events, err := s.Events(from, to)
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 1 || events[0].ID != "late" {
		t.Fatalf("got %+v", events)
	}
}

func TestAllDayEventsMatchLocalDates(t *testing.T) {
	s := memory(t)
	s.UpsertEvent("sub", "primary", model.JSON{"id": "holiday", "start": model.JSON{"date": "2026-08-01"}, "end": model.JSON{"date": "2026-08-02"}}, false)
	day := time.Date(2026, 8, 1, 0, 0, 0, 0, time.Local)
	for _, tc := range []struct {
		from, to time.Time
		want     int
	}{
		{day, day.AddDate(0, 0, 1), 1},
		{day.AddDate(0, 0, 1), day.AddDate(0, 0, 2), 0},
		{day.AddDate(0, 0, -1), day, 0},
		{day.Add(12 * time.Hour), day.Add(13 * time.Hour), 1},
	} {
		events, err := s.Events(tc.from, tc.to)
		if err != nil {
			t.Fatal(err)
		}
		if len(events) != tc.want {
			t.Errorf("%v-%v: got %d", tc.from, tc.to, len(events))
		}
	}
}

func TestSyncDoesNotOverwriteOrResurrectLocalChanges(t *testing.T) {
	s := memory(t)
	ev := timed("e1", "2026-07-29T09:00:00Z", "2026-07-29T10:00:00Z")
	s.UpsertEvent("sub", "primary", ev, false)
	// Local edit queued.
	edited := timed("e1", "2026-07-29T11:00:00Z", "2026-07-29T12:00:00Z")
	s.UpsertEvent("sub", "primary", edited, true)
	s.Enqueue(Mutation{AccountID: "sub", CalendarID: "primary", EventID: "e1", Operation: "update", Payload: model.JSON{"start": "x"}}, 0)
	// A sync page still has the old version.
	if _, _, err := s.ApplyRemoteEvents("sub", "primary", []model.JSON{ev}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Event("sub", "primary", "e1")
	if got.Start != "2026-07-29T11:00:00Z" {
		t.Fatalf("local edit overwritten: %s", got.Start)
	}
	// Locally deleted events stay deleted through a full resync.
	s.UpsertEvent("sub", "primary", timed("e2", "2026-07-29T09:00:00Z", "2026-07-29T10:00:00Z"), false)
	s.DeleteEventLocal("sub", "primary", "e2", true)
	s.Enqueue(Mutation{AccountID: "sub", CalendarID: "primary", EventID: "e2", Operation: "delete"}, time.Hour)
	from := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	if err := s.MarkMissingEventsDeleted("sub", "primary", map[string]bool{"e2": true}, from, from.AddDate(2, 0, 0)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Event("sub", "primary", "e1"); err != nil {
		t.Fatal("pending edit must survive a full resync")
	}
	events, _ := s.Events(from, from.AddDate(2, 0, 0))
	for _, e := range events {
		if e.ID == "e2" {
			t.Fatal("locally deleted event resurrected")
		}
	}
}

// Two quick edits of one event: the second was queued against the first
// edit's old ETag and would fail with 412 without rebasing.
func TestSuccessfulMutationRebasesLaterETags(t *testing.T) {
	s := memory(t)
	s.UpsertEvent("sub", "primary", timed("e1", "2026-07-29T09:00:00Z", "2026-07-29T10:00:00Z"), true)
	s.Enqueue(Mutation{AccountID: "sub", CalendarID: "primary", EventID: "e1", Operation: "update", BaseEtag: `"1"`, Payload: model.JSON{}}, 0)
	s.Enqueue(Mutation{AccountID: "sub", CalendarID: "primary", EventID: "e1", Operation: "update", BaseEtag: `"1"`, Payload: model.JSON{}}, 0)
	due, _ := s.DueMutations()
	if len(due) != 2 {
		t.Fatalf("due %d", len(due))
	}
	if err := s.MutationSucceeded(due[0], `"2"`); err != nil {
		t.Fatal(err)
	}
	due, _ = s.DueMutations()
	if len(due) != 1 || due[0].BaseEtag != `"2"` {
		t.Fatalf("got %+v", due)
	}
	ev, _ := s.Event("sub", "primary", "e1")
	if !ev.Pending {
		t.Fatal("event still has a queued change")
	}
	s.MutationSucceeded(due[0], `"3"`)
	ev, _ = s.Event("sub", "primary", "e1")
	if ev.Pending {
		t.Fatal("pending flag should clear when the queue is empty")
	}
}

func TestLaterMutationsWaitForEarlierOnes(t *testing.T) {
	s := memory(t)
	s.Enqueue(Mutation{AccountID: "sub", CalendarID: "primary", EventID: "e1", Operation: "delete"}, time.Hour)
	s.Enqueue(Mutation{AccountID: "sub", CalendarID: "primary", EventID: "e1", Operation: "update"}, 0)
	s.Enqueue(Mutation{AccountID: "sub", CalendarID: "primary", EventID: "e2", Operation: "update"}, 0)
	due, _ := s.DueMutations()
	if len(due) != 1 || due[0].EventID != "e2" {
		t.Fatalf("got %+v", due)
	}
}

func TestUndoCancelsQueuedDelete(t *testing.T) {
	s := memory(t)
	s.UpsertEvent("sub", "primary", timed("e1", "2026-07-29T09:00:00Z", "2026-07-29T10:00:00Z"), false)
	s.DeleteEventLocal("sub", "primary", "e1", true)
	id, _ := s.Enqueue(Mutation{AccountID: "sub", CalendarID: "primary", EventID: "e1", Operation: "delete"}, time.Minute)
	m, ok, err := s.CancelMutation(id)
	if err != nil || !ok {
		t.Fatal(ok, err)
	}
	s.RestoreEventLocal(m.AccountID, m.CalendarID, m.EventID)
	if _, err := s.Event("sub", "primary", "e1"); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := s.CancelMutation(id); ok {
		t.Fatal("second undo must fail")
	}
}

func TestPreferencesKeepDefaultsForMissingKeys(t *testing.T) {
	s := memory(t)
	if _, err := s.db.Exec(`INSERT INTO preferences(singleton,json) VALUES(1,'{"theme":"dark","weekStartsOn":1}')`); err != nil {
		t.Fatal(err)
	}
	p, err := s.Preferences()
	if err != nil {
		t.Fatal(err)
	}
	if p.Theme != "dark" || p.WeekStartsOn != 1 || !p.ShowWeekends || p.DefaultEventMinutes != 60 {
		t.Fatalf("%+v", p)
	}
}

func TestSearchFindsAcrossFields(t *testing.T) {
	s := memory(t)
	e := timed("e1", "2026-07-29T09:00:00Z", "2026-07-29T10:00:00Z")
	e["summary"] = "Design review"
	e["location"] = "Room 2"
	e["attendees"] = []any{model.JSON{"email": "sam@example.com"}}
	s.UpsertEvent("sub", "primary", e, false)
	for _, q := range []string{"design", "room 2", "sam@", "DESIGN review"} {
		got, err := s.SearchEvents(q, 10)
		if err != nil || len(got) != 1 {
			t.Errorf("%q: %v %d", q, err, len(got))
		}
	}
	if got, _ := s.SearchEvents("100%", 10); len(got) != 0 {
		t.Fatal("wildcards must be escaped")
	}
}

func TestKeepNotesRoundTrip(t *testing.T) {
	s := memory(t)
	n, err := s.CreateKeepNote(model.KeepNoteInput{Kind: "checklist", Title: "Groceries", Color: "#fbbc04", Items: []model.KeepNoteItem{
		{ID: "00000000-0000-4000-8000-000000000001", Text: "Milk"},
		{ID: "00000000-0000-4000-8000-000000000002", Text: "Bread", Checked: true, Indent: 1},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if len(n.Items) != 2 || n.Items[1].Indent != 1 || !n.Items[1].Checked {
		t.Fatalf("%+v", n.Items)
	}
	u, err := s.UpdateKeepNote(n.ID, model.KeepNoteInput{Kind: "text", Body: "x", Color: "red", Pinned: true})
	if err != nil || len(u.Items) != 0 || !u.Pinned || u.CreatedAt != n.CreatedAt {
		t.Fatalf("%+v %v", u, err)
	}
	if err := s.DeleteKeepNote(n.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteKeepNote(n.ID); err == nil {
		t.Fatal("deleting twice should fail")
	}
}

// A database made by the Tauri build (sqlx migrations 1-4) upgrades in place.
func TestMigratesTauriDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.sqlite3")
	db, err := sql.Open("sqlite3", "file:"+path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"0001_initial.sql", "0002_keep_notes.sql", "0003_keep_note_checklists.sql", "0004_keep_note_item_indent.sql"} {
		body, _ := os.ReadFile(filepath.Join("migrations", f))
		if _, err := db.Exec(string(body)); err != nil {
			t.Fatal(f, err)
		}
	}
	db.Exec(`CREATE TABLE _sqlx_migrations (version BIGINT PRIMARY KEY, description TEXT NOT NULL, installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, success BOOLEAN NOT NULL, checksum BLOB NOT NULL, execution_time BIGINT NOT NULL)`)
	for v := 1; v <= 4; v++ {
		db.Exec(`INSERT INTO _sqlx_migrations(version,description,success,checksum,execution_time) VALUES(?,?,1,x'00',0)`, v, "m")
	}
	db.Exec(`INSERT INTO accounts(id,email,name,created_at,updated_at) VALUES('sub','a@example.com','A','x','x')`)
	db.Exec(`INSERT INTO calendars(account_id,id,name,raw_json,updated_at) VALUES('sub','primary','Cal','{}','x')`)
	db.Exec(`INSERT INTO events(account_id,calendar_id,id,start_time,end_time,raw_json,updated_at) VALUES('sub','primary','e1','2026-07-29T09:00:00Z','2026-07-29T10:00:00Z',
		'{"id":"e1","summary":"Old","start":{"dateTime":"2026-07-29T09:00:00Z"},"end":{"dateTime":"2026-07-29T10:00:00Z"}}','x')`)
	db.Close()

	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	from, _ := time.Parse(time.RFC3339, "2026-07-29T00:00:00Z")
	events, err := s.Events(from, from.Add(24*time.Hour))
	if err != nil || len(events) != 1 || events[0].Title != "Old" {
		t.Fatalf("%v %+v", err, events)
	}
	var v int
	s.db.QueryRow("PRAGMA user_version").Scan(&v)
	if v != 5 {
		t.Fatalf("user_version %d", v)
	}
}

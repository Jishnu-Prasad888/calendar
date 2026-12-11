package store

import (
	"database/sql"
	"encoding/json"
	"time"

	"github.com/Jishnu-Prasad888/calendar/internal/model"
)

// Mutation is a local change waiting to be uploaded to Google.
type Mutation struct {
	ID         int64
	AccountID  string
	CalendarID string
	EventID    string
	Operation  string // create | update | rsvp | delete | delete-series | update-series
	Payload    model.JSON
	BaseEtag   string
	Attempts   int
	NotBefore  time.Time
}

// Enqueue stores a mutation that becomes due after delay.
func (s *Store) Enqueue(m Mutation, delay time.Duration) (int64, error) {
	var payload any
	if m.Payload != nil {
		data, err := json.Marshal(m.Payload)
		if err != nil {
			return 0, err
		}
		payload = string(data)
	}
	due := time.Now().Add(delay).UTC().Format(time.RFC3339Nano)
	res, err := s.db.Exec(`INSERT INTO pending_mutations(account_id,calendar_id,event_id,operation,payload_json,base_etag,next_attempt_at,created_at)
		VALUES(?,?,?,?,?,?,?,?)`, m.AccountID, m.CalendarID, m.EventID, m.Operation, payload, nullable(m.BaseEtag), due, now())
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func scanMutations(rows *sql.Rows) ([]Mutation, error) {
	defer rows.Close()
	var out []Mutation
	for rows.Next() {
		var m Mutation
		var payload, etag sql.NullString
		var next string
		if err := rows.Scan(&m.ID, &m.AccountID, &m.CalendarID, &m.EventID, &m.Operation, &payload, &etag, &m.Attempts, &next); err != nil {
			return nil, err
		}
		m.BaseEtag = etag.String
		m.NotBefore, _ = time.Parse(time.RFC3339Nano, next)
		if payload.Valid {
			_ = json.Unmarshal([]byte(payload.String), &m.Payload)
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

const mutationColumns = "id,account_id,calendar_id,event_id,operation,payload_json,base_etag,attempts,next_attempt_at"

// DueMutations returns mutations ready to upload, oldest first. A mutation
// waits while an earlier one for the same event is not due yet, so changes
// to one event always reach Google in order.
func (s *Store) DueMutations() ([]Mutation, error) {
	rows, err := s.db.Query("SELECT " + mutationColumns + " FROM pending_mutations ORDER BY id LIMIT 500")
	if err != nil {
		return nil, err
	}
	all, err := scanMutations(rows)
	if err != nil {
		return nil, err
	}
	nowT := time.Now()
	blocked := map[string]bool{}
	var due []Mutation
	for _, m := range all {
		key := m.AccountID + "\x00" + m.CalendarID + "\x00" + m.EventID
		if blocked[key] {
			continue
		}
		if m.NotBefore.After(nowT) {
			blocked[key] = true
			continue
		}
		due = append(due, m)
	}
	return due, nil
}

// NextMutationDue reports when the earliest waiting mutation becomes due.
func (s *Store) NextMutationDue() (time.Time, bool, error) {
	var next sql.NullString
	if err := s.db.QueryRow("SELECT MIN(next_attempt_at) FROM pending_mutations").Scan(&next); err != nil {
		return time.Time{}, false, err
	}
	if !next.Valid {
		return time.Time{}, false, nil
	}
	t, err := time.Parse(time.RFC3339Nano, next.String)
	return t, err == nil, err
}

func (s *Store) PendingMutationCount() (int, error) {
	var n int
	err := s.db.QueryRow("SELECT COUNT(*) FROM pending_mutations").Scan(&n)
	return n, err
}

// MutationSucceeded removes an uploaded mutation. Later mutations for the same
// event were queued against the old ETag; they are moved to the new one so
// two quick edits of one event do not conflict with each other.
func (s *Store) MutationSucceeded(m Mutation, newEtag string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("DELETE FROM pending_mutations WHERE id=?", m.ID); err != nil {
		return err
	}
	if newEtag != "" {
		if _, err := tx.Exec(`UPDATE pending_mutations SET base_etag=? WHERE account_id=? AND calendar_id=? AND event_id=? AND id>? AND (base_etag IS NULL OR base_etag=?)`,
			newEtag, m.AccountID, m.CalendarID, m.EventID, m.ID, nullable(m.BaseEtag)); err != nil {
			return err
		}
	}
	var remaining int
	if err := tx.QueryRow("SELECT COUNT(*) FROM pending_mutations WHERE account_id=? AND calendar_id=? AND event_id=?", m.AccountID, m.CalendarID, m.EventID).Scan(&remaining); err != nil {
		return err
	}
	if remaining == 0 {
		if _, err := tx.Exec("UPDATE events SET pending=0 WHERE account_id=? AND calendar_id=? AND id=?", m.AccountID, m.CalendarID, m.EventID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// MutationRetry schedules a transient failure for another attempt with
// exponential backoff, capped at 15 minutes.
func (s *Store) MutationRetry(m Mutation, message string) error {
	delay := time.Duration(1<<min(m.Attempts, 10)) * 2 * time.Second
	if delay > 15*time.Minute {
		delay = 15 * time.Minute
	}
	_, err := s.db.Exec("UPDATE pending_mutations SET attempts=attempts+1,next_attempt_at=?,last_error=? WHERE id=?",
		time.Now().Add(delay).UTC().Format(time.RFC3339Nano), message, m.ID)
	return err
}

// DropMutations discards every queued change for an event, for example after
// Google rejected one permanently. The caller refreshes the event from Google.
func (s *Store) DropMutations(accountID, calendarID, eventID string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("DELETE FROM pending_mutations WHERE account_id=? AND calendar_id=? AND event_id=?", accountID, calendarID, eventID); err != nil {
		return err
	}
	if _, err := tx.Exec("UPDATE events SET pending=0 WHERE account_id=? AND calendar_id=? AND id=?", accountID, calendarID, eventID); err != nil {
		return err
	}
	return tx.Commit()
}

// CancelMutation removes a not-yet-uploaded mutation, used by Undo. It
// returns false if the mutation already ran.
func (s *Store) CancelMutation(id int64) (Mutation, bool, error) {
	rows, err := s.db.Query("SELECT "+mutationColumns+" FROM pending_mutations WHERE id=?", id)
	if err != nil {
		return Mutation{}, false, err
	}
	list, err := scanMutations(rows)
	if err != nil || len(list) == 0 {
		return Mutation{}, false, err
	}
	res, err := s.db.Exec("DELETE FROM pending_mutations WHERE id=?", id)
	if err != nil {
		return Mutation{}, false, err
	}
	n, _ := res.RowsAffected()
	return list[0], n > 0, nil
}

// HasMutations reports whether an event still has queued changes.
func (s *Store) HasMutations(accountID, calendarID, eventID string) (bool, error) {
	var n int
	err := s.db.QueryRow("SELECT COUNT(*) FROM pending_mutations WHERE account_id=? AND calendar_id=? AND event_id=?", accountID, calendarID, eventID).Scan(&n)
	return n > 0, err
}

// HasPendingCreate reports whether an event has never reached Google.
func (s *Store) HasPendingCreate(accountID, calendarID, eventID string) (bool, error) {
	var n int
	err := s.db.QueryRow("SELECT COUNT(*) FROM pending_mutations WHERE account_id=? AND calendar_id=? AND event_id=? AND operation='create'", accountID, calendarID, eventID).Scan(&n)
	return n > 0, err
}

// FoldIntoPendingCreate merges an edit into a create that has not been
// uploaded yet, so Google receives one insert with the final state.
func (s *Store) FoldIntoPendingCreate(accountID, calendarID, eventID string, raw model.JSON) (bool, error) {
	data, err := json.Marshal(raw)
	if err != nil {
		return false, err
	}
	res, err := s.db.Exec("UPDATE pending_mutations SET payload_json=? WHERE account_id=? AND calendar_id=? AND event_id=? AND operation='create' AND attempts=0",
		string(data), accountID, calendarID, eventID)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// ---- Reminders --------------------------------------------------------------

type ReminderEvent struct {
	AccountID, CalendarID, EventID string
	Title, Location                string
	StartTS, EndTS                 int64
	AllDay                         bool
	Event                          model.JSON
	Calendar                       model.JSON
}

// ReminderEvents returns events that start between yesterday and 30 days out.
func (s *Store) ReminderEvents(at time.Time) ([]ReminderEvent, error) {
	rows, err := s.db.Query(`SELECT e.account_id,e.calendar_id,e.id,e.title,COALESCE(e.location,''),e.start_ts,e.end_ts,e.all_day,e.raw_json,c.raw_json
		FROM events e JOIN calendars c ON c.account_id=e.account_id AND c.id=e.calendar_id
		WHERE e.deleted=0 AND c.deleted=0 AND e.end_ts > ? AND e.start_ts < ?`, at.Add(-48*time.Hour).Unix(), at.Add(30*24*time.Hour).Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ReminderEvent
	for rows.Next() {
		var r ReminderEvent
		var allDay int
		var ev, cal string
		if err := rows.Scan(&r.AccountID, &r.CalendarID, &r.EventID, &r.Title, &r.Location, &r.StartTS, &r.EndTS, &allDay, &ev, &cal); err != nil {
			return nil, err
		}
		r.AllDay = allDay != 0
		_ = json.Unmarshal([]byte(ev), &r.Event)
		_ = json.Unmarshal([]byte(cal), &r.Calendar)
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) ClaimReminder(r ReminderEvent, reminderTime string) (bool, error) {
	res, err := s.db.Exec("INSERT OR IGNORE INTO delivered_reminders(account_id,calendar_id,event_id,reminder_time,delivered_at) VALUES(?,?,?,?,?)",
		r.AccountID, r.CalendarID, r.EventID, reminderTime, now())
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n == 1, nil
}

func (s *Store) ReleaseReminder(r ReminderEvent, reminderTime string) error {
	_, err := s.db.Exec("DELETE FROM delivered_reminders WHERE account_id=? AND calendar_id=? AND event_id=? AND reminder_time=?", r.AccountID, r.CalendarID, r.EventID, reminderTime)
	return err
}

func (s *Store) PruneDeliveredReminders(before time.Time) error {
	_, err := s.db.Exec("DELETE FROM delivered_reminders WHERE delivered_at < ?", before.UTC().Format(time.RFC3339Nano))
	return err
}

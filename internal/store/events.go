package store

import (
	"database/sql"
	"encoding/json"
	"strings"
	"time"

	"github.com/Jishnu-Prasad888/calendar/internal/model"
)

const eventColumns = "e.account_id,e.calendar_id,e.raw_json,e.pending"

// queryEvents loads the calendar map before running the query, so no second
// query runs while the event rows are still open.
func (s *Store) queryEvents(query string, args ...any) ([]model.CalendarEvent, error) {
	cals, err := s.calendarMap()
	if err != nil {
		return nil, err
	}
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.CalendarEvent{}
	for rows.Next() {
		var acc, cal, raw string
		var pending int
		if err := rows.Scan(&acc, &cal, &raw, &pending); err != nil {
			return nil, err
		}
		var m model.JSON
		if err := json.Unmarshal([]byte(raw), &m); err != nil {
			continue
		}
		out = append(out, model.EventFromGoogle(m, acc, cal, cals[[2]string{acc, cal}], pending != 0))
	}
	return out, rows.Err()
}

// dayStart returns UTC midnight of t's local calendar date, matching how
// all-day events are stored.
func dayStart(t time.Time) int64 {
	l := t.Local()
	return time.Date(l.Year(), l.Month(), l.Day(), 0, 0, 0, 0, time.UTC).Unix()
}

// Events returns events overlapping [start, end).
func (s *Store) Events(start, end time.Time) ([]model.CalendarEvent, error) {
	startDay := dayStart(start)
	endDay := dayStart(end)
	if l := end.Local(); l.Hour() != 0 || l.Minute() != 0 || l.Second() != 0 || l.Nanosecond() != 0 {
		endDay += 86400
	}
	return s.queryEvents(`SELECT `+eventColumns+` FROM events e JOIN calendars c ON c.account_id=e.account_id AND c.id=e.calendar_id
		WHERE e.deleted=0 AND c.deleted=0 AND (
		  (e.all_day=0 AND e.start_ts < ? AND e.end_ts > ?) OR
		  (e.all_day=1 AND e.start_ts < ? AND e.end_ts > ?))
		ORDER BY e.start_ts, e.end_ts DESC`, end.Unix(), start.Unix(), endDay, startDay)
}

// SearchEvents finds cached events whose title, description, location or
// guests contain every word of query, nearest upcoming first.
func (s *Store) SearchEvents(query string, limit int) ([]model.CalendarEvent, error) {
	words := strings.Fields(strings.ToLower(query))
	if len(words) == 0 {
		return []model.CalendarEvent{}, nil
	}
	where := []string{"e.deleted=0", "c.deleted=0"}
	args := []any{}
	for _, w := range words {
		like := "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(w) + "%"
		where = append(where, `(lower(e.title) LIKE ? ESCAPE '\' OR lower(COALESCE(e.description,'')) LIKE ? ESCAPE '\' OR lower(COALESCE(e.location,'')) LIKE ? ESCAPE '\' OR lower(json_extract(e.raw_json,'$.attendees')) LIKE ? ESCAPE '\')`)
		args = append(args, like, like, like, like)
	}
	nowTS := time.Now().Unix()
	args = append(args, nowTS, nowTS, limit)
	return s.queryEvents(`SELECT `+eventColumns+` FROM events e JOIN calendars c ON c.account_id=e.account_id AND c.id=e.calendar_id
		WHERE `+strings.Join(where, " AND ")+`
		ORDER BY (e.end_ts < ?) ASC, abs(e.start_ts - ?) ASC LIMIT ?`, args...)
}

func (s *Store) Event(accountID, calendarID, eventID string) (model.CalendarEvent, error) {
	events, err := s.queryEvents(`SELECT `+eventColumns+` FROM events e WHERE e.account_id=? AND e.calendar_id=? AND e.id=?`, accountID, calendarID, eventID)
	if err != nil {
		return model.CalendarEvent{}, err
	}
	if len(events) == 0 {
		return model.CalendarEvent{}, model.NotFound("event")
	}
	return events[0], nil
}

func (s *Store) EventRaw(accountID, calendarID, eventID string) (model.JSON, error) {
	var raw string
	err := s.db.QueryRow("SELECT raw_json FROM events WHERE account_id=? AND calendar_id=? AND id=?", accountID, calendarID, eventID).Scan(&raw)
	if isNoRows(err) {
		return nil, model.NotFound("event")
	}
	if err != nil {
		return nil, err
	}
	var m model.JSON
	return m, json.Unmarshal([]byte(raw), &m)
}

// UpsertEvent caches an event. It reports whether the stored JSON changed.
func (s *Store) UpsertEvent(accountID, calendarID string, raw model.JSON, pending bool) (bool, error) {
	return upsertEvent(s.db, accountID, calendarID, raw, pending)
}

type execer interface {
	Exec(string, ...any) (sql.Result, error)
	QueryRow(string, ...any) *sql.Row
}

func upsertEvent(db execer, accountID, calendarID string, raw model.JSON, pending bool) (bool, error) {
	id := model.Str(raw, "id")
	if id == "" {
		return false, model.Invalid("event is missing its id")
	}
	startTS, endTS, allDay, err := eventInstants(raw)
	if err != nil {
		return false, err
	}
	start, _ := model.GoogleTime(model.Obj(raw, "start"))
	end, _ := model.GoogleTime(model.Obj(raw, "end"))
	data, _ := json.Marshal(raw)
	var old string
	err = db.QueryRow("SELECT raw_json FROM events WHERE account_id=? AND calendar_id=? AND id=?", accountID, calendarID, id).Scan(&old)
	if err != nil && !isNoRows(err) {
		return false, err
	}
	status := firstNonEmpty(model.Str(raw, "status"), "confirmed")
	_, err = db.Exec(`INSERT INTO events(account_id,calendar_id,id,title,description,location,start_time,end_time,all_day,status,etag,updated_google,raw_json,pending,deleted,updated_at,start_ts,end_ts,recurring_event_id)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,calendar_id,id) DO UPDATE SET title=excluded.title,description=excluded.description,
		location=excluded.location,start_time=excluded.start_time,end_time=excluded.end_time,all_day=excluded.all_day,status=excluded.status,etag=excluded.etag,
		updated_google=excluded.updated_google,raw_json=excluded.raw_json,pending=excluded.pending,deleted=excluded.deleted,updated_at=excluded.updated_at,
		start_ts=excluded.start_ts,end_ts=excluded.end_ts,recurring_event_id=excluded.recurring_event_id`,
		accountID, calendarID, id, model.Str(raw, "summary"), nullable(model.Str(raw, "description")), nullable(model.Str(raw, "location")),
		start, end, boolInt(allDay), status, nullable(model.Str(raw, "etag")), nullable(model.Str(raw, "updated")), string(data),
		boolInt(pending), boolInt(status == "cancelled"), now(), startTS, endTS, nullable(model.Str(raw, "recurringEventId")))
	return old != string(data), err
}

func (s *Store) DeleteEventLocal(accountID, calendarID, eventID string, pending bool) error {
	_, err := s.db.Exec("UPDATE events SET deleted=1,pending=? WHERE account_id=? AND calendar_id=? AND id=?", boolInt(pending), accountID, calendarID, eventID)
	return err
}

// DeleteSeriesLocal hides every cached instance of a recurring series.
func (s *Store) DeleteSeriesLocal(accountID, calendarID, seriesID string, pending bool) error {
	_, err := s.db.Exec("UPDATE events SET deleted=1,pending=? WHERE account_id=? AND calendar_id=? AND (id=? OR recurring_event_id=?)",
		boolInt(pending), accountID, calendarID, seriesID, seriesID)
	return err
}

func (s *Store) RestoreEventLocal(accountID, calendarID, eventID string) error {
	_, err := s.db.Exec("UPDATE events SET deleted=0,pending=0 WHERE account_id=? AND calendar_id=? AND (id=? OR recurring_event_id=?)", accountID, calendarID, eventID, eventID)
	return err
}

// SetEventPending marks an event as synced or awaiting upload.
func (s *Store) SetEventPending(accountID, calendarID, eventID string, pending bool) error {
	_, err := s.db.Exec("UPDATE events SET pending=? WHERE account_id=? AND calendar_id=? AND id=?", boolInt(pending), accountID, calendarID, eventID)
	return err
}

// SeriesInstances returns the raw JSON of cached instances of a series.
func (s *Store) SeriesInstances(accountID, calendarID, seriesID string) ([]model.JSON, error) {
	rows, err := s.db.Query("SELECT raw_json FROM events WHERE account_id=? AND calendar_id=? AND recurring_event_id=? AND deleted=0", accountID, calendarID, seriesID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []model.JSON
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		var m model.JSON
		if json.Unmarshal([]byte(raw), &m) == nil {
			out = append(out, m)
		}
	}
	return out, rows.Err()
}

// MarkMissingEventsDeleted hides events a full resync did not return. Events
// with local changes still waiting to upload are left alone, and events the
// user deleted locally are never resurrected.
// Only events overlapping the synchronized window [from, to) are considered.
func (s *Store) MarkMissingEventsDeleted(accountID, calendarID string, keep map[string]bool, from, to time.Time) error {
	rows, err := s.db.Query(`SELECT id FROM events WHERE account_id=? AND calendar_id=? AND deleted=0 AND pending=0 AND end_ts > ? AND start_ts < ?
		AND id NOT IN (SELECT event_id FROM pending_mutations WHERE account_id=? AND calendar_id=?)`,
		accountID, calendarID, from.Unix(), to.Unix(), accountID, calendarID)
	if err != nil {
		return err
	}
	var missing []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		if !keep[id] {
			missing = append(missing, id)
		}
	}
	rows.Close()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, id := range missing {
		if _, err := tx.Exec("UPDATE events SET deleted=1 WHERE account_id=? AND calendar_id=? AND id=?", accountID, calendarID, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// ApplyRemoteEvents stores one page of synchronized events in a transaction.
// Events with local changes queued are skipped, so a sync never shows stale
// server data over an edit that has not been uploaded yet.
func (s *Store) ApplyRemoteEvents(accountID, calendarID string, items []model.JSON) (changed int, active map[string]bool, err error) {
	active = map[string]bool{}
	tx, err := s.db.Begin()
	if err != nil {
		return 0, nil, err
	}
	defer tx.Rollback()
	pending := map[string]bool{}
	rows, err := tx.Query("SELECT DISTINCT event_id FROM pending_mutations WHERE account_id=? AND calendar_id=?", accountID, calendarID)
	if err != nil {
		return 0, nil, err
	}
	for rows.Next() {
		var id string
		rows.Scan(&id)
		pending[id] = true
	}
	rows.Close()
	for _, item := range items {
		id := model.Str(item, "id")
		if id == "" {
			continue
		}
		if pending[id] {
			active[id] = true
			continue
		}
		if model.Str(item, "status") == "cancelled" {
			res, err := tx.Exec("UPDATE events SET deleted=1,pending=0 WHERE account_id=? AND calendar_id=? AND id=? AND deleted=0", accountID, calendarID, id)
			if err != nil {
				return 0, nil, err
			}
			if n, _ := res.RowsAffected(); n > 0 {
				changed++
			}
			// A cancelled series master removes its instances too.
			if model.Str(item, "recurringEventId") == "" {
				if _, err := tx.Exec("UPDATE events SET deleted=1 WHERE account_id=? AND calendar_id=? AND recurring_event_id=? AND pending=0", accountID, calendarID, id); err != nil {
					return 0, nil, err
				}
			}
			continue
		}
		if _, _, _, err := eventInstants(item); err != nil {
			continue // Google occasionally returns malformed entries; skip them.
		}
		active[id] = true
		did, err := upsertEvent(tx, accountID, calendarID, item, false)
		if err != nil {
			return 0, nil, err
		}
		if did {
			changed++
		}
	}
	return changed, active, tx.Commit()
}

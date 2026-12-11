// Package store is the local SQLite cache: Google resources, the offline
// mutation queue, reminders, notes and preferences.
package store

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"sort"
	"strconv"
	"strings"
	"time"

	_ "github.com/mattn/go-sqlite3"

	"github.com/Jishnu-Prasad888/calendar/internal/model"
)

//go:embed migrations/*.sql
var migrations embed.FS

type Store struct {
	db *sql.DB
}

// Open opens (creating if needed) the database at path and migrates it.
func Open(path string) (*Store, error) {
	dsn := "file:" + path + "?_foreign_keys=on&_journal_mode=WAL&_busy_timeout=5000&_txlock=immediate&_synchronous=NORMAL"
	return open(dsn, 4)
}

// OpenMemory opens a private in-memory database, for tests.
func OpenMemory() (*Store, error) {
	return open("file::memory:?_foreign_keys=on", 1)
}

func open(dsn string, conns int) (*Store, error) {
	db, err := sql.Open("sqlite3", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(conns)
	db.SetMaxIdleConns(conns)
	db.SetConnMaxLifetime(0)
	s := &Store{db: db}
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, fmt.Errorf("database migration failed: %w", err)
	}
	return s, nil
}

func (s *Store) Close() error { return s.db.Close() }

func (s *Store) DB() *sql.DB { return s.db }

func (s *Store) migrate() error {
	var version int
	if err := s.db.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	if version == 0 {
		// Databases created by the Tauri build recorded migrations in sqlx's
		// own table; continue from there so existing data is kept.
		var exists int
		_ = s.db.QueryRow("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='_sqlx_migrations'").Scan(&exists)
		if exists > 0 {
			var max sql.NullInt64
			if err := s.db.QueryRow("SELECT MAX(version) FROM _sqlx_migrations WHERE success=1").Scan(&max); err != nil {
				return err
			}
			version = int(max.Int64)
		}
	}
	entries, err := fs.ReadDir(migrations, "migrations")
	if err != nil {
		return err
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	backfill := false
	for _, entry := range entries {
		n, err := strconv.Atoi(strings.SplitN(entry.Name(), "_", 2)[0])
		if err != nil || n <= version {
			continue
		}
		body, err := migrations.ReadFile("migrations/" + entry.Name())
		if err != nil {
			return err
		}
		tx, err := s.db.Begin()
		if err != nil {
			return err
		}
		if _, err := tx.Exec(string(body)); err != nil {
			tx.Rollback()
			return fmt.Errorf("%s: %w", entry.Name(), err)
		}
		if _, err := tx.Exec(fmt.Sprintf("PRAGMA user_version = %d", n)); err != nil {
			tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
		version = n
		if n == 5 {
			backfill = true
		}
	}
	if backfill {
		return s.backfillEventInstants()
	}
	return nil
}

// backfillEventInstants fills start_ts/end_ts for rows cached before they existed.
func (s *Store) backfillEventInstants() error {
	rows, err := s.db.Query("SELECT account_id,calendar_id,id,raw_json FROM events")
	if err != nil {
		return err
	}
	type update struct {
		acc, cal, id, recurring string
		start, end              int64
	}
	var updates []update
	for rows.Next() {
		var u update
		var raw string
		if err := rows.Scan(&u.acc, &u.cal, &u.id, &raw); err != nil {
			rows.Close()
			return err
		}
		var m model.JSON
		if json.Unmarshal([]byte(raw), &m) != nil {
			continue
		}
		u.start, u.end, _, err = eventInstants(m)
		if err != nil {
			continue
		}
		u.recurring = model.Str(m, "recurringEventId")
		updates = append(updates, u)
	}
	rows.Close()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	for _, u := range updates {
		if _, err := tx.Exec("UPDATE events SET start_ts=?,end_ts=?,recurring_event_id=NULLIF(?,'') WHERE account_id=? AND calendar_id=? AND id=?",
			u.start, u.end, u.recurring, u.acc, u.cal, u.id); err != nil {
			tx.Rollback()
			return err
		}
	}
	return tx.Commit()
}

// eventInstants returns Unix seconds for an event's bounds. All-day events use
// UTC midnight of their dates, so they are independent of the local zone; the
// range query converts the requested range to dates the same way.
func eventInstants(raw model.JSON) (start, end int64, allDay bool, err error) {
	s, allDay := model.GoogleTime(model.Obj(raw, "start"))
	e, _ := model.GoogleTime(model.Obj(raw, "end"))
	if s == "" || e == "" {
		return 0, 0, false, model.Invalid("event is missing its start or end")
	}
	layout := time.RFC3339
	if allDay {
		layout = time.DateOnly
	}
	st, err1 := time.Parse(layout, s)
	et, err2 := time.Parse(layout, e)
	if err1 != nil || err2 != nil {
		return 0, 0, allDay, model.Invalid("event has an invalid start or end")
	}
	return st.Unix(), et.Unix(), allDay, nil
}

func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func nullable(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func isNoRows(err error) bool { return errors.Is(err, sql.ErrNoRows) }

// ---- Accounts ---------------------------------------------------------------

func (s *Store) Accounts() ([]model.Account, error) {
	rows, err := s.db.Query("SELECT id,email,name,COALESCE(picture_url,''),needs_reauth FROM accounts ORDER BY created_at,email")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Account{}
	for rows.Next() {
		var a model.Account
		var reauth int
		if err := rows.Scan(&a.ID, &a.Email, &a.DisplayName, &a.AvatarURL, &reauth); err != nil {
			return nil, err
		}
		a.NeedsReauth = reauth != 0
		a.Connected = !a.NeedsReauth
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *Store) Account(id string) (model.Account, error) {
	accounts, err := s.Accounts()
	if err != nil {
		return model.Account{}, err
	}
	for _, a := range accounts {
		if a.ID == id {
			return a, nil
		}
	}
	return model.Account{}, model.NotFound("account")
}

func (s *Store) UpsertAccount(a model.Account) error {
	t := now()
	_, err := s.db.Exec(`INSERT INTO accounts(id,email,name,picture_url,created_at,updated_at,needs_reauth) VALUES(?,?,?,?,?,?,0)
		ON CONFLICT(id) DO UPDATE SET email=excluded.email,name=excluded.name,picture_url=excluded.picture_url,updated_at=excluded.updated_at,needs_reauth=0`,
		a.ID, a.Email, a.DisplayName, nullable(a.AvatarURL), t, t)
	return err
}

func (s *Store) SetNeedsReauth(id string, value bool) (changed bool, err error) {
	res, err := s.db.Exec("UPDATE accounts SET needs_reauth=? WHERE id=? AND needs_reauth<>?", boolInt(value), id, boolInt(value))
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

func (s *Store) RemoveAccount(id string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Events and tasks cascade through their calendars and lists; the
	// reminder log has no foreign key, so clear it explicitly.
	for _, q := range []string{
		"DELETE FROM delivered_reminders WHERE account_id=?",
		"DELETE FROM pending_mutations WHERE account_id=?",
		"DELETE FROM accounts WHERE id=?",
	} {
		if _, err := tx.Exec(q, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// ---- Calendars --------------------------------------------------------------

const defaultCalendarColor = "#039be5"

func (s *Store) Calendars() ([]model.Calendar, error) {
	rows, err := s.db.Query(`SELECT id,account_id,name,COALESCE(description,''),COALESCE(color,''),COALESCE(background_color,''),
		access_role,primary_calendar,selected,raw_json FROM calendars WHERE deleted=0 ORDER BY primary_calendar DESC,name COLLATE NOCASE`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Calendar{}
	for rows.Next() {
		var c model.Calendar
		var colorID, raw string
		var primary, selected int
		if err := rows.Scan(&c.ID, &c.AccountID, &c.Name, &c.Description, &colorID, &c.BackgroundColor, &c.AccessRole, &primary, &selected, &raw); err != nil {
			return nil, err
		}
		c.Primary = primary != 0
		c.Visible = selected != 0
		c.ReadOnly = c.AccessRole == "reader" || c.AccessRole == "freeBusyReader"
		c.Color = defaultCalendarColor
		if model.IsCSSColor(c.BackgroundColor) {
			c.Color = c.BackgroundColor
		} else {
			c.BackgroundColor = ""
		}
		var m model.JSON
		if json.Unmarshal([]byte(raw), &m) == nil {
			c.TimeZone = model.Str(m, "timeZone")
			c.DefaultReminders = model.ParseReminders(model.Arr(m, "defaultReminders"))
			if override := model.Str(m, "summaryOverride"); override != "" {
				c.Name = override
			}
		}
		if c.DefaultReminders == nil {
			c.DefaultReminders = []model.Reminder{}
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) Calendar(accountID, calendarID string) (model.Calendar, error) {
	cals, err := s.Calendars()
	if err != nil {
		return model.Calendar{}, err
	}
	for _, c := range cals {
		if c.ID == calendarID && (accountID == "" || c.AccountID == accountID) {
			return c, nil
		}
	}
	return model.Calendar{}, model.NotFound("calendar " + calendarID)
}

func (s *Store) calendarMap() (map[[2]string]*model.Calendar, error) {
	cals, err := s.Calendars()
	if err != nil {
		return nil, err
	}
	m := make(map[[2]string]*model.Calendar, len(cals))
	for i := range cals {
		m[[2]string{cals[i].AccountID, cals[i].ID}] = &cals[i]
	}
	return m, nil
}

func (s *Store) UpsertCalendar(accountID string, raw model.JSON) (bool, error) {
	id := model.Str(raw, "id")
	if id == "" {
		return false, model.Invalid("Google calendar is missing its id")
	}
	data, _ := json.Marshal(raw)
	var old string
	err := s.db.QueryRow("SELECT raw_json FROM calendars WHERE account_id=? AND id=?", accountID, id).Scan(&old)
	if err != nil && !isNoRows(err) {
		return false, err
	}
	changed := old != string(data)
	role := model.Str(raw, "accessRole")
	if role == "" {
		role = "reader"
	}
	selected := model.Bool(raw, "selected") || model.Bool(raw, "primary")
	_, err = s.db.Exec(`INSERT INTO calendars(account_id,id,name,description,color,background_color,foreground_color,access_role,primary_calendar,selected,deleted,etag,raw_json,updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,id) DO UPDATE SET name=excluded.name,description=excluded.description,color=excluded.color,
		background_color=excluded.background_color,foreground_color=excluded.foreground_color,access_role=excluded.access_role,primary_calendar=excluded.primary_calendar,
		selected=excluded.selected,deleted=excluded.deleted,etag=excluded.etag,raw_json=excluded.raw_json,updated_at=excluded.updated_at`,
		accountID, id, firstNonEmpty(model.Str(raw, "summary"), "Untitled calendar"), nullable(model.Str(raw, "description")),
		nullable(model.Str(raw, "colorId")), nullable(model.Str(raw, "backgroundColor")), nullable(model.Str(raw, "foregroundColor")),
		role, boolInt(model.Bool(raw, "primary")), boolInt(selected), boolInt(model.Bool(raw, "deleted")),
		nullable(model.Str(raw, "etag")), string(data), now())
	return changed, err
}

func (s *Store) MarkMissingCalendarsDeleted(accountID string, keep []string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("UPDATE calendars SET deleted=1 WHERE account_id=?", accountID); err != nil {
		return err
	}
	for _, id := range keep {
		if _, err := tx.Exec("UPDATE calendars SET deleted=0 WHERE account_id=? AND id=?", accountID, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

// ---- Preferences ------------------------------------------------------------

func (s *Store) Preferences() (model.Preferences, error) {
	p := model.DefaultPreferences()
	var raw string
	err := s.db.QueryRow("SELECT json FROM preferences WHERE singleton=1").Scan(&raw)
	if isNoRows(err) {
		return p, nil
	}
	if err != nil {
		return p, err
	}
	// Decoding over the defaults keeps them for keys older versions never stored.
	if err := json.Unmarshal([]byte(raw), &p); err != nil {
		return model.DefaultPreferences(), nil
	}
	p.Normalize()
	return p, nil
}

func (s *Store) SetPreferences(p model.Preferences) error {
	data, err := json.Marshal(p)
	if err != nil {
		return err
	}
	_, err = s.db.Exec("INSERT INTO preferences(singleton,json) VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET json=excluded.json", string(data))
	return err
}

// ---- Sync state -------------------------------------------------------------

func (s *Store) SyncToken(accountID, kind, resource string) (string, error) {
	var token sql.NullString
	err := s.db.QueryRow("SELECT sync_token FROM sync_state WHERE account_id=? AND resource_type=? AND resource_id=?", accountID, kind, resource).Scan(&token)
	if isNoRows(err) {
		return "", nil
	}
	return token.String, err
}

func (s *Store) SetSyncState(accountID, kind, resource, token, status, message string) error {
	var last any
	if status == "idle" {
		last = now()
	}
	_, err := s.db.Exec(`INSERT INTO sync_state(account_id,resource_type,resource_id,sync_token,last_sync_at,status,error) VALUES(?,?,?,?,?,?,?)
		ON CONFLICT(account_id,resource_type,resource_id) DO UPDATE SET sync_token=COALESCE(excluded.sync_token,sync_state.sync_token),
		last_sync_at=COALESCE(excluded.last_sync_at,sync_state.last_sync_at),status=excluded.status,error=excluded.error`,
		accountID, kind, resource, nullable(token), last, status, nullable(message))
	return err
}

func (s *Store) ClearSyncToken(accountID, kind, resource string) error {
	_, err := s.db.Exec("UPDATE sync_state SET sync_token=NULL WHERE account_id=? AND resource_type=? AND resource_id=?", accountID, kind, resource)
	return err
}

// DeleteSyncState forgets a resource's sync token, for example when a
// calendar is no longer synchronized.
func (s *Store) DeleteSyncState(accountID, kind, resource string) error {
	_, err := s.db.Exec("DELETE FROM sync_state WHERE account_id=? AND resource_type=? AND resource_id=?", accountID, kind, resource)
	return err
}

// SyncOverview summarizes per-account state. Only the "account" rows carry
// the user-facing status; per-resource rows only hold tokens.
func (s *Store) SyncOverview() (model.SyncState, error) {
	rows, err := s.db.Query("SELECT status,COALESCE(error,''),COALESCE(last_sync_at,'') FROM sync_state WHERE resource_type='account'")
	if err != nil {
		return model.SyncState{}, err
	}
	defer rows.Close()
	state := model.SyncState{Status: "idle"}
	var errs []string
	var latest time.Time
	syncing := false
	for rows.Next() {
		var status, msg, last string
		if err := rows.Scan(&status, &msg, &last); err != nil {
			return state, err
		}
		switch status {
		case "syncing":
			syncing = true
		case "error":
			if state.Status != "offline" {
				state.Status = "error"
			}
			if msg != "" {
				errs = append(errs, msg)
			}
		case "offline":
			state.Status = "offline"
			if msg != "" {
				errs = append(errs, msg)
			}
		}
		if t, err := time.Parse(time.RFC3339Nano, last); err == nil && t.After(latest) {
			latest = t
			state.LastSyncedAt = last
		}
	}
	if syncing {
		state.Status = "syncing"
	}
	state.Message = strings.Join(errs, "; ")
	return state, rows.Err()
}

// ResetStaleSyncing clears "syncing" rows left by a crash.
func (s *Store) ResetStaleSyncing() error {
	_, err := s.db.Exec("UPDATE sync_state SET status='idle' WHERE status='syncing'")
	return err
}

// ---- Transactions helper ----------------------------------------------------

func (s *Store) withTx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		tx.Rollback()
		return err
	}
	return tx.Commit()
}

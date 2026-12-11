package store

import (
	"database/sql"
	"encoding/json"
	"time"

	"github.com/google/uuid"

	"github.com/Jishnu-Prasad888/calendar/internal/model"
)

// TaskListWithTasks is one Google task list and its tasks, as fetched.
type TaskListWithTasks struct {
	List  model.JSON
	Tasks []model.JSON
}

func (s *Store) ReplaceTaskLists(accountID string, lists []TaskListWithTasks) (int, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("DELETE FROM task_lists WHERE account_id=?", accountID); err != nil {
		return 0, err
	}
	count := 0
	for _, l := range lists {
		listID := model.Str(l.List, "id")
		if listID == "" {
			continue
		}
		data, _ := json.Marshal(l.List)
		if _, err := tx.Exec("INSERT INTO task_lists(account_id,id,title,updated_google,raw_json) VALUES(?,?,?,?,?)",
			accountID, listID, firstNonEmpty(model.Str(l.List, "title"), "Tasks"), nullable(model.Str(l.List, "updated")), string(data)); err != nil {
			return 0, err
		}
		for _, t := range l.Tasks {
			if err := upsertTask(tx, accountID, listID, t); err != nil {
				return 0, err
			}
			count++
		}
	}
	return count, tx.Commit()
}

func upsertTask(db execer, accountID, listID string, raw model.JSON) error {
	id := model.Str(raw, "id")
	if id == "" {
		return model.Invalid("task is missing its id")
	}
	data, _ := json.Marshal(raw)
	_, err := db.Exec(`INSERT INTO tasks(account_id,task_list_id,id,title,notes,status,due,completed,position,raw_json) VALUES(?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(account_id,task_list_id,id) DO UPDATE SET title=excluded.title,notes=excluded.notes,status=excluded.status,due=excluded.due,
		completed=excluded.completed,position=excluded.position,raw_json=excluded.raw_json`,
		accountID, listID, id, model.Str(raw, "title"), nullable(model.Str(raw, "notes")), firstNonEmpty(model.Str(raw, "status"), "needsAction"),
		nullable(model.Str(raw, "due")), nullable(model.Str(raw, "completed")), nullable(model.Str(raw, "position")), string(data))
	return err
}

func (s *Store) UpsertTask(accountID, listID string, raw model.JSON) error {
	return upsertTask(s.db, accountID, listID, raw)
}

func (s *Store) AccountForTaskList(listID string) (string, error) {
	var id string
	err := s.db.QueryRow("SELECT account_id FROM task_lists WHERE id=? LIMIT 1", listID).Scan(&id)
	if isNoRows(err) {
		return "", model.NotFound("task list")
	}
	return id, err
}

func (s *Store) DeleteTaskLocal(accountID, listID, taskID string) error {
	_, err := s.db.Exec("DELETE FROM tasks WHERE account_id=? AND task_list_id=? AND id=?", accountID, listID, taskID)
	return err
}

func scanTask(rows interface{ Scan(...any) error }) (model.Task, error) {
	var t model.Task
	var notes, due, completed sql.NullString
	var raw string
	if err := rows.Scan(&t.ID, &t.Title, &notes, &t.Status, &due, &completed, &raw); err != nil {
		return t, err
	}
	t.Notes = notes.String
	t.CompletedAt = completed.String
	t.Completed = t.Status == "completed" || completed.Valid
	if due.Valid {
		t.Due = normalizeDue(due.String)
	}
	var m model.JSON
	_ = json.Unmarshal([]byte(raw), &m)
	t.UpdatedAt = firstNonEmpty(model.Str(m, "updated"), completed.String, "1970-01-01T00:00:00Z")
	return t, nil
}

func normalizeDue(v string) string {
	if t, err := time.Parse(time.RFC3339, v); err == nil {
		// Google stores due dates as UTC midnight; the date part is the day.
		return t.UTC().Format(time.DateOnly)
	}
	if len(v) >= 10 {
		return v[:10]
	}
	return v
}

func (s *Store) Task(accountID, listID, taskID string) (model.Task, error) {
	row := s.db.QueryRow("SELECT id,title,notes,status,due,completed,raw_json FROM tasks WHERE account_id=? AND task_list_id=? AND id=?", accountID, listID, taskID)
	t, err := scanTask(row)
	if isNoRows(err) {
		return t, model.NotFound("task")
	}
	return t, err
}

func (s *Store) TaskLists() ([]model.TaskList, error) {
	rows, err := s.db.Query("SELECT account_id,id,title FROM task_lists ORDER BY title COLLATE NOCASE")
	if err != nil {
		return nil, err
	}
	var lists []model.TaskList
	for rows.Next() {
		var l model.TaskList
		if err := rows.Scan(&l.AccountID, &l.ID, &l.Title); err != nil {
			rows.Close()
			return nil, err
		}
		l.Tasks = []model.Task{}
		lists = append(lists, l)
	}
	rows.Close()
	for i := range lists {
		trows, err := s.db.Query("SELECT id,title,notes,status,due,completed,raw_json FROM tasks WHERE account_id=? AND task_list_id=? ORDER BY position", lists[i].AccountID, lists[i].ID)
		if err != nil {
			return nil, err
		}
		for trows.Next() {
			t, err := scanTask(trows)
			if err != nil {
				trows.Close()
				return nil, err
			}
			lists[i].Tasks = append(lists[i].Tasks, t)
		}
		trows.Close()
	}
	if lists == nil {
		lists = []model.TaskList{}
	}
	return lists, nil
}

// ---- Notes ------------------------------------------------------------------

func (s *Store) KeepNotes() ([]model.KeepNote, error) {
	rows, err := s.db.Query("SELECT id,kind,title,body,color,pinned,archived,created_at,updated_at FROM keep_notes ORDER BY pinned DESC,updated_at DESC,id")
	if err != nil {
		return nil, err
	}
	notes := []model.KeepNote{}
	for rows.Next() {
		var n model.KeepNote
		if err := rows.Scan(&n.ID, &n.Kind, &n.Title, &n.Body, &n.Color, &n.Pinned, &n.Archived, &n.CreatedAt, &n.UpdatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		n.Items = []model.KeepNoteItem{}
		notes = append(notes, n)
	}
	rows.Close()
	items, err := s.db.Query("SELECT id,note_id,text,checked,indent FROM keep_note_items ORDER BY note_id,position")
	if err != nil {
		return nil, err
	}
	defer items.Close()
	byNote := map[string][]model.KeepNoteItem{}
	for items.Next() {
		var it model.KeepNoteItem
		var noteID string
		if err := items.Scan(&it.ID, &noteID, &it.Text, &it.Checked, &it.Indent); err != nil {
			return nil, err
		}
		byNote[noteID] = append(byNote[noteID], it)
	}
	for i := range notes {
		if it := byNote[notes[i].ID]; it != nil {
			notes[i].Items = it
		}
	}
	return notes, items.Err()
}

func (s *Store) KeepNote(id string) (model.KeepNote, error) {
	notes, err := s.KeepNotes()
	if err != nil {
		return model.KeepNote{}, err
	}
	for _, n := range notes {
		if n.ID == id {
			return n, nil
		}
	}
	return model.KeepNote{}, model.NotFound("note")
}

func noteTitle(in model.KeepNoteInput) string {
	if in.Title == "" || len([]rune(in.Title)) == 0 {
		return ""
	}
	return in.Title
}

func writeItems(tx *sql.Tx, noteID string, items []model.KeepNoteItem) error {
	if _, err := tx.Exec("DELETE FROM keep_note_items WHERE note_id=?", noteID); err != nil {
		return err
	}
	for i, it := range items {
		if _, err := tx.Exec("INSERT INTO keep_note_items(id,note_id,text,checked,position,indent) VALUES(?,?,?,?,?,?)", it.ID, noteID, it.Text, it.Checked, i, it.Indent); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) CreateKeepNote(in model.KeepNoteInput) (model.KeepNote, error) {
	id := uuid.NewString()
	t := now()
	tx, err := s.db.Begin()
	if err != nil {
		return model.KeepNote{}, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("INSERT INTO keep_notes(id,kind,title,body,color,pinned,archived,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
		id, in.Kind, noteTitle(in), in.Body, in.Color, in.Pinned, in.Archived, t, t); err != nil {
		return model.KeepNote{}, err
	}
	if err := writeItems(tx, id, in.Items); err != nil {
		return model.KeepNote{}, err
	}
	if err := tx.Commit(); err != nil {
		return model.KeepNote{}, err
	}
	return s.KeepNote(id)
}

func (s *Store) UpdateKeepNote(id string, in model.KeepNoteInput) (model.KeepNote, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return model.KeepNote{}, err
	}
	defer tx.Rollback()
	res, err := tx.Exec("UPDATE keep_notes SET kind=?,title=?,body=?,color=?,pinned=?,archived=?,updated_at=? WHERE id=?",
		in.Kind, noteTitle(in), in.Body, in.Color, in.Pinned, in.Archived, now(), id)
	if err != nil {
		return model.KeepNote{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return model.KeepNote{}, model.NotFound("note")
	}
	if err := writeItems(tx, id, in.Items); err != nil {
		return model.KeepNote{}, err
	}
	if err := tx.Commit(); err != nil {
		return model.KeepNote{}, err
	}
	return s.KeepNote(id)
}

func (s *Store) DeleteKeepNote(id string) error {
	res, err := s.db.Exec("DELETE FROM keep_notes WHERE id=?", id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return model.NotFound("note")
	}
	return nil
}

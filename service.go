package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/Jishnu-Prasad888/calendar/internal/auth"
	"github.com/Jishnu-Prasad888/calendar/internal/google"
	"github.com/Jishnu-Prasad888/calendar/internal/model"
	"github.com/Jishnu-Prasad888/calendar/internal/store"
	"github.com/Jishnu-Prasad888/calendar/internal/syncer"
)

// How long a delete waits before it is uploaded, so Undo can cancel it.
const undoWindow = 7 * time.Second

// CalendarService is the API the frontend calls.
type CalendarService struct {
	store   *store.Store
	auth    *auth.Service
	google  *google.Client
	engine  *syncer.Engine
	dataDir string
	desktop *Desktop

	prefsMu  sync.Mutex
	authMu   sync.Mutex
	cancelMu sync.Mutex
	cancel   context.CancelFunc
}

func (s *CalendarService) ServiceName() string { return "CalendarService" }

// ---- Errors -----------------------------------------------------------------

// userError turns internal errors into messages fit to show.
func userError(err error) error {
	if err == nil {
		return nil
	}
	var v *model.ValidationError
	if errors.As(err, &v) {
		return errors.New(v.Message)
	}
	if errors.Is(err, model.ErrNotFound) {
		return errors.New("That item no longer exists. It may have been deleted on another device.")
	}
	if errors.Is(err, auth.ErrCancelled) || errors.Is(err, context.Canceled) {
		return errors.New("cancelled")
	}
	if api, ok := google.AsAPIError(err); ok {
		return errors.New(api.Message)
	}
	return err
}

// ---- Snapshot ---------------------------------------------------------------

func (s *CalendarService) calendars(prefs model.Preferences) ([]model.Calendar, error) {
	cals, err := s.store.Calendars()
	if err != nil {
		return nil, err
	}
	for i := range cals {
		cals[i].Visible = syncer.CalendarVisible(cals[i], prefs)
	}
	return cals, nil
}

func (s *CalendarService) Bootstrap() (model.AppSnapshot, error) {
	prefs, err := s.store.Preferences()
	if err != nil {
		return model.AppSnapshot{}, userError(err)
	}
	accounts, err := s.store.Accounts()
	if err != nil {
		return model.AppSnapshot{}, userError(err)
	}
	cals, err := s.calendars(prefs)
	if err != nil {
		return model.AppSnapshot{}, userError(err)
	}
	state, err := s.store.SyncOverview()
	if err != nil {
		return model.AppSnapshot{}, userError(err)
	}
	return model.AppSnapshot{
		Accounts:           accounts,
		Calendars:          cals,
		Preferences:        prefs,
		OAuthConfiguration: s.auth.Configuration(),
		SyncState:          state,
	}, nil
}

// ---- Events -----------------------------------------------------------------

func (s *CalendarService) GetEvents(rangeStart, rangeEnd string) ([]model.CalendarEvent, error) {
	start, err1 := time.Parse(time.RFC3339, rangeStart)
	end, err2 := time.Parse(time.RFC3339, rangeEnd)
	if err1 != nil || err2 != nil {
		return nil, errors.New("the range must be RFC 3339 timestamps")
	}
	if !end.After(start) {
		return nil, errors.New("the range must end after it starts")
	}
	events, err := s.store.Events(start, end)
	return events, userError(err)
}

func (s *CalendarService) SearchEvents(query string) ([]model.CalendarEvent, error) {
	events, err := s.store.SearchEvents(query, 200)
	return events, userError(err)
}

func (s *CalendarService) writableCalendar(accountID, calendarID string) (model.Calendar, error) {
	cal, err := s.store.Calendar(accountID, calendarID)
	if err != nil {
		return cal, err
	}
	if cal.ReadOnly {
		return cal, model.Invalid("You can't change events in %s", cal.Name)
	}
	return cal, nil
}

func newEventID() string { return strings.ReplaceAll(uuid.NewString(), "-", "") }

func (s *CalendarService) CreateEvent(input model.EventInput, sendUpdates string) (model.CalendarEvent, error) {
	if err := input.Validate(); err != nil {
		return model.CalendarEvent{}, userError(err)
	}
	cal, err := s.writableCalendar("", input.CalendarID)
	if err != nil {
		return model.CalendarEvent{}, userError(err)
	}
	id := newEventID()
	raw := input.ToGoogle(id)
	if acc, err := s.store.Account(cal.AccountID); err == nil {
		raw["organizer"] = model.JSON{"email": cal.ID, "self": true}
		raw["creator"] = model.JSON{"email": acc.Email, "self": true}
	}
	if len(input.Attendees) > 0 {
		// Google adds the organizer to the guest list; mirror that locally.
		if acc, err := s.store.Account(cal.AccountID); err == nil {
			found := false
			for _, a := range model.Arr(raw, "attendees") {
				if m, ok := a.(map[string]any); ok && strings.EqualFold(model.Str(m, "email"), acc.Email) {
					m["self"], m["organizer"], m["responseStatus"] = true, true, "accepted"
					found = true
				}
			}
			if !found {
				raw["attendees"] = append([]any{model.JSON{"email": acc.Email, "self": true, "organizer": true, "responseStatus": "accepted"}}, model.Arr(raw, "attendees")...)
			}
		}
	}
	if _, err := s.store.UpsertEvent(cal.AccountID, cal.ID, raw, true); err != nil {
		return model.CalendarEvent{}, userError(err)
	}
	payload := input.ToGoogle(id)
	setSendUpdates(payload, sendUpdates)
	if _, err := s.store.Enqueue(store.Mutation{AccountID: cal.AccountID, CalendarID: cal.ID, EventID: id, Operation: "create", Payload: payload}, 0); err != nil {
		return model.CalendarEvent{}, userError(err)
	}
	s.engine.FlushSoon(500 * time.Millisecond)
	ev, err := s.store.Event(cal.AccountID, cal.ID, id)
	return ev, userError(err)
}

func setSendUpdates(payload model.JSON, value string) {
	switch value {
	case "all", "externalOnly", "none":
		payload["_sendUpdates"] = value
	}
}

// UpdateEvent applies a partial update. scope is "this" or "all" for an
// instance of a recurring event.
func (s *CalendarService) UpdateEvent(accountID, calendarID, eventID string, patch map[string]any, scope, sendUpdates string) (model.CalendarEvent, error) {
	ev, err := s.updateEvent(accountID, calendarID, eventID, model.EventPatch(patch), scope, sendUpdates)
	return ev, userError(err)
}

func (s *CalendarService) updateEvent(accountID, calendarID, eventID string, patch model.EventPatch, scope, sendUpdates string) (model.CalendarEvent, error) {
	cal, err := s.writableCalendar(accountID, calendarID)
	if err != nil {
		return model.CalendarEvent{}, err
	}
	accountID = cal.AccountID
	if err := patch.Validate(); err != nil {
		return model.CalendarEvent{}, err
	}
	raw, err := s.store.EventRaw(accountID, calendarID, eventID)
	if err != nil {
		return model.CalendarEvent{}, err
	}
	current := model.EventFromGoogle(raw, accountID, calendarID, &cal, false)
	if !current.IsOrganizer && !current.GuestsCanModify {
		if err := patch.OnlyGuestFields(); err != nil {
			return model.CalendarEvent{}, err
		}
	}
	seriesID := model.Str(raw, "recurringEventId")
	if patch.Has("recurrence") && seriesID != "" {
		scope = "all" // recurrence always belongs to the whole series
	}
	if scope == "all" && seriesID != "" {
		return s.updateSeries(cal, raw, seriesID, patch, sendUpdates)
	}
	etag := model.Str(raw, "etag")
	googlePatch, err := model.ApplyPatch(raw, patch, newEventID)
	if err != nil {
		return model.CalendarEvent{}, err
	}
	if _, err := s.store.UpsertEvent(accountID, calendarID, raw, true); err != nil {
		return model.CalendarEvent{}, err
	}
	// An event that has not reached Google yet is uploaded once, in its
	// final state.
	folded, err := s.store.FoldIntoPendingCreate(accountID, calendarID, eventID, createPayload(raw, sendUpdates))
	if err != nil {
		return model.CalendarEvent{}, err
	}
	if !folded {
		setSendUpdates(googlePatch, sendUpdates)
		if _, err := s.store.Enqueue(store.Mutation{AccountID: accountID, CalendarID: calendarID, EventID: eventID, Operation: "update", Payload: googlePatch, BaseEtag: etag}, 0); err != nil {
			return model.CalendarEvent{}, err
		}
	}
	s.engine.FlushSoon(800 * time.Millisecond)
	return s.store.Event(accountID, calendarID, eventID)
}

func createPayload(raw model.JSON, sendUpdates string) model.JSON {
	payload := model.JSON{}
	for k, v := range raw {
		switch k {
		case "organizer", "creator", "etag", "htmlLink", "iCalUID", "kind", "created", "updated", "sequence":
			continue
		}
		payload[k] = v
	}
	if atts := model.Arr(raw, "attendees"); len(atts) > 0 {
		var clean []any
		for _, a := range atts {
			if m, ok := a.(map[string]any); ok && !model.Bool(m, "self") {
				clean = append(clean, model.JSON{"email": model.Str(m, "email")})
			}
		}
		payload["attendees"] = clean
	}
	setSendUpdates(payload, sendUpdates)
	return payload
}

// updateSeries applies a change to every event of a recurring series. Time
// changes are sent as a shift relative to this instance, because the series
// master (which holds the first occurrence) is not cached locally.
func (s *CalendarService) updateSeries(cal model.Calendar, instance model.JSON, seriesID string, patch model.EventPatch, sendUpdates string) (model.CalendarEvent, error) {
	accountID := cal.AccountID
	base := model.EventPatch{}
	for k, v := range patch {
		if k != "start" && k != "end" && k != "allDay" && k != "timeZone" {
			base[k] = v
		}
	}
	upload := model.JSON{}
	var shift, duration time.Duration
	timeChange := patch.Has("start")
	newAllDay := false
	if timeChange {
		oldStart, oldAllDay := model.GoogleTime(model.Obj(instance, "originalStartTime"))
		if oldStart == "" {
			oldStart, oldAllDay = model.GoogleTime(model.Obj(instance, "start"))
		}
		start, _ := patch["start"].(string)
		end, _ := patch["end"].(string)
		newAllDay = len(start) == 10
		if v, ok := patch["allDay"].(bool); ok {
			newAllDay = v
		}
		os, ns, ne := parseAny(oldStart, oldAllDay), parseAny(start, newAllDay), parseAny(end, newAllDay)
		shift, duration = ns.Sub(os), ne.Sub(ns)
		upload["_shiftSeconds"] = shift.Seconds()
		upload["_durationSeconds"] = duration.Seconds()
		upload["_allDay"] = newAllDay
		zone, _ := patch["timeZone"].(string)
		if zone == "" {
			zone = model.Str(model.Obj(instance, "start"), "timeZone")
		}
		if zone == "" {
			zone = model.LocalZone()
		}
		upload["_timeZone"] = zone
	}
	var googlePatch model.JSON
	instances, err := s.store.SeriesInstances(accountID, cal.ID, seriesID)
	if err != nil {
		return model.CalendarEvent{}, err
	}
	for _, inst := range instances {
		p := model.EventPatch{}
		for k, v := range base {
			p[k] = v
		}
		if timeChange {
			st, allDay := model.GoogleTime(model.Obj(inst, "start"))
			ns := parseAny(st, allDay).Add(shift)
			ne := ns.Add(duration)
			p["start"], p["end"], p["allDay"] = formatAny(ns, newAllDay), formatAny(ne, newAllDay), newAllDay
		}
		if len(p) == 0 {
			continue
		}
		gp, err := model.ApplyPatch(inst, p, newEventID)
		if err != nil {
			return model.CalendarEvent{}, err
		}
		if googlePatch == nil {
			googlePatch = gp
		}
		if _, err := s.store.UpsertEvent(accountID, cal.ID, inst, true); err != nil {
			return model.CalendarEvent{}, err
		}
	}
	if len(base) > 0 {
		if googlePatch == nil {
			if googlePatch, err = model.ApplyPatch(model.JSON{}, base, newEventID); err != nil {
				return model.CalendarEvent{}, err
			}
		}
		for k, v := range googlePatch {
			if k != "start" && k != "end" {
				upload[k] = v
			}
		}
	}
	setSendUpdates(upload, sendUpdates)
	if _, err := s.store.Enqueue(store.Mutation{AccountID: accountID, CalendarID: cal.ID, EventID: seriesID, Operation: "update", Payload: upload}, 0); err != nil {
		return model.CalendarEvent{}, err
	}
	s.engine.FlushSoon(800 * time.Millisecond)
	return s.store.Event(accountID, cal.ID, model.Str(instance, "id"))
}

func parseAny(v string, allDay bool) time.Time {
	if allDay {
		t, _ := time.ParseInLocation(time.DateOnly, v, time.Local)
		return t
	}
	t, _ := time.Parse(time.RFC3339, v)
	return t
}

func formatAny(t time.Time, allDay bool) string {
	if allDay {
		return t.In(time.Local).Format(time.DateOnly)
	}
	return t.Format(time.RFC3339)
}

// MoveEventToCalendar moves an event to another calendar of the same account.
func (s *CalendarService) MoveEventToCalendar(accountID, calendarID, eventID, destinationID string) (model.CalendarEvent, error) {
	from, err := s.writableCalendar(accountID, calendarID)
	if err != nil {
		return model.CalendarEvent{}, userError(err)
	}
	to, err := s.writableCalendar(from.AccountID, destinationID)
	if err != nil {
		return model.CalendarEvent{}, userError(errors.New("Events can only move between calendars of the same Google account"))
	}
	raw, err := s.store.EventRaw(from.AccountID, from.ID, eventID)
	if err != nil {
		return model.CalendarEvent{}, userError(err)
	}
	if model.Str(raw, "recurringEventId") != "" {
		return model.CalendarEvent{}, errors.New("Move the whole series from its first event")
	}
	pendingCreate, _ := s.store.HasPendingCreate(from.AccountID, from.ID, eventID)
	if pendingCreate {
		// Not on Google yet: re-target the queued insert instead.
		_ = s.store.DropMutations(from.AccountID, from.ID, eventID)
		_ = s.store.DeleteEventLocal(from.AccountID, from.ID, eventID, false)
		if _, err := s.store.UpsertEvent(from.AccountID, to.ID, raw, true); err != nil {
			return model.CalendarEvent{}, userError(err)
		}
		if _, err := s.store.Enqueue(store.Mutation{AccountID: from.AccountID, CalendarID: to.ID, EventID: eventID, Operation: "create", Payload: createPayload(raw, "")}, 0); err != nil {
			return model.CalendarEvent{}, userError(err)
		}
	} else {
		_ = s.store.DeleteEventLocal(from.AccountID, from.ID, eventID, true)
		if _, err := s.store.UpsertEvent(from.AccountID, to.ID, raw, true); err != nil {
			return model.CalendarEvent{}, userError(err)
		}
		if _, err := s.store.Enqueue(store.Mutation{AccountID: from.AccountID, CalendarID: from.ID, EventID: eventID, Operation: "move", Payload: model.JSON{"destination": to.ID}}, 0); err != nil {
			return model.CalendarEvent{}, userError(err)
		}
	}
	s.engine.FlushSoon(800 * time.Millisecond)
	ev, err := s.store.Event(from.AccountID, to.ID, eventID)
	return ev, userError(err)
}

// DeleteEvent removes an event. scope is "this", "following" or "all" for
// recurring events. It returns a token for UndoDelete.
func (s *CalendarService) DeleteEvent(accountID, calendarID, eventID, scope, sendUpdates string) (int64, error) {
	cal, err := s.writableCalendar(accountID, calendarID)
	if err != nil {
		return 0, userError(err)
	}
	raw, err := s.store.EventRaw(cal.AccountID, cal.ID, eventID)
	if err != nil {
		return 0, userError(err)
	}
	seriesID := model.Str(raw, "recurringEventId")
	pendingCreate, _ := s.store.HasPendingCreate(cal.AccountID, cal.ID, eventID)
	if pendingCreate {
		// Never reached Google: just forget it.
		if err := s.store.DropMutations(cal.AccountID, cal.ID, eventID); err != nil {
			return 0, userError(err)
		}
		return 0, userError(s.store.DeleteEventLocal(cal.AccountID, cal.ID, eventID, false))
	}
	m := store.Mutation{AccountID: cal.AccountID, CalendarID: cal.ID, EventID: eventID, Operation: "delete", BaseEtag: model.Str(raw, "etag")}
	switch {
	case seriesID != "" && scope == "all":
		m.EventID, m.BaseEtag = seriesID, ""
		err = s.store.DeleteSeriesLocal(cal.AccountID, cal.ID, seriesID, true)
	case seriesID != "" && scope == "following":
		start, allDay := model.GoogleTime(model.Obj(raw, "originalStartTime"))
		if start == "" {
			start, allDay = model.GoogleTime(model.Obj(raw, "start"))
		}
		m.EventID, m.BaseEtag, m.Operation = seriesID, "", "update"
		m.Payload = model.JSON{"_truncateBefore": start, "_truncateAllDay": allDay}
		err = s.deleteFollowingLocal(cal, seriesID, parseAny(start, allDay))
	default:
		err = s.store.DeleteEventLocal(cal.AccountID, cal.ID, eventID, true)
	}
	if err != nil {
		return 0, userError(err)
	}
	if m.Payload == nil {
		m.Payload = model.JSON{}
	}
	setSendUpdates(m.Payload, sendUpdates)
	id, err := s.store.Enqueue(m, undoWindow)
	if err != nil {
		return 0, userError(err)
	}
	s.engine.FlushSoon(undoWindow + 300*time.Millisecond)
	return id, nil
}

func (s *CalendarService) deleteFollowingLocal(cal model.Calendar, seriesID string, from time.Time) error {
	instances, err := s.store.SeriesInstances(cal.AccountID, cal.ID, seriesID)
	if err != nil {
		return err
	}
	for _, inst := range instances {
		st, allDay := model.GoogleTime(model.Obj(inst, "start"))
		if !parseAny(st, allDay).Before(from) {
			if err := s.store.DeleteEventLocal(cal.AccountID, cal.ID, model.Str(inst, "id"), true); err != nil {
				return err
			}
		}
	}
	return nil
}

// UndoDelete cancels a delete that has not been uploaded yet.
func (s *CalendarService) UndoDelete(token int64) error {
	if token == 0 {
		return errors.New("This can't be undone")
	}
	m, ok, err := s.store.CancelMutation(token)
	if err != nil {
		return userError(err)
	}
	if !ok {
		return errors.New("It's too late to undo. The event was already deleted.")
	}
	return userError(s.store.RestoreEventLocal(m.AccountID, m.CalendarID, m.EventID))
}

func (s *CalendarService) RespondToEvent(accountID, calendarID, eventID, response, scope string) (model.CalendarEvent, error) {
	switch response {
	case "accepted", "declined", "tentative", "needsAction":
	default:
		return model.CalendarEvent{}, errors.New("unknown response")
	}
	cal, err := s.store.Calendar(accountID, calendarID)
	if err != nil {
		return model.CalendarEvent{}, userError(err)
	}
	raw, err := s.store.EventRaw(cal.AccountID, cal.ID, eventID)
	if err != nil {
		return model.CalendarEvent{}, userError(err)
	}
	targets := []model.JSON{raw}
	target := eventID
	if series := model.Str(raw, "recurringEventId"); series != "" && scope == "all" {
		target = series
		if more, err := s.store.SeriesInstances(cal.AccountID, cal.ID, series); err == nil {
			targets = more
		}
	}
	found := false
	for _, t := range targets {
		for _, a := range model.Arr(t, "attendees") {
			if m, ok := a.(map[string]any); ok && model.Bool(m, "self") {
				m["responseStatus"] = response
				found = true
			}
		}
		if _, err := s.store.UpsertEvent(cal.AccountID, cal.ID, t, true); err != nil {
			return model.CalendarEvent{}, userError(err)
		}
	}
	if !found {
		return model.CalendarEvent{}, errors.New("You're not a guest of this event")
	}
	// The guest list is re-read from Google at upload time so other guests'
	// answers are never overwritten with stale copies.
	if _, err := s.store.Enqueue(store.Mutation{AccountID: cal.AccountID, CalendarID: cal.ID, EventID: target, Operation: "rsvp", Payload: model.JSON{"_rsvp": response}}, 0); err != nil {
		return model.CalendarEvent{}, userError(err)
	}
	s.engine.FlushSoon(500 * time.Millisecond)
	ev, err := s.store.Event(cal.AccountID, cal.ID, eventID)
	return ev, userError(err)
}

// ---- Tasks ------------------------------------------------------------------

func (s *CalendarService) GetTaskLists() ([]model.TaskList, error) {
	lists, err := s.store.TaskLists()
	return lists, userError(err)
}

func (s *CalendarService) CreateTask(ctx context.Context, input model.TaskInput) (model.Task, error) {
	return s.writeTask(ctx, "", input)
}

func (s *CalendarService) UpdateTask(ctx context.Context, taskID string, input model.TaskInput) (model.Task, error) {
	if strings.TrimSpace(taskID) == "" {
		return model.Task{}, errors.New("missing task")
	}
	return s.writeTask(ctx, taskID, input)
}

func (s *CalendarService) writeTask(ctx context.Context, taskID string, input model.TaskInput) (model.Task, error) {
	if err := input.Validate(); err != nil {
		return model.Task{}, userError(err)
	}
	accountID, err := s.store.AccountForTaskList(input.TaskListID)
	if err != nil {
		return model.Task{}, userError(err)
	}
	method, u := http.MethodPost, google.URL(google.TasksAPI, nil, "lists", input.TaskListID, "tasks")
	if taskID != "" {
		method, u = http.MethodPatch, google.URL(google.TasksAPI, nil, "lists", input.TaskListID, "tasks", taskID)
	}
	result, err := s.google.Do(ctx, accountID, method, u, input.GoogleJSON(time.Now()), "")
	if err != nil {
		return model.Task{}, userError(err)
	}
	if result == nil {
		return model.Task{}, errors.New("Google returned an empty task")
	}
	if err := s.store.UpsertTask(accountID, input.TaskListID, result); err != nil {
		return model.Task{}, userError(err)
	}
	t, err := s.store.Task(accountID, input.TaskListID, model.Str(result, "id"))
	return t, userError(err)
}

func (s *CalendarService) DeleteTask(ctx context.Context, taskID, taskListID string) error {
	accountID, err := s.store.AccountForTaskList(taskListID)
	if err != nil {
		return userError(err)
	}
	_, err = s.google.Do(ctx, accountID, http.MethodDelete, google.URL(google.TasksAPI, nil, "lists", taskListID, "tasks", taskID), nil, "")
	if api, ok := google.AsAPIError(err); ok && api.NotFound() {
		err = nil
	}
	if err != nil {
		return userError(err)
	}
	return userError(s.store.DeleteTaskLocal(accountID, taskListID, taskID))
}

// ---- Notes ------------------------------------------------------------------

func (s *CalendarService) GetKeepNotes() ([]model.KeepNote, error) {
	notes, err := s.store.KeepNotes()
	return notes, userError(err)
}

func (s *CalendarService) CreateKeepNote(input model.KeepNoteInput) (model.KeepNote, error) {
	if err := input.Validate(); err != nil {
		return model.KeepNote{}, userError(err)
	}
	n, err := s.store.CreateKeepNote(input)
	return n, userError(err)
}

func (s *CalendarService) UpdateKeepNote(noteID string, input model.KeepNoteInput) (model.KeepNote, error) {
	if err := input.Validate(); err != nil {
		return model.KeepNote{}, userError(err)
	}
	n, err := s.store.UpdateKeepNote(noteID, input)
	return n, userError(err)
}

func (s *CalendarService) DeleteKeepNote(noteID string) error {
	return userError(s.store.DeleteKeepNote(noteID))
}

// ---- Accounts and sign-in ---------------------------------------------------

// StartGoogleAuth runs the browser sign-in. Cancelling the returned promise
// in the frontend cancels the sign-in. loginHint pre-selects an account when
// reconnecting.
func (s *CalendarService) StartGoogleAuth(ctx context.Context, loginHint string) (model.Account, error) {
	if !s.authMu.TryLock() {
		s.CancelGoogleAuth()
		s.authMu.Lock()
	}
	ctx, cancel := context.WithCancel(ctx)
	s.cancelMu.Lock()
	s.cancel = cancel
	s.cancelMu.Unlock()
	defer func() {
		cancel()
		s.cancelMu.Lock()
		s.cancel = nil
		s.cancelMu.Unlock()
		s.authMu.Unlock()
	}()
	progress := func(p model.AuthProgress) { s.desktop.Emit("auth-progress", p) }
	account, err := s.auth.Authorize(ctx, auth.Options{
		LoginHint: loginHint,
		OpenURL:   s.desktop.OpenURL,
		Focus:     s.desktop.ShowWindow,
	}, progress)
	if err != nil {
		if errors.Is(err, auth.ErrCancelled) || errors.Is(err, context.Canceled) {
			progress(model.AuthProgress{Stage: "cancelled"})
		} else {
			progress(model.AuthProgress{Stage: "error", Message: userError(err).Error()})
		}
		return model.Account{}, userError(err)
	}
	if err := s.store.UpsertAccount(account); err != nil {
		return model.Account{}, userError(err)
	}
	progress(model.AuthProgress{Stage: "syncing", Email: account.Email})
	// The first sync runs in the background; the UI fills in as data lands.
	go func() {
		if err := s.engine.SyncAccount(context.Background(), account.ID); err != nil {
			s.desktop.Emit("app-error", userError(err).Error())
		}
		progress(model.AuthProgress{Stage: "done", Email: account.Email})
	}()
	return account, nil
}

func (s *CalendarService) CancelGoogleAuth() {
	s.cancelMu.Lock()
	c := s.cancel
	s.cancelMu.Unlock()
	if c != nil {
		c()
	}
}

func (s *CalendarService) RemoveAccount(ctx context.Context, accountID string) error {
	if err := s.auth.Revoke(ctx, accountID); err != nil {
		return userError(err)
	}
	return userError(s.store.RemoveAccount(accountID))
}

func (s *CalendarService) SyncNow(ctx context.Context) (model.SyncState, error) {
	if err := s.auth.EnsureConfigured(); err != nil {
		return model.SyncState{}, userError(err)
	}
	summary := s.engine.SyncAll(ctx)
	state, err := s.store.SyncOverview()
	if err != nil {
		return state, userError(err)
	}
	if len(summary.Errors) > 0 && state.Status == "idle" {
		state.Status, state.Message = "error", strings.Join(summary.Errors, "; ")
	}
	return state, nil
}

// ---- Preferences ------------------------------------------------------------

func (s *CalendarService) UpdatePreferences(input model.Preferences) (model.Preferences, error) {
	s.prefsMu.Lock()
	defer s.prefsMu.Unlock()
	input.Normalize()
	if err := input.Validate(); err != nil {
		return model.Preferences{}, userError(err)
	}
	current, err := s.store.Preferences()
	if err != nil {
		return model.Preferences{}, userError(err)
	}
	if current.Autostart != input.Autostart {
		if err := s.desktop.SetAutostart(input.Autostart); err != nil {
			return model.Preferences{}, fmt.Errorf("couldn't change launch at startup: %w", err)
		}
	}
	if err := s.store.SetPreferences(input); err != nil {
		if current.Autostart != input.Autostart {
			_ = s.desktop.SetAutostart(current.Autostart)
		}
		return model.Preferences{}, userError(err)
	}
	s.desktop.SetRunInBackground(input.RunInBackground)
	s.auth.SetClientID(input.GoogleClientID)
	if input.ShowTasks && !current.ShowTasks {
		s.engine.SyncSoon()
	}
	if input.BackgroundImage != current.BackgroundImage {
		s.pruneBackgrounds(input.BackgroundImage)
	}
	return input, nil
}

// SetCalendarVisibility shows or hides a calendar, like the sidebar
// checkboxes in Google Calendar.
func (s *CalendarService) SetCalendarVisibility(calendarID string, visible bool) (model.Preferences, error) {
	s.prefsMu.Lock()
	defer s.prefsMu.Unlock()
	prefs, err := s.store.Preferences()
	if err != nil {
		return prefs, userError(err)
	}
	remove := func(list []string) []string {
		return slices.DeleteFunc(slices.Clone(list), func(id string) bool { return id == calendarID })
	}
	prefs.HiddenCalendarIDs = remove(prefs.HiddenCalendarIDs)
	prefs.SelectedCalendarIDs = remove(prefs.SelectedCalendarIDs)
	if visible {
		prefs.SelectedCalendarIDs = append(prefs.SelectedCalendarIDs, calendarID)
	} else {
		prefs.HiddenCalendarIDs = append(prefs.HiddenCalendarIDs, calendarID)
	}
	if err := s.store.SetPreferences(prefs); err != nil {
		return prefs, userError(err)
	}
	if visible {
		s.engine.SyncSoon() // a calendar hidden until now may not be cached yet
	}
	return prefs, nil
}

func (s *CalendarService) UpdateGoogleOAuthConfiguration(clientID, clientSecret string) (model.OAuthConfiguration, error) {
	s.prefsMu.Lock()
	defer s.prefsMu.Unlock()
	prefs, err := s.store.Preferences()
	if err != nil {
		return model.OAuthConfiguration{}, userError(err)
	}
	prefs.GoogleClientID = strings.TrimSpace(clientID)
	if err := prefs.Validate(); err != nil {
		return model.OAuthConfiguration{}, userError(err)
	}
	if strings.TrimSpace(clientSecret) == "" && !s.auth.Configuration().ClientSecretConfigured {
		return model.OAuthConfiguration{}, errors.New("Add the client secret too")
	}
	if strings.TrimSpace(clientSecret) != "" {
		if err := s.auth.SetClientSecret(clientSecret); err != nil {
			return model.OAuthConfiguration{}, userError(err)
		}
	}
	if err := s.store.SetPreferences(prefs); err != nil {
		return model.OAuthConfiguration{}, userError(err)
	}
	s.auth.SetClientID(prefs.GoogleClientID)
	return s.auth.Configuration(), nil
}

// ImportOAuthClientFile reads the client_secret_*.json file Google Cloud
// Console downloads for a Desktop app client.
func (s *CalendarService) ImportOAuthClientFile(contents string) (model.OAuthConfiguration, error) {
	var file struct {
		Installed *struct {
			ClientID     string `json:"client_id"`
			ClientSecret string `json:"client_secret"`
		} `json:"installed"`
		Web *struct {
			ClientID string `json:"client_id"`
		} `json:"web"`
	}
	if err := json.Unmarshal([]byte(contents), &file); err != nil {
		return model.OAuthConfiguration{}, errors.New("That isn't a Google OAuth client file. Download the JSON from Google Cloud Console → Credentials.")
	}
	if file.Installed == nil {
		if file.Web != nil {
			return model.OAuthConfiguration{}, errors.New("That client is a Web application. Create a Desktop app client instead.")
		}
		return model.OAuthConfiguration{}, errors.New("That file doesn't contain a Desktop app OAuth client.")
	}
	return s.UpdateGoogleOAuthConfiguration(file.Installed.ClientID, file.Installed.ClientSecret)
}

// ---- Background images ------------------------------------------------------

func (s *CalendarService) backgroundDir() string { return filepath.Join(s.dataDir, "backgrounds") }

// ImportBackgroundImage stores a picked image (base64) and returns its
// preference value.
func (s *CalendarService) ImportBackgroundImage(data, extension string) (string, error) {
	ext := strings.ToLower(strings.TrimPrefix(extension, "."))
	if !model.IsBackgroundExtension(ext) {
		return "", errors.New("Use a PNG, JPEG, WebP, GIF, AVIF or BMP image")
	}
	bytes, err := base64.StdEncoding.DecodeString(data)
	if err != nil || len(bytes) == 0 {
		return "", errors.New("That image couldn't be read")
	}
	if len(bytes) > 25<<20 {
		return "", errors.New("Images must be 25 MB or smaller")
	}
	if err := os.MkdirAll(s.backgroundDir(), 0o755); err != nil {
		return "", err
	}
	name := uuid.NewString() + "." + ext
	if err := os.WriteFile(filepath.Join(s.backgroundDir(), name), bytes, 0o644); err != nil {
		return "", err
	}
	return model.LocalBackgroundPrefix + name, nil
}

func (s *CalendarService) pruneBackgrounds(keep string) {
	keepName, _ := strings.CutPrefix(keep, model.LocalBackgroundPrefix)
	entries, err := os.ReadDir(s.backgroundDir())
	if err != nil {
		return
	}
	for _, e := range entries {
		if model.IsStoredBackgroundName(e.Name()) && e.Name() != keepName {
			_ = os.Remove(filepath.Join(s.backgroundDir(), e.Name()))
		}
	}
}

// ServeHTTP serves stored background images at /backgrounds/<name>.
func (s *CalendarService) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	name := filepath.Base(r.URL.Path)
	if !model.IsStoredBackgroundName(name) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	http.ServeFile(w, r, filepath.Join(s.backgroundDir(), name))
}

// ---- Desktop ----------------------------------------------------------------

// OpenURL opens an https link in the default browser.
func (s *CalendarService) OpenURL(link string) error {
	u, err := url.Parse(link)
	if err != nil || (u.Scheme != "https" && u.Scheme != "mailto") {
		return errors.New("Only https links can be opened")
	}
	return s.desktop.OpenURL(link)
}

func (s *CalendarService) AppVersion() string { return version }

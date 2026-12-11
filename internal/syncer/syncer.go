// Package syncer keeps the local cache and Google in step: it uploads queued
// changes and pulls incremental changes with sync tokens.
package syncer

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/Jishnu-Prasad888/calendar/internal/google"
	"github.com/Jishnu-Prasad888/calendar/internal/model"
	"github.com/Jishnu-Prasad888/calendar/internal/store"
)

// How far around today a full event sync reaches. Incremental syncs keep the
// same window; it is re-anchored by a periodic full sync.
const (
	windowPast    = 365 * 24 * time.Hour
	windowFuture  = 3 * 365 * 24 * time.Hour
	windowRefresh = 30 * 24 * time.Hour
)

// Events the engine reports to the UI.
type Notifier interface {
	SyncState(model.SyncState)
	DataChanged(kinds []string)
	Error(message string)
}

type Engine struct {
	store  *store.Store
	google *google.Client
	notify Notifier

	mu      sync.Mutex // one sync at a time
	kick    chan time.Duration
	trigger chan struct{}
}

func New(s *store.Store, g *google.Client, n Notifier) *Engine {
	return &Engine{store: s, google: g, notify: n, kick: make(chan time.Duration, 16), trigger: make(chan struct{}, 1)}
}

// FlushSoon uploads queued changes after delay. Each local edit calls it, so
// changes reach Google within seconds instead of at the next periodic sync.
func (e *Engine) FlushSoon(delay time.Duration) {
	select {
	case e.kick <- delay:
	default:
	}
}

// SyncSoon requests a full sync in the background.
func (e *Engine) SyncSoon() {
	select {
	case e.trigger <- struct{}{}:
	default:
	}
}

// Run drives periodic syncs and queued uploads until ctx ends.
func (e *Engine) Run(ctx context.Context, interval func() time.Duration) {
	flush := time.NewTimer(time.Hour)
	flush.Stop()
	flushAt := time.Time{}
	schedule := func(d time.Duration) {
		at := time.Now().Add(d)
		if !flushAt.IsZero() && flushAt.Before(at) {
			return
		}
		flushAt = at
		flush.Reset(d)
	}
	// Pick up anything queued before the app last quit.
	if next, ok, _ := e.store.NextMutationDue(); ok {
		schedule(max(time.Until(next), 2*time.Second))
	}
	lastSync := time.Now()
	tick := time.NewTicker(30 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case d := <-e.kick:
			schedule(d)
		case <-e.trigger:
			e.SyncAll(ctx)
			lastSync = time.Now()
		case <-flush.C:
			flushAt = time.Time{}
			e.Flush(ctx)
			if next, ok, _ := e.store.NextMutationDue(); ok {
				schedule(max(time.Until(next), time.Second))
			}
		case <-tick.C:
			if time.Since(lastSync) >= interval() {
				e.SyncAll(ctx)
				lastSync = time.Now()
			}
		}
	}
}

// Flush uploads due mutations without pulling remote changes.
func (e *Engine) Flush(ctx context.Context) {
	e.mu.Lock()
	defer e.mu.Unlock()
	summary := &model.SyncSummary{}
	e.processMutations(ctx, summary)
	if summary.MutationsApplied > 0 {
		e.notify.DataChanged([]string{"events"})
	}
	for _, msg := range summary.Errors {
		e.notify.Error(msg)
	}
}

// SyncAll uploads queued changes, then pulls every account.
func (e *Engine) SyncAll(ctx context.Context) model.SyncSummary {
	e.mu.Lock()
	defer e.mu.Unlock()
	current, _ := e.store.SyncOverview()
	e.notify.SyncState(model.SyncState{Status: "syncing", LastSyncedAt: current.LastSyncedAt})

	summary := model.SyncSummary{Errors: []string{}}
	e.processMutations(ctx, &summary)
	accounts, err := e.store.Accounts()
	if err != nil {
		summary.Errors = append(summary.Errors, err.Error())
	}
	prefs, _ := e.store.Preferences()
	for _, acc := range accounts {
		if acc.NeedsReauth {
			continue
		}
		if err := e.syncAccount(ctx, acc, prefs, &summary); err != nil {
			status, msg := "error", err.Error()
			if api, ok := google.AsAPIError(err); ok {
				switch {
				case api.Offline():
					status, msg = "offline", "You're offline. Changes will sync when you reconnect."
				case api.AuthRevoked():
					msg = acc.Email + " needs to be reconnected"
				}
			}
			if errors.Is(err, context.Canceled) {
				status, msg = "idle", ""
			}
			_ = e.store.SetSyncState(acc.ID, "account", "", "", status, msg)
			if msg != "" {
				summary.Errors = append(summary.Errors, msg)
			}
			continue
		}
		summary.AccountsSynced++
	}
	state, err := e.store.SyncOverview()
	if err != nil {
		state = model.SyncState{Status: "error", Message: err.Error()}
	}
	e.notify.SyncState(state)
	kinds := []string{"calendars"}
	if summary.EventsChanged > 0 || summary.MutationsApplied > 0 || summary.CalendarsChanged > 0 {
		kinds = append(kinds, "events")
	}
	if summary.TasksChanged > 0 {
		kinds = append(kinds, "tasks")
	}
	e.notify.DataChanged(kinds)
	return summary
}

// SyncAccount pulls one account; used right after sign-in.
func (e *Engine) SyncAccount(ctx context.Context, accountID string) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	acc, err := e.store.Account(accountID)
	if err != nil {
		return err
	}
	prefs, _ := e.store.Preferences()
	summary := model.SyncSummary{}
	err = e.syncAccount(ctx, acc, prefs, &summary)
	state, _ := e.store.SyncOverview()
	e.notify.SyncState(state)
	e.notify.DataChanged([]string{"calendars", "events", "tasks"})
	return err
}

func (e *Engine) syncAccount(ctx context.Context, acc model.Account, prefs model.Preferences, summary *model.SyncSummary) error {
	_ = e.store.SetSyncState(acc.ID, "account", "", "", "syncing", "")
	changed, err := e.syncCalendars(ctx, acc.ID)
	if err != nil {
		return err
	}
	summary.CalendarsChanged += changed
	cals, err := e.store.Calendars()
	if err != nil {
		return err
	}
	var calErrors []string
	for _, cal := range cals {
		if cal.AccountID != acc.ID || !CalendarVisible(cal, prefs) {
			continue
		}
		n, err := e.syncEvents(ctx, acc.ID, cal.ID)
		if err != nil {
			if api, ok := google.AsAPIError(err); ok && (api.Offline() || api.AuthRevoked()) {
				return err
			}
			if errors.Is(err, context.Canceled) {
				return err
			}
			// One broken calendar must not stop the others from syncing.
			calErrors = append(calErrors, fmt.Sprintf("%s: %v", cal.Name, err))
			continue
		}
		summary.EventsChanged += n
	}
	if prefs.ShowTasks {
		n, err := e.syncTasks(ctx, acc.ID)
		if err != nil {
			if api, ok := google.AsAPIError(err); ok && (api.Status == http.StatusForbidden || api.Status == http.StatusUnauthorized) && !api.AuthRevoked() {
				// The user did not grant Tasks access; Tasks just stays empty.
			} else if api, ok := google.AsAPIError(err); ok && api.Offline() {
				return err
			} else if !errors.Is(err, context.Canceled) {
				calErrors = append(calErrors, "Tasks: "+err.Error())
			}
		}
		summary.TasksChanged += n
	}
	if len(calErrors) > 0 {
		msg := strings.Join(calErrors, "; ")
		summary.Errors = append(summary.Errors, msg)
		return e.store.SetSyncState(acc.ID, "account", "", "", "error", msg)
	}
	return e.store.SetSyncState(acc.ID, "account", "", "", "idle", "")
}

// CalendarVisible applies the user's sidebar choices on top of the calendar
// list's own "selected" flag.
func CalendarVisible(cal model.Calendar, prefs model.Preferences) bool {
	for _, id := range prefs.HiddenCalendarIDs {
		if id == cal.ID {
			return false
		}
	}
	for _, id := range prefs.SelectedCalendarIDs {
		if id == cal.ID {
			return true
		}
	}
	return cal.Visible
}

func (e *Engine) syncCalendars(ctx context.Context, accountID string) (int, error) {
	token, err := e.store.SyncToken(accountID, "calendarList", "")
	if err != nil {
		return 0, err
	}
	q := url.Values{"maxResults": {"250"}, "showDeleted": {"true"}, "showHidden": {"true"}}
	if token != "" {
		q.Set("syncToken", token)
	}
	items, next, err := e.google.Pages(ctx, accountID, google.CalendarAPI, q, "users", "me", "calendarList")
	if api, ok := google.AsAPIError(err); ok && api.Gone() && token != "" {
		_ = e.store.ClearSyncToken(accountID, "calendarList", "")
		token = ""
		q.Del("syncToken")
		items, next, err = e.google.Pages(ctx, accountID, google.CalendarAPI, q, "users", "me", "calendarList")
	}
	if err != nil {
		return 0, err
	}
	changed := 0
	var keep []string
	for _, item := range items {
		if !model.Bool(item, "deleted") {
			keep = append(keep, model.Str(item, "id"))
		}
		did, err := e.store.UpsertCalendar(accountID, item)
		if err != nil {
			return changed, err
		}
		if did {
			changed++
		}
	}
	if token == "" {
		if err := e.store.MarkMissingCalendarsDeleted(accountID, keep); err != nil {
			return changed, err
		}
	}
	return changed, e.store.SetSyncState(accountID, "calendarList", "", next, "idle", "")
}

func (e *Engine) syncEvents(ctx context.Context, accountID, calendarID string) (int, error) {
	token, err := e.store.SyncToken(accountID, "events", calendarID)
	if err != nil {
		return 0, err
	}
	anchor, _ := e.store.SyncToken(accountID, "eventsWindow", calendarID)
	anchorTime, perr := time.Parse(time.RFC3339, anchor)
	if token != "" && (perr != nil || time.Since(anchorTime) > windowRefresh) {
		// Re-anchor the window so it keeps covering the next three years.
		token = ""
	}
	full := token == ""
	nowT := time.Now().UTC().Truncate(time.Hour)
	from, to := nowT.Add(-windowPast), nowT.Add(windowFuture)
	fetch := func(token string) ([]model.JSON, string, error) {
		q := url.Values{"maxResults": {"2500"}, "singleEvents": {"true"}, "showDeleted": {"true"}}
		if token != "" {
			q.Set("syncToken", token)
		} else {
			q.Set("timeMin", from.Format(time.RFC3339))
			q.Set("timeMax", to.Format(time.RFC3339))
		}
		return e.google.Pages(ctx, accountID, google.CalendarAPI, q, "calendars", calendarID, "events")
	}
	items, next, err := fetch(token)
	if api, ok := google.AsAPIError(err); ok && api.Gone() && token != "" {
		full = true
		items, next, err = fetch("")
	}
	if err != nil {
		return 0, err
	}
	changed, active, err := e.store.ApplyRemoteEvents(accountID, calendarID, items)
	if err != nil {
		return changed, err
	}
	if full {
		if err := e.store.MarkMissingEventsDeleted(accountID, calendarID, active, from, to); err != nil {
			return changed, err
		}
		_ = e.store.SetSyncState(accountID, "eventsWindow", calendarID, nowT.Format(time.RFC3339), "idle", "")
	}
	return changed, e.store.SetSyncState(accountID, "events", calendarID, next, "idle", "")
}

func (e *Engine) syncTasks(ctx context.Context, accountID string) (int, error) {
	lists, _, err := e.google.Pages(ctx, accountID, google.TasksAPI, url.Values{"maxResults": {"100"}}, "users", "@me", "lists")
	if err != nil {
		return 0, err
	}
	var all []store.TaskListWithTasks
	for _, l := range lists {
		id := model.Str(l, "id")
		if id == "" {
			continue
		}
		tasks, _, err := e.google.Pages(ctx, accountID, google.TasksAPI,
			url.Values{"maxResults": {"100"}, "showCompleted": {"true"}, "showHidden": {"true"}}, "lists", id, "tasks")
		if err != nil {
			return 0, err
		}
		all = append(all, store.TaskListWithTasks{List: l, Tasks: tasks})
	}
	n, err := e.store.ReplaceTaskLists(accountID, all)
	if err != nil {
		return 0, err
	}
	return n, e.store.SetSyncState(accountID, "tasks", "", "", "idle", "")
}

// ---- Uploading local changes -----------------------------------------------

func eventURL(calendarID, eventID string, q url.Values) string {
	if eventID == "" {
		return google.URL(google.CalendarAPI, q, "calendars", calendarID, "events")
	}
	return google.URL(google.CalendarAPI, q, "calendars", calendarID, "events", eventID)
}

func (e *Engine) processMutations(ctx context.Context, summary *model.SyncSummary) {
	due, err := e.store.DueMutations()
	if err != nil {
		summary.Errors = append(summary.Errors, err.Error())
		return
	}
	skip := map[string]bool{}
	for _, m := range due {
		if ctx.Err() != nil {
			return
		}
		key := m.AccountID + "\x00" + m.CalendarID + "\x00" + m.EventID
		if skip[key] || skip[m.AccountID] {
			continue
		}
		err := e.applyMutation(ctx, m)
		if err == nil {
			summary.MutationsApplied++
			continue
		}
		api, isAPI := google.AsAPIError(err)
		switch {
		case isAPI && api.Offline():
			_ = e.store.MutationRetry(m, err.Error())
			return // no point trying the rest while offline
		case isAPI && api.AuthRevoked():
			_ = e.store.MutationRetry(m, err.Error())
			skip[m.AccountID] = true
		case errors.Is(err, context.Canceled):
			return
		case isAPI && api.Transient():
			_ = e.store.MutationRetry(m, err.Error())
			skip[key] = true // keep this event's changes in order
		default:
			// Google rejected the change permanently. Drop this event's queue
			// and restore Google's version so the UI shows the truth.
			skip[key] = true
			summary.Errors = append(summary.Errors, e.rejected(ctx, m, err))
		}
	}
}

func (e *Engine) rejected(ctx context.Context, m store.Mutation, cause error) string {
	_ = e.store.DropMutations(m.AccountID, m.CalendarID, m.EventID)
	title := "An event"
	if raw, err := e.store.EventRaw(m.AccountID, m.CalendarID, m.EventID); err == nil && model.Str(raw, "summary") != "" {
		title = "“" + model.Str(raw, "summary") + "”"
	}
	remote, err := e.google.Get(ctx, m.AccountID, eventURL(m.CalendarID, m.EventID, nil))
	if err == nil && model.Str(remote, "status") != "cancelled" {
		_, _ = e.store.UpsertEvent(m.AccountID, m.CalendarID, remote, false)
	} else if api, ok := google.AsAPIError(err); (ok && (api.NotFound() || api.Gone())) || (err == nil) {
		_ = e.store.DeleteEventLocal(m.AccountID, m.CalendarID, m.EventID, false)
	}
	log.Printf("mutation %d (%s) rejected: %v", m.ID, m.Operation, cause)
	verb := map[string]string{"create": "added", "update": "saved", "rsvp": "updated", "delete": "deleted", "move": "moved"}[m.Operation]
	if verb == "" {
		verb = "saved"
	}
	return fmt.Sprintf("%s couldn't be %s: %s", title, verb, cleanMessage(cause))
}

func cleanMessage(err error) string {
	if api, ok := google.AsAPIError(err); ok {
		return api.Message
	}
	return err.Error()
}

func splitMeta(payload model.JSON) (model.JSON, url.Values) {
	q := url.Values{"conferenceDataVersion": {"1"}}
	if payload == nil {
		return nil, q
	}
	body := model.JSON{}
	for k, v := range payload {
		if k == "_sendUpdates" {
			if s, ok := v.(string); ok && s != "" {
				q.Set("sendUpdates", s)
			}
			continue
		}
		body[k] = v
	}
	return body, q
}

func (e *Engine) applyMutation(ctx context.Context, m store.Mutation) error {
	body, q := splitMeta(m.Payload)
	var result model.JSON
	var err error
	switch m.Operation {
	case "create":
		result, err = e.google.Do(ctx, m.AccountID, http.MethodPost, eventURL(m.CalendarID, "", q), body, "")
		if api, ok := google.AsAPIError(err); ok && api.Status == http.StatusConflict {
			// The insert reached Google earlier but its reply was lost: the
			// client-made ID already exists, so fetch it instead.
			result, err = e.google.Get(ctx, m.AccountID, eventURL(m.CalendarID, m.EventID, nil))
		}
	case "update", "rsvp":
		if m.Operation == "rsvp" {
			q.Del("conferenceDataVersion")
		}
		etag := m.BaseEtag
		if needsRemote(body) {
			remote, err := e.google.Get(ctx, m.AccountID, eventURL(m.CalendarID, m.EventID, nil))
			if err != nil {
				return err
			}
			if body, err = resolveDynamic(body, remote); err != nil {
				return err
			}
			etag = model.Str(remote, "etag")
			if len(body) == 0 {
				return e.store.MutationSucceeded(m, etag)
			}
		}
		result, err = e.google.Do(ctx, m.AccountID, http.MethodPatch, eventURL(m.CalendarID, m.EventID, q), body, etag)
		if api, ok := google.AsAPIError(err); ok && api.Status == http.StatusPreconditionFailed {
			// Someone changed the event in the meantime. The patch only holds
			// the fields this user edited, so apply it on top of their version.
			result, err = e.google.Do(ctx, m.AccountID, http.MethodPatch, eventURL(m.CalendarID, m.EventID, q), body, "")
		}
	case "delete":
		dq := url.Values{}
		if s := q.Get("sendUpdates"); s != "" {
			dq.Set("sendUpdates", s)
		}
		_, err = e.google.Do(ctx, m.AccountID, http.MethodDelete, eventURL(m.CalendarID, m.EventID, dq), nil, "")
		if api, ok := google.AsAPIError(err); ok && (api.NotFound() || api.Gone()) {
			err = nil // already gone
		}
		if err == nil {
			if err := e.store.MutationSucceeded(m, ""); err != nil {
				return err
			}
			return e.store.DeleteSeriesLocal(m.AccountID, m.CalendarID, m.EventID, false)
		}
		return err
	case "move":
		dest := model.Str(body, "destination")
		mq := url.Values{"destination": {dest}}
		if s := q.Get("sendUpdates"); s != "" {
			mq.Set("sendUpdates", s)
		}
		result, err = e.google.Do(ctx, m.AccountID, http.MethodPost,
			google.URL(google.CalendarAPI, mq, "calendars", m.CalendarID, "events", m.EventID, "move"), nil, "")
		if err == nil {
			if err := e.store.MutationSucceeded(m, ""); err != nil {
				return err
			}
			_ = e.store.DeleteEventLocal(m.AccountID, m.CalendarID, m.EventID, false)
			if result != nil {
				_, _ = e.store.UpsertEvent(m.AccountID, dest, result, false)
			}
			return nil
		}
		return err
	default:
		_ = e.store.DropMutations(m.AccountID, m.CalendarID, m.EventID)
		return fmt.Errorf("unknown queued operation %q", m.Operation)
	}
	if err != nil {
		return err
	}
	if err := e.store.MutationSucceeded(m, model.Str(result, "etag")); err != nil {
		return err
	}
	if result != nil {
		more, _ := e.store.HasMutations(m.AccountID, m.CalendarID, m.EventID)
		if !more {
			if model.Str(result, "recurringEventId") == "" && len(model.Arr(result, "recurrence")) > 0 {
				// A series master. The cache holds expanded instances (sync uses
				// singleEvents), so drop the placeholder and pull the instances.
				_ = e.store.DeleteEventLocal(m.AccountID, m.CalendarID, m.EventID, false)
				e.SyncSoon()
			} else {
				_, _ = e.store.UpsertEvent(m.AccountID, m.CalendarID, result, false)
			}
		}
	}
	return nil
}

// Package model holds the types exchanged with the frontend and the helpers
// that translate between them and Google's JSON resources.
package model

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

type Account struct {
	ID          string `json:"id"`
	Email       string `json:"email"`
	DisplayName string `json:"displayName"`
	AvatarURL   string `json:"avatarUrl,omitempty"`
	Connected   bool   `json:"connected"`
	// NeedsReauth is set when Google rejected the stored refresh token, for
	// example after the user revoked access. The account stays listed so it
	// can be reconnected without losing its local data.
	NeedsReauth bool `json:"needsReauth"`
}

type Calendar struct {
	ID               string     `json:"id"`
	AccountID        string     `json:"accountId"`
	Name             string     `json:"name"`
	Description      string     `json:"description,omitempty"`
	Color            string     `json:"color"`
	BackgroundColor  string     `json:"backgroundColor,omitempty"`
	AccessRole       string     `json:"accessRole"`
	Primary          bool       `json:"primary"`
	Visible          bool       `json:"visible"`
	ReadOnly         bool       `json:"readOnly"`
	TimeZone         string     `json:"timeZone,omitempty"`
	DefaultReminders []Reminder `json:"defaultReminders"`
}

type Attendee struct {
	Email          string `json:"email"`
	DisplayName    string `json:"displayName,omitempty"`
	ResponseStatus string `json:"responseStatus"`
	Organizer      bool   `json:"organizer,omitempty"`
	Self           bool   `json:"self,omitempty"`
	Optional       bool   `json:"optional,omitempty"`
	Resource       bool   `json:"resource,omitempty"`
}

type Reminder struct {
	Method  string `json:"method"`
	Minutes int    `json:"minutes"`
}

type Person struct {
	Email       string `json:"email,omitempty"`
	DisplayName string `json:"displayName,omitempty"`
	Self        bool   `json:"self,omitempty"`
}

type CalendarEvent struct {
	ID                  string     `json:"id"`
	CalendarID          string     `json:"calendarId"`
	AccountID           string     `json:"accountId"`
	Title               string     `json:"title"`
	Description         string     `json:"description,omitempty"`
	Location            string     `json:"location,omitempty"`
	Start               string     `json:"start"`
	End                 string     `json:"end"`
	AllDay              bool       `json:"allDay"`
	TimeZone            string     `json:"timeZone,omitempty"`
	Color               string     `json:"color,omitempty"`
	ColorID             string     `json:"colorId,omitempty"`
	Status              string     `json:"status"`
	ReadOnly            bool       `json:"readOnly"`
	Attendees           []Attendee `json:"attendees"`
	Reminders           []Reminder `json:"reminders"`
	UseDefaultReminders bool       `json:"useDefaultReminders"`
	Recurrence          []string   `json:"recurrence"`
	RecurringEventID    string     `json:"recurringEventId,omitempty"`
	Privacy             string     `json:"privacy"`
	Availability        string     `json:"availability"`
	GoogleMeet          bool       `json:"googleMeet"`
	MeetLink            string     `json:"meetLink,omitempty"`
	HTMLLink            string     `json:"htmlLink,omitempty"`
	Organizer           *Person    `json:"organizer,omitempty"`
	GuestsCanModify     bool       `json:"guestsCanModify"`
	GuestsCanInvite     bool       `json:"guestsCanInviteOthers"`
	GuestsCanSeeOthers  bool       `json:"guestsCanSeeOtherGuests"`
	IsOrganizer         bool       `json:"isOrganizer"`
	EventType           string     `json:"eventType,omitempty"`
	Etag                string     `json:"etag,omitempty"`
	Pending             bool       `json:"pending"`
}

type EventInput struct {
	CalendarID  string     `json:"calendarId"`
	Title       string     `json:"title"`
	Description string     `json:"description,omitempty"`
	Location    string     `json:"location,omitempty"`
	Start       string     `json:"start"`
	End         string     `json:"end"`
	AllDay      bool       `json:"allDay"`
	TimeZone    string     `json:"timeZone,omitempty"`
	Attendees   []string   `json:"attendees"`
	Reminders   []Reminder `json:"reminders"`
	// UseDefaultReminders keeps the calendar's own notification defaults
	// instead of Reminders, which is what Google does for a new event.
	UseDefaultReminders bool     `json:"useDefaultReminders"`
	Recurrence          []string `json:"recurrence"`
	Privacy             string   `json:"privacy"`
	Availability        string   `json:"availability"`
	GoogleMeet          bool     `json:"googleMeet"`
	ColorID             string   `json:"colorId,omitempty"`
	GuestsCanModify     bool     `json:"guestsCanModify"`
	GuestsCanInvite     *bool    `json:"guestsCanInviteOthers,omitempty"`
	GuestsCanSeeOthers  *bool    `json:"guestsCanSeeOtherGuests,omitempty"`
}

type Task struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Notes       string `json:"notes,omitempty"`
	Status      string `json:"status"`
	Due         string `json:"due,omitempty"`
	Completed   bool   `json:"completed"`
	CompletedAt string `json:"completedAt,omitempty"`
	UpdatedAt   string `json:"updatedAt"`
	ReadOnly    bool   `json:"readOnly"`
}

type TaskInput struct {
	TaskListID string `json:"taskListId"`
	Title      string `json:"title"`
	Notes      string `json:"notes,omitempty"`
	Due        string `json:"due,omitempty"`
	Completed  bool   `json:"completed"`
}

type TaskList struct {
	ID        string `json:"id"`
	AccountID string `json:"accountId"`
	Title     string `json:"title"`
	Tasks     []Task `json:"tasks"`
	ReadOnly  bool   `json:"readOnly"`
}

type KeepNoteItem struct {
	ID      string `json:"id"`
	Text    string `json:"text"`
	Checked bool   `json:"checked"`
	Indent  int    `json:"indent"`
}

type KeepNote struct {
	ID        string         `json:"id"`
	Kind      string         `json:"kind"`
	Title     string         `json:"title"`
	Body      string         `json:"body"`
	Items     []KeepNoteItem `json:"items"`
	Color     string         `json:"color"`
	Pinned    bool           `json:"pinned"`
	Archived  bool           `json:"archived"`
	CreatedAt string         `json:"createdAt"`
	UpdatedAt string         `json:"updatedAt"`
}

type KeepNoteInput struct {
	Kind     string         `json:"kind"`
	Title    string         `json:"title"`
	Body     string         `json:"body"`
	Items    []KeepNoteItem `json:"items"`
	Color    string         `json:"color"`
	Pinned   bool           `json:"pinned"`
	Archived bool           `json:"archived"`
}

type OAuthConfiguration struct {
	ClientID               string `json:"clientId"`
	ClientSecretConfigured bool   `json:"clientSecretConfigured"`
}

type SyncState struct {
	Status       string `json:"status"`
	LastSyncedAt string `json:"lastSyncedAt,omitempty"`
	Message      string `json:"message,omitempty"`
}

type AppSnapshot struct {
	Accounts           []Account          `json:"accounts"`
	Calendars          []Calendar         `json:"calendars"`
	Preferences        Preferences        `json:"preferences"`
	OAuthConfiguration OAuthConfiguration `json:"oauthConfiguration"`
	SyncState          SyncState          `json:"syncState"`
}

type SyncSummary struct {
	AccountsSynced   int      `json:"accountsSynced"`
	CalendarsChanged int      `json:"calendarsChanged"`
	EventsChanged    int      `json:"eventsChanged"`
	TasksChanged     int      `json:"tasksChanged"`
	MutationsApplied int      `json:"mutationsApplied"`
	Errors           []string `json:"errors"`
}

// AuthProgress is emitted while a sign-in is running so the UI can show
// which step the user is on.
type AuthProgress struct {
	Stage   string `json:"stage"` // browser | exchanging | profile | syncing | done | error | cancelled
	URL     string `json:"url,omitempty"`
	Email   string `json:"email,omitempty"`
	Message string `json:"message,omitempty"`
}

// ValidationError is a user-facing input problem.
type ValidationError struct{ Message string }

func (e *ValidationError) Error() string { return e.Message }

func Invalid(format string, args ...any) error {
	return &ValidationError{Message: fmt.Sprintf(format, args...)}
}

var ErrNotFound = errors.New("not found")

func NotFound(what string) error { return fmt.Errorf("%s: %w", what, ErrNotFound) }

// Validate checks an event before it is stored.
func (in *EventInput) Validate() error {
	if strings.TrimSpace(in.CalendarID) == "" {
		return Invalid("Choose a calendar for this event")
	}
	if len(in.Title) > 1024 {
		return Invalid("The title is too long")
	}
	if err := ValidateRange(in.Start, in.End, in.AllDay); err != nil {
		return err
	}
	if in.Privacy != "" && in.Privacy != "default" && in.Privacy != "public" && in.Privacy != "private" && in.Privacy != "confidential" {
		return Invalid("Unknown visibility %q", in.Privacy)
	}
	if in.Availability != "" && in.Availability != "busy" && in.Availability != "free" {
		return Invalid("Unknown availability %q", in.Availability)
	}
	if in.ColorID != "" {
		if _, ok := EventColors[in.ColorID]; !ok {
			return Invalid("Unknown event color")
		}
	}
	return ValidateReminders(in.Reminders)
}

func ValidateReminders(reminders []Reminder) error {
	if len(reminders) > 5 {
		return Invalid("Google allows at most 5 notifications per event")
	}
	for _, r := range reminders {
		if r.Method != "popup" && r.Method != "email" {
			return Invalid("Notifications must be popup or email")
		}
		if r.Minutes < 0 || r.Minutes > 40320 {
			return Invalid("Notifications must be between 0 minutes and 4 weeks before the event")
		}
	}
	return nil
}

// ValidateRange checks an RFC 3339 or all-day YYYY-MM-DD range.
func ValidateRange(start, end string, allDay bool) error {
	if allDay {
		s, err1 := time.Parse(time.DateOnly, start)
		e, err2 := time.Parse(time.DateOnly, end)
		if err1 != nil || err2 != nil || !e.After(s) {
			return Invalid("An all-day event needs an end date after its start date")
		}
		return nil
	}
	s, err1 := time.Parse(time.RFC3339, start)
	e, err2 := time.Parse(time.RFC3339, end)
	if err1 != nil || err2 != nil {
		return Invalid("Event times must be RFC 3339 timestamps")
	}
	if !e.After(s) {
		return Invalid("The event must end after it starts")
	}
	return nil
}

func (in *TaskInput) Validate() error {
	if strings.TrimSpace(in.TaskListID) == "" {
		return Invalid("Choose a task list")
	}
	if strings.TrimSpace(in.Title) == "" {
		return Invalid("Add a title")
	}
	if len([]rune(in.Title)) > 1024 {
		return Invalid("The title must be at most 1024 characters")
	}
	if len([]rune(in.Notes)) > 8192 {
		return Invalid("Notes must be at most 8192 characters")
	}
	if in.Due != "" {
		if _, err := time.Parse(time.DateOnly, in.Due); err != nil || len(in.Due) != 10 {
			return Invalid("The due date must be a YYYY-MM-DD date")
		}
	}
	return nil
}

// GoogleJSON builds the body for a Tasks insert or patch.
func (in *TaskInput) GoogleJSON(now time.Time) map[string]any {
	body := map[string]any{
		"title": in.Title,
		"notes": nil,
		"due":   nil,
	}
	if in.Notes != "" {
		body["notes"] = in.Notes
	}
	if in.Due != "" {
		body["due"] = in.Due + "T00:00:00.000Z"
	}
	if in.Completed {
		body["status"] = "completed"
		body["completed"] = now.UTC().Format("2006-01-02T15:04:05.000Z")
	} else {
		body["status"] = "needsAction"
		body["completed"] = nil
	}
	return body
}

// EventColors is Google Calendar's event palette, keyed by colorId.
var EventColors = map[string]string{
	"1":  "#7986cb", // Lavender
	"2":  "#33b679", // Sage
	"3":  "#8e24aa", // Grape
	"4":  "#e67c73", // Flamingo
	"5":  "#f6bf26", // Banana
	"6":  "#f4511e", // Tangerine
	"7":  "#039be5", // Peacock
	"8":  "#616161", // Graphite
	"9":  "#3f51b5", // Blueberry
	"10": "#0b8043", // Basil
	"11": "#d50000", // Tomato
}

package model

import (
	"strings"
	"time"
)

// JSON is a decoded Google resource. Unknown fields are kept so a round trip
// through the local cache never drops data Google sent.
type JSON = map[string]any

func Str(m JSON, key string) string {
	if v, ok := m[key].(string); ok {
		return v
	}
	return ""
}

func Bool(m JSON, key string) bool {
	v, _ := m[key].(bool)
	return v
}

func Obj(m JSON, key string) JSON {
	v, _ := m[key].(map[string]any)
	return v
}

func Arr(m JSON, key string) []any {
	v, _ := m[key].([]any)
	return v
}

// EventTime builds a Google start/end object. Timed events carry their IANA
// zone: Google rejects recurring events whose times have no time zone, and
// the zone keeps "every Monday at 9" anchored across daylight-saving changes.
// The other field is set to null explicitly because PATCH merges nested
// objects, and an object holding both date and dateTime is rejected.
func EventTime(value string, allDay bool, zone string) JSON {
	if allDay {
		return JSON{"date": value, "dateTime": nil, "timeZone": nil}
	}
	t := JSON{"dateTime": value, "date": nil}
	if zone != "" {
		t["timeZone"] = zone
	} else {
		t["timeZone"] = nil
	}
	return t
}

// GoogleTime returns the date or dateTime of a start/end object.
func GoogleTime(v JSON) (value string, allDay bool) {
	if v == nil {
		return "", false
	}
	if dt := Str(v, "dateTime"); dt != "" {
		return dt, false
	}
	return Str(v, "date"), true
}

// LocalZone returns the IANA name of the machine's time zone, or "" when it
// cannot be determined.
func LocalZone() string {
	if tz := strings.TrimSpace(getenv("TZ")); tz != "" && !strings.HasPrefix(tz, ":") {
		if _, err := time.LoadLocation(tz); err == nil {
			return tz
		}
	}
	if name := systemZoneName(); name != "" {
		return name
	}
	if name := time.Local.String(); name != "Local" && name != "" {
		return name
	}
	return ""
}

func remindersJSON(reminders []Reminder) []any {
	out := make([]any, 0, len(reminders))
	for _, r := range reminders {
		out = append(out, JSON{"method": r.Method, "minutes": r.Minutes})
	}
	return out
}

func attendeesJSON(emails []string, existing []any) []any {
	byEmail := map[string]JSON{}
	for _, a := range existing {
		if m, ok := a.(map[string]any); ok {
			byEmail[strings.ToLower(Str(m, "email"))] = m
		}
	}
	out := make([]any, 0, len(emails))
	for _, email := range emails {
		email = strings.TrimSpace(email)
		if email == "" {
			continue
		}
		// Keep the response status and flags of guests already invited.
		if m, ok := byEmail[strings.ToLower(email)]; ok {
			out = append(out, m)
		} else {
			out = append(out, JSON{"email": email})
		}
	}
	return out
}

// MeetCreateRequest asks Google to attach a new Meet conference. It requires
// conferenceDataVersion=1 on the request.
func MeetCreateRequest(requestID string) JSON {
	return JSON{"createRequest": JSON{
		"requestId":             requestID,
		"conferenceSolutionKey": JSON{"type": "hangoutsMeet"},
	}}
}

func HasGoogleMeet(event JSON) bool {
	conf := Obj(event, "conferenceData")
	if conf == nil {
		return Str(event, "hangoutLink") != ""
	}
	if Str(Obj(Obj(conf, "conferenceSolution"), "key"), "type") == "hangoutsMeet" {
		return true
	}
	return Str(Obj(Obj(conf, "createRequest"), "conferenceSolutionKey"), "type") == "hangoutsMeet"
}

func GoogleMeetLink(event JSON) string {
	if !HasGoogleMeet(event) {
		return ""
	}
	link := Str(event, "hangoutLink")
	if link == "" {
		for _, e := range Arr(Obj(event, "conferenceData"), "entryPoints") {
			if m, ok := e.(map[string]any); ok && Str(m, "entryPointType") == "video" {
				link = Str(m, "uri")
				break
			}
		}
	}
	if strings.HasPrefix(link, "https://meet.google.com/") {
		return link
	}
	return ""
}

// ToGoogle builds the insert body for a new event.
func (in *EventInput) ToGoogle(id string) JSON {
	zone := in.TimeZone
	if zone == "" && !in.AllDay {
		zone = LocalZone()
	}
	event := JSON{
		"id":           id,
		"summary":      in.Title,
		"start":        compact(EventTime(in.Start, in.AllDay, zone)),
		"end":          compact(EventTime(in.End, in.AllDay, zone)),
		"transparency": transparency(in.Availability),
		"status":       "confirmed",
	}
	if in.Description != "" {
		event["description"] = in.Description
	}
	if in.Location != "" {
		event["location"] = in.Location
	}
	if len(in.Recurrence) > 0 {
		event["recurrence"] = toAny(in.Recurrence)
	}
	if in.Privacy != "" {
		event["visibility"] = in.Privacy
	}
	if in.ColorID != "" {
		event["colorId"] = in.ColorID
	}
	if len(in.Attendees) > 0 {
		event["attendees"] = attendeesJSON(in.Attendees, nil)
	}
	if in.UseDefaultReminders {
		event["reminders"] = JSON{"useDefault": true}
	} else {
		event["reminders"] = JSON{"useDefault": false, "overrides": remindersJSON(in.Reminders)}
	}
	if in.GuestsCanModify {
		event["guestsCanModify"] = true
	}
	if in.GuestsCanInvite != nil {
		event["guestsCanInviteOthers"] = *in.GuestsCanInvite
	}
	if in.GuestsCanSeeOthers != nil {
		event["guestsCanSeeOtherGuests"] = *in.GuestsCanSeeOthers
	}
	if in.GoogleMeet {
		// The event ID doubles as the request ID, so a retried insert never
		// makes a second meeting.
		event["conferenceData"] = MeetCreateRequest(id)
	}
	return event
}

func compact(m JSON) JSON {
	for k, v := range m {
		if v == nil {
			delete(m, k)
		}
	}
	return m
}

func toAny(values []string) []any {
	out := make([]any, len(values))
	for i, v := range values {
		out[i] = v
	}
	return out
}

func transparency(availability string) string {
	if availability == "free" {
		return "transparent"
	}
	return "opaque"
}

// EventFromGoogle converts a cached Google event into the frontend shape.
func EventFromGoogle(raw JSON, accountID, calendarID string, cal *Calendar, pending bool) CalendarEvent {
	start, allDay := GoogleTime(Obj(raw, "start"))
	end, _ := GoogleTime(Obj(raw, "end"))
	ev := CalendarEvent{
		ID:                 Str(raw, "id"),
		CalendarID:         calendarID,
		AccountID:          accountID,
		Title:              Str(raw, "summary"),
		Description:        Str(raw, "description"),
		Location:           Str(raw, "location"),
		Start:              start,
		End:                end,
		AllDay:             allDay,
		TimeZone:           Str(Obj(raw, "start"), "timeZone"),
		ColorID:            Str(raw, "colorId"),
		Status:             Str(raw, "status"),
		Attendees:          []Attendee{},
		Reminders:          []Reminder{},
		Recurrence:         []string{},
		RecurringEventID:   Str(raw, "recurringEventId"),
		Privacy:            "default",
		Availability:       "busy",
		GoogleMeet:         HasGoogleMeet(raw),
		MeetLink:           GoogleMeetLink(raw),
		HTMLLink:           Str(raw, "htmlLink"),
		GuestsCanModify:    Bool(raw, "guestsCanModify"),
		GuestsCanInvite:    true,
		GuestsCanSeeOthers: true,
		EventType:          Str(raw, "eventType"),
		Etag:               Str(raw, "etag"),
		Pending:            pending,
	}
	if ev.Status == "" {
		ev.Status = "confirmed"
	}
	if v, ok := raw["guestsCanInviteOthers"].(bool); ok {
		ev.GuestsCanInvite = v
	}
	if v, ok := raw["guestsCanSeeOtherGuests"].(bool); ok {
		ev.GuestsCanSeeOthers = v
	}
	switch Str(raw, "visibility") {
	case "public", "private", "confidential":
		ev.Privacy = Str(raw, "visibility")
	}
	if Str(raw, "transparency") == "transparent" {
		ev.Availability = "free"
	}
	for _, a := range Arr(raw, "attendees") {
		m, ok := a.(map[string]any)
		if !ok {
			continue
		}
		status := Str(m, "responseStatus")
		if status == "" {
			status = "needsAction"
		}
		ev.Attendees = append(ev.Attendees, Attendee{
			Email:          Str(m, "email"),
			DisplayName:    Str(m, "displayName"),
			ResponseStatus: status,
			Organizer:      Bool(m, "organizer"),
			Self:           Bool(m, "self"),
			Optional:       Bool(m, "optional"),
			Resource:       Bool(m, "resource"),
		})
	}
	if org := Obj(raw, "organizer"); org != nil {
		ev.Organizer = &Person{Email: Str(org, "email"), DisplayName: Str(org, "displayName"), Self: Bool(org, "self")}
	}
	rem := Obj(raw, "reminders")
	if rem == nil || Bool(rem, "useDefault") {
		ev.UseDefaultReminders = true
		if cal != nil {
			ev.Reminders = append(ev.Reminders, cal.DefaultReminders...)
		}
	} else {
		ev.Reminders = parseReminders(Arr(rem, "overrides"))
	}
	for _, r := range Arr(raw, "recurrence") {
		if s, ok := r.(string); ok {
			ev.Recurrence = append(ev.Recurrence, s)
		}
	}
	if c, ok := EventColors[ev.ColorID]; ok {
		ev.Color = c
	} else if cal != nil {
		ev.Color = cal.Color
	}
	if cal != nil {
		ev.ReadOnly = cal.ReadOnly
	}
	if Bool(raw, "locked") {
		ev.ReadOnly = true
	}
	// A guest can only change their own RSVP, reminders and color unless the
	// organizer lets guests modify the event.
	ev.IsOrganizer = ev.Organizer == nil || ev.Organizer.Self
	if !ev.IsOrganizer && cal != nil && cal.Primary && ev.Organizer.Email == cal.ID {
		ev.IsOrganizer = true
	}
	return ev
}

func parseReminders(values []any) []Reminder {
	out := []Reminder{}
	for _, v := range values {
		m, ok := v.(map[string]any)
		if !ok {
			continue
		}
		minutes, _ := m["minutes"].(float64)
		out = append(out, Reminder{Method: Str(m, "method"), Minutes: int(minutes)})
	}
	return out
}

// ParseReminders converts a Google reminder list.
func ParseReminders(values []any) []Reminder { return parseReminders(values) }

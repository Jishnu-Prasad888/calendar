package model

import (
	"fmt"
	"strings"
)

// EventPatch is the frontend's partial update. A key that is present changes
// that field; null clears description, location and colorId.
type EventPatch map[string]any

// GuestEditableFields are the fields a guest may change on their own copy of
// someone else's event.
var GuestEditableFields = map[string]bool{
	"reminders": true, "useDefaultReminders": true, "colorId": true,
}

func (p EventPatch) Has(key string) bool { _, ok := p[key]; return ok }

func (p EventPatch) str(key string) (string, error) {
	v, ok := p[key]
	if !ok || v == nil {
		return "", nil
	}
	s, ok := v.(string)
	if !ok {
		return "", Invalid("%s must be a string", key)
	}
	return s, nil
}

func (p EventPatch) boolean(key string) (bool, error) {
	v, ok := p[key].(bool)
	if !ok {
		return false, Invalid("%s must be true or false", key)
	}
	return v, nil
}

func (p EventPatch) strings(key string) ([]string, error) {
	values, ok := p[key].([]any)
	if !ok {
		if p[key] == nil {
			return []string{}, nil
		}
		return nil, Invalid("%s must be a list", key)
	}
	out := make([]string, 0, len(values))
	for _, v := range values {
		s, ok := v.(string)
		if !ok {
			return nil, Invalid("%s must be a list of strings", key)
		}
		out = append(out, s)
	}
	return out, nil
}

func (p EventPatch) reminders() ([]Reminder, error) {
	values, ok := p["reminders"].([]any)
	if !ok {
		if p["reminders"] == nil {
			return []Reminder{}, nil
		}
		return nil, Invalid("reminders must be a list")
	}
	out := parseReminders(values)
	if len(out) != len(values) {
		return nil, Invalid("reminders must be a list of {method, minutes}")
	}
	return out, ValidateReminders(out)
}

// Validate checks the patch without applying it.
func (p EventPatch) Validate() error {
	if len(p) == 0 {
		return Invalid("Nothing to change")
	}
	if p.Has("start") != p.Has("end") {
		return Invalid("Start and end must change together")
	}
	if p.Has("start") {
		start, err := p.str("start")
		if err != nil {
			return err
		}
		end, err := p.str("end")
		if err != nil {
			return err
		}
		allDay := false
		if p.Has("allDay") {
			if allDay, err = p.boolean("allDay"); err != nil {
				return err
			}
		} else {
			allDay = len(start) == 10
		}
		if err := ValidateRange(start, end, allDay); err != nil {
			return err
		}
	}
	if p.Has("privacy") {
		v, err := p.str("privacy")
		if err != nil {
			return err
		}
		switch v {
		case "default", "public", "private", "confidential":
		default:
			return Invalid("Unknown visibility %q", v)
		}
	}
	if p.Has("availability") {
		v, err := p.str("availability")
		if err != nil {
			return err
		}
		if v != "busy" && v != "free" {
			return Invalid("Unknown availability %q", v)
		}
	}
	if p.Has("colorId") {
		v, err := p.str("colorId")
		if err != nil {
			return err
		}
		if _, ok := EventColors[v]; v != "" && !ok {
			return Invalid("Unknown event color")
		}
	}
	if p.Has("reminders") {
		if _, err := p.reminders(); err != nil {
			return err
		}
	}
	return nil
}

// ApplyPatch updates raw in place and returns the body to PATCH to Google.
// newID makes request IDs for Meet creation.
func ApplyPatch(raw JSON, p EventPatch, newID func() string) (JSON, error) {
	if err := p.Validate(); err != nil {
		return nil, err
	}
	changed := JSON{}
	set := func(key string, value any) {
		if value == nil {
			delete(raw, key)
		} else {
			raw[key] = value
		}
		changed[key] = value
	}
	if p.Has("title") {
		v, err := p.str("title")
		if err != nil {
			return nil, err
		}
		set("summary", v)
	}
	for _, field := range [][2]string{{"description", "description"}, {"location", "location"}} {
		if !p.Has(field[0]) {
			continue
		}
		v, err := p.str(field[0])
		if err != nil {
			return nil, err
		}
		if v == "" {
			set(field[1], nil)
		} else {
			set(field[1], v)
		}
	}
	if p.Has("start") {
		start, _ := p.str("start")
		end, _ := p.str("end")
		_, wasAllDay := GoogleTime(Obj(raw, "start"))
		allDay := wasAllDay
		if p.Has("allDay") {
			allDay, _ = p.boolean("allDay")
		}
		zone, _ := p.str("timeZone")
		if zone == "" && !allDay {
			zone = Str(Obj(raw, "start"), "timeZone")
			if zone == "" {
				zone = LocalZone()
			}
		}
		startJSON := EventTime(start, allDay, zone)
		endJSON := EventTime(end, allDay, zone)
		changed["start"] = startJSON
		changed["end"] = endJSON
		raw["start"] = compact(cloneJSON(startJSON))
		raw["end"] = compact(cloneJSON(endJSON))
	}
	if p.Has("attendees") {
		emails, err := p.strings("attendees")
		if err != nil {
			return nil, err
		}
		set("attendees", attendeesJSON(emails, Arr(raw, "attendees")))
	}
	if p.Has("useDefaultReminders") || p.Has("reminders") {
		useDefault := false
		if p.Has("useDefaultReminders") {
			var err error
			if useDefault, err = p.boolean("useDefaultReminders"); err != nil {
				return nil, err
			}
		}
		if useDefault {
			// overrides must be cleared explicitly: PATCH merges objects.
			set("reminders", JSON{"useDefault": true, "overrides": nil})
		} else {
			reminders, err := p.reminders()
			if err != nil {
				return nil, err
			}
			set("reminders", JSON{"useDefault": false, "overrides": remindersJSON(reminders)})
		}
	}
	if p.Has("recurrence") {
		rules, err := p.strings("recurrence")
		if err != nil {
			return nil, err
		}
		set("recurrence", toAny(rules))
	}
	if p.Has("privacy") {
		v, _ := p.str("privacy")
		set("visibility", v)
	}
	if p.Has("availability") {
		v, _ := p.str("availability")
		set("transparency", transparency(v))
	}
	if p.Has("colorId") {
		v, _ := p.str("colorId")
		if v == "" {
			set("colorId", nil)
		} else {
			set("colorId", v)
		}
	}
	for _, key := range []string{"guestsCanModify", "guestsCanInviteOthers", "guestsCanSeeOtherGuests"} {
		if p.Has(key) {
			v, err := p.boolean(key)
			if err != nil {
				return nil, err
			}
			set(key, v)
		}
	}
	if p.Has("googleMeet") {
		want, err := p.boolean("googleMeet")
		if err != nil {
			return nil, err
		}
		has := HasGoogleMeet(raw)
		if want && !has {
			set("conferenceData", MeetCreateRequest(newID()))
		} else if !want && has {
			// Google drops the conference, and its hangoutLink, when
			// conferenceData is cleared.
			set("conferenceData", nil)
			delete(raw, "hangoutLink")
		}
	}
	if len(changed) == 0 {
		return nil, Invalid("Nothing to change")
	}
	return changed, nil
}

func cloneJSON(m JSON) JSON {
	out := make(JSON, len(m))
	for k, v := range m {
		out[k] = v
	}
	return out
}

// OnlyGuestFields reports whether a patch touches only fields a guest may edit.
func (p EventPatch) OnlyGuestFields() error {
	for key := range p {
		if !GuestEditableFields[key] {
			return Invalid("Only the organizer can change %s", humanField(key))
		}
	}
	return nil
}

func humanField(key string) string {
	switch key {
	case "title":
		return "the title"
	case "start", "end", "allDay", "timeZone":
		return "the time"
	default:
		return strings.ToLower(fmt.Sprint(key))
	}
}

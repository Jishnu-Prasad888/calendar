package syncer

import (
	"strings"
	"time"

	"github.com/Jishnu-Prasad888/calendar/internal/model"
)

// Some queued changes depend on the event's current state on Google, which
// is fetched right before upload. They are written as "_"-prefixed keys:
//
//	_rsvp            set the user's own response, keeping other guests' answers
//	_shiftSeconds    move a series by this much (with _durationSeconds,
//	                 _allDay, _timeZone), since the master isn't cached
//	_truncateBefore  end a series before this occurrence ("this and following")
func needsRemote(body model.JSON) bool {
	for k := range body {
		if k == "_rsvp" || k == "_shiftSeconds" || k == "_truncateBefore" {
			return true
		}
	}
	return false
}

func resolveDynamic(body, remote model.JSON) (model.JSON, error) {
	out := model.JSON{}
	for k, v := range body {
		if !strings.HasPrefix(k, "_") {
			out[k] = v
		}
	}
	if resp, ok := body["_rsvp"].(string); ok {
		attendees := model.Arr(remote, "attendees")
		found := false
		for _, a := range attendees {
			if m, ok := a.(map[string]any); ok && model.Bool(m, "self") {
				m["responseStatus"] = resp
				found = true
			}
		}
		if !found {
			return nil, model.Invalid("you're no longer a guest of this event")
		}
		out["attendees"] = attendees
	}
	if shift, ok := body["_shiftSeconds"].(float64); ok {
		duration, _ := body["_durationSeconds"].(float64)
		allDay, _ := body["_allDay"].(bool)
		zone, _ := body["_timeZone"].(string)
		start, wasAllDay := model.GoogleTime(model.Obj(remote, "start"))
		st := parseTime(start, wasAllDay).Add(time.Duration(shift) * time.Second)
		et := st.Add(time.Duration(duration) * time.Second)
		out["start"] = model.EventTime(formatTime(st, allDay, zone), allDay, zone)
		out["end"] = model.EventTime(formatTime(et, allDay, zone), allDay, zone)
	}
	if before, ok := body["_truncateBefore"].(string); ok {
		allDay, _ := body["_truncateAllDay"].(bool)
		cut := parseTime(before, allDay)
		master, masterAllDay := model.GoogleTime(model.Obj(remote, "start"))
		if !parseTime(master, masterAllDay).Before(cut) {
			// Deleting from the first occurrence on deletes the whole series.
			out["status"] = "cancelled"
			return out, nil
		}
		out["recurrence"] = truncateRules(model.Arr(remote, "recurrence"), cut, allDay)
	}
	return out, nil
}

func parseTime(v string, allDay bool) time.Time {
	if allDay {
		t, _ := time.ParseInLocation(time.DateOnly, v, time.Local)
		return t
	}
	t, _ := time.Parse(time.RFC3339, v)
	return t
}

func formatTime(t time.Time, allDay bool, zone string) string {
	if allDay {
		return t.In(time.Local).Format(time.DateOnly)
	}
	if loc, err := time.LoadLocation(zone); err == nil && zone != "" {
		return t.In(loc).Format(time.RFC3339)
	}
	return t.Format(time.RFC3339)
}

// truncateRules ends every RRULE just before cut by setting UNTIL (and
// dropping COUNT, which can't be combined with UNTIL).
func truncateRules(rules []any, cut time.Time, allDay bool) []any {
	until := cut.Add(-time.Second).UTC().Format("20060102T150405Z")
	if allDay {
		until = cut.AddDate(0, 0, -1).Format("20060102")
	}
	out := make([]any, 0, len(rules))
	for _, r := range rules {
		rule, ok := r.(string)
		if !ok {
			continue
		}
		if !strings.HasPrefix(rule, "RRULE:") {
			out = append(out, rule)
			continue
		}
		parts := strings.Split(strings.TrimPrefix(rule, "RRULE:"), ";")
		kept := parts[:0]
		for _, p := range parts {
			if !strings.HasPrefix(p, "UNTIL=") && !strings.HasPrefix(p, "COUNT=") {
				kept = append(kept, p)
			}
		}
		kept = append(kept, "UNTIL="+until)
		out = append(out, "RRULE:"+strings.Join(kept, ";"))
	}
	return out
}

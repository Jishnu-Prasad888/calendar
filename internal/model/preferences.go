package model

import (
	"net/url"
	"os"
	"regexp"
	"strings"

	"github.com/google/uuid"
)

type Preferences struct {
	GoogleClientID       string   `json:"googleClientId"`
	Theme                string   `json:"theme"`
	SurfaceColor         string   `json:"surfaceColor"`
	AccentColor          string   `json:"accentColor"`
	WeekStartsOn         int      `json:"weekStartsOn"`
	DefaultView          string   `json:"defaultView"`
	Autostart            bool     `json:"autostart"`
	SelectedCalendarIDs  []string `json:"selectedCalendarIds"`
	HiddenCalendarIDs    []string `json:"hiddenCalendarIds"`
	ShowTasks            bool     `json:"showTasks"`
	SyncIntervalMinutes  int      `json:"syncIntervalMinutes"`
	NotificationsEnabled bool     `json:"notificationsEnabled"`
	RunInBackground      bool     `json:"runInBackground"`
	SurfaceTransparency  int      `json:"surfaceTransparency"`
	SurfaceBlur          int      `json:"surfaceBlur"`
	BackgroundImage      string   `json:"backgroundImage"`
	// Google Calendar view options.
	ShowWeekends        bool   `json:"showWeekends"`
	ShowDeclinedEvents  bool   `json:"showDeclinedEvents"`
	ShowWeekNumbers     bool   `json:"showWeekNumbers"`
	DimPastEvents       bool   `json:"dimPastEvents"`
	TimeFormat          string `json:"timeFormat"` // "12h" | "24h" | "" (locale)
	DefaultEventMinutes int    `json:"defaultEventMinutes"`
	CustomViewDays      int    `json:"customViewDays"`
	KeyboardShortcuts   bool   `json:"keyboardShortcuts"`
	Density             string `json:"density"` // "comfortable" | "compact"
}

const (
	MaxSurfaceTransparency = 80
	MaxSurfaceBlur         = 40
	LocalBackgroundPrefix  = "local:"
)

// DefaultPreferences mirrors what a fresh Google Calendar account shows.
func DefaultPreferences() Preferences {
	return Preferences{
		GoogleClientID:       strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_ID")),
		Theme:                "system",
		SurfaceColor:         "#f8fafd",
		AccentColor:          "#0b57d0",
		WeekStartsOn:         0,
		DefaultView:          "week",
		SelectedCalendarIDs:  []string{},
		HiddenCalendarIDs:    []string{},
		ShowTasks:            true,
		SyncIntervalMinutes:  5,
		NotificationsEnabled: true,
		RunInBackground:      true,
		SurfaceBlur:          8,
		ShowWeekends:         true,
		ShowDeclinedEvents:   true,
		DimPastEvents:        true,
		DefaultEventMinutes:  60,
		CustomViewDays:       4,
		KeyboardShortcuts:    true,
		Density:              "comfortable",
	}
}

// Normalize fills fields that older stored preferences do not have.
func (p *Preferences) Normalize() {
	d := DefaultPreferences()
	if p.Theme == "" {
		p.Theme = d.Theme
	}
	if p.SurfaceColor == "" {
		p.SurfaceColor = d.SurfaceColor
	}
	if p.AccentColor == "" {
		p.AccentColor = d.AccentColor
	}
	if p.DefaultView == "" {
		p.DefaultView = d.DefaultView
	}
	if p.SelectedCalendarIDs == nil {
		p.SelectedCalendarIDs = []string{}
	}
	if p.HiddenCalendarIDs == nil {
		p.HiddenCalendarIDs = []string{}
	}
	if p.SyncIntervalMinutes == 0 {
		p.SyncIntervalMinutes = d.SyncIntervalMinutes
	}
	if p.DefaultEventMinutes == 0 {
		p.DefaultEventMinutes = d.DefaultEventMinutes
	}
	if p.CustomViewDays == 0 {
		p.CustomViewDays = d.CustomViewDays
	}
	if p.Density == "" {
		p.Density = d.Density
	}
}

var views = map[string]bool{"month": true, "week": true, "day": true, "year": true, "schedule": true, "multi-day": true}

func (p *Preferences) Validate() error {
	id := strings.TrimSpace(p.GoogleClientID)
	if id != "" && !strings.HasSuffix(id, ".apps.googleusercontent.com") {
		return Invalid("That doesn't look like a Google OAuth client ID. It ends in .apps.googleusercontent.com")
	}
	if p.WeekStartsOn != 0 && p.WeekStartsOn != 1 && p.WeekStartsOn != 6 {
		return Invalid("The week can start on Saturday, Sunday or Monday")
	}
	if p.Theme != "light" && p.Theme != "dark" && p.Theme != "system" {
		return Invalid("Unknown theme %q", p.Theme)
	}
	if !views[p.DefaultView] {
		return Invalid("Unknown view %q", p.DefaultView)
	}
	if !IsCSSColor(p.SurfaceColor) || !IsCSSColor(p.AccentColor) {
		return Invalid("Colors must be valid CSS colors")
	}
	if p.SurfaceTransparency < 0 || p.SurfaceTransparency > MaxSurfaceTransparency {
		return Invalid("Transparency must be between 0 and %d", MaxSurfaceTransparency)
	}
	if p.SurfaceBlur < 0 || p.SurfaceBlur > MaxSurfaceBlur {
		return Invalid("Blur must be between 0 and %d", MaxSurfaceBlur)
	}
	if !IsValidBackground(p.BackgroundImage) {
		return Invalid("The background must be an http(s) image URL or an imported image")
	}
	if p.SyncIntervalMinutes < 1 || p.SyncIntervalMinutes > 1440 {
		return Invalid("Sync interval must be between 1 and 1440 minutes")
	}
	if p.DefaultEventMinutes < 5 || p.DefaultEventMinutes > 24*60 {
		return Invalid("Default event duration must be between 5 minutes and a day")
	}
	if p.CustomViewDays < 2 || p.CustomViewDays > 7 {
		return Invalid("The custom view shows 2 to 7 days")
	}
	if p.TimeFormat != "" && p.TimeFormat != "12h" && p.TimeFormat != "24h" {
		return Invalid("Unknown time format")
	}
	if p.Density != "comfortable" && p.Density != "compact" {
		return Invalid("Unknown density")
	}
	return nil
}

var backgroundExtensions = map[string]bool{"png": true, "jpg": true, "jpeg": true, "webp": true, "gif": true, "avif": true, "bmp": true}

// IsStoredBackgroundName accepts only names the app generates, so a name can
// never escape the backgrounds directory.
func IsStoredBackgroundName(name string) bool {
	dot := strings.LastIndexByte(name, '.')
	if dot < 0 {
		return false
	}
	stem, ext := name[:dot], name[dot+1:]
	id, err := uuid.Parse(stem)
	return err == nil && id.String() == stem && backgroundExtensions[ext]
}

func IsBackgroundExtension(ext string) bool { return backgroundExtensions[ext] }

func IsValidBackground(value string) bool {
	if value == "" {
		return true
	}
	if name, ok := strings.CutPrefix(value, LocalBackgroundPrefix); ok {
		return IsStoredBackgroundName(name)
	}
	u, err := url.Parse(value)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != ""
}

var (
	hexColor  = regexp.MustCompile(`^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$`)
	funcColor = regexp.MustCompile(`^(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(\s*[-+0-9.%a-z\s,/]+\)$`)
)

// IsCSSColor accepts hex, functional and named CSS colors.
func IsCSSColor(value string) bool {
	v := strings.ToLower(strings.TrimSpace(value))
	if v == "" || len(v) > 64 {
		return false
	}
	return hexColor.MatchString(v) || funcColor.MatchString(v) || namedColors[v]
}

var namedColors = func() map[string]bool {
	names := strings.Fields(`aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue
blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue
darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid
darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink
deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold
goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush
lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey
lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime
limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen
mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin
navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise
palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue
saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow
springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen
transparent`)
	m := make(map[string]bool, len(names))
	for _, n := range names {
		m[n] = true
	}
	return m
}()

// Validate checks a local note.
func (in *KeepNoteInput) Validate() error {
	if len([]rune(in.Title)) > 500 {
		return Invalid("The title must be at most 500 characters")
	}
	if len([]rune(in.Body)) > 100_000 {
		return Invalid("The note must be at most 100000 characters")
	}
	if !IsCSSColor(in.Color) {
		return Invalid("The note color must be a valid CSS color")
	}
	switch in.Kind {
	case "text":
		if len(in.Items) > 0 {
			return Invalid("Text notes cannot have checklist items")
		}
		if strings.TrimSpace(in.Title) == "" && strings.TrimSpace(in.Body) == "" {
			return Invalid("Add a title or some text")
		}
	case "checklist":
		if strings.TrimSpace(in.Body) != "" {
			return Invalid("Checklist notes keep their text in items")
		}
		if len(in.Items) > 500 {
			return Invalid("A checklist can have at most 500 items")
		}
		if strings.TrimSpace(in.Title) == "" && len(in.Items) == 0 {
			return Invalid("Add a title or at least one item")
		}
		seen := make(map[string]bool, len(in.Items))
		prev := -1
		for _, item := range in.Items {
			if _, err := uuid.Parse(item.ID); err != nil {
				return Invalid("Checklist item ids must be UUIDs")
			}
			if seen[item.ID] {
				return Invalid("Checklist item ids must be unique")
			}
			seen[item.ID] = true
			if strings.TrimSpace(item.Text) == "" {
				return Invalid("Checklist items cannot be blank")
			}
			if len([]rune(item.Text)) > 10_000 {
				return Invalid("A checklist item must be at most 10000 characters")
			}
			if item.Indent < 0 || item.Indent > 8 {
				return Invalid("Checklist indent must be between 0 and 8")
			}
			if prev < 0 && item.Indent != 0 {
				return Invalid("The first checklist item cannot be indented")
			}
			if prev >= 0 && item.Indent > prev+1 {
				return Invalid("Checklist items can be indented one level at a time")
			}
			prev = item.Indent
		}
	default:
		return Invalid("Unknown note kind %q", in.Kind)
	}
	return nil
}

package model

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

var getenv = os.Getenv

// systemZoneName reads the IANA zone name from the platform. Go's time.Local
// is just "Local" on Linux, so the zone has to come from /etc/localtime.
func systemZoneName() string {
	if runtime.GOOS == "windows" {
		return windowsZoneName()
	}
	if target, err := filepath.EvalSymlinks("/etc/localtime"); err == nil {
		if _, name, ok := strings.Cut(target, "zoneinfo/"); ok {
			return name
		}
	}
	if data, err := os.ReadFile("/etc/timezone"); err == nil {
		return strings.TrimSpace(string(data))
	}
	return ""
}

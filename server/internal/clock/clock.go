// Package clock provides the only source of "now" for domain code, plus logical-day helpers.
// The logical day switches at a configurable hour (default 04:00) in Asia/Tokyo.
package clock

import (
	"fmt"
	"sync"
	"time"
)

// Clock returns the current time. Domain code must never call time.Now directly.
type Clock interface {
	Now() time.Time
}

// Real is the wall clock.
type Real struct{}

func (Real) Now() time.Time { return time.Now() }

// Fake is a manually advanced clock for tests and simulations.
type Fake struct {
	mu sync.Mutex
	t  time.Time
}

func NewFake(t time.Time) *Fake { return &Fake{t: t} }

func (f *Fake) Now() time.Time {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.t
}

func (f *Fake) Set(t time.Time) {
	f.mu.Lock()
	f.t = t
	f.mu.Unlock()
}

func (f *Fake) Advance(d time.Duration) {
	f.mu.Lock()
	f.t = f.t.Add(d)
	f.mu.Unlock()
}

// Tokyo is the fixed zone used for all day computations.
var Tokyo = mustZone("Asia/Tokyo")

func mustZone(name string) *time.Location {
	loc, err := time.LoadLocation(name)
	if err != nil {
		// Fallback for minimal images without tzdata: JST has no DST.
		return time.FixedZone("JST", 9*3600)
	}
	return loc
}

const dayLayout = "2006-01-02"

// Days computes logical days for a given switch hour.
type Days struct {
	StartHour int
}

// Day returns the logical day (YYYY-MM-DD) containing t.
func (d Days) Day(t time.Time) string {
	return t.In(Tokyo).Add(-time.Duration(d.StartHour) * time.Hour).Format(dayLayout)
}

// Start returns the instant the logical day begins.
func (d Days) Start(day string) time.Time {
	t, err := time.ParseInLocation(dayLayout, day, Tokyo)
	if err != nil {
		panic(fmt.Sprintf("clock: bad day %q", day))
	}
	return t.Add(time.Duration(d.StartHour) * time.Hour)
}

// ParseDay validates a YYYY-MM-DD string.
func ParseDay(day string) (time.Time, error) {
	return time.ParseInLocation(dayLayout, day, Tokyo)
}

// AddDays shifts a logical day by n calendar days.
func AddDays(day string, n int) string {
	t, err := time.ParseInLocation(dayLayout, day, Tokyo)
	if err != nil {
		panic(fmt.Sprintf("clock: bad day %q", day))
	}
	return t.AddDate(0, 0, n).Format(dayLayout)
}

// DiffDays returns b - a in days.
func DiffDays(a, b string) int {
	ta, err1 := time.ParseInLocation(dayLayout, a, Tokyo)
	tb, err2 := time.ParseInLocation(dayLayout, b, Tokyo)
	if err1 != nil || err2 != nil {
		return 0
	}
	return int(tb.Sub(ta).Round(24*time.Hour) / (24 * time.Hour))
}

// Weekday of a logical day, as "mon".."sun".
func Weekday(day string) string {
	t, err := time.ParseInLocation(dayLayout, day, Tokyo)
	if err != nil {
		return "mon"
	}
	return [...]string{"sun", "mon", "tue", "wed", "thu", "fri", "sat"}[t.Weekday()]
}

// ISOWeek returns e.g. "2026-W48" for a logical day.
func ISOWeek(day string) string {
	t, err := time.ParseInLocation(dayLayout, day, Tokyo)
	if err != nil {
		return ""
	}
	y, w := t.ISOWeek()
	return fmt.Sprintf("%d-W%02d", y, w)
}

// Stamp formats a timestamp for storage.
func Stamp(t time.Time) string { return t.UTC().Format(time.RFC3339Nano) }

// ParseStamp parses a stored timestamp; zero time on empty/invalid input.
func ParseStamp(s string) time.Time {
	if s == "" {
		return time.Time{}
	}
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return time.Time{}
	}
	return t
}

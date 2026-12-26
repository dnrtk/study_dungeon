// Package settings holds per-child settings (stored as versioned JSON in child_settings).
package settings

import (
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
)

const SchemaVersion = 1

// Study themes (出題テーマ).
const (
	ThemeKanji = "kanji"
	ThemeMusic = "music"
	ThemeBoth  = "both"
)

// DayLimits are the time-limit settings for one weekday.
type DayLimits struct {
	StudyLimitMin  int     `json:"studyLimitMin"`
	Quota          int     `json:"quota"`
	NewPerDay      int     `json:"newPerDay"`
	FunBaseMin     int     `json:"funBaseMin"`
	FunPerExtraMin float64 `json:"funPerExtraMin"`
	FunMaxMin      int     `json:"funMaxMin"`
	WindowStart    string  `json:"windowStart"`
	WindowEnd      string  `json:"windowEnd"`
	BreakEveryMin  int     `json:"breakEveryMin"`
}

// Child is the full settings document for one child.
type Child struct {
	Default DayLimits `json:"default"`
	// Weekday overrides keyed by "mon".."sun". Missing = use Default.
	Weekday map[string]DayLimits `json:"weekday"`

	// When "今日だけ時間制限OFF" is on, keep enforcing the time window / break reminder.
	LimitOffKeepsWindow bool `json:"limitOffKeepsWindow"`
	LimitOffKeepsBreak  bool `json:"limitOffKeepsBreak"`
	// Which limits the one-tap toggle turns off by default.
	LimitOffStudyDefault bool `json:"limitOffStudyDefault"`
	LimitOffFunDefault   bool `json:"limitOffFunDefault"`

	Strictness  string `json:"strictness"` // easy | normal | strict
	ShowGrid    bool   `json:"showGrid"`
	AllowFinger bool   `json:"allowFinger"`

	TargetRetention    float64 `json:"targetRetention"`
	MaxIntervalDays    int     `json:"maxIntervalDays"`
	NigateThreshold    int     `json:"nigateThreshold"`
	NigateMaxInterval  int     `json:"nigateMaxInterval"`
	NigateRecoverDays  int     `json:"nigateRecoverDays"`
	WakeRatio          float64 `json:"wakeRatio"`
	HardSeconds        int     `json:"hardSeconds"`
	EasySeconds        int     `json:"easySeconds"`
	MaxReviewsPerDay   int     `json:"maxReviewsPerDay"`
	UseUnreviewedItems bool    `json:"useUnreviewedItems"`
	Sound              bool    `json:"sound"`

	// What the daily quest asks: kanji | music | both.
	Theme string `json:"theme"`
	// Share of the quota used for music when the theme is "both".
	MusicShare float64 `json:"musicShare"`
	// New notes/chords per day (music questions are asked in sets).
	MusicNewPerDay int `json:"musicNewPerDay"`
}

// MusicSets splits a quota: how many of its slots are music sets.
func (c Child) MusicSets(quota int) int {
	switch c.Theme {
	case ThemeMusic:
		return quota
	case ThemeBoth:
		n := int(math.Round(float64(quota) * c.MusicShare))
		return max(min(n, quota-1), min(1, quota-1))
	}
	return 0
}

// Defaults returns the initial values from the requirements (2.3, 4.x).
func Defaults() Child {
	return Child{
		Default: DayLimits{
			StudyLimitMin:  120,
			Quota:          15,
			NewPerDay:      3,
			FunBaseMin:     10,
			FunPerExtraMin: 1,
			FunMaxMin:      15,
			WindowStart:    "06:00",
			WindowEnd:      "20:30",
			BreakEveryMin:  20,
		},
		Weekday:              map[string]DayLimits{},
		LimitOffKeepsWindow:  true,
		LimitOffKeepsBreak:   true,
		LimitOffStudyDefault: false,
		LimitOffFunDefault:   true,
		Strictness:           "easy",
		ShowGrid:             true,
		AllowFinger:          false,
		TargetRetention:      0.9,
		MaxIntervalDays:      60,
		NigateThreshold:      4,
		NigateMaxInterval:    3,
		NigateRecoverDays:    3,
		WakeRatio:            0.1,
		HardSeconds:          15,
		EasySeconds:          5,
		MaxReviewsPerDay:     30,
		UseUnreviewedItems:   true,
		Sound:                true,
		Theme:                ThemeKanji,
		MusicShare:           0.5,
		MusicNewPerDay:       5,
	}
}

// For returns the limits that apply on the given weekday ("mon".."sun").
func (c Child) For(weekday string) DayLimits {
	if d, ok := c.Weekday[weekday]; ok {
		return d
	}
	return c.Default
}

// Parse decodes stored settings, filling missing fields with defaults.
func Parse(data string) (Child, error) {
	c := Defaults()
	if strings.TrimSpace(data) == "" {
		return c, nil
	}
	if err := json.Unmarshal([]byte(data), &c); err != nil {
		return Defaults(), fmt.Errorf("settings: %w", err)
	}
	if c.Weekday == nil {
		c.Weekday = map[string]DayLimits{}
	}
	return c, c.Validate()
}

// Validate checks ranges so a bad edit cannot break scheduling.
func (c Child) Validate() error {
	check := func(d DayLimits, where string) error {
		if d.Quota < 1 || d.Quota > 100 {
			return fmt.Errorf("%s: quota must be 1..100", where)
		}
		if d.StudyLimitMin < 0 || d.FunBaseMin < 0 || d.FunMaxMin < 0 || d.NewPerDay < 0 || d.BreakEveryMin < 0 {
			return fmt.Errorf("%s: negative value", where)
		}
		if _, err := ParseHM(d.WindowStart); err != nil {
			return fmt.Errorf("%s: %w", where, err)
		}
		if _, err := ParseHM(d.WindowEnd); err != nil {
			return fmt.Errorf("%s: %w", where, err)
		}
		return nil
	}
	if err := check(c.Default, "default"); err != nil {
		return err
	}
	for k, d := range c.Weekday {
		if err := check(d, k); err != nil {
			return err
		}
	}
	switch c.Strictness {
	case "easy", "normal", "strict":
	default:
		return fmt.Errorf("strictness must be easy|normal|strict")
	}
	switch c.Theme {
	case ThemeKanji, ThemeMusic, ThemeBoth:
	default:
		return fmt.Errorf("theme must be kanji|music|both")
	}
	if c.MusicShare < 0 || c.MusicShare > 1 {
		return fmt.Errorf("musicShare must be 0..1")
	}
	if c.MusicNewPerDay < 0 || c.MusicNewPerDay > 20 {
		return fmt.Errorf("musicNewPerDay must be 0..20")
	}
	if c.TargetRetention < 0.7 || c.TargetRetention > 0.97 {
		return fmt.Errorf("targetRetention must be 0.70..0.97")
	}
	if c.MaxIntervalDays < 1 || c.MaxIntervalDays > 365 {
		return fmt.Errorf("maxIntervalDays must be 1..365")
	}
	if c.NigateThreshold < 1 || c.NigateMaxInterval < 1 || c.NigateRecoverDays < 1 {
		return fmt.Errorf("nigate settings must be >= 1")
	}
	if c.WakeRatio < 0 || c.WakeRatio > 0.5 {
		return fmt.Errorf("wakeRatio must be 0..0.5")
	}
	return nil
}

// ParseHM parses "HH:MM" into minutes since midnight.
func ParseHM(s string) (int, error) {
	parts := strings.Split(s, ":")
	if len(parts) != 2 {
		return 0, fmt.Errorf("bad time %q", s)
	}
	h, err1 := strconv.Atoi(parts[0])
	m, err2 := strconv.Atoi(parts[1])
	if err1 != nil || err2 != nil || h < 0 || h > 24 || m < 0 || m > 59 {
		return 0, fmt.Errorf("bad time %q", s)
	}
	return h*60 + m, nil
}

// Encode serializes settings.
func (c Child) Encode() string {
	b, err := json.Marshal(c)
	if err != nil {
		return "{}"
	}
	return string(b)
}

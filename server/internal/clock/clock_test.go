package clock

import (
	"testing"
	"time"
)

func TestLogicalDaySwitchesAt4(t *testing.T) {
	d := Days{StartHour: 4}
	at := func(s string) time.Time {
		tt, err := time.ParseInLocation("2006-01-02 15:04", s, Tokyo)
		if err != nil {
			t.Fatal(err)
		}
		return tt
	}
	cases := map[string]string{
		"2026-12-01 03:59": "2026-11-30",
		"2026-12-01 04:00": "2026-12-01",
		"2026-12-01 23:59": "2026-12-01",
		"2026-12-02 00:30": "2026-12-01",
	}
	for in, want := range cases {
		if got := d.Day(at(in)); got != want {
			t.Errorf("Day(%s) = %s, want %s", in, got, want)
		}
	}
	if got := d.Start("2026-12-01"); !got.Equal(at("2026-12-01 04:00")) {
		t.Errorf("Start = %v", got)
	}
	if DiffDays("2026-11-30", "2026-12-03") != 3 || AddDays("2026-12-31", 1) != "2027-01-01" {
		t.Error("day arithmetic")
	}
	if Weekday("2026-11-30") != "mon" {
		t.Errorf("weekday %s", Weekday("2026-11-30"))
	}
}

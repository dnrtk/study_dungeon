package usage

import (
	"testing"
	"time"

	"kanjidungeon/server/internal/clock"
	"kanjidungeon/server/internal/settings"
)

func at(t *testing.T, s string) time.Time {
	tt, err := time.ParseInLocation("2006-01-02 15:04:05", s, clock.Tokyo)
	if err != nil {
		t.Fatal(err)
	}
	return tt
}

func TestHeartbeatCounting(t *testing.T) {
	r := Row{}
	now := at(t, "2026-12-01 16:00:00")
	if Heartbeat(&r, "study", true, now) != 0 {
		t.Fatal("first beat must not count")
	}
	for i := 0; i < 4; i++ {
		now = now.Add(15 * time.Second)
		Heartbeat(&r, "study", true, now)
	}
	if r.StudySec != 60 {
		t.Fatalf("study %d", r.StudySec)
	}
	// hidden / idle: not counted
	now = now.Add(15 * time.Second)
	Heartbeat(&r, "study", false, now)
	if r.StudySec != 60 {
		t.Fatalf("idle counted: %d", r.StudySec)
	}
	// long gap (app closed) does not count and resets continuous use
	now = now.Add(10 * time.Minute)
	Heartbeat(&r, "fun", true, now)
	if r.FunSec != 0 || r.ContinuousSec != 0 {
		t.Fatalf("gap counted: fun %d cont %d", r.FunSec, r.ContinuousSec)
	}
	now = now.Add(15 * time.Second)
	Heartbeat(&r, "fun", true, now)
	if r.FunSec != 15 {
		t.Fatalf("fun %d", r.FunSec)
	}
	// a single beat cannot add more than 20s
	now = now.Add(50 * time.Second)
	Heartbeat(&r, "fun", true, now)
	if r.FunSec != 35 {
		t.Fatalf("cap: fun %d", r.FunSec)
	}
}

func TestStatusLimits(t *testing.T) {
	s := settings.Defaults()
	l := s.Default
	now := at(t, "2026-12-01 17:00:00")
	r := Row{StudySec: 119 * 60}
	st := Compute(s, l, "2026-12-01", r, now)
	if !st.Study.Open || *st.Study.RemainingSec != 60 {
		t.Fatalf("study should have 60s left: %+v", st.Study)
	}
	if st.Fun.Open || st.Fun.Reason != ReasonFunLocked {
		t.Fatalf("fun must be locked before the quota: %+v", st.Fun)
	}
	r.StudySec = 120 * 60
	st = Compute(s, l, "2026-12-01", r, now)
	if st.Study.Open || st.Study.Reason != ReasonStudyTimeUp {
		t.Fatalf("study should be closed: %+v", st.Study)
	}
	// quota → 10 min; 8 extra correct → capped at 15
	r.QuotaAchieved = true
	if FunAvailableMin(l, r) != 10 {
		t.Fatal("base fun")
	}
	r.ExtraCorrect = 8
	if FunAvailableMin(l, r) != 15 {
		t.Fatal("fun cap")
	}
	r.FunSec = 15 * 60
	st = Compute(s, l, "2026-12-01", r, now)
	if st.Fun.Open || st.Fun.Reason != ReasonFunTimeUp {
		t.Fatalf("fun should be over: %+v", st.Fun)
	}
	// 今日だけ時間制限OFF (fun only): fun opens again without a remaining-time display
	r.LimitOffFun = true
	st = Compute(s, l, "2026-12-01", r, now)
	if !st.Fun.Open || st.Fun.RemainingSec != nil || !st.Fun.Special {
		t.Fatalf("limit off: %+v", st.Fun)
	}
	if st.Study.Open {
		t.Fatal("study limit must stay when only fun is off")
	}
	// parent adds 5 minutes of study
	r.AdjustStudyMin = 5
	st = Compute(s, l, "2026-12-01", r, now)
	if !st.Study.Open || *st.Study.RemainingSec != 300 {
		t.Fatalf("adjust: %+v", st.Study)
	}
}

func TestWindowAndBreak(t *testing.T) {
	s := settings.Defaults()
	l := s.Default
	r := Row{}
	if st := Compute(s, l, "2026-12-01", r, at(t, "2026-12-01 20:30:00")); st.InsideWindow || st.Study.Reason != ReasonOutsideHours {
		t.Fatalf("20:30 is outside: %+v", st)
	}
	if st := Compute(s, l, "2026-12-01", r, at(t, "2026-12-01 05:59:00")); st.InsideWindow {
		t.Fatal("05:59 is outside")
	}
	if st := Compute(s, l, "2026-12-01", r, at(t, "2026-12-01 06:00:00")); !st.InsideWindow {
		t.Fatal("06:00 is inside")
	}
	// limit off keeps the window by default
	r.LimitOffFun = true
	if st := Compute(s, l, "2026-12-01", r, at(t, "2026-12-01 21:00:00")); st.InsideWindow {
		t.Fatal("window kept while limit off")
	}
	s.LimitOffKeepsWindow = false
	if st := Compute(s, l, "2026-12-01", r, at(t, "2026-12-01 21:00:00")); !st.InsideWindow {
		t.Fatal("window ignored when configured")
	}
	r = Row{ContinuousSec: 20 * 60}
	if st := Compute(s, l, "2026-12-01", r, at(t, "2026-12-01 16:00:00")); !st.BreakDue {
		t.Fatal("break after 20 min")
	}
	// weekday overrides
	s.Weekday["sat"] = settings.DayLimits{StudyLimitMin: 60, Quota: 10, WindowStart: "07:00", WindowEnd: "19:00"}
	if s.For(clock.Weekday("2026-12-05")).Quota != 10 || s.For(clock.Weekday("2026-12-04")).Quota != 15 {
		t.Fatal("weekday override")
	}
}

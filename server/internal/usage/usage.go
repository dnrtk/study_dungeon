// Package usage measures study / fun time on the server and decides what is open (2.3).
package usage

import (
	"math"
	"time"

	"kanjidungeon/server/internal/clock"
	"kanjidungeon/server/internal/settings"
)

// Reason codes returned to the child app (and in 403 responses).
const (
	ReasonOutsideHours = "outside_hours"
	ReasonStudyTimeUp  = "study_time_up"
	ReasonFunTimeUp    = "fun_time_up"
	ReasonFunLocked    = "fun_locked"
)

// MaxHeartbeatGap: heartbeats further apart than this do not count time (app was closed).
const MaxHeartbeatGap = 60 * time.Second

// MaxCountPerBeat caps what one heartbeat can add (client sends every 15s).
const MaxCountPerBeat = 20 * time.Second

// RestResetGap: a gap this long resets the continuous-use counter (took a break).
const RestResetGap = 5 * time.Minute

// Grace lets the child finish the current question / floor after time is up (7.3).
const Grace = 5 * time.Minute

// Row mirrors daily_usage.
type Row struct {
	StudySec       int
	FunSec         int
	ContinuousSec  int
	LastHB         time.Time
	QuotaAchieved  bool
	ExtraCorrect   int
	AdjustStudyMin int
	AdjustFunMin   int
	LimitOffStudy  bool
	LimitOffFun    bool
	StudyClosedAt  time.Time
	FunClosedAt    time.Time
	BreakUntil     time.Time
}

// Heartbeat adds the time since the previous heartbeat to the right counter.
// Returns seconds added.
func Heartbeat(r *Row, mode string, active bool, now time.Time) int {
	var delta time.Duration
	if !r.LastHB.IsZero() {
		delta = now.Sub(r.LastHB)
	}
	if delta > RestResetGap {
		r.ContinuousSec = 0
	}
	r.LastHB = now
	if delta <= 0 || delta > MaxHeartbeatGap {
		return 0
	}
	if !active || now.Before(r.BreakUntil) {
		// idle or resting: let the continuous counter cool down
		r.ContinuousSec = max(0, r.ContinuousSec-int(delta.Seconds()))
		return 0
	}
	sec := int(math.Round(min(delta, MaxCountPerBeat).Seconds()))
	switch mode {
	case "study":
		r.StudySec += sec
	case "fun":
		r.FunSec += sec
	default:
		return 0
	}
	r.ContinuousSec += sec
	return sec
}

// Part is the status of study or fun.
type Part struct {
	UsedSec      int    `json:"usedSec"`
	LimitSec     *int   `json:"limitSec"`     // nil = no limit today
	RemainingSec *int   `json:"remainingSec"` // nil = no limit today
	Open         bool   `json:"open"`
	Reason       string `json:"reason,omitempty"`
	Special      bool   `json:"special"` // 今日だけ時間制限OFF
	Unlocked     bool   `json:"unlocked"`
}

// Status is what the child app needs to show the clock and lock screens.
type Status struct {
	Day           string `json:"day"`
	WindowStart   string `json:"windowStart"`
	WindowEnd     string `json:"windowEnd"`
	InsideWindow  bool   `json:"insideWindow"`
	Study         Part   `json:"study"`
	Fun           Part   `json:"fun"`
	BreakDue      bool   `json:"breakDue"`
	BreakEverySec int    `json:"breakEverySec"`
	ContinuousSec int    `json:"continuousSec"`
	WarnBeforeSec int    `json:"warnBeforeSec"`
}

func ptr(v int) *int { return &v }

// FunAvailableMin returns the minutes of おたのしみ unlocked so far today.
func FunAvailableMin(l settings.DayLimits, r Row) int {
	m := 0
	if r.QuotaAchieved {
		m = min(l.FunBaseMin+int(math.Floor(float64(r.ExtraCorrect)*l.FunPerExtraMin)), l.FunMaxMin)
	}
	return max(0, m+r.AdjustFunMin)
}

// InsideWindow reports whether now is within the usable hours.
func InsideWindow(l settings.DayLimits, now time.Time) bool {
	start, err1 := settings.ParseHM(l.WindowStart)
	end, err2 := settings.ParseHM(l.WindowEnd)
	if err1 != nil || err2 != nil {
		return true
	}
	t := now.In(clock.Tokyo)
	m := t.Hour()*60 + t.Minute()
	if start <= end {
		return m >= start && m < end
	}
	return m >= start || m < end // window over midnight
}

// Compute derives the current status.
func Compute(s settings.Child, l settings.DayLimits, day string, r Row, now time.Time) Status {
	st := Status{Day: day, WindowStart: l.WindowStart, WindowEnd: l.WindowEnd, BreakEverySec: l.BreakEveryMin * 60, ContinuousSec: r.ContinuousSec, WarnBeforeSec: 180}
	anyOff := r.LimitOffStudy || r.LimitOffFun
	st.InsideWindow = InsideWindow(l, now) || (anyOff && !s.LimitOffKeepsWindow)

	// study
	st.Study = Part{UsedSec: r.StudySec, Special: r.LimitOffStudy, Unlocked: true}
	if !r.LimitOffStudy {
		limit := max(0, (l.StudyLimitMin+r.AdjustStudyMin)*60)
		st.Study.LimitSec = ptr(limit)
		st.Study.RemainingSec = ptr(max(0, limit-r.StudySec))
	}
	st.Study.Open = st.Study.RemainingSec == nil || *st.Study.RemainingSec > 0
	if !st.Study.Open {
		st.Study.Reason = ReasonStudyTimeUp
	}

	// fun
	avail := FunAvailableMin(l, r)
	st.Fun = Part{UsedSec: r.FunSec, Special: r.LimitOffFun, Unlocked: r.QuotaAchieved || r.AdjustFunMin > 0}
	if !r.LimitOffFun {
		st.Fun.LimitSec = ptr(avail * 60)
		st.Fun.RemainingSec = ptr(max(0, avail*60-r.FunSec))
	}
	switch {
	case !st.Fun.Unlocked:
		st.Fun.Open = false
		st.Fun.Reason = ReasonFunLocked
	case st.Fun.RemainingSec != nil && *st.Fun.RemainingSec <= 0:
		st.Fun.Open = false
		st.Fun.Reason = ReasonFunTimeUp
	default:
		st.Fun.Open = true
	}

	if !st.InsideWindow {
		st.Study.Open, st.Study.Reason = false, ReasonOutsideHours
		st.Fun.Open, st.Fun.Reason = false, ReasonOutsideHours
	}
	breakActive := l.BreakEveryMin > 0 && !(anyOff && !s.LimitOffKeepsBreak)
	st.BreakDue = breakActive && r.ContinuousSec >= l.BreakEveryMin*60 && !now.Before(r.BreakUntil)
	return st
}

// WithinGrace reports whether an answer/floor result may still be accepted after closing.
func WithinGrace(closedAt, now time.Time) bool {
	return !closedAt.IsZero() && now.Sub(closedAt) <= Grace
}

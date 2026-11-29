package app

import (
	"context"
	"time"

	"kanjidungeon/server/internal/clock"
	"kanjidungeon/server/internal/settings"
	"kanjidungeon/server/internal/store"
	"kanjidungeon/server/internal/store/db"
	"kanjidungeon/server/internal/usage"
)

func (a *App) usageRow(ctx context.Context, q *db.Queries, childID int64, day string) (db.DailyUsage, error) {
	u, err := q.GetUsage(ctx, db.GetUsageParams{ChildID: childID, Day: day})
	if store.IsNotFound(err) {
		return db.DailyUsage{ChildID: childID, Day: day}, nil
	}
	return u, err
}

func saveUsage(ctx context.Context, q *db.Queries, u db.DailyUsage) error {
	return q.UpsertUsage(ctx, db.UpsertUsageParams{
		ChildID: u.ChildID, Day: u.Day, StudySec: u.StudySec, FunSec: u.FunSec, ContinuousSec: u.ContinuousSec,
		LastHbAt: u.LastHbAt, QuotaTarget: u.QuotaTarget, QuotaDone: u.QuotaDone, QuotaAchievedAt: u.QuotaAchievedAt,
		Answers: u.Answers, CorrectAnswers: u.CorrectAnswers, ExtraCorrect: u.ExtraCorrect, Stars: u.Stars,
		ManaSpent: u.ManaSpent, AdjustStudyMin: u.AdjustStudyMin, AdjustFunMin: u.AdjustFunMin,
		LimitOffStudy: u.LimitOffStudy, LimitOffFun: u.LimitOffFun, StudyClosedAt: u.StudyClosedAt,
		FunClosedAt: u.FunClosedAt, BreakUntil: u.BreakUntil,
	})
}

func toRow(u db.DailyUsage) usage.Row {
	return usage.Row{
		StudySec: int(u.StudySec), FunSec: int(u.FunSec), ContinuousSec: int(u.ContinuousSec),
		LastHB: clock.ParseStamp(u.LastHbAt), QuotaAchieved: u.QuotaAchievedAt != "", ExtraCorrect: int(u.ExtraCorrect),
		AdjustStudyMin: int(u.AdjustStudyMin), AdjustFunMin: int(u.AdjustFunMin), LimitOffStudy: u.LimitOffStudy == 1,
		LimitOffFun: u.LimitOffFun == 1, StudyClosedAt: clock.ParseStamp(u.StudyClosedAt), FunClosedAt: clock.ParseStamp(u.FunClosedAt),
		BreakUntil: clock.ParseStamp(u.BreakUntil),
	}
}

func applyRow(u *db.DailyUsage, r usage.Row) {
	u.StudySec, u.FunSec, u.ContinuousSec = int64(r.StudySec), int64(r.FunSec), int64(r.ContinuousSec)
	if !r.LastHB.IsZero() {
		u.LastHbAt = store.Now(r.LastHB)
	}
}

// status computes the time status and marks closing times (for the 5-minute grace).
func (a *App) status(ctx context.Context, s settings.Child, u *db.DailyUsage, now time.Time) usage.Status {
	day := u.Day
	l := s.For(clock.Weekday(day))
	st := usage.Compute(s, l, day, toRow(*u), now)
	if !st.Study.Open && u.StudyClosedAt == "" {
		u.StudyClosedAt = store.Now(now)
	}
	if st.Study.Open {
		u.StudyClosedAt = ""
	}
	if !st.Fun.Open && st.Fun.Unlocked && u.FunClosedAt == "" {
		u.FunClosedAt = store.Now(now)
	}
	if st.Fun.Open {
		u.FunClosedAt = ""
	}
	return st
}

// HeartbeatResult is returned to the client every 15 seconds.
type HeartbeatResult struct {
	Status usage.Status `json:"status"`
}

// Heartbeat records active time (2.3).
func (a *App) Heartbeat(ctx context.Context, childID int64, mode string, active bool) (HeartbeatResult, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var res HeartbeatResult
	err := a.St.Tx(ctx, func(q *db.Queries) error {
		day := a.Today(ctx)
		s, err := a.Settings(ctx, q, childID)
		if err != nil {
			return err
		}
		u, err := a.usageRow(ctx, q, childID, day)
		if err != nil {
			return err
		}
		now := a.Clock.Now()
		r := toRow(u)
		usage.Heartbeat(&r, mode, active, now)
		applyRow(&u, r)
		res.Status = a.status(ctx, s, &u, now)
		return saveUsage(ctx, q, u)
	})
	return res, err
}

// BreakDone is called after the "めを やすめよう" screen; resets the continuous counter.
func (a *App) BreakDone(ctx context.Context, childID int64) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.St.Tx(ctx, func(q *db.Queries) error {
		u, err := a.usageRow(ctx, q, childID, a.Today(ctx))
		if err != nil {
			return err
		}
		u.ContinuousSec = 0
		u.BreakUntil = store.Now(a.Clock.Now())
		return saveUsage(ctx, q, u)
	})
}

// Gate checks whether a kid action is allowed right now (403 + reason code otherwise).
// kind: "study", "fun", "answer" (study with grace), "floor" (fun with grace), "any".
func (a *App) Gate(ctx context.Context, childID int64, kind string) error {
	q := a.St.Q
	s, err := a.Settings(ctx, q, childID)
	if err != nil {
		return err
	}
	u, err := a.usageRow(ctx, q, childID, a.Today(ctx))
	if err != nil {
		return err
	}
	now := a.Clock.Now()
	st := a.status(ctx, s, &u, now)
	l := s.For(clock.Weekday(u.Day))
	windowEnd := windowEndTime(l, now)
	switch kind {
	case "any":
		if !st.InsideWindow {
			return coded(403, usage.ReasonOutsideHours, "outside usable hours")
		}
	case "study":
		if !st.Study.Open {
			return coded(403, st.Study.Reason, "study closed")
		}
	case "fun":
		if !st.Fun.Open {
			return coded(403, st.Fun.Reason, "fun closed")
		}
	case "answer":
		if !st.Study.Open && !usage.WithinGrace(clock.ParseStamp(u.StudyClosedAt), now) && !usage.WithinGrace(windowEnd, now) {
			return coded(403, st.Study.Reason, "study closed")
		}
	case "floor":
		if !st.Fun.Open && !usage.WithinGrace(clock.ParseStamp(u.FunClosedAt), now) && !usage.WithinGrace(windowEnd, now) {
			return coded(403, st.Fun.Reason, "fun closed")
		}
	}
	return nil
}

// windowEndTime is today's window end as an instant (for the grace period around 20:30).
func windowEndTime(l settings.DayLimits, now time.Time) time.Time {
	end, err := settings.ParseHM(l.WindowEnd)
	if err != nil {
		return time.Time{}
	}
	t := now.In(clock.Tokyo)
	return time.Date(t.Year(), t.Month(), t.Day(), end/60, end%60, 0, 0, clock.Tokyo)
}

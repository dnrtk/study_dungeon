package game

import (
	"context"

	"kanjidungeon/server/internal/clock"
	"kanjidungeon/server/internal/store"
	"kanjidungeon/server/internal/store/db"
)

func (c Ctx) streak(ctx context.Context) (db.Streak, error) {
	s, err := c.Q.GetStreak(ctx, c.ChildID)
	if store.IsNotFound(err) {
		return db.Streak{ChildID: c.ChildID}, nil
	}
	return s, err
}

func (c Ctx) saveStreak(ctx context.Context, s db.Streak) error {
	return c.Q.UpsertStreak(ctx, db.UpsertStreakParams{ChildID: c.ChildID, Current: s.Current, Best: s.Best, LastDay: s.LastDay, LastTicketWeek: s.LastTicketWeek})
}

// WeeklyTicket hands out the automatic おやすみチケット once per ISO week (5.5).
func (c Ctx) WeeklyTicket(ctx context.Context, d *Data) error {
	s, err := c.streak(ctx)
	if err != nil {
		return err
	}
	week := clock.ISOWeek(c.Day)
	if s.LastTicketWeek == week {
		return nil
	}
	s.LastTicketWeek = week
	w, err := c.wallet(ctx)
	if err != nil {
		return err
	}
	give := min(d.Rewards.WeeklyTickets, d.Rewards.MaxTickets-int(w.Tickets))
	if give > 0 {
		if err := c.Add(ctx, KindTicket, give, "weekly_ticket", 0, week); err != nil {
			return err
		}
	}
	return c.saveStreak(ctx, s)
}

// StreakInfo for the UI.
type StreakInfo struct {
	Current int64 `json:"current"`
	Best    int64 `json:"best"`
	// Alive: the streak still continues if today's quota is done (tickets cover the gap).
	Alive bool `json:"alive"`
}

// Streak reports the current streak as of today without changing anything.
func (c Ctx) Streak(ctx context.Context) (StreakInfo, error) {
	s, err := c.streak(ctx)
	if err != nil {
		return StreakInfo{}, err
	}
	w, err := c.wallet(ctx)
	if err != nil {
		return StreakInfo{}, err
	}
	info := StreakInfo{Current: s.Current, Best: s.Best}
	if s.LastDay == "" {
		return info, nil
	}
	gap := clock.DiffDays(s.LastDay, c.Day) - 1
	info.Alive = gap <= int(w.Tickets) || s.LastDay == c.Day
	if !info.Alive {
		info.Current = 0
	}
	return info, nil
}

// OnQuotaAchieved updates the streak, spending tickets for missed days.
func (c Ctx) OnQuotaAchieved(ctx context.Context, d *Data) ([]Event, error) {
	s, err := c.streak(ctx)
	if err != nil {
		return nil, err
	}
	if s.LastDay == c.Day {
		return nil, nil
	}
	var events []Event
	gap := 0
	if s.LastDay != "" {
		gap = clock.DiffDays(s.LastDay, c.Day) - 1
	}
	w, err := c.wallet(ctx)
	if err != nil {
		return nil, err
	}
	switch {
	case s.LastDay == "":
		s.Current = 1
	case gap <= 0:
		s.Current++
	case gap <= int(w.Tickets):
		if err := c.Add(ctx, KindTicket, -gap, "streak_rest", 0, c.Day); err != nil {
			return nil, err
		}
		s.Current++
		events = append(events, Event{Type: "ticket_used", Params: map[string]any{"count": gap}})
	default:
		s.Current = 1
	}
	s.LastDay = c.Day
	if s.Current > s.Best {
		s.Best = s.Current
	}
	events = append(events, Event{Type: "streak", Params: map[string]any{"days": s.Current}})
	if s.Current > 0 && s.Current%7 == 0 {
		ev, err := c.Apply(ctx, d, d.Rewards.Streak7, "streak7", 0)
		if err != nil {
			return nil, err
		}
		events = append(events, ev...)
	}
	return events, c.saveStreak(ctx, s)
}

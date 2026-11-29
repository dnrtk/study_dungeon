// Package scheduler decides when each skill is reviewed (FSRS + child-friendly rules) and
// builds the daily question queue. It is subject-agnostic: it only knows skill IDs.
package scheduler

import (
	"fmt"
	"math"

	fsrs "github.com/open-spaced-repetition/go-fsrs/v4"

	"kanjidungeon/server/internal/clock"
)

// Status of a skill in the child's memory (4.1).
const (
	StatusNew      = "new"      // 未学習
	StatusLearning = "learning" // 学習中
	StatusReview   = "review"   // 復習中
	StatusMastered = "mastered" // 定着
)

// MasteredStability is the stability (days) from which a skill counts as 定着.
const MasteredStability = 21.0

// RustRetrievability: below this the card gets "さび" (5.1).
const RustRetrievability = 0.8

// Params are the per-child scheduling knobs.
type Params struct {
	TargetRetention   float64
	MaxInterval       int
	NigateThreshold   int // Again count that must be exceeded to become ニガテ
	NigateMaxInterval int
	NigateRecoverDays int
	Days              clock.Days
}

// State is the memory of one child × skill.
type State struct {
	SkillID       string    `json:"skillId"`
	Card          fsrs.Card `json:"card"`
	DueDay        string    `json:"dueDay"`
	AgainCount    int       `json:"againCount"`
	Learning      bool      `json:"learning"`
	Nigate        bool      `json:"nigate"`
	NigateStreak  int       `json:"nigateStreak"`
	NigateCount   int       `json:"nigateCount"`
	FirstDay      string    `json:"firstDay"`
	LastReviewDay string    `json:"lastReviewDay"`
}

// Event is a notable change produced by Apply.
type Event string

const (
	EventIntroduced  Event = "introduced"
	EventNigateOn    Event = "nigate_on"
	EventNigateOff   Event = "nigate_off" // overcame ニガテ → reward
	EventMastered    Event = "mastered"   // became 定着 (gold)
	EventForgotten   Event = "forgotten"
	EventRustRemoved Event = "rust_removed"
)

// NewState returns an unlearned state.
func NewState(skillID string) State {
	return State{SkillID: skillID, Card: fsrs.NewCard()}
}

// Status maps the state to 未学習 / 学習中 / 復習中 / 定着.
func (s State) Status() string {
	switch {
	case s.Card.Reps == 0:
		return StatusNew
	case s.Learning:
		return StatusLearning
	case s.Card.Stability >= MasteredStability:
		return StatusMastered
	default:
		return StatusReview
	}
}

func (p Params) fsrs() *fsrs.FSRS {
	fp := fsrs.DefaultParam()
	fp.RequestRetention = p.TargetRetention
	fp.MaximumInterval = float64(p.MaxInterval)
	fp.EnableShortTerm = false
	fp.EnableFuzz = false
	return fsrs.NewFSRS(fp)
}

// Retrievability on a logical day (computed at the day's start).
func (p Params) Retrievability(s State, day string) float64 {
	if s.Card.Reps == 0 {
		return 0
	}
	r, err := p.fsrs().Retrievability(s.Card, p.Days.Start(day))
	if err != nil || math.IsNaN(r) {
		return 0
	}
	return r
}

// Apply records the day's first answer for this skill as an FSRS review (4.2) and applies
// the app-level rules: ニガテ (4.4), interval cap (4.5), learning flag (4.1).
func (p Params) Apply(s State, day string, rating fsrs.Rating) (State, []Event, error) {
	var events []Event
	before := s.Status()
	wasRusty := s.Card.Reps > 0 && p.Retrievability(s, day) < RustRetrievability
	now := p.Days.Start(day)
	if s.Card.Reps == 0 {
		s.Card = fsrs.NewCard(now)
		s.FirstDay = day
		events = append(events, EventIntroduced)
	}
	info, err := p.fsrs().Next(s.Card, now, rating)
	if err != nil {
		return s, nil, fmt.Errorf("fsrs: %w", err)
	}
	s.Card = info.Card
	s.LastReviewDay = day

	if rating == fsrs.Again {
		s.AgainCount++
		if before != StatusNew {
			events = append(events, EventForgotten)
		}
		s.Learning = true
	} else if before == StatusNew {
		s.Learning = true // introduced today; becomes 復習中 after a later successful recall
	} else {
		s.Learning = false
	}

	// ニガテ
	if s.Nigate {
		if rating == fsrs.Again {
			s.NigateStreak = 0
		} else {
			s.NigateStreak++
			if s.NigateStreak >= p.NigateRecoverDays {
				s.Nigate = false
				s.NigateStreak = 0
				s.AgainCount = 0
				events = append(events, EventNigateOff)
			}
		}
	} else if s.AgainCount > p.NigateThreshold {
		s.Nigate = true
		s.NigateStreak = 0
		s.NigateCount++
		events = append(events, EventNigateOn)
	}

	// Due day, with the ニガテ cap.
	due := p.Days.Day(s.Card.Due)
	if clock.DiffDays(day, due) < 1 || rating == fsrs.Again {
		// A mistake always comes back tomorrow (4.3): 当日中に数回 → 翌日 → 数日後
		due = clock.AddDays(day, 1)
	}
	if s.Nigate && clock.DiffDays(day, due) > p.NigateMaxInterval {
		due = clock.AddDays(day, p.NigateMaxInterval)
	}
	if clock.DiffDays(day, due) > p.MaxInterval {
		due = clock.AddDays(day, p.MaxInterval)
	}
	s.DueDay = due
	s.Card.Due = p.Days.Start(due)
	s.Card.ScheduledDays = uint64(clock.DiffDays(day, due))

	if before != StatusMastered && s.Status() == StatusMastered {
		events = append(events, EventMastered)
	}
	if wasRusty && rating != fsrs.Again {
		events = append(events, EventRustRemoved)
	}
	return s, events, nil
}

// Facts about one answer, used to derive the FSRS rating (4.2).
type Facts struct {
	Correct       bool
	DontKnow      bool
	HintUsed      bool
	Rewrote       bool
	Stars         int
	FirstStrokeMs int64
}

// RatingFor converts an answer into an FSRS rating.
func RatingFor(f Facts, hardSeconds, easySeconds int) fsrs.Rating {
	if !f.Correct || f.DontKnow {
		return fsrs.Again
	}
	if f.HintUsed || f.Rewrote || f.FirstStrokeMs > int64(hardSeconds)*1000 {
		return fsrs.Hard
	}
	if f.Stars >= 3 && f.FirstStrokeMs <= int64(easySeconds)*1000 {
		return fsrs.Easy
	}
	return fsrs.Good
}

// Card ranks for the collection (5.1).
const (
	RankSilhouette = "silhouette"
	RankBronze     = "bronze"
	RankSilver     = "silver"
	RankGold       = "gold"
	RankLegend     = "legend"
)

// CardView is how a skill looks in the card collection.
type CardView struct {
	Rank   string  `json:"rank"`
	Rusty  bool    `json:"rusty"`
	Fled   bool    `json:"fled"`
	R      float64 `json:"r"`
	Status string  `json:"status"`
}

// Card computes the collection card for a state on a given day.
func (p Params) Card(s State, threeStars int, day string) CardView {
	st := s.Status()
	v := CardView{Status: st, Fled: s.Nigate}
	switch st {
	case StatusNew:
		v.Rank = RankSilhouette
		return v
	case StatusLearning:
		v.Rank = RankBronze
	case StatusReview:
		v.Rank = RankSilver
	case StatusMastered:
		v.Rank = RankGold
		if threeStars >= 3 {
			v.Rank = RankLegend
		}
	}
	v.R = p.Retrievability(s, day)
	v.Rusty = v.R < RustRetrievability
	return v
}

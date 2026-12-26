package scheduler

import (
	"fmt"
	"math/rand/v2"
	"testing"

	fsrs "github.com/open-spaced-repetition/go-fsrs/v4"

	"kanjidungeon/server/internal/clock"
)

func params() Params {
	return Params{TargetRetention: 0.9, MaxInterval: 60, NigateThreshold: 4, NigateMaxInterval: 3, NigateRecoverDays: 3, Days: clock.Days{StartHour: 4}}
}

func TestRatingFor(t *testing.T) {
	cases := []struct {
		f    Facts
		want fsrs.Rating
	}{
		{Facts{Correct: false}, fsrs.Again},
		{Facts{Correct: true, DontKnow: true}, fsrs.Again},
		{Facts{Correct: true, HintUsed: true, Stars: 3}, fsrs.Hard},
		{Facts{Correct: true, Rewrote: true}, fsrs.Hard},
		{Facts{Correct: true, FirstStrokeMs: 16000}, fsrs.Hard},
		{Facts{Correct: true, Stars: 2, FirstStrokeMs: 3000}, fsrs.Good},
		{Facts{Correct: true, Stars: 3, FirstStrokeMs: 8000}, fsrs.Good},
		{Facts{Correct: true, Stars: 3, FirstStrokeMs: 4000}, fsrs.Easy},
	}
	for i, c := range cases {
		if got := RatingFor(c.f, 15, 5); got != c.want {
			t.Errorf("case %d: got %v want %v", i, got, c.want)
		}
	}
}

func TestApplyLifecycle(t *testing.T) {
	p := params()
	s := NewState("kanji:湯")
	if s.Status() != StatusNew {
		t.Fatal("new")
	}
	day := "2026-12-01"
	s, ev, err := p.Apply(s, day, fsrs.Good)
	if err != nil {
		t.Fatal(err)
	}
	if s.Status() != StatusLearning || ev[0] != EventIntroduced {
		t.Fatalf("after first: %s %v", s.Status(), ev)
	}
	if s.DueDay <= day {
		t.Fatalf("due %s", s.DueDay)
	}
	s, _, _ = p.Apply(s, s.DueDay, fsrs.Good)
	if s.Status() != StatusReview {
		t.Fatalf("expected review, got %s", s.Status())
	}
	// Mistake → back to learning, due tomorrow
	d := s.DueDay
	s, ev, _ = p.Apply(s, d, fsrs.Again)
	if s.Status() != StatusLearning || s.DueDay != clock.AddDays(d, 1) {
		t.Fatalf("after again: %s due %s (%v)", s.Status(), s.DueDay, ev)
	}
	// Keep answering Good: intervals grow and are capped at 60 days; eventually 定着
	mastered := false
	for i := 0; i < 20; i++ {
		prev := s.DueDay
		var evs []Event
		s, evs, _ = p.Apply(s, prev, fsrs.Good)
		if gap := clock.DiffDays(prev, s.DueDay); gap > 60 {
			t.Fatalf("interval %d exceeds cap", gap)
		}
		for _, e := range evs {
			if e == EventMastered {
				mastered = true
			}
		}
	}
	if !mastered || s.Status() != StatusMastered {
		t.Fatalf("never mastered: %s stability %.1f", s.Status(), s.Card.Stability)
	}
}

func TestNigateOnAndOff(t *testing.T) {
	p := params()
	s := NewState("kanji:鼻")
	day := "2026-12-01"
	var on bool
	for i := 0; i < 5; i++ {
		var ev []Event
		s, ev, _ = p.Apply(s, day, fsrs.Again)
		for _, e := range ev {
			if e == EventNigateOn {
				on = true
			}
		}
		day = s.DueDay
	}
	if !on || !s.Nigate {
		t.Fatalf("expected ニガテ after 5 Agains (count %d)", s.AgainCount)
	}
	// While ニガテ, intervals stay within 3 days; 3 correct days remove it.
	var off bool
	for i := 0; i < 3; i++ {
		var ev []Event
		prev := day
		s, ev, _ = p.Apply(s, day, fsrs.Easy)
		if s.Nigate && clock.DiffDays(prev, s.DueDay) > 3 {
			t.Fatalf("ニガテ interval too long: %d", clock.DiffDays(prev, s.DueDay))
		}
		for _, e := range ev {
			if e == EventNigateOff {
				off = true
			}
		}
		day = s.DueDay
	}
	if !off || s.Nigate {
		t.Fatal("expected ニガテ removed after 3 correct days")
	}
}

func TestTestDueSkills(t *testing.T) {
	tp := []TestPlan{{TestDay: "2026-12-20", CreatedDay: "2026-12-01", Skills: []string{"a", "b"}}}
	seen := map[string]string{"a": "2026-12-11", "b": ""}
	// 10 days before = 12-10: a was seen on 12-11 → satisfied; b never seen → due
	got := TestDueSkills(tp, seen, "2026-12-11")
	if got["a"] || !got["b"] {
		t.Fatalf("pre-test: %v", got)
	}
	if got := TestDueSkills(tp, map[string]string{"a": "2026-12-11"}, "2026-12-15"); !got["a"] {
		t.Fatalf("5 days before should re-show a: %v", got)
	}
	// after the test: +7 days
	if got := TestDueSkills(tp, map[string]string{"a": "2026-12-19", "b": "2026-12-26"}, "2026-12-27"); !got["a"] || got["b"] {
		t.Fatalf("post-test: %v", got)
	}
	if got := TestDueSkills(tp, map[string]string{}, "2026-11-20"); len(got) != 0 {
		t.Fatalf("too early: %v", got)
	}
}

func TestBuildPlanComposition(t *testing.T) {
	p := params()
	day := "2026-12-01"
	var cands []Candidate
	// 5 due reviews, 10 mastered not due, 20 new
	for i := 0; i < 5; i++ {
		s := NewState(fmt.Sprintf("due%d", i))
		s, _, _ = p.Apply(s, "2026-11-28", fsrs.Good)
		s.DueDay = day
		cands = append(cands, Candidate{SkillID: s.SkillID, State: &s, HasWriteItem: true})
	}
	for i := 0; i < 10; i++ {
		s := NewState(fmt.Sprintf("m%d", i))
		s.Card.Reps = 5
		s.Card.Stability = 40
		s.Card.State = fsrs.Review
		s.Card.LastReview = p.Days.Start("2026-11-20")
		s.Card.Due = p.Days.Start("2027-01-01")
		s.DueDay = "2027-01-01"
		cands = append(cands, Candidate{SkillID: s.SkillID, State: &s, HasWriteItem: true, LastSeenDay: fmt.Sprintf("2026-11-%02d", 10+i)})
	}
	for i := 0; i < 20; i++ {
		cands = append(cands, Candidate{SkillID: fmt.Sprintf("n%02d", i), EnabledNew: true, Sort: i})
	}
	plan := BuildPlan(PlanInput{Day: day, Quota: 15, NewPerDay: 3, MaxReviews: 30, WakeRatio: 0.1, Params: p, Candidates: cands, Rand: rand.New(rand.NewPCG(1, 2))})
	kinds := map[string]int{}
	for _, e := range plan.Entries {
		kinds[e.Kind]++
	}
	if kinds[KindReview] != 5 || kinds[KindWake] != 2 || kinds[KindNew] != 3 {
		t.Fatalf("composition %v", kinds)
	}
	if plan.Target != len(plan.Entries) {
		t.Fatalf("target %d entries %d", plan.Target, len(plan.Entries))
	}
	if plan.Entries[0].Kind == KindNew {
		t.Fatal("should not start with a new skill")
	}
	// Lots of due reviews → no new skills.
	if NewLimitFor(3, 20, 15) != 0 || NewLimitFor(3, 11, 15) != 1 || NewLimitFor(3, 2, 15) != 3 {
		t.Fatal("NewLimitFor")
	}
}

func TestRetryAndBoss(t *testing.T) {
	plan := Plan{Entries: []Entry{{SkillID: "a", Kind: KindReview}, {SkillID: "b", Kind: KindReview}, {SkillID: "c", Kind: KindReview}, {SkillID: "d", Kind: KindReview}, {SkillID: "e", Kind: KindReview}}, Tries: map[string]int{}, Target: 5}
	var order []string
	for i := 0; i < 50; i++ {
		st, ok := plan.NextFromPlan()
		if !ok || st.Kind == "celebrate" {
			break
		}
		order = append(order, st.Kind+":"+st.SkillID)
		src := Serving{SkillID: st.SkillID, Source: st.Source, Kind: st.Slot}
		correct := !(st.SkillID == "a" && st.Source == "plan") // 'a' wrong once
		if st.Kind == "boss" {
			correct = true
		}
		plan.Record(src, correct)
	}
	want := "question:a question:b question:c question:d question:a question:e boss:a"
	if got := fmt.Sprint(order); got != "["+want+"]" {
		t.Fatalf("order %v", got)
	}
	if plan.Boss == nil || !plan.Boss.Done || plan.Boss.HP != 0 {
		t.Fatalf("boss %+v", plan.Boss)
	}
}

// TestSimulate90Days replays 90 days of use with an assumed accuracy and checks that the daily
// load settles near the quota and that ニガテ is assigned and removed (4.7).
func TestSimulate90Days(t *testing.T) {
	p := params()
	rng := rand.New(rand.NewPCG(42, 7))
	const nSkills = 200
	states := map[string]*State{}
	lastSeen := map[string]string{}
	// skills 0..4 are "hard": the child forgets them for the first 25 days
	hard := map[string]bool{}
	ids := make([]string, nSkills)
	for i := range ids {
		ids[i] = fmt.Sprintf("k%03d", i)
		if i < 5 {
			hard[ids[i]] = true
		}
	}
	day := "2026-04-06"
	nigateOn, nigateOff := 0, 0
	var loads []int
	maxDue := 0
	for d := 0; d < 90; d++ {
		var cands []Candidate
		for i, id := range ids {
			c := Candidate{SkillID: id, EnabledNew: true, Sort: i, HasWriteItem: true, LastSeenDay: lastSeen[id]}
			if s, ok := states[id]; ok {
				c.State = s
			}
			cands = append(cands, c)
		}
		due := 0
		for _, s := range states {
			if s.DueDay <= day {
				due++
			}
		}
		maxDue = max(maxDue, due)
		plan := BuildPlan(PlanInput{Day: day, Quota: 15, NewPerDay: 3, MaxReviews: 30, WakeRatio: 0.1, Params: p, Candidates: cands, Rand: rng})
		loads = append(loads, plan.Target)
		answered := map[string]bool{}
		for {
			st, ok := plan.NextFromPlan()
			if !ok || st.Kind == "celebrate" {
				break
			}
			s := states[st.SkillID]
			if s == nil {
				ns := NewState(st.SkillID)
				s = &ns
				states[st.SkillID] = s
			}
			pc := 0.9
			if s.Card.Reps > 0 {
				pc = 0.05 + 0.92*p.Retrievability(*s, day)
			}
			if hard[st.SkillID] && d < 25 {
				pc = 0.0
			}
			correct := rng.Float64() < pc
			if st.Kind == "boss" {
				correct = true
			}
			if !answered[st.SkillID] && st.Kind != "boss" {
				answered[st.SkillID] = true
				r := fsrs.Good
				if !correct {
					r = fsrs.Again
				}
				ns, ev, err := p.Apply(*s, day, r)
				if err != nil {
					t.Fatal(err)
				}
				for _, e := range ev {
					switch e {
					case EventNigateOn:
						nigateOn++
					case EventNigateOff:
						nigateOff++
					}
				}
				*s = ns
				lastSeen[st.SkillID] = day
			}
			plan.Record(Serving{SkillID: st.SkillID, Source: st.Source, Kind: st.Slot}, correct)
		}
		day = clock.AddDays(day, 1)
	}
	// After a warm-up of 2 weeks, the daily load should stay near the quota.
	sum, n, over := 0, 0, 0
	for _, l := range loads[14:] {
		sum += l
		n++
		if l > 15 {
			over++
		}
	}
	avg := float64(sum) / float64(n)
	t.Logf("avg daily load %.1f, max due backlog %d, introduced %d, nigate on %d off %d", avg, maxDue, len(states), nigateOn, nigateOff)
	if avg < 10 || over > 0 {
		t.Fatalf("daily load not settled near quota: avg %.1f over %d", avg, over)
	}
	if maxDue > 45 {
		t.Fatalf("backlog exploded: %d", maxDue)
	}
	if nigateOn < 5 || nigateOff < 5 {
		t.Fatalf("ニガテ not assigned/removed properly: on %d off %d", nigateOn, nigateOff)
	}
	if len(states) < 120 {
		t.Fatalf("too few skills introduced: %d", len(states))
	}
	for id, s := range states {
		if s.Nigate && clock.DiffDays(s.LastReviewDay, s.DueDay) > 3 {
			t.Fatalf("%s: ニガテ interval too long", id)
		}
	}
}

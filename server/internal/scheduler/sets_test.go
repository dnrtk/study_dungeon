package scheduler

import (
	"fmt"
	"math/rand/v2"
	"testing"

	fsrs "github.com/open-spaced-repetition/go-fsrs/v4"

	"kanjidungeon/server/internal/clock"
)

// TestSets60Days: short questions asked in sets. New skills are introduced in order, every
// quota slot is a full set, drills vary, and the day always ends.
func TestSets60Days(t *testing.T) {
	p := params()
	rng := rand.New(rand.NewPCG(3, 9))
	const nSkills = 74
	states := map[string]*State{}
	day := "2026-04-06"
	var targets []int
	for d := 0; d < 60; d++ {
		input := func() SetInput {
			var cands []Candidate
			for i := 0; i < nSkills; i++ {
				id := fmt.Sprintf("m%02d", i)
				cands = append(cands, Candidate{SkillID: id, EnabledNew: true, Sort: i, HasWriteItem: true, State: states[id]})
			}
			return SetInput{PlanInput: PlanInput{Day: day, Quota: 15, NewPerDay: 5, Params: p, Candidates: cands, Rand: rng}, Size: 5}
		}
		plan := BuildPlan(PlanInput{Day: day, Params: p, Rand: rng})
		plan.AddSets(input())
		targets = append(targets, plan.Target)
		asked, sets, prev := 0, 0, ""
		first := map[string]bool{}
		for n := 0; ; n++ {
			if n > 400 {
				t.Fatalf("day %d never ends", d)
			}
			st, ok := plan.NextFromPlan()
			if !ok || st.Kind == "celebrate" {
				break
			}
			if st.SkillID == "" {
				if st, ok = plan.PickDrill(input()); !ok {
					t.Fatalf("day %d: nothing to drill", d)
				}
				if st.SkillID == prev {
					t.Fatalf("day %d: %s asked twice in a row", d, prev)
				}
			}
			prev = st.SkillID
			s := states[st.SkillID]
			if s == nil {
				if st.Slot != KindNew {
					t.Fatalf("%s asked before it was introduced", st.SkillID)
				}
				ns := NewState(st.SkillID)
				s = &ns
				states[st.SkillID] = s
			}
			correct := st.Slot == KindNew || rng.Float64() < 0.85
			if st.Source == SourceSet {
				asked++
				if !first[st.SkillID] {
					first[st.SkillID] = true
					r := fsrs.Good
					if !correct {
						r = fsrs.Again
					}
					ns, _, err := p.Apply(*s, day, r)
					if err != nil {
						t.Fatal(err)
					}
					*s = ns
				}
			}
			plan.Record(Serving{SkillID: st.SkillID, Source: st.Source, Kind: st.Slot}, correct)
			if _, done := plan.FinishSet(); done {
				sets++
			}
		}
		if sets != plan.Target || plan.Done != plan.Target || asked != 5*sets {
			t.Fatalf("day %d: target %d done %d sets %d asked %d", d, plan.Target, plan.Done, sets, asked)
		}
		day = clock.AddDays(day, 1)
	}
	t.Logf("targets %v introduced %d", targets[:8], len(states))
	if targets[0] != 5 || targets[59] != 15 {
		t.Fatalf("targets %v", targets)
	}
	if len(states) != nSkills {
		t.Fatalf("introduced only %d", len(states))
	}
	mastered := 0
	for _, s := range states {
		if s.Status() == StatusMastered {
			mastered++
		}
	}
	if mastered == 0 {
		t.Fatal("nothing mastered after 60 days")
	}
}

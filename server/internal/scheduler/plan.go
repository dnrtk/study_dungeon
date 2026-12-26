package scheduler

import (
	"math"
	"math/rand/v2"
	"sort"

	"kanjidungeon/server/internal/clock"
)

// Slot kinds — also drive the banner shown to the child (5.2).
const (
	KindTest    = "test"    // テスト対策
	KindReview  = "review"  // ふくしゅう
	KindNigate  = "nigate"  // にげたカードを つかまえろ
	KindWake    = "wake"    // さびおとし (掘り起こし)
	KindNew     = "new"     // あたらしい カードを みつけた
	KindRetry   = "retry"   // same-day retry after a mistake (4.3)
	KindBoss    = "boss"    // さいごの いちげき
	KindExtra   = "extra"   // after the quota
	KindPreview = "preview" // 先取り復習 (after the quota)
)

// Candidate is everything the planner needs to know about one skill for one child.
type Candidate struct {
	SkillID      string
	State        *State // nil = never studied
	EnabledNew   bool   // may be introduced as a new skill
	Sort         int    // textbook order
	Parts        []string
	LastSeenDay  string
	TestDue      bool // forced by a registered test (4.5)
	HasWriteItem bool
}

// Entry is one quota slot.
type Entry struct {
	SkillID string   `json:"skillId"`
	Kind    string   `json:"kind"`
	Skills  []string `json:"skills,omitempty"` // sets: new skills to introduce
	Size    int      `json:"size,omitempty"`   // > 0: a set of this many questions
}

// Pending is a same-day retry waiting for its turn.
type Pending struct {
	SkillID string `json:"skillId"`
	ItemID  string `json:"itemId"`
	Kind    string `json:"kind"`
	After   int    `json:"after"`
	Set     bool   `json:"set,omitempty"` // only asked inside a set
}

// Serving is the question currently shown (so reloads resume the same question).
type Serving struct {
	Token    string `json:"token"`
	SkillID  string `json:"skillId"`
	ItemID   string `json:"itemId"`
	Kind     string `json:"kind"`
	Source   string `json:"source"` // plan | pending | boss | extra | set
	Practice bool   `json:"practice"`
}

// Boss is the end-of-quest battle against today's mistakes (4.3, 5.2).
type Boss struct {
	Remaining []string       `json:"remaining"`
	HP        int            `json:"hp"`
	MaxHP     int            `json:"maxHp"`
	Fails     map[string]int `json:"fails"`
	Done      bool           `json:"done"`
}

// Plan is the persisted state of one child's day.
type Plan struct {
	Day           string         `json:"day"`
	Target        int            `json:"target"`
	Entries       []Entry        `json:"entries"`
	Pos           int            `json:"pos"`
	Done          int            `json:"done"`
	Answered      int            `json:"answered"`
	Pending       []Pending      `json:"pending"`
	Current       *Serving       `json:"current,omitempty"`
	Wrong         []string       `json:"wrong"`
	Tries         map[string]int `json:"tries"`
	Boss          *Boss          `json:"boss,omitempty"`
	Perfect       bool           `json:"perfect"`
	Achieved      bool           `json:"achieved"`
	NewLimit      int            `json:"newLimit"`
	NewServed     int            `json:"newServed"`
	ReviewsServed int            `json:"reviewsServed"`
	Served        []string       `json:"served"`
	Set           *SetState      `json:"set,omitempty"`
	SetNewLimit   int            `json:"setNewLimit,omitempty"`
	SetNewServed  int            `json:"setNewServed,omitempty"`
	SetCounts     map[string]int `json:"setCounts,omitempty"`
	SetRecent     []string       `json:"setRecent,omitempty"`
	ExtraSets     int            `json:"extraSets,omitempty"`
	LastExtraSet  bool           `json:"lastExtraSet,omitempty"`
}

// PlanInput are the knobs for building a day's plan.
type PlanInput struct {
	Day        string
	Quota      int
	NewPerDay  int
	MaxReviews int
	WakeRatio  float64
	Params     Params
	Candidates []Candidate
	Rand       *rand.Rand
}

type scored struct {
	c Candidate
	r float64
}

// classify splits candidates into the pools used by the planner.
func classify(in PlanInput) (tests, due, wake, fresh []scored) {
	for _, c := range in.Candidates {
		if c.State == nil || c.State.Card.Reps == 0 {
			if c.EnabledNew {
				fresh = append(fresh, scored{c: c})
			}
			continue
		}
		r := in.Params.Retrievability(*c.State, in.Day)
		sc := scored{c: c, r: r}
		switch {
		case c.TestDue && c.HasWriteItem:
			tests = append(tests, sc)
		case c.State.DueDay != "" && c.State.DueDay <= in.Day && c.HasWriteItem:
			due = append(due, sc)
		case c.State.Status() == StatusMastered && c.HasWriteItem:
			wake = append(wake, sc)
		}
	}
	sort.SliceStable(tests, func(i, j int) bool { return tests[i].r < tests[j].r })
	sort.SliceStable(due, func(i, j int) bool { return due[i].r < due[j].r })
	sort.SliceStable(fresh, func(i, j int) bool { return fresh[i].c.Sort < fresh[j].c.Sort })
	return
}

// NewLimitFor reduces new skills on days with many due reviews (2.3, 4.6).
func NewLimitFor(newPerDay, dueCount, quota int) int {
	switch {
	case dueCount >= quota:
		return 0
	case dueCount*3 >= quota*2:
		return min(newPerDay, 1)
	default:
		return newPerDay
	}
}

// WakeCount is the 掘り起こし share of the quota (about 10%, at least 1).
func WakeCount(quota int, ratio float64) int {
	if ratio <= 0 {
		return 0
	}
	return max(1, int(math.Round(float64(quota)*ratio)))
}

// BuildPlan assembles the day's quota queue (4.6).
func BuildPlan(in PlanInput) Plan {
	tests, due, wake, fresh := classify(in)
	p := Plan{Day: in.Day, Tries: map[string]int{}, Wrong: []string{}, Pending: []Pending{}, Served: []string{}}
	used := map[string]bool{}
	var entries []Entry
	add := func(c Candidate, kind string) {
		if used[c.SkillID] {
			return
		}
		used[c.SkillID] = true
		if kind == KindReview && c.State != nil && c.State.Nigate {
			kind = KindNigate
		}
		entries = append(entries, Entry{SkillID: c.SkillID, Kind: kind})
	}
	q := in.Quota
	newLimit := NewLimitFor(in.NewPerDay, len(due), q)
	wakeN := 0
	if len(wake) > 0 {
		wakeN = min(WakeCount(q, in.WakeRatio), len(wake))
	}
	newN := min(newLimit, len(fresh))
	reviewRoom := max(0, q-wakeN-newN)
	reviewCap := in.MaxReviews

	// 1. test
	for _, s := range tests {
		if len(entries) >= reviewRoom || len(entries) >= reviewCap {
			break
		}
		add(s.c, KindTest)
	}
	// 2. due reviews (lowest retrievability first, ニガテ included)
	for _, s := range due {
		if len(entries) >= reviewRoom || len(entries) >= reviewCap {
			break
		}
		add(s.c, KindReview)
	}
	reviews := len(entries)
	// 3. 掘り起こし: half lowest retrievability, half longest unseen
	if wakeN > 0 {
		byR := append([]scored(nil), wake...)
		sort.SliceStable(byR, func(i, j int) bool { return byR[i].r < byR[j].r })
		bySeen := append([]scored(nil), wake...)
		sort.SliceStable(bySeen, func(i, j int) bool { return bySeen[i].c.LastSeenDay < bySeen[j].c.LastSeenDay })
		picked := 0
		for i := 0; picked < wakeN && i < len(wake); i++ {
			for _, list := range [][]scored{byR, bySeen} {
				if picked >= wakeN || i >= len(list) || used[list[i].c.SkillID] {
					continue
				}
				add(list[i].c, KindWake)
				picked++
			}
		}
	}
	// 4. new skills
	var newEntries []Entry
	for _, s := range fresh {
		if len(newEntries) >= newN {
			break
		}
		used[s.c.SkillID] = true
		newEntries = append(newEntries, Entry{SkillID: s.c.SkillID, Kind: KindNew})
	}
	// Shuffle reviews/wake a little and spread new skills evenly.
	shuffle(entries, in.Rand)
	entries = spread(entries, newEntries)
	entries = avoidSameParts(entries, in.Candidates)

	p.Entries = entries
	p.Target = min(q, len(entries))
	p.NewLimit = newLimit
	p.NewServed = len(newEntries)
	p.ReviewsServed = reviews
	return p
}

func shuffle(e []Entry, r *rand.Rand) {
	if r == nil || len(e) < 2 {
		return
	}
	// light shuffle: each entry may move a few places
	for i := range e {
		j := i + r.IntN(min(4, len(e)-i))
		e[i], e[j] = e[j], e[i]
	}
}

func spread(base, extra []Entry) []Entry {
	if len(extra) == 0 {
		return base
	}
	total := len(base) + len(extra)
	offset := 0
	if len(base) > 0 {
		offset = 1 // start with something familiar
	}
	at := map[int]bool{}
	for k := range extra {
		idx := min(total-1, k*total/len(extra)+offset)
		for at[idx] {
			idx = (idx + 1) % total
		}
		at[idx] = true
	}
	out := make([]Entry, 0, total)
	bi, ei := 0, 0
	for i := 0; i < total; i++ {
		if at[i] && ei < len(extra) || bi >= len(base) {
			out = append(out, extra[ei])
			ei++
		} else {
			out = append(out, base[bi])
			bi++
		}
	}
	return out
}

// avoidSameParts swaps neighbours so that skills sharing a component (持・待・特) are not adjacent.
func avoidSameParts(e []Entry, cands []Candidate) []Entry {
	parts := map[string]map[string]bool{}
	for _, c := range cands {
		m := map[string]bool{}
		for _, p := range c.Parts {
			m[p] = true
		}
		parts[c.SkillID] = m
	}
	share := func(a, b string) bool {
		for p := range parts[a] {
			if parts[b][p] {
				return true
			}
		}
		return false
	}
	for i := 1; i < len(e); i++ {
		if !share(e[i-1].SkillID, e[i].SkillID) {
			continue
		}
		for j := i + 1; j < len(e); j++ {
			if !share(e[i-1].SkillID, e[j].SkillID) && (i+1 >= len(e) || !share(e[j].SkillID, e[i+1].SkillID) || j == i+1) {
				e[i], e[j] = e[j], e[i]
				break
			}
		}
	}
	return e
}

// RetryGap is how many other questions come between a mistake and its retry (4.3).
const RetryGap = 3

// MaxRetriesPerDay stops retrying a skill after this many mistakes in a day (the boss covers it).
const MaxRetriesPerDay = 3

// Step is what the planner wants to serve next.
type Step struct {
	Kind    string // question | boss | celebrate | extra | done
	SkillID string
	ItemID  string
	Slot    string // entry kind
	Source  string
}

// NextFromPlan decides the next question within the quota phase.
// It returns ok=false when the quota phase (including the boss) is over.
func (p *Plan) NextFromPlan() (Step, bool) {
	if p.Set != nil {
		return p.nextInSet(), true
	}
	// 1. a retry whose turn has come
	for i, pd := range p.Pending {
		if !pd.Set && pd.After <= p.Answered {
			p.Pending = append(p.Pending[:i], p.Pending[i+1:]...)
			return Step{Kind: "question", SkillID: pd.SkillID, ItemID: pd.ItemID, Slot: pd.Kind, Source: "pending"}, true
		}
	}
	// 2. the next quota entry
	if p.Pos < len(p.Entries) {
		e := p.Entries[p.Pos]
		p.Pos++
		if e.Size > 0 {
			p.Set = &SetState{Size: e.Size, New: e.Skills, Quota: true}
			return p.nextInSet(), true
		}
		return Step{Kind: "question", SkillID: e.SkillID, Slot: e.Kind, Source: "plan"}, true
	}
	// 3. retries left over (those of sets wait for the boss or an extra set)
	for i, pd := range p.Pending {
		if pd.Set {
			continue
		}
		p.Pending = append(p.Pending[:i], p.Pending[i+1:]...)
		return Step{Kind: "question", SkillID: pd.SkillID, ItemID: pd.ItemID, Slot: pd.Kind, Source: "pending"}, true
	}
	if p.Achieved {
		return Step{}, false
	}
	// 4. さいごの いちげき
	if p.Boss == nil && len(p.Wrong) > 0 {
		p.Boss = &Boss{Remaining: append([]string(nil), p.Wrong...), HP: len(p.Wrong), MaxHP: len(p.Wrong), Fails: map[string]int{}}
	}
	if p.Boss != nil && !p.Boss.Done && len(p.Boss.Remaining) > 0 {
		return Step{Kind: "boss", SkillID: p.Boss.Remaining[0], Slot: KindBoss, Source: "boss"}, true
	}
	if p.Boss != nil {
		p.Boss.Done = true
	}
	p.Perfect = len(p.Wrong) == 0
	return Step{Kind: "celebrate"}, true
}

// Record updates the plan after an answer to the currently served question.
// countsForQuota tells whether the answer completes a quota slot.
func (p *Plan) Record(s Serving, correct bool) (bossHit bool) {
	p.Answered++
	if s.Source == "plan" {
		p.Done++
	}
	if s.Source == "boss" && p.Boss != nil {
		b := p.Boss
		if len(b.Remaining) > 0 && b.Remaining[0] == s.SkillID {
			b.Remaining = b.Remaining[1:]
			if correct || b.Fails[s.SkillID] >= 1 {
				// A miss is copied with the model; the second time it still counts as a hit
				// so the boss always ends (no endless loop for a tired child).
				b.HP--
				bossHit = true
			} else {
				b.Fails[s.SkillID]++
				b.Remaining = append(b.Remaining, s.SkillID)
			}
			if b.HP <= 0 || len(b.Remaining) == 0 {
				b.HP = 0
				b.Done = true
			}
		}
		return bossHit
	}
	inSet := s.Source == SourceSet
	if inSet {
		p.recordSet(s, correct)
	}
	if !correct {
		if !contains(p.Wrong, s.SkillID) && !p.Achieved {
			p.Wrong = append(p.Wrong, s.SkillID)
		}
		p.Tries[s.SkillID]++
		if p.Tries[s.SkillID] <= MaxRetriesPerDay {
			kind := KindRetry
			p.Pending = append(p.Pending, Pending{SkillID: s.SkillID, ItemID: s.ItemID, Kind: kind, After: p.Answered + RetryGap, Set: inSet})
		}
	}
	if s.Kind == KindNew && correct {
		// reinforce a freshly learned skill later today with a writing question (practice only)
		p.Pending = append(p.Pending, Pending{SkillID: s.SkillID, Kind: KindRetry, After: p.Answered + RetryGap, Set: inSet})
	}
	if !contains(p.Served, s.SkillID) {
		p.Served = append(p.Served, s.SkillID)
	}
	return false
}

func contains(xs []string, s string) bool {
	for _, x := range xs {
		if x == s {
			return true
		}
	}
	return false
}

// NextExtra picks a skill after the quota: remaining reviews → new (up to the limit) →
// 先取り復習 (due within a week). Skills already served today are skipped.
func (p *Plan) NextExtra(in PlanInput) (Step, bool) {
	_, due, _, fresh := classify(in)
	served := map[string]bool{}
	for _, s := range p.Served {
		served[s] = true
	}
	if p.ReviewsServed < in.MaxReviews {
		for _, s := range due {
			if !served[s.c.SkillID] {
				p.ReviewsServed++
				kind := KindReview
				if s.c.State.Nigate {
					kind = KindNigate
				}
				return Step{Kind: "question", SkillID: s.c.SkillID, Slot: kind, Source: "extra"}, true
			}
		}
	}
	if p.NewServed < p.NewLimit {
		for _, s := range fresh {
			if !served[s.c.SkillID] {
				p.NewServed++
				return Step{Kind: "question", SkillID: s.c.SkillID, Slot: KindNew, Source: "extra"}, true
			}
		}
	}
	var soon []scored
	for _, c := range in.Candidates {
		if c.State == nil || c.State.Card.Reps == 0 || served[c.SkillID] || !c.HasWriteItem {
			continue
		}
		if c.State.DueDay > in.Day && clock.DiffDays(in.Day, c.State.DueDay) <= 7 {
			soon = append(soon, scored{c: c, r: float64(clock.DiffDays(in.Day, c.State.DueDay))})
		}
	}
	sort.SliceStable(soon, func(i, j int) bool { return soon[i].r < soon[j].r })
	if len(soon) > 0 {
		return Step{Kind: "question", SkillID: soon[0].c.SkillID, Slot: KindPreview, Source: "extra"}, true
	}
	return Step{Kind: "done"}, false
}

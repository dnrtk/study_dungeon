package scheduler

import "sort"

// Short-question skills (e.g. 楽譜の音あて) are asked in sets: one quota slot = Size questions.
// A set introduces its new skills first and fills the rest with same-day retries and drills.
// The scheduler stays subject-agnostic: the caller decides which candidates are asked in sets.

// KindDrill is a set question on an already introduced skill that is not due.
const KindDrill = "drill"

// SourceSet marks questions that belong to a set.
const SourceSet = "set"

const (
	firstSetNew    = 3 // with fewer known skills than this, the first set introduces up to this many
	learningFactor = 2 // no new skills while this many days' worth is still 学習中
	drillPool      = 4 // drills are drawn at random from this many least-practised skills
)

// SetState is the set in progress.
type SetState struct {
	Size  int      `json:"size"`
	New   []string `json:"new"`   // skills still to introduce in this set
	Marks []bool   `json:"marks"` // results so far
	Quota bool     `json:"quota"` // completes a quota slot (false = extra study)
}

// SetResult is a completed set.
type SetResult struct {
	Right int
	Size  int
	Quota bool
}

// SetInput are the knobs for sets.
type SetInput struct {
	PlanInput // Quota = number of sets, NewPerDay = new skills per day
	Size      int
}

func setPools(in SetInput) (known []Candidate, learning int, fresh []Candidate) {
	for _, c := range in.Candidates {
		switch {
		case !c.EnabledNew:
		case c.State == nil || c.State.Card.Reps == 0:
			fresh = append(fresh, c)
		case c.HasWriteItem:
			known = append(known, c)
			if c.State.Learning {
				learning++
			}
		}
	}
	sort.SliceStable(fresh, func(i, j int) bool { return fresh[i].Sort < fresh[j].Sort })
	return
}

// AddSets adds the day's sets to a plan. There are never more sets than skills to practise,
// so the first days stay short.
func (p *Plan) AddSets(in SetInput) {
	if in.Quota <= 0 || in.Size <= 0 {
		return
	}
	known, learning, fresh := setPools(in)
	limit := in.NewPerDay
	if learning >= learningFactor*in.NewPerDay {
		limit = 0
	}
	p.SetNewLimit = limit
	news := min(limit, len(fresh))
	n := min(in.Quota, len(known)+news)
	if n == 0 {
		return
	}
	sets := make([]Entry, n)
	for i := range sets {
		sets[i] = Entry{Kind: KindDrill, Size: in.Size}
	}
	room := max(1, in.Size-2)
	put := func(i int) {
		if len(sets[i].Skills) < room {
			sets[i].Skills = append(sets[i].Skills, fresh[p.SetNewServed].SkillID)
			sets[i].Kind = KindNew
			p.SetNewServed++
		}
	}
	first := 0
	if len(known) < firstSetNew {
		for first < min(firstSetNew, news) {
			put(0)
			first++
		}
	}
	for i, rest := 0, news-first; i < rest; i++ {
		at := i * n / rest
		if first > 0 && n > 1 {
			at = 1 + i*(n-1)/rest
		}
		put(at)
	}
	p.Entries = spread(p.Entries, sets)
	p.Target += n
}

// StartExtraSet begins a set after the quota. It returns false when there is nothing to ask.
func (p *Plan) StartExtraSet(in SetInput) bool {
	known, _, fresh := setPools(in)
	var news []string
	want := 1
	if len(known) < firstSetNew {
		want = firstSetNew
	}
	for _, c := range fresh {
		if len(news) >= want || p.SetNewServed >= p.SetNewLimit {
			break
		}
		news = append(news, c.SkillID)
		p.SetNewServed++
	}
	if len(known)+len(news) == 0 {
		return false
	}
	p.ExtraSets++
	p.Set = &SetState{Size: in.Size, New: news}
	return true
}

// nextInSet decides the next question of the current set. An empty SkillID means
// "any drill": the caller resolves it with PickDrill.
func (p *Plan) nextInSet() Step {
	s := p.Set
	if len(s.New) > 0 {
		id := s.New[0]
		s.New = s.New[1:]
		return Step{Kind: "question", SkillID: id, Slot: KindNew, Source: SourceSet}
	}
	for i, pd := range p.Pending {
		if pd.Set && pd.After <= p.Answered {
			p.Pending = append(p.Pending[:i], p.Pending[i+1:]...)
			return Step{Kind: "question", SkillID: pd.SkillID, ItemID: pd.ItemID, Slot: pd.Kind, Source: SourceSet}
		}
	}
	return Step{Kind: "question", Slot: KindDrill, Source: SourceSet}
}

// PickDrill chooses a skill for a drill: due skills first (lowest retrievability), then the
// skills practised least today, with 学習中 and ニガテ coming up more often.
func (p *Plan) PickDrill(in SetInput) (Step, bool) {
	known, _, _ := setPools(in)
	if len(known) == 0 {
		return Step{}, false
	}
	skip := map[string]bool{}
	for _, id := range p.SetRecent {
		if len(skip) < min(2, len(known)-1) {
			skip[id] = true
		}
	}
	for _, pd := range p.Pending {
		if pd.Set && len(skip) < len(known)-1 {
			skip[pd.SkillID] = true
		}
	}
	type cand struct {
		c   Candidate
		r   float64
		due bool
		key int
	}
	var pool []cand
	for _, c := range known {
		if skip[c.SkillID] {
			continue
		}
		n := p.SetCounts[c.SkillID]
		x := cand{c: c, r: in.Params.Retrievability(*c.State, in.Day), key: n}
		x.due = n == 0 && (c.TestDue || c.State.DueDay <= in.Day)
		if c.State.Learning || c.State.Nigate {
			x.key--
		}
		pool = append(pool, x)
	}
	if len(pool) == 0 {
		return Step{}, false
	}
	sort.SliceStable(pool, func(i, j int) bool {
		a, b := pool[i], pool[j]
		if a.due != b.due {
			return a.due
		}
		if !a.due && a.key != b.key {
			return a.key < b.key
		}
		return a.r < b.r
	})
	pick := pool[0]
	if !pick.due && in.Rand != nil {
		k := 1
		for k < len(pool) && k < drillPool && pool[k].key == pick.key {
			k++
		}
		pick = pool[in.Rand.IntN(k)]
	}
	slot := KindDrill
	switch {
	case pick.c.State.Nigate:
		slot = KindNigate
	case pick.due:
		slot = KindReview
	}
	return Step{Kind: "question", SkillID: pick.c.SkillID, Slot: slot, Source: SourceSet}, true
}

// recordSet notes an answer inside a set.
func (p *Plan) recordSet(s Serving, correct bool) {
	if p.SetCounts == nil {
		p.SetCounts = map[string]int{}
	}
	p.SetCounts[s.SkillID]++
	p.SetRecent = append([]string{s.SkillID}, p.SetRecent...)
	if len(p.SetRecent) > 2 {
		p.SetRecent = p.SetRecent[:2]
	}
	if p.Set != nil {
		p.Set.Marks = append(p.Set.Marks, correct)
	}
}

// FinishSet closes the current set once it is full.
func (p *Plan) FinishSet() (SetResult, bool) {
	if p.Set == nil || len(p.Set.Marks) < p.Set.Size {
		return SetResult{}, false
	}
	r := SetResult{Size: p.Set.Size, Quota: p.Set.Quota}
	for _, ok := range p.Set.Marks {
		if ok {
			r.Right++
		}
	}
	p.dropSet()
	return r, true
}

// AbandonSet gives up a set that has no questions left (e.g. the parent turned topics off).
func (p *Plan) AbandonSet() { p.dropSet() }

func (p *Plan) dropSet() {
	if p.Set != nil && p.Set.Quota {
		p.Done++
	}
	p.Set = nil
}

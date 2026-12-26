package app

import (
	"context"
	"encoding/json"
	"sort"

	"kanjidungeon/server/internal/scheduler"
	"kanjidungeon/server/internal/settings"
	"kanjidungeon/server/internal/store"
	"kanjidungeon/server/internal/store/db"
)

// ---------------------------------------------------------------- mixing themes into the quest

// SetView is the progress of the current music set (one set = one kanji question).
type SetView struct {
	Size  int    `json:"size"`
	Marks []bool `json:"marks"`
}

func setOf(p *scheduler.Plan) *SetView {
	if p.Set == nil {
		return nil
	}
	return &SetView{Size: p.Set.Size, Marks: append([]bool{}, p.Set.Marks...)}
}

// split separates the skills asked one by one from those asked in sets.
func (d *dayCtx) split(cands []scheduler.Candidate) (single, sets []scheduler.Candidate) {
	for _, c := range cands {
		if d.cache.isMusic(c.SkillID) {
			sets = append(sets, c)
		} else {
			single = append(single, c)
		}
	}
	return
}

func (a *App) setInput(d *dayCtx, cands []scheduler.Candidate) scheduler.SetInput {
	_, sets := d.split(cands)
	in := scheduler.SetInput{PlanInput: a.planInput(d, sets), Size: a.Game.Rewards.Music.QuestionsPerSet}
	in.Quota = d.settings.MusicSets(d.limits.Quota)
	in.NewPerDay = d.settings.MusicNewPerDay
	return in
}

// buildPlan assembles the day's quest from the child's theme.
func (a *App) buildPlan(d *dayCtx, cands []scheduler.Candidate) scheduler.Plan {
	single, _ := d.split(cands)
	if d.settings.Theme == settings.ThemeMusic {
		single = nil
	}
	in := a.planInput(d, single)
	in.Quota -= d.settings.MusicSets(d.limits.Quota)
	p := scheduler.BuildPlan(in)
	p.AddSets(a.setInput(d, cands))
	return p
}

// nextStep decides the next question: the quest, then extra study; drills get their skill here.
func (a *App) nextStep(ctx context.Context, q *db.Queries, d *dayCtx, p *scheduler.Plan) (scheduler.Step, bool, error) {
	for {
		step, ok := p.NextFromPlan()
		if ok && (step.Kind == "celebrate" || step.SkillID != "") {
			return step, true, nil
		}
		cands, err := a.candidates(ctx, q, d)
		if err != nil {
			return step, false, err
		}
		if ok { // a drill inside a set
			drill, found := p.PickDrill(a.setInput(d, cands))
			if found {
				return drill, true, nil
			}
			p.AbandonSet()
			continue
		}
		if step, ok = a.extraStep(d, p, cands); !ok {
			return step, false, nil
		}
		if step.SkillID != "" {
			return step, true, nil
		}
	}
}

// extraStep continues after the quota, alternating the themes. Sets are limited per day so
// that easy drills cannot be repeated without end. A started set returns an empty SkillID.
func (a *App) extraStep(d *dayCtx, p *scheduler.Plan, cands []scheduler.Candidate) (scheduler.Step, bool) {
	trySet := func() bool {
		if d.settings.Theme == settings.ThemeKanji || p.ExtraSets >= a.Game.Rewards.Music.MaxExtraSets || !p.StartExtraSet(a.setInput(d, cands)) {
			return false
		}
		p.LastExtraSet = true
		return true
	}
	if !p.LastExtraSet && trySet() {
		return scheduler.Step{}, true
	}
	if d.settings.Theme != settings.ThemeMusic {
		single, _ := d.split(cands)
		if step, ok := p.NextExtra(a.planInput(d, single)); ok {
			p.LastExtraSet = false
			return step, true
		}
	}
	return scheduler.Step{}, trySet()
}

// ---------------------------------------------------------------- parent: 出題テーマ

// ThemeGrade is one school grade of the kanji theme (漢字 and 四字熟語 together).
type ThemeGrade struct {
	Grade   int64 `json:"grade"`
	Kanji   int   `json:"kanji"`
	Yoji    int   `json:"yoji"`
	Enabled int   `json:"enabled"`
}

// ThemeTopic is one unit of the music theme.
type ThemeTopic struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Total   int    `json:"total"`
	Enabled int    `json:"enabled"`
}

// ThemeView is GET /parent/children/{id}/theme.
type ThemeView struct {
	Theme           string       `json:"theme"`
	MusicShare      float64      `json:"musicShare"`
	MusicNewPerDay  int          `json:"musicNewPerDay"`
	Quota           int          `json:"quota"`
	QuestionsPerSet int          `json:"questionsPerSet"`
	Grades          []ThemeGrade `json:"grades"`
	Topics          []ThemeTopic `json:"topics"`
	// AppliesTomorrow: today's quest has already started, so the change shows up tomorrow.
	AppliesTomorrow bool `json:"appliesTomorrow"`
}

// ThemeInput is PUT /parent/children/{id}/theme. Grades and Topics hold only what changed:
// they switch all skills of that grade / unit on or off (the same flags as 学習範囲).
type ThemeInput struct {
	Theme          string          `json:"theme"`
	MusicShare     float64         `json:"musicShare"`
	MusicNewPerDay int             `json:"musicNewPerDay"`
	Grades         map[int64]bool  `json:"grades"`
	Topics         map[string]bool `json:"topics"`
	Skills         map[string]bool `json:"skills"` // single skills, when saved from 学習範囲
}

// Theme returns what the child studies.
func (a *App) Theme(ctx context.Context, childID int64) (ThemeView, error) {
	q := a.St.Q
	d, err := a.loadDay(ctx, q, childID)
	if err != nil {
		return ThemeView{}, err
	}
	enabled, err := a.enabledNew(ctx, q, d.child)
	if err != nil {
		return ThemeView{}, err
	}
	v := ThemeView{Theme: d.settings.Theme, MusicShare: d.settings.MusicShare, MusicNewPerDay: d.settings.MusicNewPerDay,
		Quota: d.limits.Quota, QuestionsPerSet: a.Game.Rewards.Music.QuestionsPerSet, Topics: []ThemeTopic{}}
	for g := int64(1); g <= 6; g++ {
		v.Grades = append(v.Grades, ThemeGrade{Grade: g})
	}
	topics := map[string]*ThemeTopic{}
	for _, s := range d.cache.skills {
		on := 0
		if enabled[s.ID] {
			on = 1
		}
		if d.cache.isMusic(s.ID) {
			t := topics[s.UnitID]
			if t == nil {
				t = &ThemeTopic{ID: s.UnitID}
				topics[s.UnitID] = t
			}
			t.Total++
			t.Enabled += on
			continue
		}
		if s.Grade < 1 || s.Grade > 6 {
			continue
		}
		g := &v.Grades[s.Grade-1]
		g.Enabled += on
		if d.cache.courses[s.CourseID].SubjectID == "yoji" {
			g.Yoji++
		} else {
			g.Kanji++
		}
	}
	for _, u := range d.cache.units {
		if t := topics[u.ID]; t != nil {
			t.Title = u.Title
			v.Topics = append(v.Topics, *t)
		}
	}
	sort.SliceStable(v.Topics, func(i, j int) bool { return v.Topics[i].ID < v.Topics[j].ID })
	return v, nil
}

// checkQuestions rejects a theme and scope that leave nothing to ask: an empty quest counts as
// done and would open おたのしみ without studying. flags are the changes about to be saved.
func (a *App) checkQuestions(ctx context.Context, d *dayCtx, theme string, flags map[string]bool) error {
	enabled, err := a.enabledNew(ctx, a.St.Q, d.child)
	if err != nil {
		return err
	}
	kanji, music := false, false
	for _, sk := range d.cache.skills {
		on, changed := flags[sk.ID]
		on = on || !changed && enabled[sk.ID]
		if d.cache.isMusic(sk.ID) {
			music = music || on
			continue
		}
		_, learned := d.states.states[sk.ID] // reviews go on outside the scope
		kanji = kanji || on || learned
	}
	if theme != settings.ThemeKanji && !music {
		return coded(400, "no_topics", "音楽の内容を1つ以上選んでください")
	}
	if theme == settings.ThemeKanji && !kanji {
		return coded(400, "no_topics", "問題が1問も出なくなります。漢字か四字熟語を1つ以上選ぶか、出題テーマを変えてください")
	}
	return nil
}

// SetTheme saves the theme and rebuilds today's quest if nothing has been answered yet.
func (a *App) SetTheme(ctx context.Context, childID int64, in ThemeInput) (ThemeView, error) {
	d, err := a.loadDay(ctx, a.St.Q, childID)
	if err != nil {
		return ThemeView{}, err
	}
	s := d.settings
	s.Theme, s.MusicShare, s.MusicNewPerDay = in.Theme, in.MusicShare, in.MusicNewPerDay
	if err := s.Validate(); err != nil {
		return ThemeView{}, coded(400, "bad_settings", err.Error())
	}
	flags := map[string]bool{}
	for _, sk := range d.cache.skills {
		if d.cache.isMusic(sk.ID) {
			if on, ok := in.Topics[sk.UnitID]; ok {
				flags[sk.ID] = on
			}
		} else if on, ok := in.Grades[sk.Grade]; ok {
			flags[sk.ID] = on
		}
	}
	for id, on := range in.Skills {
		flags[id] = on
	}
	if err := a.checkQuestions(ctx, d, s.Theme, flags); err != nil {
		return ThemeView{}, err
	}
	if err := a.SaveSettings(ctx, childID, s); err != nil {
		return ThemeView{}, err
	}
	if err := a.SetScope(ctx, childID, flags); err != nil {
		return ThemeView{}, err
	}
	started, err := a.rebuildUnanswered(ctx, childID)
	if err != nil {
		return ThemeView{}, err
	}
	v, err := a.Theme(ctx, childID)
	v.AppliesTomorrow = started
	return v, err
}

// rebuildUnanswered drops today's plan unless the child has already answered something.
func (a *App) rebuildUnanswered(ctx context.Context, childID int64) (started bool, err error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	day := a.Today(ctx)
	raw, err := a.St.Q.GetPlan(ctx, db.GetPlanParams{ChildID: childID, Day: day})
	if store.IsNotFound(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var p scheduler.Plan
	if err := json.Unmarshal([]byte(raw), &p); err != nil {
		return false, err
	}
	if p.Answered > 0 {
		return true, nil
	}
	return false, a.St.Q.DeletePlan(ctx, db.DeletePlanParams{ChildID: childID, Day: day})
}

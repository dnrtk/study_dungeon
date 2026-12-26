package app

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"

	fsrs "github.com/open-spaced-repetition/go-fsrs/v4"

	"kanjidungeon/server/internal/clock"
	"kanjidungeon/server/internal/game"
	"kanjidungeon/server/internal/scheduler"
	"kanjidungeon/server/internal/settings"
	"kanjidungeon/server/internal/store"
	"kanjidungeon/server/internal/store/db"
)

// ---------------------------------------------------------------- scope (学習範囲)

// enabledNew returns which skills may be introduced as new for this child.
// Explicit rows override the default (skills of the child's grade and below).
func (a *App) enabledNew(ctx context.Context, q *db.Queries, child db.User) (map[string]bool, error) {
	c, err := a.content(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := q.ListEnabled(ctx, child.ID)
	if err != nil {
		return nil, err
	}
	explicit := map[string]bool{}
	for _, r := range rows {
		explicit[r.SkillID] = r.Enabled == 1
	}
	out := map[string]bool{}
	for _, s := range c.skills {
		if v, ok := explicit[s.ID]; ok {
			out[s.ID] = v
		} else {
			out[s.ID] = s.Grade <= child.Grade
		}
	}
	return out, nil
}

// ---------------------------------------------------------------- planning

type dayCtx struct {
	child    db.User
	day      string
	settings settings.Child
	limits   settings.DayLimits
	params   scheduler.Params
	states   *childStates
	cache    *contentCache
}

func (a *App) loadDay(ctx context.Context, q *db.Queries, childID int64) (*dayCtx, error) {
	child, err := a.child(ctx, q, childID)
	if err != nil {
		return nil, err
	}
	s, err := a.Settings(ctx, q, childID)
	if err != nil {
		return nil, err
	}
	day := a.Today(ctx)
	states, err := a.loadStates(ctx, q, childID)
	if err != nil {
		return nil, err
	}
	c, err := a.content(ctx)
	if err != nil {
		return nil, err
	}
	return &dayCtx{child: child, day: day, settings: s, limits: s.For(clock.Weekday(day)), params: a.params(ctx, s), states: states, cache: c}, nil
}

// eligibleWriteItems are the writing questions usable for a skill today.
func (d *dayCtx) eligibleWriteItems(skillID string) []*itemInfo {
	si := d.cache.byID[skillID]
	if si == nil {
		return nil
	}
	var out []*itemInfo
	for _, id := range si.WriteItems {
		it := d.cache.items[id]
		if it == nil || it.Disabled == 1 || (it.Reviewed == 0 && !d.settings.UseUnreviewedItems) {
			continue
		}
		ok := true
		for _, other := range it.Skills {
			if other == skillID {
				continue
			}
			// jukugo only when every character has already been introduced
			if st, has := d.states.states[other]; !has || st.Card.Reps == 0 {
				ok = false
				break
			}
		}
		if ok {
			out = append(out, it)
		}
	}
	return out
}

func (a *App) candidates(ctx context.Context, q *db.Queries, d *dayCtx) ([]scheduler.Candidate, error) {
	enabled, err := a.enabledNew(ctx, q, d.child)
	if err != nil {
		return nil, err
	}
	tests, err := q.ListTests(ctx, d.child.ID)
	if err != nil {
		return nil, err
	}
	var plans []scheduler.TestPlan
	for _, t := range tests {
		var skills []string
		if err := json.Unmarshal([]byte(t.Skills), &skills); err != nil {
			continue
		}
		plans = append(plans, scheduler.TestPlan{TestDay: t.TestDay, CreatedDay: t.CreatedDay, Skills: skills})
	}
	lastSeen := map[string]string{}
	for id, r := range d.states.rows {
		lastSeen[id] = r.LastSeenDay
	}
	testDue := scheduler.TestDueSkills(plans, lastSeen, d.day)
	var out []scheduler.Candidate
	for _, s := range d.cache.skills {
		c := scheduler.Candidate{
			SkillID: s.ID, EnabledNew: enabled[s.ID] && s.LearnItem != "", Sort: int(s.Sort) + int(s.Grade)*10000,
			Parts: s.Data.Parts, LastSeenDay: lastSeen[s.ID], TestDue: testDue[s.ID],
		}
		if st, ok := d.states.states[s.ID]; ok && st.Card.Reps > 0 {
			stc := st
			c.State = &stc
		}
		c.HasWriteItem = len(d.eligibleWriteItems(s.ID)) > 0
		out = append(out, c)
	}
	return out, nil
}

func (a *App) planInput(d *dayCtx, cands []scheduler.Candidate) scheduler.PlanInput {
	return scheduler.PlanInput{
		Day: d.day, Quota: d.limits.Quota, NewPerDay: d.limits.NewPerDay, MaxReviews: d.settings.MaxReviewsPerDay,
		WakeRatio: d.settings.WakeRatio, Params: d.params, Candidates: cands, Rand: a.rnd,
	}
}

func (a *App) loadPlan(ctx context.Context, q *db.Queries, d *dayCtx) (*scheduler.Plan, error) {
	raw, err := q.GetPlan(ctx, db.GetPlanParams{ChildID: d.child.ID, Day: d.day})
	if err == nil {
		var p scheduler.Plan
		if err := json.Unmarshal([]byte(raw), &p); err != nil {
			return nil, fmt.Errorf("plan: %w", err)
		}
		if p.Tries == nil {
			p.Tries = map[string]int{}
		}
		return &p, nil
	}
	if !store.IsNotFound(err) {
		return nil, err
	}
	cands, err := a.candidates(ctx, q, d)
	if err != nil {
		return nil, err
	}
	p := a.buildPlan(d, cands)
	if err := a.savePlan(ctx, q, d, &p); err != nil {
		return nil, err
	}
	u, err := a.usageRow(ctx, q, d.child.ID, d.day)
	if err != nil {
		return nil, err
	}
	u.QuotaTarget = int64(p.Target)
	return &p, saveUsage(ctx, q, u)
}

func (a *App) savePlan(ctx context.Context, q *db.Queries, d *dayCtx, p *scheduler.Plan) error {
	b, err := json.Marshal(p)
	if err != nil {
		return err
	}
	return q.UpsertPlan(ctx, db.UpsertPlanParams{ChildID: d.child.ID, Day: d.day, Data: string(b)})
}

// ---------------------------------------------------------------- serving questions

// CharInfo describes one answer character for the client.
type CharInfo struct {
	SkillID  string   `json:"skillId"`
	Char     string   `json:"char"`
	Code     string   `json:"code"`
	On       []string `json:"on"`
	Kun      []string `json:"kun"`
	Strokes  int      `json:"strokes"`
	CardRank string   `json:"cardRank"`
	Rusty    bool     `json:"rusty"`
	Fled     bool     `json:"fled"`
}

// Question is served to the child app.
type Question struct {
	Token    string     `json:"token"`
	Slot     string     `json:"slot"`
	Source   string     `json:"source"`
	Practice bool       `json:"practice"`
	SkillID  string     `json:"skillId"`
	Item     ItemView   `json:"item"`
	Chars    []CharInfo `json:"chars"`
	Example  string     `json:"example,omitempty"`
}

// ItemView is an item as the client sees it.
type ItemView struct {
	ID       string   `json:"id"`
	Type     string   `json:"type"`
	Prompt   string   `json:"prompt"`
	Answer   []string `json:"answer"`
	Skills   []string `json:"skills"`
	Reviewed bool     `json:"reviewed"`
	// Data is the format-specific payload (四字熟語: reading, meaning, choices, blanks).
	Data json.RawMessage `json:"data,omitempty"`
}

// Progress of the day's quest.
type Progress struct {
	Done     int  `json:"done"`
	Target   int  `json:"target"`
	Achieved bool `json:"achieved"`
	Answered int  `json:"answered"`
}

// BossView for the さいごの いちげき screen.
type BossView struct {
	HP    int  `json:"hp"`
	MaxHP int  `json:"maxHp"`
	Done  bool `json:"done"`
}

// NextResult is the response of POST /kid/study/next.
type NextResult struct {
	Kind     string       `json:"kind"` // question | boss | celebrate | done
	Question *Question    `json:"question,omitempty"`
	Progress Progress     `json:"progress"`
	Boss     *BossView    `json:"boss,omitempty"`
	Set      *SetView     `json:"set,omitempty"`
	Events   []game.Event `json:"events,omitempty"`
	Perfect  bool         `json:"perfect,omitempty"`
}

func newToken() string {
	b := make([]byte, 9)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func progressOf(p *scheduler.Plan) Progress {
	return Progress{Done: min(p.Done, p.Target), Target: p.Target, Achieved: p.Achieved, Answered: p.Answered}
}

func bossOf(p *scheduler.Plan) *BossView {
	if p.Boss == nil {
		return nil
	}
	return &BossView{HP: p.Boss.HP, MaxHP: p.Boss.MaxHP, Done: p.Boss.Done}
}

func (a *App) charInfo(d *dayCtx, skillID string) CharInfo {
	si := d.cache.byID[skillID]
	ci := CharInfo{SkillID: skillID}
	if si == nil {
		return ci
	}
	ci.Char = si.Data.Char
	ci.On, ci.Kun, ci.Strokes = si.Data.Readings.On, si.Data.Readings.Kun, si.Data.Strokes
	if len(si.StrokeData) > 8 {
		ci.Code = si.StrokeData[len("kanjivg:"):]
	}
	if st, ok := d.states.states[skillID]; ok {
		cv := d.params.Card(st, int(d.states.rows[skillID].ThreeStars), d.day)
		ci.CardRank, ci.Rusty, ci.Fled = cv.Rank, cv.Rusty, cv.Fled
	} else {
		ci.CardRank = scheduler.RankSilhouette
	}
	return ci
}

// pickItem chooses the question for a skill (4.1: avoid recently used sentences; reuse the
// sentence that was wrong last time; ニガテ gets a different sentence than usual).
func (a *App) pickItem(ctx context.Context, q *db.Queries, d *dayCtx, skillID, slot, preferItem string) (*itemInfo, error) {
	if slot == scheduler.KindNew {
		si := d.cache.byID[skillID]
		if si != nil && si.LearnItem != "" {
			return d.cache.items[si.LearnItem], nil
		}
	}
	if pi := d.cache.items[preferItem]; pi != nil && isLearnType(pi.Type) {
		return pi, nil // a missed first lesson is repeated as a lesson
	}
	items := d.eligibleWriteItems(skillID)
	if len(items) == 0 {
		return nil, fmt.Errorf("no item for %s", skillID)
	}
	if preferItem != "" {
		for _, it := range items {
			if it.ID == preferItem {
				return it, nil
			}
		}
	}
	row := d.states.rows[skillID]
	if row.LastWrongItemID != "" && slot != scheduler.KindNigate {
		for _, it := range items {
			if it.ID == row.LastWrongItemID {
				return it, nil
			}
		}
	}
	uses, err := q.ListLastItemUse(ctx, d.child.ID)
	if err != nil {
		return nil, err
	}
	last := map[string]int64{}
	for _, u := range uses {
		last[u.ItemID] = u.LastAttempt
	}
	pool := items
	if slot == scheduler.KindNigate && len(items) > 1 {
		pool = nil
		for _, it := range items {
			if it.ID != row.LastItemID {
				pool = append(pool, it)
			}
		}
	}
	// single-box items first for 未熟 skills, then least recently used
	sort.SliceStable(pool, func(i, j int) bool { return last[pool[i].ID] < last[pool[j].ID] })
	best := []*itemInfo{pool[0]}
	for _, it := range pool[1:] {
		if last[it.ID] == last[pool[0].ID] {
			best = append(best, it)
		}
	}
	return best[a.rnd.IntN(len(best))], nil
}

func (a *App) serve(ctx context.Context, q *db.Queries, d *dayCtx, p *scheduler.Plan, st scheduler.Step) (*Question, error) {
	it, err := a.pickItem(ctx, q, d, st.SkillID, st.Slot, st.ItemID)
	if err != nil {
		return nil, err
	}
	practice := false
	if s, ok := d.states.states[st.SkillID]; ok && s.Nigate && st.Slot != scheduler.KindBoss {
		practice = true // ニガテ: なぞる → 写す → 見ないで書く (4.4)
	}
	p.Current = &scheduler.Serving{Token: newToken(), SkillID: st.SkillID, ItemID: it.ID, Kind: st.Slot, Source: st.Source, Practice: practice}
	return a.questionView(d, p.Current, it), nil
}

func (a *App) questionView(d *dayCtx, s *scheduler.Serving, it *itemInfo) *Question {
	qv := &Question{Token: s.Token, Slot: s.Kind, Source: s.Source, Practice: s.Practice, SkillID: s.SkillID,
		Item: ItemView{ID: it.ID, Type: it.Type, Prompt: it.Prompt, Answer: it.Answer, Skills: it.Skills, Reviewed: it.Reviewed == 1, Data: json.RawMessage(it.Data)}}
	for _, sk := range it.Skills {
		qv.Chars = append(qv.Chars, a.charInfo(d, sk))
	}
	if it.Type == "kanji.learn" {
		// show one example sentence while learning
		if items := d.eligibleWriteItems(s.SkillID); len(items) > 0 {
			qv.Example = items[0].Prompt
			for _, x := range items {
				if len(x.Skills) == 1 {
					qv.Example = x.Prompt
					break
				}
			}
		}
	}
	return qv
}

// Next returns the next step of today's quest (POST /kid/study/next).
func (a *App) Next(ctx context.Context, childID int64) (NextResult, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var res NextResult
	err := a.St.Tx(ctx, func(q *db.Queries) error {
		d, err := a.loadDay(ctx, q, childID)
		if err != nil {
			return err
		}
		p, err := a.loadPlan(ctx, q, d)
		if err != nil {
			return err
		}
		// resume the question that is on screen (reload, sleep, network hiccup)
		if p.Current != nil {
			if it := d.cache.items[p.Current.ItemID]; it != nil {
				res.Kind = "question"
				if p.Current.Source == "boss" {
					res.Kind = "boss"
				}
				res.Question = a.questionView(d, p.Current, it)
				res.Progress, res.Boss, res.Set = progressOf(p), bossOf(p), setOf(p)
				return nil
			}
			p.Current = nil
		}
		step, ok, err := a.nextStep(ctx, q, d, p)
		if err != nil {
			return err
		}
		if ok && step.Kind == "celebrate" {
			events, err := a.achieveQuota(ctx, q, d, p)
			if err != nil {
				return err
			}
			res.Kind, res.Events, res.Perfect = "celebrate", events, p.Perfect
			res.Progress, res.Boss = progressOf(p), bossOf(p)
			return a.savePlan(ctx, q, d, p)
		}
		if !ok {
			res.Kind = "done"
			res.Progress = progressOf(p)
			return a.savePlan(ctx, q, d, p)
		}
		qv, err := a.serve(ctx, q, d, p, step)
		if err != nil {
			return err
		}
		res.Kind = step.Kind
		res.Question = qv
		res.Progress, res.Boss, res.Set = progressOf(p), bossOf(p), setOf(p)
		return a.savePlan(ctx, q, d, p)
	})
	return res, err
}

func (a *App) achieveQuota(ctx context.Context, q *db.Queries, d *dayCtx, p *scheduler.Plan) ([]game.Event, error) {
	p.Achieved = true
	gc := game.Ctx{Q: q, ChildID: d.child.ID, Day: d.day, Now: a.Clock.Now(), Rand: a.rnd}
	events := []game.Event{{Type: "quota_achieved", Params: map[string]any{"funMin": d.limits.FunBaseMin}}}
	ev, err := gc.Apply(ctx, a.Game, a.Game.Rewards.Quota, "quota", 0)
	if err != nil {
		return nil, err
	}
	events = append(events, ev...)
	if p.Perfect {
		ev, err := gc.Apply(ctx, a.Game, a.Game.Rewards.Perfect, "perfect", 0)
		if err != nil {
			return nil, err
		}
		events = append(events, game.Event{Type: "perfect"})
		events = append(events, ev...)
	}
	ev, err = gc.OnQuotaAchieved(ctx, a.Game)
	if err != nil {
		return nil, err
	}
	events = append(events, ev...)
	u, err := a.usageRow(ctx, q, d.child.ID, d.day)
	if err != nil {
		return nil, err
	}
	u.QuotaAchievedAt = store.Now(a.Clock.Now())
	u.QuotaDone = int64(p.Done)
	return events, saveUsage(ctx, q, u)
}

// ---------------------------------------------------------------- answers

// BoxResult is the per-character judgement (jukugo have several boxes).
type BoxResult struct {
	SkillID string          `json:"skillId"`
	Correct bool            `json:"correct"`
	Score   int             `json:"score"`
	Stars   int             `json:"stars"`
	Issues  []string        `json:"issues"`
	Strokes json.RawMessage `json:"strokes"`
	Judge   json.RawMessage `json:"judge,omitempty"`
}

// AttemptInput is POST /kid/attempts (the common plugin result + format-specific detail).
type AttemptInput struct {
	Token         string          `json:"token"`
	ItemID        string          `json:"itemId"`
	Correct       bool            `json:"correct"`
	DontKnow      bool            `json:"dontKnow"`
	HintUsed      bool            `json:"hintUsed"`
	Rewrote       bool            `json:"rewrote"`
	Understanding int             `json:"understanding"`
	DurationMs    int64           `json:"durationMs"`
	FirstStrokeMs int64           `json:"firstStrokeMs"`
	JudgeVersion  string          `json:"judgeVersion"`
	BoxSize       float64         `json:"boxSize"`
	Boxes         []BoxResult     `json:"boxes"`
	Detail        json.RawMessage `json:"detail,omitempty"`
}

// Reward summary of one answer.
type Reward struct {
	Coins    int `json:"coins"`
	Exp      int `json:"exp"`
	Mana     int `json:"mana"`
	EggSteps int `json:"eggSteps"`
	FunMin   int `json:"funMin"`
}

// AttemptResult is returned after an answer.
type AttemptResult struct {
	AttemptID int64        `json:"attemptId"`
	Correct   bool         `json:"correct"`
	Reward    Reward       `json:"reward"`
	Events    []game.Event `json:"events"`
	Progress  Progress     `json:"progress"`
	Boss      *BossView    `json:"boss,omitempty"`
	Set       *SetView     `json:"set,omitempty"`
	BossHit   bool         `json:"bossHit"`
	Critical  bool         `json:"critical"`
}

// RecordAttempt stores an answer, updates memory (FSRS on the day's first answer only),
// the plan, usage and rewards (POST /kid/attempts).
func (a *App) RecordAttempt(ctx context.Context, childID int64, in AttemptInput) (AttemptResult, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var res AttemptResult
	err := a.St.Tx(ctx, func(q *db.Queries) error {
		d, err := a.loadDay(ctx, q, childID)
		if err != nil {
			return err
		}
		p, err := a.loadPlan(ctx, q, d)
		if err != nil {
			return err
		}
		if p.Current == nil || p.Current.Token != in.Token {
			return coded(409, "stale_question", "this question is no longer active")
		}
		s := *p.Current
		it := d.cache.items[s.ItemID]
		if it == nil {
			return ErrNotFound
		}
		if len(in.Boxes) != len(it.Skills) {
			return coded(400, "bad_request", fmt.Sprintf("expected %d boxes", len(it.Skills)))
		}
		correct := in.Correct && !in.DontKnow
		for i, b := range in.Boxes {
			if b.SkillID != it.Skills[i] {
				return coded(400, "bad_request", "box skill mismatch")
			}
			if !b.Correct {
				correct = false
			}
		}
		now := a.Clock.Now()
		ts := store.Now(now)
		detail := map[string]any{"boxSize": in.BoxSize, "boxes": in.Boxes, "source": s.Source, "practice": s.Practice}
		if len(in.Detail) > 0 {
			detail["extra"] = in.Detail
		}
		detailJSON, err := json.Marshal(detail)
		if err != nil {
			return err
		}
		minStars := 3
		score := 100
		for _, b := range in.Boxes {
			minStars = min(minStars, b.Stars)
			score = min(score, b.Score)
		}
		if !correct {
			minStars, score = min(minStars, 1), min(score, 0)
		}
		attemptID, err := q.InsertAttempt(ctx, db.InsertAttemptParams{
			ChildID: childID, ItemID: it.ID, SkillID: s.SkillID, ItemType: it.Type, Day: d.day, Mode: s.Kind,
			Correct: b2i(correct), Score: int64(score), Stars: int64(minStars), Understanding: int64(in.Understanding),
			HintUsed: b2i(in.HintUsed), Rewrote: b2i(in.Rewrote), DontKnow: b2i(in.DontKnow), DurationMs: in.DurationMs,
			FirstStrokeMs: in.FirstStrokeMs, JudgeVersion: in.JudgeVersion, Detail: string(detailJSON), CreatedAt: ts,
		})
		if err != nil {
			return err
		}
		res.AttemptID = attemptID
		res.Correct = correct
		gc := game.Ctx{Q: q, ChildID: childID, Day: d.day, Now: now, Rand: a.rnd}
		var events []game.Event

		for pos, b := range in.Boxes {
			issues, _ := json.Marshal(b.Issues)
			boxCorrect := b.Correct && !in.DontKnow
			if err := q.InsertAttemptSkill(ctx, db.InsertAttemptSkillParams{AttemptID: attemptID, SkillID: b.SkillID, Pos: int64(pos), Correct: b2i(boxCorrect), Score: int64(b.Score), Stars: int64(b.Stars), Issues: string(issues)}); err != nil {
				return err
			}
			ev, err := a.updateSkill(ctx, q, gc, d, s, attemptID, pos, b, boxCorrect, in)
			if err != nil {
				return err
			}
			events = append(events, ev...)
		}

		// plan
		bossHit := p.Record(s, correct)
		p.Current = nil
		res.Set = setOf(p)
		set, setDone := p.FinishSet()
		res.BossHit = bossHit
		res.Critical = bossHit && correct && minStars >= 3
		if bossHit && p.Boss != nil && p.Boss.Done {
			ev, err := gc.Apply(ctx, a.Game, a.Game.Rewards.BossWin, "boss_win", attemptID)
			if err != nil {
				return err
			}
			events = append(events, game.Event{Type: "boss_win"})
			events = append(events, ev...)
		}
		if err := a.savePlan(ctx, q, d, p); err != nil {
			return err
		}

		// usage
		u, err := a.usageRow(ctx, q, childID, d.day)
		if err != nil {
			return err
		}
		u.Answers++
		u.QuotaDone = int64(min(p.Done, p.Target))
		r := a.Game.Rewards
		if correct {
			u.CorrectAnswers++
		}
		// earned: this answer (or the set it completes) counts as one correct kanji question
		earned, earnedStars := correct, minStars
		if d.cache.isMusic(s.SkillID) {
			earnedStars = r.Music.Stars(set.Right, set.Size)
			earned = setDone && set.Right >= r.Music.PassCorrect
		}
		if earned {
			u.Stars += int64(earnedStars)
			if p.Achieved && s.Source != "boss" && !set.Quota {
				u.ExtraCorrect++
				res.Reward.FunMin = r.ExtraCorrectFunMin
			}
		}
		if err := saveUsage(ctx, q, u); err != nil {
			return err
		}

		// rewards: never take anything away; practice after a mistake still earns a little
		grant := r.Practice
		if d.cache.isMusic(s.SkillID) && !setDone {
			grant = game.Grant{} // music earns per completed set (the boss has its own reward)
		}
		if earned {
			grant = r.Correct
			if earnedStars >= 3 {
				grant.Coins += r.ThreeStarBonus.Coins
			}
			mana := earnedStars * r.ManaPerStar
			if err := gc.Add(ctx, game.KindMana, mana, "stars", attemptID, ""); err != nil {
				return err
			}
			res.Reward.Mana = mana
		}
		ev, err := gc.Apply(ctx, a.Game, grant, "answer", attemptID)
		if err != nil {
			return err
		}
		events = append(events, ev...)
		res.Reward.Coins, res.Reward.Exp, res.Reward.EggSteps = grant.Coins, grant.Exp, grant.EggSteps
		res.Events = append([]game.Event{}, events...)
		res.Progress, res.Boss = progressOf(p), bossOf(p)
		return nil
	})
	return res, err
}

// updateSkill applies one box result to the skill's memory.
func (a *App) updateSkill(ctx context.Context, q *db.Queries, gc game.Ctx, d *dayCtx, s scheduler.Serving, attemptID int64, pos int, b BoxResult, correct bool, in AttemptInput) ([]game.Event, error) {
	row, ok := d.states.rows[b.SkillID]
	st, hasState := d.states.states[b.SkillID]
	if !ok {
		row = db.ChildSkillState{ChildID: d.child.ID, SkillID: b.SkillID, BestScore: -1}
		st = scheduler.NewState(b.SkillID)
	}
	_ = hasState
	var events []game.Event
	n, err := q.CountReviewLogsOnDay(ctx, db.CountReviewLogsOnDayParams{ChildID: d.child.ID, SkillID: b.SkillID, Day: d.day})
	if err != nil {
		return nil, err
	}
	firstToday := n == 0 && s.Source != "boss"
	if firstToday {
		facts := scheduler.Facts{Correct: correct, DontKnow: in.DontKnow, HintUsed: in.HintUsed || s.Practice, Rewrote: in.Rewrote, Stars: b.Stars, FirstStrokeMs: in.FirstStrokeMs}
		rating := scheduler.RatingFor(facts, d.settings.HardSeconds, d.settings.EasySeconds)
		if s.Kind == scheduler.KindNew && correct {
			rating = fsrs.Good // learned today with the model; not "Easy"
		}
		next, evs, err := d.params.Apply(st, d.day, rating)
		if err != nil {
			return nil, err
		}
		st = next
		if err := q.InsertReviewLog(ctx, db.InsertReviewLogParams{
			ChildID: d.child.ID, SkillID: b.SkillID, AttemptID: attemptID, Pos: int64(pos), Day: d.day, Rating: int64(rating),
			Stability: st.Card.Stability, Difficulty: st.Card.Difficulty, DueDay: st.DueDay, CreatedAt: store.Now(gc.Now),
		}); err != nil {
			return nil, err
		}
		si := d.cache.byID[b.SkillID]
		params := map[string]any{"char": si.Data.Char, "subject": d.cache.courses[si.CourseID].SubjectID}
		goldReward, nigateReward := a.Game.Rewards.CardGold, a.Game.Rewards.NigateOvercome
		if d.cache.isMusic(b.SkillID) {
			goldReward, nigateReward = a.Game.Rewards.Music.CardGold, a.Game.Rewards.Music.NigateOvercome
		}
		for _, e := range evs {
			switch e {
			case scheduler.EventIntroduced:
				events = append(events, game.Event{Type: "new_card", Params: params})
			case scheduler.EventMastered:
				events = append(events, game.Event{Type: "card_gold", Params: params})
				if row.GoldRewarded == 0 {
					row.GoldRewarded = 1
					ev, err := gc.Apply(ctx, a.Game, goldReward, "card_gold", attemptID)
					if err != nil {
						return nil, err
					}
					events = append(events, ev...)
				}
			case scheduler.EventNigateOn:
				events = append(events, game.Event{Type: "card_fled", Params: params})
			case scheduler.EventNigateOff:
				events = append(events, game.Event{Type: "card_caught", Params: params})
				ev, err := gc.Apply(ctx, a.Game, nigateReward, "nigate_overcome", attemptID)
				if err != nil {
					return nil, err
				}
				events = append(events, ev...)
			case scheduler.EventRustRemoved:
				events = append(events, game.Event{Type: "rust_removed", Params: params})
			}
		}
	}
	row.LastSeenDay = d.day
	row.LastItemID = s.ItemID
	if correct {
		if row.LastWrongItemID == s.ItemID {
			row.LastWrongItemID = ""
		}
		if b.Stars >= 3 {
			row.ThreeStars++
		}
		if int64(b.Score) > row.BestScore {
			row.BestScore = int64(b.Score)
			row.BestAttemptID = attemptID
		}
	} else if s.Source != "boss" {
		row.LastWrongItemID = s.ItemID
	}
	params, err := fromState(d.child.ID, st, row, store.Now(gc.Now))
	if err != nil {
		return nil, err
	}
	if err := q.UpsertState(ctx, params); err != nil {
		return nil, err
	}
	d.states.states[b.SkillID] = st
	d.states.rows[b.SkillID] = row
	return events, nil
}

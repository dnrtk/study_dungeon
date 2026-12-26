package app

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	fsrs "github.com/open-spaced-repetition/go-fsrs/v4"

	"kanjidungeon/server/internal/clock"
	"kanjidungeon/server/internal/content"
	"kanjidungeon/server/internal/game"
	"kanjidungeon/server/internal/scheduler"
	"kanjidungeon/server/internal/settings"
	"kanjidungeon/server/internal/store"
	"kanjidungeon/server/internal/store/db"
	"kanjidungeon/server/internal/usage"
)

// ---------------------------------------------------------------- dashboard (2.4)

type DayStat struct {
	Day      string  `json:"day"`
	StudyMin float64 `json:"studyMin"`
	FunMin   float64 `json:"funMin"`
	Answers  int64   `json:"answers"`
	Correct  int64   `json:"correct"`
	Achieved bool    `json:"achieved"`
}

type NigateRow struct {
	SkillID    string         `json:"skillId"`
	Char       string         `json:"char"`
	AgainCount int            `json:"againCount"`
	Mistakes   map[string]int `json:"mistakes"`
}

type Dashboard struct {
	Child          ChildSummary    `json:"child"`
	Day            string          `json:"day"`
	Status         usage.Status    `json:"status"`
	Usage          db.DailyUsage   `json:"usage"`
	Accuracy       float64         `json:"accuracy"`
	Streak         game.StreakInfo `json:"streak"`
	Tickets        int64           `json:"tickets"`
	Coins          int64           `json:"coins"`
	History        []DayStat       `json:"history"`
	Counts         map[string]int  `json:"counts"`
	Nigate         []NigateRow     `json:"nigate"`
	DueToday       int             `json:"dueToday"`
	ScopeDefault   bool            `json:"scopeDefault"`
	Theme          string          `json:"theme"`
	NoQuestions    bool            `json:"noQuestions"` // the settings leave nothing to ask
	Unreviewed     int             `json:"unreviewed"`
	LimitOffStudyD bool            `json:"limitOffStudyDefault"`
	LimitOffFunD   bool            `json:"limitOffFunDefault"`
}

// mistakeCategory maps judge issue codes to 筆順 / 画数・形 / バランス (2.4).
func mistakeCategory(code string) string {
	switch code {
	case "order", "direction":
		return "order"
	case "count", "shape", "length-relation":
		return "shape"
	default:
		return "balance"
	}
}

func (a *App) mistakes(ctx context.Context, childID int64, skillID string) (map[string]int, error) {
	rows, err := a.St.Q.CountIssueCodes(ctx, db.CountIssueCodesParams{ChildID: childID, SkillID: skillID})
	if err != nil {
		return nil, err
	}
	out := map[string]int{}
	for _, r := range rows {
		var codes []string
		if json.Unmarshal([]byte(r), &codes) != nil {
			continue
		}
		seen := map[string]bool{}
		for _, c := range codes {
			cat := mistakeCategory(c)
			if !seen[cat] {
				out[cat]++
				seen[cat] = true
			}
		}
	}
	return out, nil
}

// Dashboard for one child.
func (a *App) Dashboard(ctx context.Context, childID int64) (Dashboard, error) {
	q := a.St.Q
	d, err := a.loadDay(ctx, q, childID)
	if err != nil {
		return Dashboard{}, err
	}
	db_ := Dashboard{Nigate: []NigateRow{}, History: []DayStat{}}
	db_.Child = ChildSummary{ID: d.child.ID, Name: d.child.Name, Avatar: d.child.Avatar, Grade: d.child.Grade, HasPin: d.child.PinHash != ""}
	db_.Day = d.day
	u, err := a.usageRow(ctx, q, childID, d.day)
	if err != nil {
		return db_, err
	}
	db_.Status = a.status(ctx, d.settings, &u, a.Clock.Now())
	db_.Usage = u
	if u.Answers > 0 {
		db_.Accuracy = float64(u.CorrectAnswers) / float64(u.Answers)
	}
	gc := game.Ctx{Q: q, ChildID: childID, Day: d.day, Now: a.Clock.Now(), Rand: a.rnd}
	if db_.Streak, err = gc.Streak(ctx); err != nil {
		return db_, err
	}
	w, err := q.GetWallet(ctx, childID)
	if err != nil && !store.IsNotFound(err) {
		return db_, err
	}
	db_.Tickets, db_.Coins = w.Tickets, w.Coins
	from := clock.AddDays(d.day, -13)
	rows, err := q.ListUsageRange(ctx, db.ListUsageRangeParams{ChildID: childID, Day: from, Day_2: d.day})
	if err != nil {
		return db_, err
	}
	byDay := map[string]db.DailyUsage{}
	for _, r := range rows {
		byDay[r.Day] = r
	}
	for i := 0; i < 14; i++ {
		day := clock.AddDays(from, i)
		r := byDay[day]
		db_.History = append(db_.History, DayStat{Day: day, StudyMin: float64(r.StudySec) / 60, FunMin: float64(r.FunSec) / 60, Answers: r.Answers, Correct: r.CorrectAnswers, Achieved: r.QuotaAchievedAt != ""})
	}
	db_.Counts = map[string]int{}
	for id, st := range d.states.states {
		db_.Counts[st.Status()]++
		if st.DueDay != "" && st.DueDay <= d.day {
			db_.DueToday++
		}
		if st.Nigate {
			m, err := a.mistakes(ctx, childID, id)
			if err != nil {
				return db_, err
			}
			db_.Nigate = append(db_.Nigate, NigateRow{SkillID: id, Char: d.cache.byID[id].Data.Char, AgainCount: st.AgainCount, Mistakes: m})
		}
	}
	sort.Slice(db_.Nigate, func(i, j int) bool { return db_.Nigate[i].AgainCount > db_.Nigate[j].AgainCount })
	n, err := q.CountEnabledRows(ctx, childID)
	if err != nil {
		return db_, err
	}
	db_.ScopeDefault = n == 0 && d.settings.Theme != settings.ThemeMusic
	db_.Theme = d.settings.Theme
	if err := a.checkQuestions(ctx, d, d.settings.Theme, nil); err != nil {
		var ce *CodedError
		if !errors.As(err, &ce) {
			return db_, err
		}
		db_.NoQuestions = true
	}
	for _, it := range d.cache.items {
		if isQuestionType(it.Type) && it.Reviewed == 0 && it.Disabled == 0 {
			db_.Unreviewed++
		}
	}
	db_.LimitOffStudyD, db_.LimitOffFunD = d.settings.LimitOffStudyDefault, d.settings.LimitOffFunDefault
	return db_, nil
}

// ---------------------------------------------------------------- time controls

// SetLimitOff toggles 今日だけ時間制限OFF for today (2.3).
func (a *App) SetLimitOff(ctx context.Context, childID int64, study, fun bool) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.St.Tx(ctx, func(q *db.Queries) error {
		if _, err := a.child(ctx, q, childID); err != nil {
			return err
		}
		u, err := a.usageRow(ctx, q, childID, a.Today(ctx))
		if err != nil {
			return err
		}
		u.LimitOffStudy, u.LimitOffFun = b2i(study), b2i(fun)
		return saveUsage(ctx, q, u)
	})
}

// AdjustTime adds (or removes) minutes for today only.
func (a *App) AdjustTime(ctx context.Context, childID int64, studyMin, funMin int) error {
	if studyMin < -240 || studyMin > 240 || funMin < -240 || funMin > 240 {
		return coded(400, "bad_request", "adjustment out of range")
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.St.Tx(ctx, func(q *db.Queries) error {
		if _, err := a.child(ctx, q, childID); err != nil {
			return err
		}
		u, err := a.usageRow(ctx, q, childID, a.Today(ctx))
		if err != nil {
			return err
		}
		u.AdjustStudyMin += int64(studyMin)
		u.AdjustFunMin += int64(funMin)
		return saveUsage(ctx, q, u)
	})
}

// GiveTicket gives an おやすみチケット by hand.
func (a *App) GiveTicket(ctx context.Context, childID int64) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.St.Tx(ctx, func(q *db.Queries) error {
		if _, err := a.child(ctx, q, childID); err != nil {
			return err
		}
		gc := game.Ctx{Q: q, ChildID: childID, Day: a.Today(ctx), Now: a.Clock.Now(), Rand: a.rnd}
		return gc.Add(ctx, game.KindTicket, 1, "parent_ticket", 0, "")
	})
}

// ---------------------------------------------------------------- memory map & details

type MapTile struct {
	SkillID    string  `json:"skillId"`
	Char       string  `json:"char"`
	UnitID     string  `json:"unitId"`
	CourseID   string  `json:"courseId"`
	Grade      int64   `json:"grade"`
	Status     string  `json:"status"`
	Category   string  `json:"category"` // new | learning | nigate | mastered | fading
	R          float64 `json:"r"`
	Stability  float64 `json:"stability"`
	DueDay     string  `json:"dueDay"`
	AgainCount int     `json:"againCount"`
	Enabled    bool    `json:"enabled"`
}

// SkillMap returns the 記憶マップ tiles.
func (a *App) SkillMap(ctx context.Context, childID int64) (map[string]any, error) {
	q := a.St.Q
	d, err := a.loadDay(ctx, q, childID)
	if err != nil {
		return nil, err
	}
	enabled, err := a.enabledNew(ctx, q, d.child)
	if err != nil {
		return nil, err
	}
	tiles := []MapTile{}
	for _, s := range d.cache.skills {
		t := MapTile{SkillID: s.ID, Char: s.Data.Char, UnitID: s.UnitID, CourseID: s.CourseID, Grade: s.Grade, Status: scheduler.StatusNew, Category: "new", Enabled: enabled[s.ID]}
		if st, ok := d.states.states[s.ID]; ok && st.Card.Reps > 0 {
			t.Status = st.Status()
			t.R = d.params.Retrievability(st, d.day)
			t.Stability = st.Card.Stability
			t.DueDay = st.DueDay
			t.AgainCount = st.AgainCount
			switch {
			case st.Nigate:
				t.Category = "nigate"
			case t.R < scheduler.RustRetrievability:
				t.Category = "fading"
			case t.Status == scheduler.StatusMastered:
				t.Category = "mastered"
			default:
				t.Category = "learning"
			}
		}
		tiles = append(tiles, t)
	}
	courses := []db.Course{}
	for _, c := range d.cache.courses {
		courses = append(courses, c)
	}
	sort.Slice(courses, func(i, j int) bool { return courses[i].Grade < courses[j].Grade })
	return map[string]any{"tiles": tiles, "units": d.cache.units, "courses": courses, "day": d.day}, nil
}

// SkillDetail is the 漢字の詳細 page.
func (a *App) SkillDetail(ctx context.Context, childID int64, skillID string) (map[string]any, error) {
	q := a.St.Q
	d, err := a.loadDay(ctx, q, childID)
	if err != nil {
		return nil, err
	}
	si := d.cache.byID[skillID]
	if si == nil {
		return nil, ErrNotFound
	}
	rows, err := q.ListAttemptSkillRowsForSkill(ctx, db.ListAttemptSkillRowsForSkillParams{ChildID: childID, SkillID: skillID})
	if err != nil {
		return nil, err
	}
	logs, err := q.ListReviewLogs(ctx, db.ListReviewLogsParams{ChildID: childID, SkillID: skillID})
	if err != nil {
		return nil, err
	}
	m, err := a.mistakes(ctx, childID, skillID)
	if err != nil {
		return nil, err
	}
	out := map[string]any{"char": a.charInfo(d, skillID), "attempts": rows, "reviewLogs": logs, "mistakes": m}
	if st, ok := d.states.states[skillID]; ok {
		out["state"] = map[string]any{
			"status": st.Status(), "dueDay": st.DueDay, "stability": st.Card.Stability, "difficulty": st.Card.Difficulty,
			"againCount": st.AgainCount, "lapses": st.Card.Lapses, "reps": st.Card.Reps, "nigate": st.Nigate,
			"r": d.params.Retrievability(st, d.day), "firstDay": st.FirstDay, "lastReviewDay": st.LastReviewDay,
		}
	}
	return out, nil
}

// AttemptDetail returns one answer with its strokes (for replay / the judge lab).
func (a *App) AttemptDetail(ctx context.Context, attemptID int64) (map[string]any, error) {
	at, err := a.St.Q.GetAttempt(ctx, attemptID)
	if store.IsNotFound(err) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	boxes, err := a.St.Q.ListAttemptSkills(ctx, attemptID)
	if err != nil {
		return nil, err
	}
	c, err := a.content(ctx)
	if err != nil {
		return nil, err
	}
	out := map[string]any{"attempt": at, "boxes": boxes, "detail": json.RawMessage(at.Detail)}
	if it := c.items[at.ItemID]; it != nil {
		out["item"] = ItemView{ID: it.ID, Type: it.Type, Prompt: it.Prompt, Answer: it.Answer, Skills: it.Skills, Reviewed: it.Reviewed == 1}
	}
	chars := []map[string]string{}
	for _, b := range boxes {
		if si := c.byID[b.SkillID]; si != nil && len(si.StrokeData) > 8 {
			chars = append(chars, map[string]string{"skillId": b.SkillID, "char": si.Data.Char, "code": si.StrokeData[8:]})
		}
	}
	out["chars"] = chars
	return out, nil
}

// ---------------------------------------------------------------- override & replay (2.4, 3.3)

// Override sets the parent's judgement and recomputes the schedule of the affected skills.
// pos < 0 applies to every box of the answer.
func (a *App) Override(ctx context.Context, attemptID int64, correct bool, pos int) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.St.Tx(ctx, func(q *db.Queries) error {
		at, err := q.GetAttempt(ctx, attemptID)
		if store.IsNotFound(err) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		boxes, err := q.ListAttemptSkills(ctx, attemptID)
		if err != nil {
			return err
		}
		v := b2i(correct)
		allCorrect := true
		for _, b := range boxes {
			eff := b.Correct
			if pos < 0 || int(b.Pos) == pos {
				if err := q.SetAttemptSkillOverride(ctx, db.SetAttemptSkillOverrideParams{Override: v, AttemptID: attemptID, Pos: b.Pos}); err != nil {
					return err
				}
				eff = v
			} else if b.Override >= 0 {
				eff = b.Override
			}
			if eff == 0 {
				allCorrect = false
			}
		}
		if err := q.SetAttemptOverride(ctx, db.SetAttemptOverrideParams{Override: b2i(allCorrect), OverrideAt: store.Now(a.Clock.Now()), ID: attemptID}); err != nil {
			return err
		}
		for _, b := range boxes {
			if err := a.replay(ctx, q, at.ChildID, b.SkillID); err != nil {
				return err
			}
		}
		return nil
	})
}

// replay rebuilds a skill's memory from its answer history (used after overrides / re-judging).
func (a *App) replay(ctx context.Context, q *db.Queries, childID int64, skillID string) error {
	s, err := a.Settings(ctx, q, childID)
	if err != nil {
		return err
	}
	p := a.params(ctx, s)
	rows, err := q.ListAttemptSkillRowsForSkill(ctx, db.ListAttemptSkillRowsForSkillParams{ChildID: childID, SkillID: skillID})
	if err != nil {
		return err
	}
	old, err := q.GetState(ctx, db.GetStateParams{ChildID: childID, SkillID: skillID})
	if err != nil && !store.IsNotFound(err) {
		return err
	}
	if err := q.DeleteReviewLogs(ctx, db.DeleteReviewLogsParams{ChildID: childID, SkillID: skillID}); err != nil {
		return err
	}
	if len(rows) == 0 {
		return q.DeleteState(ctx, db.DeleteStateParams{ChildID: childID, SkillID: skillID})
	}
	st := scheduler.NewState(skillID)
	row := db.ChildSkillState{ChildID: childID, SkillID: skillID, BestScore: -1, GoldRewarded: old.GoldRewarded}
	rated := map[string]bool{}
	for _, r := range rows {
		correct := r.Correct == 1
		if r.Override >= 0 {
			correct = r.Override == 1
		}
		if !rated[r.Day] && r.Mode != scheduler.KindBoss {
			rated[r.Day] = true
			facts := scheduler.Facts{Correct: correct, DontKnow: r.DontKnow == 1, HintUsed: r.HintUsed == 1 || r.Mode == scheduler.KindNigate, Rewrote: r.Rewrote == 1, Stars: int(r.Stars), FirstStrokeMs: r.FirstStrokeMs}
			rating := scheduler.RatingFor(facts, s.HardSeconds, s.EasySeconds)
			if r.Mode == scheduler.KindNew && correct {
				rating = fsrs.Good
			}
			next, _, err := p.Apply(st, r.Day, rating)
			if err != nil {
				return err
			}
			st = next
			if err := q.InsertReviewLog(ctx, db.InsertReviewLogParams{ChildID: childID, SkillID: skillID, AttemptID: r.AttemptID, Pos: r.Pos, Day: r.Day, Rating: int64(rating), Stability: st.Card.Stability, Difficulty: st.Card.Difficulty, DueDay: st.DueDay, CreatedAt: r.CreatedAt}); err != nil {
				return err
			}
		}
		row.LastSeenDay = r.Day
		if correct {
			if r.Stars >= 3 {
				row.ThreeStars++
			}
			if r.Score > row.BestScore {
				row.BestScore, row.BestAttemptID = r.Score, r.AttemptID
			}
		}
	}
	row.LastItemID, row.LastWrongItemID = old.LastItemID, old.LastWrongItemID
	params, err := fromState(childID, st, row, store.Now(a.Clock.Now()))
	if err != nil {
		return err
	}
	return q.UpsertState(ctx, params)
}

// ProcessRecalcQueue replays skills queued by tools/rejudge --apply.
func (a *App) ProcessRecalcQueue(ctx context.Context) (int, error) {
	rows, err := a.St.Q.ListRecalc(ctx)
	if err != nil || len(rows) == 0 {
		return 0, err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	n := 0
	for _, r := range rows {
		err := a.St.Tx(ctx, func(q *db.Queries) error {
			if err := a.replay(ctx, q, r.ChildID, r.SkillID); err != nil {
				return err
			}
			return q.DeleteRecalc(ctx, db.DeleteRecalcParams{ChildID: r.ChildID, SkillID: r.SkillID})
		})
		if err != nil {
			return n, err
		}
		n++
	}
	return n, nil
}

// ---------------------------------------------------------------- tests (テスト対策)

type TestInput struct {
	Name    string   `json:"name"`
	TestDay string   `json:"testDay"`
	Skills  []string `json:"skills"`
	Units   []string `json:"units"`
}

func (a *App) ListTests(ctx context.Context, childID int64) ([]db.Test, error) {
	return a.St.Q.ListTests(ctx, childID)
}

func (a *App) CreateTest(ctx context.Context, childID int64, in TestInput) (db.Test, error) {
	if _, err := clock.ParseDay(in.TestDay); err != nil {
		return db.Test{}, coded(400, "bad_day", "testDay must be YYYY-MM-DD")
	}
	c, err := a.content(ctx)
	if err != nil {
		return db.Test{}, err
	}
	set := map[string]bool{}
	for _, s := range in.Skills {
		if c.byID[s] != nil {
			set[s] = true
		}
	}
	units := map[string]bool{}
	for _, u := range in.Units {
		units[u] = true
	}
	for _, s := range c.skills {
		if units[s.UnitID] {
			set[s.ID] = true
		}
	}
	if len(set) == 0 {
		return db.Test{}, coded(400, "no_skills", "choose at least one character")
	}
	var skills []string
	for s := range set {
		skills = append(skills, s)
	}
	sort.Strings(skills)
	b, _ := json.Marshal(skills)
	name := strings.TrimSpace(in.Name)
	if name == "" {
		name = "テスト"
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	t, err := a.St.Q.InsertTest(ctx, db.InsertTestParams{ChildID: childID, Name: name, TestDay: in.TestDay, CreatedDay: a.Today(ctx), Skills: string(b), CreatedAt: store.Now(a.Clock.Now())})
	if err != nil {
		return t, err
	}
	// rebuild today's plan so the change shows up immediately (only if nothing answered yet)
	return t, a.resetUntouchedPlan(ctx, childID)
}

func (a *App) DeleteTest(ctx context.Context, childID, id int64) error {
	return a.St.Q.DeleteTest(ctx, db.DeleteTestParams{ID: id, ChildID: childID})
}

func (a *App) resetUntouchedPlan(ctx context.Context, childID int64) error {
	day := a.Today(ctx)
	raw, err := a.St.Q.GetPlan(ctx, db.GetPlanParams{ChildID: childID, Day: day})
	if store.IsNotFound(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var p scheduler.Plan
	if json.Unmarshal([]byte(raw), &p) == nil && p.Answered == 0 && p.Current == nil {
		return a.St.Q.DeletePlan(ctx, db.DeletePlanParams{ChildID: childID, Day: day})
	}
	return nil
}

// ---------------------------------------------------------------- scope (学習範囲)

// Scope lists courses/units/skills with the "may be introduced" flag.
func (a *App) Scope(ctx context.Context, childID int64) (map[string]any, error) {
	child, err := a.child(ctx, a.St.Q, childID)
	if err != nil {
		return nil, err
	}
	c, err := a.content(ctx)
	if err != nil {
		return nil, err
	}
	enabled, err := a.enabledNew(ctx, a.St.Q, child)
	if err != nil {
		return nil, err
	}
	type sk struct {
		ID      string `json:"id"`
		Char    string `json:"char"`
		UnitID  string `json:"unitId"`
		Enabled bool   `json:"enabled"`
	}
	skills := []sk{}
	for _, s := range c.skills {
		skills = append(skills, sk{ID: s.ID, Char: s.Data.Char, UnitID: s.UnitID, Enabled: enabled[s.ID]})
	}
	courses := []db.Course{}
	for _, co := range c.courses {
		courses = append(courses, co)
	}
	sort.Slice(courses, func(i, j int) bool { return courses[i].Grade < courses[j].Grade })
	return map[string]any{"courses": courses, "units": c.units, "skills": skills}, nil
}

// SetScope saves explicit flags.
func (a *App) SetScope(ctx context.Context, childID int64, flags map[string]bool) error {
	d, err := a.loadDay(ctx, a.St.Q, childID)
	if err != nil {
		return err
	}
	if err := a.checkQuestions(ctx, d, d.settings.Theme, flags); err != nil {
		return err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	err = a.St.Tx(ctx, func(q *db.Queries) error {
		for id, on := range flags {
			if d.cache.byID[id] == nil {
				continue
			}
			if err := q.SetEnabled(ctx, db.SetEnabledParams{ChildID: childID, SkillID: id, Enabled: b2i(on)}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	return a.resetUntouchedPlan(ctx, childID)
}

// UpdateUnitTitle lets parents name units after their textbook.
func (a *App) UpdateUnitTitle(ctx context.Context, unitID, title string) error {
	if strings.TrimSpace(title) == "" {
		return coded(400, "bad_request", "title required")
	}
	if err := a.St.Q.UpdateUnitTitle(ctx, db.UpdateUnitTitleParams{Title: title, ID: unitID}); err != nil {
		return err
	}
	a.InvalidateContent()
	return nil
}

// ---------------------------------------------------------------- items (例文の確認)

type ItemRow struct {
	ItemView
	Disabled bool   `json:"disabled"`
	Edited   bool   `json:"edited"`
	PackID   string `json:"packId"`
}

func (a *App) Items(ctx context.Context) ([]ItemRow, error) {
	c, err := a.content(ctx)
	if err != nil {
		return nil, err
	}
	out := []ItemRow{}
	for _, it := range c.items {
		out = append(out, ItemRow{ItemView: ItemView{ID: it.ID, Type: it.Type, Prompt: it.Prompt, Answer: it.Answer, Skills: it.Skills, Reviewed: it.Reviewed == 1}, Disabled: it.Disabled == 1, Edited: it.Edited == 1, PackID: it.PackID})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

type ItemUpdate struct {
	ID       string   `json:"id"`
	Prompt   string   `json:"prompt"`
	Answer   []string `json:"answer"`
	Reviewed bool     `json:"reviewed"`
	Disabled bool     `json:"disabled"`
}

var segRe = regexp.MustCompile(`\{\{([^}]*)\}\}`)

func (a *App) UpdateItem(ctx context.Context, in ItemUpdate) error {
	c, err := a.content(ctx)
	if err != nil {
		return err
	}
	it := c.items[in.ID]
	if it == nil {
		return ErrNotFound
	}
	if it.Type == "kanji.write" {
		segs := segRe.FindAllStringSubmatch(in.Prompt, -1)
		if len(segs) != len(in.Answer) {
			return coded(400, "bad_prompt", "{{ }} の数と答えの数が合いません")
		}
		var chars []string
		for _, s := range in.Answer {
			for _, r := range s {
				chars = append(chars, "kanji:"+string(r))
			}
		}
		if strings.Join(chars, ",") != strings.Join(it.Skills, ",") {
			return coded(400, "bad_answer", "答えの字は変えられません（新しい問題はパックで追加してください）")
		}
	}
	ans, _ := json.Marshal(in.Answer)
	if err := a.St.Q.UpdateItemByParent(ctx, db.UpdateItemByParentParams{Prompt: in.Prompt, Answer: string(ans), Reviewed: b2i(in.Reviewed), Disabled: b2i(in.Disabled), UpdatedAt: store.Now(a.Clock.Now()), ID: in.ID}); err != nil {
		return err
	}
	a.InvalidateContent()
	return nil
}

// ---------------------------------------------------------------- packs

func (a *App) Packs(ctx context.Context) ([]db.Pack, error) { return a.St.Q.ListPacks(ctx) }

// ImportPacks re-reads content/packs from disk.
func (a *App) ImportPacks(ctx context.Context, force bool) ([]string, error) {
	ids, err := content.ImportDir(ctx, a.St, filepath.Join(a.ContentDir, "packs"), force, a.Clock.Now())
	a.InvalidateContent()
	if err != nil {
		return ids, coded(400, "import_failed", err.Error())
	}
	return ids, nil
}

// ImportPackYAML imports an uploaded pack.
func (a *App) ImportPackYAML(ctx context.Context, raw []byte) (string, error) {
	p, err := content.ParsePack(raw)
	if err != nil {
		return "", coded(400, "bad_pack", err.Error())
	}
	if err := content.Import(ctx, a.St, p, "upload", a.Clock.Now()); err != nil {
		return "", err
	}
	a.InvalidateContent()
	return p.Pack, nil
}

// ---------------------------------------------------------------- settings

// ChildSettings for the parent screen.
func (a *App) ChildSettings(ctx context.Context, childID int64) (settings.Child, error) {
	if _, err := a.child(ctx, a.St.Q, childID); err != nil {
		return settings.Child{}, err
	}
	return a.Settings(ctx, a.St.Q, childID)
}

// ---------------------------------------------------------------- export (2.4 SHOULD)

// ExportDB writes a consistent copy of the database to w.
func (a *App) ExportDB(ctx context.Context, w io.Writer) error {
	tmp := filepath.Join(a.DataDir, "tmp", fmt.Sprintf("export-%d.sqlite", a.Clock.Now().UnixNano()))
	if err := a.St.Snapshot(ctx, tmp); err != nil {
		return err
	}
	defer os.Remove(tmp)
	f, err := os.Open(tmp)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = io.Copy(w, f)
	return err
}

// ExportCSV writes the answer history as CSV.
func (a *App) ExportCSV(ctx context.Context, w io.Writer) error {
	rows, err := a.St.Q.ListAllAttempts(ctx)
	if err != nil {
		return err
	}
	children, err := a.St.Q.ListChildren(ctx)
	if err != nil {
		return err
	}
	names := map[int64]string{}
	for _, c := range children {
		names[c.ID] = c.Name
	}
	cw := csv.NewWriter(w)
	if _, err := w.Write([]byte("\xEF\xBB\xBF")); err != nil { // BOM for Excel
		return err
	}
	_ = cw.Write([]string{"id", "child", "day", "created_at", "item_id", "skill_id", "type", "mode", "correct", "override", "score", "stars", "hint_used", "rewrote", "dont_know", "duration_ms", "first_stroke_ms", "judge_version"})
	for _, r := range rows {
		_ = cw.Write([]string{
			strconv.FormatInt(r.ID, 10), names[r.ChildID], r.Day, r.CreatedAt, r.ItemID, r.SkillID, r.ItemType, r.Mode,
			strconv.FormatInt(r.Correct, 10), strconv.FormatInt(r.Override, 10), strconv.FormatInt(r.Score, 10),
			strconv.FormatInt(r.Stars, 10), strconv.FormatInt(r.HintUsed, 10), strconv.FormatInt(r.Rewrote, 10),
			strconv.FormatInt(r.DontKnow, 10), strconv.FormatInt(r.DurationMs, 10), strconv.FormatInt(r.FirstStrokeMs, 10), r.JudgeVersion,
		})
	}
	cw.Flush()
	return cw.Error()
}

// BackupNow runs the daily backup if due (called by the scheduler loop).
func (a *App) BackupNow(ctx context.Context, keep int) (bool, error) {
	return a.St.Backup(ctx, filepath.Join(a.DataDir, "backups"), a.Today(ctx), keep)
}

// Package app is the service layer: it combines the scheduler, usage limits, rewards and game
// state on top of the store. HTTP handlers in package api stay thin.
package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"strconv"
	"sync"

	"kanjidungeon/server/internal/clock"
	"kanjidungeon/server/internal/content"
	"kanjidungeon/server/internal/game"
	"kanjidungeon/server/internal/scheduler"
	"kanjidungeon/server/internal/settings"
	"kanjidungeon/server/internal/store"
	"kanjidungeon/server/internal/store/db"
)

// App wires everything together.
type App struct {
	St         *store.Store
	Clock      clock.Clock
	Game       *game.Data
	ContentDir string
	DataDir    string

	mu      sync.Mutex // serializes child state changes (a household has little concurrency)
	rnd     *rand.Rand
	cacheMu sync.Mutex
	cache   *contentCache
}

// New creates the app.
func New(st *store.Store, c clock.Clock, g *game.Data, contentDir, dataDir string, seed uint64) *App {
	return &App{St: st, Clock: c, Game: g, ContentDir: contentDir, DataDir: dataDir, rnd: rand.New(rand.NewPCG(seed, seed^0x9e3779b97f4a7c15))}
}

// Errors with a reason code for the client.
type CodedError struct {
	Status int
	Code   string
	Msg    string
}

func (e *CodedError) Error() string { return e.Code + ": " + e.Msg }

func coded(status int, code, msg string) error {
	return &CodedError{Status: status, Code: code, Msg: msg}
}

// ErrNotFound etc.
var (
	ErrNotFound = coded(404, "not_found", "not found")
)

// ---------------------------------------------------------------- global settings

const metaDayStart = "day_start_hour"

// Days returns the logical-day helper using the configured switch hour.
func (a *App) Days(ctx context.Context) clock.Days {
	v, err := a.St.Q.GetMeta(ctx, metaDayStart)
	if err != nil {
		return clock.Days{StartHour: 4}
	}
	h, err := strconv.Atoi(v)
	if err != nil || h < 0 || h > 12 {
		return clock.Days{StartHour: 4}
	}
	return clock.Days{StartHour: h}
}

// SetDayStartHour changes the day switch hour (0..12).
func (a *App) SetDayStartHour(ctx context.Context, h int) error {
	if h < 0 || h > 12 {
		return coded(400, "bad_request", "day start hour must be 0..12")
	}
	return a.St.Q.SetMeta(ctx, db.SetMetaParams{Key: metaDayStart, Value: strconv.Itoa(h)})
}

// Today is the current logical day.
func (a *App) Today(ctx context.Context) string { return a.Days(ctx).Day(a.Clock.Now()) }

// ---------------------------------------------------------------- child settings

// Settings loads a child's settings (defaults when missing).
func (a *App) Settings(ctx context.Context, q *db.Queries, childID int64) (settings.Child, error) {
	row, err := q.GetChildSettings(ctx, childID)
	if store.IsNotFound(err) {
		return settings.Defaults(), nil
	}
	if err != nil {
		return settings.Child{}, err
	}
	s, err := settings.Parse(row.Data)
	if err != nil {
		return settings.Defaults(), nil
	}
	return s, nil
}

// SaveSettings validates and stores settings.
func (a *App) SaveSettings(ctx context.Context, childID int64, s settings.Child) error {
	if err := s.Validate(); err != nil {
		return coded(400, "bad_settings", err.Error())
	}
	return a.St.Q.UpsertChildSettings(ctx, db.UpsertChildSettingsParams{ChildID: childID, SchemaVersion: settings.SchemaVersion, Data: s.Encode(), UpdatedAt: store.Now(a.Clock.Now())})
}

func (a *App) params(ctx context.Context, s settings.Child) scheduler.Params {
	return scheduler.Params{
		TargetRetention: s.TargetRetention, MaxInterval: s.MaxIntervalDays, NigateThreshold: s.NigateThreshold,
		NigateMaxInterval: s.NigateMaxInterval, NigateRecoverDays: s.NigateRecoverDays, Days: a.Days(ctx),
	}
}

// ---------------------------------------------------------------- content cache

type itemInfo struct {
	db.Item
	Answer []string
	Skills []string
}

type skillInfo struct {
	db.Skill
	Data       content.SkillData
	CourseID   string
	Grade      int64
	WriteItems []string
	LearnItem  string
}

type contentCache struct {
	skills  []*skillInfo
	byID    map[string]*skillInfo
	items   map[string]*itemInfo
	courses map[string]db.Course
	units   []db.Unit
}

// isQuestionType: item types that are asked in reviews (書き取り and the 四字熟語 modes).
func isQuestionType(t string) bool {
	switch t {
	case "kanji.write", "yoji.write", "yoji.fill", "yoji.meaning",
		"music.key", "music.name", "music.staff":
		return true
	}
	return false
}

// isLearnType: item types of the first lesson of a skill.
func isLearnType(t string) bool {
	return t == "kanji.learn" || t == "yoji.learn" || t == "music.learn"
}

// subjectMusic: skills of this subject are asked in sets (see scheduler.SetState).
const subjectMusic = "music"

func (c *contentCache) isMusic(skillID string) bool {
	si := c.byID[skillID]
	return si != nil && c.courses[si.CourseID].SubjectID == subjectMusic
}

// InvalidateContent drops the cache after imports or edits.
func (a *App) InvalidateContent() {
	a.cacheMu.Lock()
	a.cache = nil
	a.cacheMu.Unlock()
}

func (a *App) content(ctx context.Context) (*contentCache, error) {
	a.cacheMu.Lock()
	defer a.cacheMu.Unlock()
	if a.cache != nil {
		return a.cache, nil
	}
	q := a.St.Q
	skills, err := q.ListSkills(ctx)
	if err != nil {
		return nil, err
	}
	items, err := q.ListItems(ctx)
	if err != nil {
		return nil, err
	}
	links, err := q.ListItemSkills(ctx)
	if err != nil {
		return nil, err
	}
	courses, err := q.ListCourses(ctx)
	if err != nil {
		return nil, err
	}
	units, err := q.ListUnits(ctx)
	if err != nil {
		return nil, err
	}
	c := &contentCache{byID: map[string]*skillInfo{}, items: map[string]*itemInfo{}, courses: map[string]db.Course{}, units: units}
	for _, co := range courses {
		c.courses[co.ID] = co
	}
	for _, s := range skills {
		si := &skillInfo{Skill: s, CourseID: s.CourseID, Grade: s.Grade}
		if err := json.Unmarshal([]byte(s.Data), &si.Data); err != nil {
			return nil, fmt.Errorf("skill %s data: %w", s.ID, err)
		}
		c.skills = append(c.skills, si)
		c.byID[s.ID] = si
	}
	for _, it := range items {
		ii := &itemInfo{Item: it}
		if err := json.Unmarshal([]byte(it.Answer), &ii.Answer); err != nil {
			return nil, fmt.Errorf("item %s answer: %w", it.ID, err)
		}
		c.items[it.ID] = ii
	}
	for _, l := range links {
		if ii := c.items[l.ItemID]; ii != nil {
			ii.Skills = append(ii.Skills, l.SkillID)
		}
	}
	for _, ii := range c.items {
		for _, s := range ii.Skills {
			si := c.byID[s]
			if si == nil {
				continue
			}
			switch {
			case isQuestionType(ii.Type):
				si.WriteItems = append(si.WriteItems, ii.ID)
			case isLearnType(ii.Type):
				si.LearnItem = ii.ID
			}
		}
	}
	a.cache = c
	return c, nil
}

// ---------------------------------------------------------------- skill state (de)serialization

func toState(row db.ChildSkillState) (scheduler.State, error) {
	st := scheduler.State{
		SkillID: row.SkillID, DueDay: row.DueDay, AgainCount: int(row.AgainCount), Learning: row.Learning == 1,
		Nigate: row.Nigate == 1, NigateStreak: int(row.NigateStreak), NigateCount: int(row.NigateCount),
		FirstDay: row.FirstDay, LastReviewDay: row.LastReviewDay,
	}
	if err := json.Unmarshal([]byte(row.Card), &st.Card); err != nil {
		return st, fmt.Errorf("card %s: %w", row.SkillID, err)
	}
	return st, nil
}

func fromState(childID int64, st scheduler.State, row db.ChildSkillState, now string) (db.UpsertStateParams, error) {
	card, err := json.Marshal(st.Card)
	if err != nil {
		return db.UpsertStateParams{}, err
	}
	return db.UpsertStateParams{
		ChildID: childID, SkillID: st.SkillID, Status: st.Status(), Card: string(card), DueDay: st.DueDay,
		Stability: st.Card.Stability, Difficulty: st.Card.Difficulty, Reps: int64(st.Card.Reps), Lapses: int64(st.Card.Lapses),
		AgainCount: int64(st.AgainCount), Learning: b2i(st.Learning), Nigate: b2i(st.Nigate), NigateStreak: int64(st.NigateStreak),
		NigateCount: int64(st.NigateCount), FirstDay: st.FirstDay, LastReviewDay: st.LastReviewDay, LastSeenDay: row.LastSeenDay,
		ThreeStars: row.ThreeStars, BestScore: row.BestScore, BestAttemptID: row.BestAttemptID, LastItemID: row.LastItemID,
		LastWrongItemID: row.LastWrongItemID, GoldRewarded: row.GoldRewarded, UpdatedAt: now,
	}, nil
}

type childStates struct {
	rows   map[string]db.ChildSkillState
	states map[string]scheduler.State
}

func (a *App) loadStates(ctx context.Context, q *db.Queries, childID int64) (*childStates, error) {
	rows, err := q.ListStates(ctx, childID)
	if err != nil {
		return nil, err
	}
	cs := &childStates{rows: map[string]db.ChildSkillState{}, states: map[string]scheduler.State{}}
	for _, r := range rows {
		st, err := toState(r)
		if err != nil {
			return nil, err
		}
		cs.rows[r.SkillID] = r
		cs.states[r.SkillID] = st
	}
	return cs, nil
}

func b2i(b bool) int64 {
	if b {
		return 1
	}
	return 0
}

// child loads a child user or returns not found.
func (a *App) child(ctx context.Context, q *db.Queries, id int64) (db.User, error) {
	u, err := q.GetUser(ctx, id)
	if store.IsNotFound(err) || (err == nil && (u.Role != "child" || u.Disabled == 1)) {
		return db.User{}, ErrNotFound
	}
	return u, err
}

// IsCoded unwraps a CodedError.
func IsCoded(err error) (*CodedError, bool) {
	var ce *CodedError
	if errors.As(err, &ce) {
		return ce, true
	}
	return nil, false
}

package app

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"kanjidungeon/server/internal/game"
	"kanjidungeon/server/internal/scheduler"
	"kanjidungeon/server/internal/store"
	"kanjidungeon/server/internal/store/db"
	"kanjidungeon/server/internal/usage"
)

// MonsterView is a monster with derived values.
type MonsterView struct {
	ID        int64      `json:"id"`
	Species   string     `json:"species"`
	Name      string     `json:"name"`
	Nickname  string     `json:"nickname"`
	Type      string     `json:"type"`
	Rare      bool       `json:"rare"`
	Level     int        `json:"level"`
	Exp       int        `json:"exp"`
	ExpToNext int        `json:"expToNext"`
	Stage     int        `json:"stage"`
	IsPartner bool       `json:"isPartner"`
	PartySlot int        `json:"partySlot"`
	Stats     game.Stats `json:"stats"`
	SkillName string     `json:"skillName"`
	SkillPow  int        `json:"skillPower"`
	Bonus     float64    `json:"bonus"`
}

// EggView is an egg.
type EggView struct {
	ID          int64  `json:"id"`
	Type        string `json:"type"`
	Rare        bool   `json:"rare"`
	Steps       int    `json:"steps"`
	StepsNeeded int    `json:"stepsNeeded"`
	Ready       bool   `json:"ready"`
}

func (a *App) goldByType(ctx context.Context, d *dayCtx) map[string]int {
	out := map[string]int{}
	for id, st := range d.states.states {
		si := d.cache.byID[id]
		if si == nil || si.MonsterType == "" {
			continue
		}
		if st.Status() == scheduler.StatusMastered {
			out[si.MonsterType]++
		}
	}
	return out
}

func (a *App) monsterView(m db.Monster, gold map[string]int) MonsterView {
	sp, _ := a.Game.SpeciesByID(m.Species)
	stage := a.Game.Stage(int(m.Level))
	name := m.Species
	if stage < len(sp.Names) {
		name = sp.Names[stage]
	}
	return MonsterView{
		ID: m.ID, Species: m.Species, Name: name, Nickname: m.Nickname, Type: sp.Type, Rare: sp.Rare,
		Level: int(m.Level), Exp: int(m.Exp), ExpToNext: a.Game.ExpToNext(int(m.Level)), Stage: stage,
		IsPartner: m.IsPartner == 1, PartySlot: int(m.PartySlot), Stats: a.Game.StatsAt(sp, int(m.Level), gold[sp.Type]),
		SkillName: sp.Skill.Name, SkillPow: sp.Skill.Power, Bonus: a.Game.RadicalBonus(gold[sp.Type]),
	}
}

func eggView(e db.Egg) EggView {
	return EggView{ID: e.ID, Type: e.Type, Rare: e.Rare == 1, Steps: int(e.Steps), StepsNeeded: int(e.StepsNeeded), Ready: e.Steps >= e.StepsNeeded}
}

// KidView is GET /kid/today.
type KidView struct {
	Child        map[string]any   `json:"child"`
	Day          string           `json:"day"`
	Status       usage.Status     `json:"status"`
	Progress     Progress         `json:"progress"`
	Coins        int64            `json:"coins"`
	Tickets      int64            `json:"tickets"`
	Medals       int64            `json:"medals"`
	Mana         int              `json:"mana"`
	Streak       game.StreakInfo  `json:"streak"`
	Partner      *MonsterView     `json:"partner"`
	NeedsStarter bool             `json:"needsStarter"`
	Eggs         []EggView        `json:"eggs"`
	Prefs        map[string]any   `json:"prefs"`
	Boss         *BossView        `json:"boss,omitempty"`
	Counts       map[string]int   `json:"counts"`
	Recent       []map[string]any `json:"recent,omitempty"`
}

func (a *App) manaAvailable(ctx context.Context, q *db.Queries, childID int64, day string) (int, error) {
	earned, err := q.SumLedgerDay(ctx, db.SumLedgerDayParams{ChildID: childID, Kind: game.KindMana, Day: day})
	if err != nil {
		return 0, err
	}
	u, err := a.usageRow(ctx, q, childID, day)
	if err != nil {
		return 0, err
	}
	return max(0, int(earned)-int(u.ManaSpent)), nil
}

// KidToday summarizes everything the home screen needs.
func (a *App) KidToday(ctx context.Context, childID int64) (KidView, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var v KidView
	err := a.St.Tx(ctx, func(q *db.Queries) error {
		d, err := a.loadDay(ctx, q, childID)
		if err != nil {
			return err
		}
		gc := game.Ctx{Q: q, ChildID: childID, Day: d.day, Now: a.Clock.Now(), Rand: a.rnd}
		if err := gc.WeeklyTicket(ctx, a.Game); err != nil {
			return err
		}
		p, err := a.loadPlan(ctx, q, d)
		if err != nil {
			return err
		}
		u, err := a.usageRow(ctx, q, childID, d.day)
		if err != nil {
			return err
		}
		v.Status = a.status(ctx, d.settings, &u, a.Clock.Now())
		if err := saveUsage(ctx, q, u); err != nil {
			return err
		}
		v.Child = map[string]any{"id": d.child.ID, "name": d.child.Name, "avatar": d.child.Avatar, "grade": d.child.Grade}
		v.Day = d.day
		v.Progress = progressOf(p)
		v.Boss = bossOf(p)
		w, err := q.GetWallet(ctx, childID)
		if err != nil && !store.IsNotFound(err) {
			return err
		}
		v.Coins, v.Tickets, v.Medals = w.Coins, w.Tickets, w.Medals
		if v.Mana, err = a.manaAvailable(ctx, q, childID, d.day); err != nil {
			return err
		}
		if v.Streak, err = gc.Streak(ctx); err != nil {
			return err
		}
		ms, err := q.ListMonsters(ctx, childID)
		if err != nil {
			return err
		}
		gold := a.goldByType(ctx, d)
		for _, m := range ms {
			if m.IsPartner == 1 {
				mv := a.monsterView(m, gold)
				v.Partner = &mv
			}
		}
		v.NeedsStarter = len(ms) == 0
		eggs, err := q.ListEggs(ctx, childID)
		if err != nil {
			return err
		}
		v.Eggs = []EggView{}
		for _, e := range eggs {
			v.Eggs = append(v.Eggs, eggView(e))
		}
		v.Prefs = map[string]any{"showGrid": d.settings.ShowGrid, "allowFinger": d.settings.AllowFinger, "strictness": d.settings.Strictness, "sound": d.settings.Sound}
		v.Counts = map[string]int{}
		for id, st := range d.states.states {
			if !d.cache.isMusic(id) { // shown as the 漢字ずかん summary
				v.Counts[st.Status()]++
			}
		}
		return nil
	})
	return v, err
}

// ---------------------------------------------------------------- cards (5.1)

// CardView is one card in the collection.
type CardView struct {
	SkillID    string  `json:"skillId"`
	Char       string  `json:"char"`
	Code       string  `json:"code"`
	CourseID   string  `json:"courseId"`
	Grade      int64   `json:"grade"`
	Rank       string  `json:"rank"`
	Rusty      bool    `json:"rusty"`
	Fled       bool    `json:"fled"`
	Status     string  `json:"status"`
	R          float64 `json:"r"`
	ThreeStars int64   `json:"threeStars"`
	Type       string  `json:"type"`
}

// Cards lists the collection.
func (a *App) Cards(ctx context.Context, childID int64) (map[string]any, error) {
	d, err := a.loadDay(ctx, a.St.Q, childID)
	if err != nil {
		return nil, err
	}
	cards := []CardView{}
	for _, s := range d.cache.skills {
		if !strings.HasPrefix(s.ID, "kanji:") {
			continue // the 漢字カード図鑑 holds characters only; 四字熟語 have their own skills
		}
		cv := CardView{SkillID: s.ID, Char: s.Data.Char, CourseID: s.CourseID, Grade: s.Grade, Rank: scheduler.RankSilhouette, Status: scheduler.StatusNew, Type: s.MonsterType}
		if len(s.StrokeData) > 8 {
			cv.Code = s.StrokeData[8:]
		}
		if st, ok := d.states.states[s.ID]; ok {
			c := d.params.Card(st, int(d.states.rows[s.ID].ThreeStars), d.day)
			cv.Rank, cv.Rusty, cv.Fled, cv.Status, cv.R = c.Rank, c.Rusty, c.Fled, c.Status, c.R
			cv.ThreeStars = d.states.rows[s.ID].ThreeStars
		}
		cards = append(cards, cv)
	}
	courses := []map[string]any{}
	for _, c := range d.cache.courses {
		courses = append(courses, map[string]any{"id": c.ID, "grade": c.Grade, "title": c.Title})
	}
	sort.Slice(courses, func(i, j int) bool { return courses[i]["grade"].(int64) < courses[j]["grade"].(int64) })
	return map[string]any{"cards": cards, "courses": courses, "childGrade": d.child.Grade}, nil
}

// CardDetail shows readings, examples and the child's best handwriting.
func (a *App) CardDetail(ctx context.Context, childID int64, skillID string) (map[string]any, error) {
	d, err := a.loadDay(ctx, a.St.Q, childID)
	if err != nil {
		return nil, err
	}
	si := d.cache.byID[skillID]
	if si == nil {
		return nil, ErrNotFound
	}
	out := map[string]any{"char": a.charInfo(d, skillID)}
	examples := []string{}
	for _, it := range d.eligibleWriteItems(skillID) {
		if len(examples) < 3 {
			examples = append(examples, it.Prompt)
		}
	}
	if len(examples) == 0 {
		for _, id := range si.WriteItems {
			if it := d.cache.items[id]; it != nil && it.Disabled == 0 && len(examples) < 3 {
				examples = append(examples, it.Prompt)
			}
		}
	}
	out["examples"] = examples
	row, ok := d.states.rows[skillID]
	if ok && row.BestAttemptID > 0 {
		at, err := a.St.Q.GetAttempt(ctx, row.BestAttemptID)
		if err == nil && at.ChildID == childID {
			out["best"] = map[string]any{"score": row.BestScore, "detail": json.RawMessage(at.Detail), "skillId": skillID}
		}
	}
	if st, ok := d.states.states[skillID]; ok {
		out["card"] = d.params.Card(st, int(row.ThreeStars), d.day)
	}
	return out, nil
}

// ---------------------------------------------------------------- monsters

// GameView is GET /kid/game.
type GameView struct {
	Monsters    []MonsterView     `json:"monsters"`
	Eggs        []EggView         `json:"eggs"`
	Inventory   map[string]int64  `json:"inventory"`
	Coins       int64             `json:"coins"`
	Medals      int64             `json:"medals"`
	Tickets     int64             `json:"tickets"`
	Mana        int               `json:"mana"`
	Deepest     int64             `json:"deepest"`
	Resume      int64             `json:"resume"`
	Checkpoints []int             `json:"checkpoints"`
	GoldByType  map[string]int    `json:"goldByType"`
	Starters    map[string]string `json:"starters"`
}

// Game returns the game state.
func (a *App) GameState(ctx context.Context, childID int64) (GameView, error) {
	q := a.St.Q
	d, err := a.loadDay(ctx, q, childID)
	if err != nil {
		return GameView{}, err
	}
	var v GameView
	gold := a.goldByType(ctx, d)
	v.GoldByType = gold
	ms, err := q.ListMonsters(ctx, childID)
	if err != nil {
		return v, err
	}
	v.Monsters = []MonsterView{}
	for _, m := range ms {
		v.Monsters = append(v.Monsters, a.monsterView(m, gold))
	}
	eggs, err := q.ListEggs(ctx, childID)
	if err != nil {
		return v, err
	}
	v.Eggs = []EggView{}
	for _, e := range eggs {
		v.Eggs = append(v.Eggs, eggView(e))
	}
	inv, err := q.ListInventory(ctx, childID)
	if err != nil {
		return v, err
	}
	v.Inventory = map[string]int64{}
	for _, i := range inv {
		v.Inventory[i.Item] = i.Qty
	}
	w, err := q.GetWallet(ctx, childID)
	if err != nil && !store.IsNotFound(err) {
		return v, err
	}
	v.Coins, v.Medals, v.Tickets = w.Coins, w.Medals, w.Tickets
	if v.Mana, err = a.manaAvailable(ctx, q, childID, d.day); err != nil {
		return v, err
	}
	dp, err := q.GetDungeonProgress(ctx, childID)
	if err != nil && !store.IsNotFound(err) {
		return v, err
	}
	v.Deepest, v.Resume = dp.Deepest, dp.ResumeFloor
	v.Checkpoints = a.checkpoints(int(dp.Deepest))
	v.Starters = a.Game.Species.Starters
	return v, nil
}

func (a *App) checkpoints(deepest int) []int {
	every := max(1, a.Game.Dungeon.CheckpointEvery)
	out := []int{1}
	for f := every + 1; f <= deepest+1; f += every {
		out = append(out, f)
	}
	return out
}

// ChooseStarter gives the first partner (one per type to choose from) and a first egg.
func (a *App) ChooseStarter(ctx context.Context, childID int64, typ string) (MonsterView, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var mv MonsterView
	err := a.St.Tx(ctx, func(q *db.Queries) error {
		ms, err := q.ListMonsters(ctx, childID)
		if err != nil {
			return err
		}
		if len(ms) > 0 {
			return coded(409, "already_has_monster", "starter already chosen")
		}
		sp, ok := a.Game.Species.Starters[typ]
		if !ok {
			return coded(400, "bad_request", "unknown type")
		}
		gc := game.Ctx{Q: q, ChildID: childID, Day: a.Today(ctx), Now: a.Clock.Now(), Rand: a.rnd}
		m, err := gc.NewMonster(ctx, sp, 0)
		if err != nil {
			return err
		}
		for i := 0; i < a.Game.Rewards.StarterEggs; i++ {
			if _, err := gc.GiveEgg(ctx, a.Game, false, "starter", ""); err != nil {
				return err
			}
		}
		mv = a.monsterView(m, map[string]int{})
		return nil
	})
	return mv, err
}

// HatchEgg hatches a ready egg.
func (a *App) HatchEgg(ctx context.Context, childID, eggID int64) (MonsterView, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var mv MonsterView
	err := a.St.Tx(ctx, func(q *db.Queries) error {
		gc := game.Ctx{Q: q, ChildID: childID, Day: a.Today(ctx), Now: a.Clock.Now(), Rand: a.rnd}
		m, err := gc.Hatch(ctx, a.Game, eggID)
		if store.IsNotFound(err) {
			return ErrNotFound
		}
		if err != nil {
			return coded(409, "egg_not_ready", err.Error())
		}
		mv = a.monsterView(m, map[string]int{})
		return nil
	})
	return mv, err
}

// SetParty sets up to three monsters for the dungeon.
func (a *App) SetParty(ctx context.Context, childID int64, ids []int64) error {
	if len(ids) == 0 || len(ids) > 3 {
		return coded(400, "bad_request", "party needs 1 to 3 monsters")
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.St.Tx(ctx, func(q *db.Queries) error {
		seen := map[int64]bool{}
		for _, id := range ids {
			if seen[id] {
				return coded(400, "bad_request", "duplicate monster")
			}
			seen[id] = true
			if _, err := q.GetMonster(ctx, db.GetMonsterParams{ID: id, ChildID: childID}); err != nil {
				return ErrNotFound
			}
		}
		if err := q.ClearParty(ctx, childID); err != nil {
			return err
		}
		for i, id := range ids {
			if err := q.SetPartySlot(ctx, db.SetPartySlotParams{PartySlot: int64(i), ID: id, ChildID: childID}); err != nil {
				return err
			}
		}
		return nil
	})
}

// SetPartner chooses the あいぼう shown next to the writing screen.
func (a *App) SetPartner(ctx context.Context, childID, id int64) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.St.Tx(ctx, func(q *db.Queries) error {
		if _, err := q.GetMonster(ctx, db.GetMonsterParams{ID: id, ChildID: childID}); err != nil {
			return ErrNotFound
		}
		if err := q.ClearPartner(ctx, childID); err != nil {
			return err
		}
		return q.SetPartner(ctx, db.SetPartnerParams{ID: id, ChildID: childID})
	})
}

var kanaOnly = regexp.MustCompile(`^[\p{Hiragana}\p{Katakana}ー]*$`)

// SetNickname sets a kana nickname (chosen on a hiragana keyboard).
func (a *App) SetNickname(ctx context.Context, childID, id int64, name string) error {
	if utf8.RuneCountInString(name) > 8 || !kanaOnly.MatchString(name) {
		return coded(400, "bad_nickname", "nickname must be up to 8 kana")
	}
	return a.St.Q.UpdateMonsterNickname(ctx, db.UpdateMonsterNicknameParams{Nickname: name, ID: id, ChildID: childID})
}

// Feed gives a food item to a monster (exp).
func (a *App) Feed(ctx context.Context, childID, id int64, item string) ([]game.Event, error) {
	si, ok := a.Game.ShopItem(item)
	if !ok || si.Kind != "food" {
		return nil, coded(400, "bad_request", "not food")
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	events := []game.Event{}
	err := a.St.Tx(ctx, func(q *db.Queries) error {
		m, err := q.GetMonster(ctx, db.GetMonsterParams{ID: id, ChildID: childID})
		if err != nil {
			return ErrNotFound
		}
		qty, err := q.GetInventoryQty(ctx, db.GetInventoryQtyParams{ChildID: childID, Item: item})
		if err != nil || qty <= 0 {
			return coded(409, "no_item", "no item")
		}
		if err := q.AddInventory(ctx, db.AddInventoryParams{ChildID: childID, Item: item, Qty: -1}); err != nil {
			return err
		}
		gc := game.Ctx{Q: q, ChildID: childID, Day: a.Today(ctx), Now: a.Clock.Now(), Rand: a.rnd}
		if err := gc.Add(ctx, game.KindItem, -1, "feed", 0, item); err != nil {
			return err
		}
		if err := gc.Add(ctx, game.KindExp, int(si.Value), "feed", 0, fmt.Sprintf("monster:%d", m.ID)); err != nil {
			return err
		}
		ev, err := gc.GrowMonster(ctx, a.Game, m, int(si.Value))
		events = append(events, ev...)
		return err
	})
	return events, err
}

// Buy purchases shop items with coins.
func (a *App) Buy(ctx context.Context, childID int64, item string, qty int) error {
	si, ok := a.Game.ShopItem(item)
	if !ok || qty < 1 || qty > 10 {
		return coded(400, "bad_request", "unknown item")
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.St.Tx(ctx, func(q *db.Queries) error {
		gc := game.Ctx{Q: q, ChildID: childID, Day: a.Today(ctx), Now: a.Clock.Now(), Rand: a.rnd}
		if err := gc.Add(ctx, game.KindCoin, -si.Price*qty, "shop", 0, item); err != nil {
			if err == game.ErrNotEnough {
				return coded(409, "not_enough_coins", "not enough coins")
			}
			return err
		}
		if err := gc.Add(ctx, game.KindItem, qty, "shop", 0, item); err != nil {
			return err
		}
		return q.AddInventory(ctx, db.AddInventoryParams{ChildID: childID, Item: item, Qty: int64(qty)})
	})
}

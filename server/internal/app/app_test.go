package app

import (
	"context"
	"encoding/json"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"kanjidungeon/server/internal/clock"
	"kanjidungeon/server/internal/content"
	"kanjidungeon/server/internal/game"
	"kanjidungeon/server/internal/store"
	"kanjidungeon/server/internal/store/db"
)

func repoRoot() string {
	_, f, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(f), "..", "..", "..")
}

type env struct {
	a     *App
	clk   *clock.Fake
	child int64
	ctx   context.Context
}

func newEnv(t *testing.T) *env {
	t.Helper()
	ctx := context.Background()
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "test.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	root := repoRoot()
	g, err := game.Load(filepath.Join(root, "content", "game"))
	if err != nil {
		t.Fatal(err)
	}
	start, _ := time.ParseInLocation("2006-01-02 15:04", "2026-12-01 16:00", clock.Tokyo)
	clk := clock.NewFake(start)
	if _, err := content.ImportDir(ctx, st, filepath.Join(root, "content", "packs"), true, clk.Now()); err != nil {
		t.Fatal(err)
	}
	a := New(st, clk, g, filepath.Join(root, "content"), t.TempDir(), 7)
	if _, err := a.Setup(ctx, "おや", "secret123"); err != nil {
		t.Fatal(err)
	}
	c, err := a.CreateChild(ctx, ChildInput{Name: "たろう", Grade: 3, Avatar: "fox"})
	if err != nil {
		t.Fatal(err)
	}
	return &env{a: a, clk: clk, child: c.ID, ctx: ctx}
}

func (e *env) answer(t *testing.T, q *Question, correct bool, stars int) AttemptResult {
	t.Helper()
	var boxes []BoxResult
	for _, s := range q.Item.Skills {
		boxes = append(boxes, BoxResult{SkillID: s, Correct: correct, Score: 85, Stars: stars, Issues: []string{}, Strokes: json.RawMessage(`[]`)})
	}
	res, err := e.a.RecordAttempt(e.ctx, e.child, AttemptInput{Token: q.Token, ItemID: q.Item.ID, Correct: correct, DurationMs: 9000, FirstStrokeMs: 3000, JudgeVersion: "test", BoxSize: 300, Boxes: boxes})
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func (e *env) checkLedger(t *testing.T) {
	t.Helper()
	q := e.a.St.Q
	w, err := q.GetWallet(e.ctx, e.child)
	if err != nil && !store.IsNotFound(err) {
		t.Fatal(err)
	}
	for kind, bal := range map[string]int64{game.KindCoin: w.Coins, game.KindTicket: w.Tickets, game.KindMedal: w.Medals} {
		sum, err := q.SumLedger(e.ctx, db.SumLedgerParams{ChildID: e.child, Kind: kind})
		if err != nil {
			t.Fatal(err)
		}
		if sum != bal {
			t.Fatalf("ledger %s sum %d != wallet %d", kind, sum, bal)
		}
	}
}

func TestDayOfStudyAndPlay(t *testing.T) {
	e := newEnv(t)
	ctx := e.ctx
	v, err := e.a.KidToday(ctx, e.child)
	if err != nil {
		t.Fatal(err)
	}
	if !v.NeedsStarter || v.Progress.Target == 0 {
		t.Fatalf("today: %+v", v)
	}
	if v.Status.Fun.Open {
		t.Fatal("fun must be locked before the quota")
	}
	if _, err := e.a.ChooseStarter(ctx, e.child, "sui"); err != nil {
		t.Fatal(err)
	}
	// Day 1: only new characters (3 lessons). Get the first lesson wrong once.
	var sawBoss, celebrated bool
	wrongOnce := false
	for i := 0; i < 40; i++ {
		n, err := e.a.Next(ctx, e.child)
		if err != nil {
			t.Fatal(err)
		}
		if n.Kind == "celebrate" {
			celebrated = true
			if !hasEvent(n.Events, "quota_achieved") || !hasEvent(n.Events, "egg") {
				t.Fatalf("celebrate events: %+v", n.Events)
			}
			break
		}
		if n.Question == nil {
			t.Fatalf("unexpected %s", n.Kind)
		}
		if n.Kind == "boss" {
			sawBoss = true
		}
		correct := true
		if !wrongOnce && n.Question.Item.Type == "kanji.learn" {
			correct, wrongOnce = false, true
		}
		res := e.answer(t, n.Question, correct, 3)
		if correct && res.Reward.Coins == 0 {
			t.Fatal("correct answers earn coins")
		}
		if !correct && (res.Reward.Coins < 0 || res.Reward.Exp < 0) {
			t.Fatal("mistakes are never punished")
		}
	}
	if !celebrated || !sawBoss {
		t.Fatalf("celebrated %v boss %v", celebrated, sawBoss)
	}
	v, _ = e.a.KidToday(ctx, e.child)
	if !v.Status.Fun.Open || *v.Status.Fun.RemainingSec != 10*60 {
		t.Fatalf("fun after quota: %+v", v.Status.Fun)
	}
	if v.Partner == nil || v.Partner.Level < 2 {
		t.Fatalf("partner should have grown: %+v", v.Partner)
	}
	// Day 1 has nothing more to study (3 new characters is the daily limit): no endless study.
	n, err := e.a.Next(ctx, e.child)
	if err != nil {
		t.Fatal(err)
	}
	if n.Kind != "done" {
		t.Fatalf("expected done on day 1, got %s", n.Kind)
	}
	// Parent allows more new characters today → extra study extends fun (+1 min each, max 15)
	s, _ := e.a.ChildSettings(ctx, e.child)
	s.Default.NewPerDay = 10
	if err := e.a.SaveSettings(ctx, e.child, s); err != nil {
		t.Fatal(err)
	}
	raw, _ := e.a.St.Q.GetPlan(ctx, db.GetPlanParams{ChildID: e.child, Day: "2026-12-01"})
	var pl map[string]any
	_ = json.Unmarshal([]byte(raw), &pl)
	pl["newLimit"] = 10
	b, _ := json.Marshal(pl)
	_ = e.a.St.Q.UpsertPlan(ctx, db.UpsertPlanParams{ChildID: e.child, Day: "2026-12-01", Data: string(b)})
	extra := 0
	for i := 0; i < 12; i++ {
		n, err := e.a.Next(ctx, e.child)
		if err != nil {
			t.Fatal(err)
		}
		if n.Kind == "done" {
			break
		}
		if e.answer(t, n.Question, true, 2).Correct {
			extra++
		}
	}
	v, _ = e.a.KidToday(ctx, e.child)
	if r := *v.Status.Fun.RemainingSec; extra == 0 || r <= 10*60 || r > 15*60 {
		t.Fatalf("fun after %d extra: %d", extra, r)
	}
	e.checkLedger(t)

	// Dungeon: coins are capped by the server
	g, err := e.a.GameState(ctx, e.child)
	if err != nil {
		t.Fatal(err)
	}
	run, err := e.a.StartRun(ctx, e.child, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(run.Party) == 0 || run.Seed == 0 {
		t.Fatalf("run: %+v", run)
	}
	fr, err := e.a.SubmitFloor(ctx, e.child, run.RunID, FloorInput{Floor: 1, Outcome: "cleared", Coins: 99999, Exp: 99999, ItemsFound: map[string]int{"genki": 50}})
	if err != nil {
		t.Fatal(err)
	}
	cap, items, _ := e.a.Game.FloorCaps(1)
	if fr.Coins != cap || fr.Items["genki"] != items || fr.NextFloor != 2 {
		t.Fatalf("floor caps: %+v", fr)
	}
	if _, err := e.a.SubmitFloor(ctx, e.child, run.RunID, FloorInput{Floor: 2, Outcome: "wiped"}); err != nil {
		t.Fatal(err)
	}
	g2, _ := e.a.GameState(ctx, e.child)
	if g2.Coins < g.Coins+int64(cap) || g2.Deepest != 1 || g2.Inventory["genki"] != int64(items) {
		t.Fatalf("wipe must keep coins/items: %+v", g2)
	}
	if err := e.a.Buy(ctx, e.child, "gochisou", 10); err == nil {
		if g2.Coins < 400 {
			t.Fatal("should not afford")
		}
	}
	if err := e.a.Buy(ctx, e.child, "onigiri", 1); err != nil {
		t.Fatal(err)
	}
	e.checkLedger(t)

	// Hatch the starter egg once it is ready
	for _, egg := range g2.Eggs {
		if egg.Ready {
			if _, err := e.a.HatchEgg(ctx, e.child, egg.ID); err != nil {
				t.Fatal(err)
			}
		}
	}

	// Next day: yesterday's characters come back as reviews
	e.clk.Advance(24 * time.Hour)
	n, err = e.a.Next(ctx, e.child)
	if err != nil {
		t.Fatal(err)
	}
	if n.Question == nil {
		t.Fatalf("day 2: %+v", n)
	}
	if n.Progress.Target < 3 {
		t.Fatalf("day 2 target %d", n.Progress.Target)
	}
	e.checkLedger(t)
}

func TestTimeLimitAndOverride(t *testing.T) {
	e := newEnv(t)
	ctx := e.ctx
	// 120 minutes of study then the study screen closes
	for i := 0; i < 120*4+2; i++ {
		e.clk.Advance(15 * time.Second)
		if _, err := e.a.Heartbeat(ctx, e.child, "study", true); err != nil {
			t.Fatal(err)
		}
	}
	if err := e.a.Gate(ctx, e.child, "study"); err == nil {
		t.Fatal("study should be closed after 120 min")
	}
	// the answer in progress is still accepted (grace)
	if err := e.a.Gate(ctx, e.child, "answer"); err != nil {
		t.Fatalf("grace: %v", err)
	}
	// parent: 今日だけ時間制限OFF for study
	if err := e.a.SetLimitOff(ctx, e.child, true, true); err != nil {
		t.Fatal(err)
	}
	if err := e.a.Gate(ctx, e.child, "study"); err != nil {
		t.Fatalf("limit off: %v", err)
	}
	// Override: mark a wrong answer correct → memory recalculated
	n, err := e.a.Next(ctx, e.child)
	if err != nil {
		t.Fatal(err)
	}
	res := e.answer(t, n.Question, false, 1)
	sk := n.Question.Item.Skills[0]
	before, _ := e.a.St.Q.GetState(ctx, db.GetStateParams{ChildID: e.child, SkillID: sk})
	if err := e.a.Override(ctx, res.AttemptID, true, -1); err != nil {
		t.Fatal(err)
	}
	after, _ := e.a.St.Q.GetState(ctx, db.GetStateParams{ChildID: e.child, SkillID: sk})
	if after.AgainCount != 0 || before.AgainCount != 1 {
		t.Fatalf("override did not recalc: before %d after %d", before.AgainCount, after.AgainCount)
	}
	logs, _ := e.a.St.Q.ListReviewLogs(ctx, db.ListReviewLogsParams{ChildID: e.child, SkillID: sk})
	if len(logs) != 1 || logs[0].Rating == 1 {
		t.Fatalf("review logs after override: %+v", logs)
	}
	// Outside hours: 21:00
	e.clk.Advance(5 * time.Hour)
	if err := e.a.SetLimitOff(ctx, e.child, false, false); err != nil {
		t.Fatal(err)
	}
	if err := e.a.Gate(ctx, e.child, "any"); err == nil {
		t.Fatal("21:00 is outside the window")
	}
	if _, err := e.a.ChildLogin(ctx, e.child, ""); err == nil {
		t.Fatal("login outside hours must fail")
	}
}

func TestTestPlanAndScope(t *testing.T) {
	e := newEnv(t)
	ctx := e.ctx
	sc, err := e.a.Scope(ctx, e.child)
	if err != nil {
		t.Fatal(err)
	}
	if b, _ := json.Marshal(sc["skills"]); len(b) < 1000 {
		t.Fatal("scope empty")
	}
	// disable everything except 湯
	c, _ := e.a.content(ctx)
	flags := map[string]bool{}
	for _, s := range c.skills {
		flags[s.ID] = s.ID == "kanji:湯"
	}
	if err := e.a.SetScope(ctx, e.child, flags); err != nil {
		t.Fatal(err)
	}
	n, err := e.a.Next(ctx, e.child)
	if err != nil {
		t.Fatal(err)
	}
	if n.Question.SkillID != "kanji:湯" || n.Question.Item.Type != "kanji.learn" {
		t.Fatalf("scope not applied: %+v", n.Question)
	}
	if _, err := e.a.CreateTest(ctx, e.child, TestInput{Name: "かんじテスト", TestDay: "2026-12-10", Units: []string{"g3-u01"}}); err != nil {
		t.Fatal(err)
	}
	tests, _ := e.a.ListTests(ctx, e.child)
	if len(tests) != 1 {
		t.Fatal("test not saved")
	}
}

func hasEvent(evs []game.Event, typ string) bool {
	for _, e := range evs {
		if e.Type == typ {
			return true
		}
	}
	return false
}

// 四字熟語: 熟語1つが1スキル。まなぶ → 書く/穴埋め/意味の選択が、1つの box で記録される。
func TestYojiModes(t *testing.T) {
	e := newEnv(t)
	ctx := e.ctx
	if _, err := e.a.ChooseStarter(ctx, e.child, "sui"); err != nil {
		t.Fatal(err)
	}
	const skill = "yoji:一石二鳥"
	c, _ := e.a.content(ctx)
	if c.byID[skill] == nil || c.byID[skill].Grade != 3 || c.byID[skill].LearnItem == "" || len(c.byID[skill].WriteItems) != 4 {
		t.Fatalf("yoji skill not imported as expected: %+v", c.byID[skill])
	}
	flags := map[string]bool{}
	for _, s := range c.skills {
		flags[s.ID] = s.ID == skill
	}
	if err := e.a.SetScope(ctx, e.child, flags); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for day := 0; day < 90 && len(seen) < 4; day++ {
		for i := 0; i < 20; i++ {
			n, err := e.a.Next(ctx, e.child)
			if err != nil {
				t.Fatal(err)
			}
			if n.Question == nil {
				break
			}
			q := n.Question
			if q.SkillID != skill || len(q.Item.Skills) != 1 {
				t.Fatalf("unexpected question %+v", q)
			}
			var data struct {
				Reading string `json:"reading"`
			}
			if err := json.Unmarshal(q.Item.Data, &data); err != nil || data.Reading != "いっせきにちょう" {
				t.Fatalf("item data not served: %s (%v)", q.Item.Data, err)
			}
			seen[q.Item.Type] = true
			e.answer(t, q, true, 2)
		}
		e.clk.Advance(24 * time.Hour)
	}
	for _, typ := range []string{"yoji.learn", "yoji.write", "yoji.fill", "yoji.meaning"} {
		if !seen[typ] {
			t.Errorf("never asked %s (seen %v)", typ, seen)
		}
	}
	cards, err := e.a.Cards(ctx, e.child)
	if err != nil {
		t.Fatal(err)
	}
	for _, cv := range cards["cards"].([]CardView) {
		if cv.SkillID == skill {
			t.Fatal("yoji skills must not appear in the kanji card collection")
		}
	}
}

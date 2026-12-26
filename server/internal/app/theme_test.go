package app

import (
	"errors"
	"strings"
	"testing"
	"time"

	"kanjidungeon/server/internal/settings"
	"kanjidungeon/server/internal/store/db"
)

func (e *env) setTheme(t *testing.T, in ThemeInput) ThemeView {
	t.Helper()
	if in.MusicNewPerDay == 0 {
		in.MusicNewPerDay = 5
	}
	v, err := e.a.SetTheme(e.ctx, e.child, in)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func (e *env) coins(t *testing.T) int64 {
	t.Helper()
	v, err := e.a.KidToday(e.ctx, e.child)
	if err != nil {
		t.Fatal(err)
	}
	return v.Coins
}

// 音楽だけ: 5問で漢字1問ぶんの報酬。ノルマ → クリア → おまけは上限で終わる。
func TestMusicTheme(t *testing.T) {
	e := newEnv(t)
	if _, err := e.a.ChooseStarter(e.ctx, e.child, "sui"); err != nil {
		t.Fatal(err)
	}
	// 子どもが問題を開いただけ（未回答）なら、テーマの変更は今日の問題に反映される
	n, err := e.a.Next(e.ctx, e.child)
	if err != nil || strings.HasPrefix(n.Question.SkillID, "music:") {
		t.Fatalf("default theme must stay kanji: %+v %v", n.Question, err)
	}
	if v := e.setTheme(t, ThemeInput{Theme: settings.ThemeMusic}); v.AppliesTomorrow || len(v.Topics) != 8 {
		t.Fatalf("theme view %+v", v)
	}
	r := e.a.Game.Rewards
	types := map[string]bool{}
	celebrated, extraSets, inSet := false, 0, 0
	missed := false
	for i := 0; i < 200; i++ {
		n, err := e.a.Next(e.ctx, e.child)
		if err != nil {
			t.Fatal(err)
		}
		if n.Kind == "celebrate" {
			celebrated = true
			if n.Progress.Target != 5 {
				t.Fatalf("day 1 target %d", n.Progress.Target)
			}
			continue
		}
		if n.Kind == "done" {
			break
		}
		if !strings.HasPrefix(n.Question.SkillID, "music:") {
			t.Fatalf("kanji in the music theme: %s", n.Question.SkillID)
		}
		types[n.Question.Item.Type] = true
		before := e.coins(t)
		correct := missed || n.Question.Item.Type == "music.learn"
		if !correct {
			missed = true
		}
		res := e.answer(t, n.Question, correct, 2)
		if n.Kind == "boss" {
			continue
		}
		inSet++
		got := e.coins(t) - before
		if inSet%5 != 0 {
			if got != 0 || res.Reward.Coins != 0 || len(res.Set.Marks) != inSet%5 {
				t.Fatalf("question %d: coins %d set %+v", inSet, got, res.Set)
			}
			continue
		}
		want := r.Correct.Coins + r.ThreeStarBonus.Coins
		for _, ok := range res.Set.Marks {
			if !ok {
				want = r.Correct.Coins
			}
		}
		if res.Reward.Coins != want || got != int64(want) {
			t.Fatalf("set %d: reward %d wallet +%d want %d", inSet/5, res.Reward.Coins, got, want)
		}
		if celebrated {
			extraSets++
			if res.Reward.FunMin != r.ExtraCorrectFunMin {
				t.Fatalf("extra set must extend fun: %+v", res.Reward)
			}
		}
	}
	if !celebrated || !missed || extraSets != r.Music.MaxExtraSets {
		t.Fatalf("celebrated %v missed %v extra %d", celebrated, missed, extraSets)
	}
	if !types["music.learn"] || !types["music.key"] || !types["music.name"] {
		t.Fatalf("types %v", types)
	}
	if v := e.setTheme(t, ThemeInput{Theme: settings.ThemeKanji}); !v.AppliesTomorrow {
		t.Fatal("a started quest is kept until tomorrow")
	}
	e.checkLedger(t)
}

// 両方: ノルマを割合で分ける。学年と音楽の内容のオン/オフは学習範囲と同じフラグ。
func TestBothThemesAndTopics(t *testing.T) {
	e := newEnv(t)
	v := e.setTheme(t, ThemeInput{Theme: settings.ThemeBoth, MusicShare: 0.5, Grades: map[int64]bool{3: true, 4: true}, Topics: map[string]bool{"music-u01": false, "music-u03": false}})
	if g := v.Grades[3]; g.Yoji == 0 || g.Enabled != g.Yoji+g.Kanji {
		t.Fatalf("grade 4 not enabled: %+v", g)
	}
	if v.Topics[0].Enabled != 0 || v.Topics[1].Enabled != v.Topics[1].Total {
		t.Fatalf("topics %+v", v.Topics)
	}
	for day := 0; day < 6; day++ {
		kanji, music := 0, 0
		for i := 0; i < 200; i++ {
			n, err := e.a.Next(e.ctx, e.child)
			if err != nil {
				t.Fatal(err)
			}
			if n.Question == nil {
				break
			}
			if id := n.Question.SkillID; strings.HasPrefix(id, "music:") {
				music++
				if strings.HasPrefix(id, "music:k:") || strings.Contains(n.Question.Item.ID, "m-b-") && !strings.ContainsAny(id, "#b-") {
					t.Fatalf("switched-off topic asked: %s", id)
				}
			} else {
				kanji++
			}
			e.answer(t, n.Question, true, 2)
		}
		if kanji == 0 || music == 0 || music%5 != 0 {
			t.Fatalf("day %d: kanji %d music %d", day, kanji, music)
		}
		e.clk.Advance(24 * time.Hour)
	}
	// 音楽の内容を全部オフにはできない（問題なしで「クリア」になってしまう）
	off := map[string]bool{}
	for _, tp := range v.Topics {
		off[tp.ID] = false
	}
	if _, err := e.a.SetTheme(e.ctx, e.child, ThemeInput{Theme: settings.ThemeMusic, Topics: off}); err == nil {
		t.Fatal("music without topics accepted")
	}
	if _, err := e.a.SetTheme(e.ctx, e.child, ThemeInput{Theme: "math"}); err == nil {
		t.Fatal("unknown theme accepted")
	}
	e.checkLedger(t)
}

func TestMusicSetsShare(t *testing.T) {
	s := settings.Defaults()
	s.Theme = settings.ThemeBoth
	for _, c := range []struct {
		quota int
		share float64
		want  int
	}{{15, 0.5, 8}, {15, 0.25, 4}, {15, 0, 1}, {15, 1, 14}, {1, 0.5, 0}} {
		s.MusicShare = c.share
		if got := s.MusicSets(c.quota); got != c.want {
			t.Errorf("quota %d share %.2f: %d want %d", c.quota, c.share, got, c.want)
		}
	}
}

// 学習範囲とテーマの組み合わせで、問題が 1 問も出なくなる保存は断る。
func TestScopeKeepsQuestions(t *testing.T) {
	e := newEnv(t)
	c, err := e.a.content(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	only := func(music bool) map[string]bool {
		f := map[string]bool{}
		for _, s := range c.skills {
			f[s.ID] = c.isMusic(s.ID) == music
		}
		return f
	}
	refused := func(err error) bool {
		var ce *CodedError
		return errors.As(err, &ce) && ce.Code == "no_topics"
	}
	if err := e.a.SetScope(e.ctx, e.child, only(true)); !refused(err) {
		t.Fatalf("nothing learned, kanji theme, music only: %v", err)
	}
	if on, err := e.a.enabledNew(e.ctx, e.a.St.Q, dbUser(t, e)); err != nil || !on["kanji:湯"] {
		t.Fatalf("a refused scope must not be saved: %v", err)
	}
	// 学習範囲の画面から、テーマも一緒に変える
	if v := e.setTheme(t, ThemeInput{Theme: settings.ThemeMusic, Skills: only(true)}); v.Theme != settings.ThemeMusic || v.Grades[2].Enabled != 0 {
		t.Fatalf("theme with scope: %+v", v)
	}
	n, err := e.a.Next(e.ctx, e.child)
	if err != nil || !strings.HasPrefix(n.Question.SkillID, "music:") {
		t.Fatalf("music expected: %+v %v", n, err)
	}
	if err := e.a.SetScope(e.ctx, e.child, only(false)); !refused(err) {
		t.Fatalf("music theme, kanji only: %v", err)
	}
	if _, err := e.a.SetTheme(e.ctx, e.child, ThemeInput{Theme: settings.ThemeKanji, MusicNewPerDay: 5}); !refused(err) {
		t.Fatalf("kanji theme without kanji: %v", err)
	}
	if d, err := e.a.Dashboard(e.ctx, e.child); err != nil || d.NoQuestions {
		t.Fatalf("music theme has questions: %v", err)
	}
	// データのない 1 年生は、初期値の漢字テーマでは何も出ない → 保護者に知らせる
	low, err := e.a.CreateChild(e.ctx, ChildInput{Name: "いちろう", Grade: 1, Avatar: "cat"})
	if err != nil {
		t.Fatal(err)
	}
	if d, err := e.a.Dashboard(e.ctx, low.ID); err != nil || !d.NoQuestions {
		t.Fatalf("grade 1 has no kanji questions: %v", err)
	}
}

func dbUser(t *testing.T, e *env) db.User {
	t.Helper()
	u, err := e.a.child(e.ctx, e.a.St.Q, e.child)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

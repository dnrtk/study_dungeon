package app

import (
	"slices"
	"testing"

	"kanjidungeon/server/internal/store/db"
)

func (e *env) musicAttempt(t *testing.T, day, skill, typ string, correct, hint bool, ms int64, detail string) {
	t.Helper()
	if _, err := e.a.St.Q.InsertAttempt(e.ctx, db.InsertAttemptParams{ChildID: e.child, ItemID: "x", SkillID: skill, ItemType: typ, Day: day,
		Mode: "drill", Correct: b2i(correct), HintUsed: b2i(hint), DurationMs: ms, Detail: detail, CreatedAt: day}); err != nil {
		t.Fatal(err)
	}
}

// 音の記録: 速くなったか（同じ音の最初と最近）と、苦手な音・まちがえた答え。
func TestMusicReport(t *testing.T) {
	e := newEnv(t)
	if r, err := e.a.MusicReport(e.ctx, e.child); err != nil || len(r.Topics) != 0 {
		t.Fatalf("empty report: %+v %v", r, err)
	}
	const g, a4, c4 = "music:t:G4", "music:t:A4", "music:t:C4"
	e.musicAttempt(t, "2026-11-28", g, "music.learn", true, true, 99000, `{}`) // the lesson is not a test
	for _, ms := range []int64{8000, 600000, 8000, 7000} {                     // one answer with the tablet left alone
		e.musicAttempt(t, "2026-11-28", g, "music.key", true, false, ms, `{}`)
	}
	for i := range 4 {
		e.musicAttempt(t, "2026-12-01", g, "music.name", true, false, 2000+int64(i), `{}`)
	}
	e.musicAttempt(t, "2026-12-01", g, "music.key", true, true, 1, `{"practice":true}`) // names were shown: skipped
	e.musicAttempt(t, "2026-12-01", a4, "music.key", true, false, 3000, `{}`)
	e.musicAttempt(t, "2026-12-01", a4, "music.key", true, true, 100, `{}`) // with a hint: not known, not timed
	e.musicAttempt(t, "2026-12-01", a4, "music.key", false, false, 500, `{"extra":{"picked":[71]}}`)
	e.musicAttempt(t, "2026-12-01", a4, "music.staff", false, false, 500, `{"extra":{"choice":["B4"]}}`)
	e.musicAttempt(t, "2026-12-01", a4, "music.key", false, false, 500, `{"extra":{"picked":[81]}}`)
	for range 3 {
		e.musicAttempt(t, "2026-12-01", c4, "music.key", true, false, 9000, `{}`)
	}
	r, err := e.a.MusicReport(e.ctx, e.child)
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Topics) != 2 || r.Topics[0].ID != "" || r.Topics[1].ID != "music-u02" {
		t.Fatalf("topics %+v", r.Topics)
	}
	all := r.Topics[0]
	if all.Compared != 1 || all.Faster != 1 || all.FirstMs != 8000 || all.RecentMs != 2002 {
		t.Fatalf("compare %+v", all)
	}
	if len(all.Days) != 2 || all.Days[0].MedianMs != 8000 || all.Days[1].Answers != 12 || all.Days[1].Correct != 8 {
		t.Fatalf("days %+v", all.Days)
	}
	if len(r.Skills) != 3 {
		t.Fatalf("skills %+v", r.Skills)
	}
	w, s, ok := r.Skills[0], r.Skills[1], r.Skills[2]
	if w.SkillID != a4 || w.Level != LevelWeak || w.Accuracy != 0.2 || w.RecentMs != 3000 || w.FirstMs != 0 {
		t.Fatalf("weak %+v", w)
	}
	if len(w.Mistakes) != 2 || w.Mistakes[0] != (MusicMistake{"シ", 2}) || w.Mistakes[1].Name != "高さちがいの ラ" {
		t.Fatalf("mistakes %+v", w.Mistakes)
	}
	if s.SkillID != c4 || s.Level != LevelSlow || !s.Slow || w.Slow || ok.SkillID != g || ok.Level != LevelOK || ok.Answers != 8 {
		t.Fatalf("slow %+v ok %+v", s, ok)
	}

	// one note: the values as of each day, altogether and by question form
	tr, err := e.a.MusicTrend(e.ctx, e.child, g)
	if err != nil || len(tr.Forms) != 1 || tr.Forms[0].RecentMs != ok.RecentMs || tr.Forms[0].FirstMs != ok.FirstMs {
		t.Fatalf("trend %+v %v", tr, err)
	}
	if ds := tr.Forms[0].Days; len(ds) != 2 || ds[0].RecentMs != 8000 || ds[1].RecentMs != 2002 || ds[1].Answers != 4 {
		t.Fatalf("trend days %+v", ds)
	}
	if _, err := e.a.MusicTrend(e.ctx, e.child, "kanji:湯"); err != ErrNotFound {
		t.Fatalf("kanji has no trend: %v", err)
	}
}

// 問題の形式ごとの推移: 光った鍵盤 → 楽譜 と 楽譜 → 鍵盤 を分ける。
func TestMusicTrendForms(t *testing.T) {
	e := newEnv(t)
	for _, x := range []struct {
		item, typ string
		ok        bool
	}{{"m-t-G4-key", "music.key", true}, {"m-t-G4-staff-key", "music.staff", false}, {"m-t-G4-staff", "music.staff", true}} {
		if _, err := e.a.St.Q.InsertAttempt(e.ctx, db.InsertAttemptParams{ChildID: e.child, ItemID: x.item, SkillID: "music:t:G4", ItemType: x.typ,
			Day: "2026-12-01", Mode: "drill", Correct: b2i(x.ok), DurationMs: 2000, Detail: "{}", CreatedAt: "2026-12-01"}); err != nil {
			t.Fatal(err)
		}
	}
	tr, err := e.a.MusicTrend(e.ctx, e.child, "music:t:G4")
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, f := range tr.Forms {
		ids = append(ids, f.ID)
	}
	if !slices.Equal(ids, []string{"", "music.key:staff", "music.staff:name", "music.staff:key"}) || tr.Forms[0].Answers != 3 || tr.Forms[3].Accuracy != 0 {
		t.Fatalf("forms %+v", tr.Forms)
	}
}

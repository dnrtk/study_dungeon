package app

import (
	"context"
	"encoding/json"
	"math"
	"sort"
	"strings"

	"kanjidungeon/server/internal/clock"
	"kanjidungeon/server/internal/game"
	"kanjidungeon/server/internal/store/db"
)

// ---------------------------------------------------------------- parent: 音の記録

// Levels of a note in the report.
const (
	LevelWeak = "weak" // まちがえやすい
	LevelSlow = "slow" // 時間がかかる
	LevelOK   = "ok"
	LevelFew  = "few" // not enough answers yet
)

// MusicDay is one point of the daily charts. MedianMs is 0 when nothing was timed.
type MusicDay struct {
	Day      string `json:"day"`
	Answers  int    `json:"answers"`
	Correct  int    `json:"correct"`
	MedianMs int64  `json:"medianMs"`
}

// MusicMistake is what the child answered instead.
type MusicMistake struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

// MusicSkill is one note or chord.
type MusicSkill struct {
	SkillID  string  `json:"skillId"`
	Name     string  `json:"name"`
	TopicID  string  `json:"topicId"`
	Answers  int     `json:"answers"`
	Accuracy float64 `json:"accuracy"` // of the recent answers
	RecentMs int64   `json:"recentMs"` // median of the latest timed answers, 0 = none
	// FirstMs is the median of the first timed answers, 0 while there are too few to compare.
	FirstMs  int64          `json:"firstMs"`
	Mistakes []MusicMistake `json:"mistakes"`
	Level    string         `json:"level"`
	Slow     bool           `json:"slow"` // may come with any level but few
}

// MusicTopic is the report of one unit, or of all of them (ID "").
type MusicTopic struct {
	ID       string     `json:"id"`
	Title    string     `json:"title"`
	Answers  int        `json:"answers"`
	Accuracy float64    `json:"accuracy"`
	Days     []MusicDay `json:"days"`
	// the same notes, first answers against latest answers
	Compared int   `json:"compared"`
	Faster   int   `json:"faster"`
	FirstMs  int64 `json:"firstMs"`
	RecentMs int64 `json:"recentMs"`
}

// MusicReport is GET /parent/children/{id}/music.
type MusicReport struct {
	Day    string           `json:"day"`
	Rules  game.MusicReport `json:"rules"`
	Topics []MusicTopic     `json:"topics"`
	Skills []MusicSkill     `json:"skills"`
}

// MusicForm is the trend of one note in one question form (楽譜 → 鍵盤 …), or in all (ID "").
type MusicForm struct {
	ID       string         `json:"id"`
	Answers  int            `json:"answers"`
	Accuracy float64        `json:"accuracy"`
	FirstMs  int64          `json:"firstMs"`
	RecentMs int64          `json:"recentMs"`
	Days     []MusicFormDay `json:"days"`
}

// MusicFormDay holds the figures of the report as they stood at the end of that day: one note
// gets only a few answers a day, so the values of a single day would jump between 0% and 100%.
type MusicFormDay struct {
	Day      string  `json:"day"`
	Answers  int     `json:"answers"` // of that day
	Accuracy float64 `json:"accuracy"`
	RecentMs int64   `json:"recentMs"`
}

// MusicTrend is GET /parent/children/{id}/music/{skillId}.
type MusicTrend struct {
	Rules game.MusicReport `json:"rules"`
	Forms []MusicForm      `json:"forms"`
}

type musicAnswer struct {
	form    string
	day     string
	correct bool // without a hint
	timed   bool // correct without a hint: its time says how fast the child knows the note
	ms      int64
}

// MusicReport shows how fast and how well the child reads each note.
func (a *App) MusicReport(ctx context.Context, childID int64) (MusicReport, error) {
	d, err := a.loadDay(ctx, a.St.Q, childID)
	if err != nil {
		return MusicReport{}, err
	}
	rows, err := a.St.Q.ListMusicAttempts(ctx, childID)
	if err != nil {
		return MusicReport{}, err
	}
	rules := a.Game.Rewards.Music.Report
	out := MusicReport{Day: d.day, Rules: rules, Topics: []MusicTopic{}, Skills: []MusicSkill{}}

	bySkill, mistakes := musicAnswers(d, rows)
	byTopic := map[string][]musicAnswer{}
	topicOf := map[string][]int{} // indexes into out.Skills
	for _, sk := range d.cache.skills {
		as := bySkill[sk.ID]
		if len(as) == 0 {
			continue
		}
		s := summarizeNote(as, rules)
		s.SkillID, s.Name, s.TopicID, s.Mistakes = sk.ID, sk.Data.Char, sk.UnitID, topMistakes(mistakes[sk.ID], 2)
		out.Skills = append(out.Skills, s)
		for _, t := range []string{"", sk.UnitID} {
			byTopic[t] = append(byTopic[t], as...)
			topicOf[t] = append(topicOf[t], len(out.Skills)-1)
		}
	}
	for t, idx := range topicOf {
		if t == "" {
			continue
		}
		var times []int64
		for _, i := range idx {
			if ms := out.Skills[i].RecentMs; ms > 0 {
				times = append(times, ms)
			}
		}
		usual := float64(median(times))
		for _, i := range idx {
			s := &out.Skills[i]
			st := d.states.states[s.SkillID]
			nigate := st.Nigate
			s.Slow = s.Answers >= rules.MinAnswers && float64(s.RecentMs) > usual*rules.SlowRatio
			switch {
			case nigate || s.Answers >= rules.MinAnswers && s.Accuracy < rules.WeakAccuracy:
				s.Level = LevelWeak
			case s.Answers < rules.MinAnswers:
				s.Level = LevelFew
			case s.Slow:
				s.Level = LevelSlow
			default:
				s.Level = LevelOK
			}
		}
	}

	from := clock.AddDays(d.day, 1-rules.Days)
	add := func(id, title string) {
		if as := byTopic[id]; len(as) > 0 {
			t := summarizeTopic(as, from)
			t.ID, t.Title = id, title
			var first, recent []int64
			for _, i := range topicOf[id] {
				if s := out.Skills[i]; s.FirstMs > 0 {
					t.Compared++
					if s.RecentMs < s.FirstMs {
						t.Faster++
					}
					first, recent = append(first, s.FirstMs), append(recent, s.RecentMs)
				}
			}
			t.FirstMs, t.RecentMs = median(first), median(recent)
			out.Topics = append(out.Topics, t)
		}
	}
	add("", "すべて")
	units := append([]db.Unit{}, d.cache.units...)
	sort.SliceStable(units, func(i, j int) bool { return units[i].ID < units[j].ID })
	for _, u := range units {
		add(u.ID, u.Title)
	}
	rank := map[string]int{LevelWeak: 0, LevelSlow: 1, LevelFew: 2, LevelOK: 3}
	sort.SliceStable(out.Skills, func(i, j int) bool {
		x, y := out.Skills[i], out.Skills[j]
		if x.Level != y.Level {
			return rank[x.Level] < rank[y.Level]
		}
		if x.Accuracy != y.Accuracy {
			return x.Accuracy < y.Accuracy
		}
		return x.RecentMs > y.RecentMs
	})
	return out, nil
}

// musicAnswers picks the answers that say something about each note, oldest first.
func musicAnswers(d *dayCtx, rows []db.ListMusicAttemptsRow) (bySkill map[string][]musicAnswer, mistakes map[string]map[string]int) {
	bySkill, mistakes = map[string][]musicAnswer{}, map[string]map[string]int{}
	for _, r := range rows {
		if d.cache.byID[r.SkillID] == nil || r.ItemType == "music.learn" { // the lesson shows the answer
			continue
		}
		correct := r.Correct == 1
		if r.Override >= 0 {
			correct = r.Override == 1
		}
		det := parseMusicDetail(r.Detail)
		hinted := r.HintUsed == 1
		if correct && hinted && det.Practice {
			continue // ニガテ practice shows the key names by itself: neither known nor missed
		}
		ok := correct && !hinted
		bySkill[r.SkillID] = append(bySkill[r.SkillID], musicAnswer{form: d.cache.musicForm(r.ItemID, r.ItemType), day: r.Day, correct: ok, timed: ok && r.DurationMs > 0, ms: r.DurationMs})
		if !correct {
			if name := det.answered(r.SkillID); name != "" {
				if mistakes[r.SkillID] == nil {
					mistakes[r.SkillID] = map[string]int{}
				}
				mistakes[r.SkillID][name]++
			}
		}
	}
	return bySkill, mistakes
}

// musicForm names a question form by what is shown and what is asked, e.g. "music.key:staff".
func (c *contentCache) musicForm(itemID, itemType string) string {
	var data struct {
		Show string `json:"show"`
	}
	if it := c.items[itemID]; it != nil {
		if err := json.Unmarshal([]byte(it.Data), &data); err != nil {
			data.Show = ""
		}
	}
	return itemType + ":" + data.Show
}

// musicForms is the order of the forms on the page.
var musicForms = []string{"", "music.key:name", "music.key:staff", "music.name:key", "music.name:staff", "music.staff:name", "music.staff:key"}

// MusicTrend shows how one note developed, altogether and by question form.
func (a *App) MusicTrend(ctx context.Context, childID int64, skillID string) (MusicTrend, error) {
	d, err := a.loadDay(ctx, a.St.Q, childID)
	if err != nil {
		return MusicTrend{}, err
	}
	if !d.cache.isMusic(skillID) {
		return MusicTrend{}, ErrNotFound
	}
	rows, err := a.St.Q.ListMusicAttempts(ctx, childID)
	if err != nil {
		return MusicTrend{}, err
	}
	bySkill, _ := musicAnswers(d, rows)
	rules := a.Game.Rewards.Music.Report
	out := MusicTrend{Rules: rules, Forms: []MusicForm{}}
	from := clock.AddDays(d.day, 1-rules.Days)
	for _, form := range musicForms {
		var as []musicAnswer
		for _, x := range bySkill[skillID] {
			if form == "" || x.form == form {
				as = append(as, x)
			}
		}
		if len(as) == 0 {
			continue
		}
		s := summarizeNote(as, rules)
		f := MusicForm{ID: form, Answers: s.Answers, Accuracy: s.Accuracy, FirstMs: s.FirstMs, RecentMs: s.RecentMs, Days: []MusicFormDay{}}
		n := 0
		for i, x := range as {
			n++
			if i+1 < len(as) && as[i+1].day == x.day {
				continue
			}
			if x.day >= from {
				s := summarizeNote(as[:i+1], rules)
				f.Days = append(f.Days, MusicFormDay{Day: x.day, Answers: n, Accuracy: s.Accuracy, RecentMs: s.RecentMs})
			}
			n = 0
		}
		out.Forms = append(out.Forms, f)
	}
	return out, nil
}

func summarizeNote(as []musicAnswer, rules game.MusicReport) MusicSkill {
	s := MusicSkill{Answers: len(as)}
	recent := as[max(0, len(as)-rules.RecentAnswers):]
	s.Accuracy = accuracy(recent)
	var times []int64
	for _, x := range as {
		if x.timed {
			times = append(times, x.ms)
		}
	}
	n := rules.CompareAnswers
	s.RecentMs = median(times[max(0, len(times)-n):])
	if len(times) >= 2*n {
		s.FirstMs = median(times[:n])
	}
	return s
}

// summarizeTopic groups the answers by day (from the given day on for the chart).
func summarizeTopic(as []musicAnswer, from string) MusicTopic {
	t := MusicTopic{Answers: len(as), Accuracy: accuracy(as), Days: []MusicDay{}}
	byDay := map[string][]musicAnswer{}
	for _, x := range as {
		if x.day >= from {
			byDay[x.day] = append(byDay[x.day], x)
		}
	}
	for day, xs := range byDay {
		md := MusicDay{Day: day, Answers: len(xs)}
		var times []int64
		for _, x := range xs {
			if x.correct {
				md.Correct++
			}
			if x.timed {
				times = append(times, x.ms)
			}
		}
		md.MedianMs = median(times)
		t.Days = append(t.Days, md)
	}
	sort.Slice(t.Days, func(i, j int) bool { return t.Days[i].Day < t.Days[j].Day })
	return t
}

func accuracy(as []musicAnswer) float64 {
	n := 0
	for _, x := range as {
		if x.correct {
			n++
		}
	}
	return float64(n) / float64(max(1, len(as)))
}

// median is robust against the one answer where the tablet was left lying around.
func median(xs []int64) int64 {
	if len(xs) == 0 {
		return 0
	}
	s := append([]int64{}, xs...)
	sort.Slice(s, func(i, j int) bool { return s[i] < s[j] })
	m := len(s) / 2
	if len(s)%2 == 1 {
		return s[m]
	}
	return int64(math.Round(float64(s[m-1]+s[m]) / 2))
}

func topMistakes(m map[string]int, n int) []MusicMistake {
	out := []MusicMistake{}
	for name, c := range m {
		out = append(out, MusicMistake{Name: name, Count: c})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].Name < out[j].Name
	})
	return out[:min(n, len(out))]
}

// musicDetail is the part of attempts.detail written by the music.* formats.
type musicDetail struct {
	Practice bool `json:"practice"`
	Extra    struct {
		Picked []int    `json:"picked"` // MIDI numbers of the pressed keys
		Choice []string `json:"choice"` // notes of the chosen option
	} `json:"extra"`
}

func parseMusicDetail(s string) musicDetail {
	var d musicDetail
	if err := json.Unmarshal([]byte(s), &d); err != nil {
		return musicDetail{} // an unreadable detail only loses the "answered instead" hint
	}
	return d
}

var (
	sharpNames = [12]string{"ド", "ド♯", "レ", "レ♯", "ミ", "ファ", "ファ♯", "ソ", "ソ♯", "ラ", "ラ♯", "シ"}
	flatNames  = [12]string{"ド", "レ♭", "レ", "ミ♭", "ミ", "ファ", "ソ♭", "ソ", "ラ♭", "ラ", "シ♭", "シ"}
	noteNames  = map[byte]string{'C': "ド", 'D': "レ", 'E': "ミ", 'F': "ファ", 'G': "ソ", 'A': "ラ", 'B': "シ"}
)

// answered names the wrong answer; "" for わからない.
func (d musicDetail) answered(skillID string) string {
	notes := skillID[strings.LastIndex(skillID, ":")+1:]
	var want, got []string
	for _, n := range strings.FieldsFunc(notes, func(r rune) bool { return r == '-' || r == '+' || r == ',' }) {
		want = append(want, noteName(n))
	}
	names := sharpNames
	if strings.Contains(notes, "b") {
		names = flatNames
	}
	picked := append([]int{}, d.Extra.Picked...)
	sort.Ints(picked)
	for _, m := range picked {
		got = append(got, names[((m%12)+12)%12])
	}
	for _, n := range d.Extra.Choice {
		got = append(got, noteName(n))
	}
	if len(got) == 0 {
		return ""
	}
	name := strings.Join(got, "・")
	if name == strings.Join(want, "・") {
		return "高さちがいの " + name
	}
	return name
}

func noteName(n string) string {
	if n == "" {
		return ""
	}
	s := noteNames[n[0]]
	switch {
	case strings.Contains(n[1:], "#"):
		s += "♯"
	case strings.Contains(n[1:], "b"):
		s += "♭"
	}
	return s
}

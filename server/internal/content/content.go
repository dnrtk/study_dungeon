// Package content imports content packs (YAML) into the database (6.2) and loads game data.
package content

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"

	"kanjidungeon/server/internal/store"
	"kanjidungeon/server/internal/store/db"
)

// Pack is the YAML pack format.
type Pack struct {
	Pack         string            `yaml:"pack"`
	Version      int64             `yaml:"version"`
	Subject      string            `yaml:"subject"`
	SubjectTitle string            `yaml:"subject_title"`
	Course       Course            `yaml:"course"`
	RadicalTypes map[string]string `yaml:"radical_types"`
	Units        []Unit            `yaml:"units"`
	Skills       []Skill           `yaml:"skills"`
	Items        []Item            `yaml:"items"`
}

type Course struct {
	ID    string `yaml:"id"`
	Grade int64  `yaml:"grade"`
	Title string `yaml:"title"`
}

type Unit struct {
	ID     string   `yaml:"id"`
	Title  string   `yaml:"title"`
	Skills []string `yaml:"skills"`
}

type Readings struct {
	On  []string `yaml:"on" json:"on"`
	Kun []string `yaml:"kun" json:"kun"`
}

type Skill struct {
	ID         string   `yaml:"id"`
	Char       string   `yaml:"char"`
	Grade      int64    `yaml:"grade"`
	Radical    string   `yaml:"radical"`
	Readings   Readings `yaml:"readings"`
	StrokeData string   `yaml:"stroke_data"`
	Strokes    int      `yaml:"strokes"`
	Parts      []string `yaml:"parts"`
}

type Item struct {
	ID       string         `yaml:"id"`
	Type     string         `yaml:"type"`
	Skills   []string       `yaml:"skills"`
	Prompt   string         `yaml:"prompt"`
	Answer   []string       `yaml:"answer"`
	Reviewed bool           `yaml:"reviewed"`
	Data     map[string]any `yaml:"data"`
}

// SkillData is stored as JSON in skills.data.
type SkillData struct {
	Char     string   `json:"char"`
	Readings Readings `json:"readings"`
	Parts    []string `json:"parts"`
	Strokes  int      `json:"strokes"`
}

// ParsePack decodes a pack.
func ParsePack(data []byte) (Pack, error) {
	var p Pack
	if err := yaml.Unmarshal(data, &p); err != nil {
		return p, fmt.Errorf("content: yaml: %w", err)
	}
	if p.Pack == "" || p.Version <= 0 || p.Course.ID == "" || p.Subject == "" {
		return p, fmt.Errorf("content: pack, version, subject and course.id are required")
	}
	ids := map[string]bool{}
	for _, s := range p.Skills {
		if s.ID == "" || ids[s.ID] {
			return p, fmt.Errorf("content: missing or duplicate skill id %q", s.ID)
		}
		ids[s.ID] = true
	}
	for _, it := range p.Items {
		if it.ID == "" || len(it.Skills) == 0 {
			return p, fmt.Errorf("content: item %q needs id and skills", it.ID)
		}
		for _, s := range it.Skills {
			if !ids[s] {
				return p, fmt.Errorf("content: item %s refers to unknown skill %s", it.ID, s)
			}
		}
	}
	return p, nil
}

// Import upserts a pack. Learning history is never touched; parent edits to items and unit
// titles survive re-imports; items removed from the pack stay in the database.
func Import(ctx context.Context, st *store.Store, p Pack, source string, now time.Time) error {
	ts := store.Now(now)
	return st.Tx(ctx, func(q *db.Queries) error {
		title := p.SubjectTitle
		if title == "" {
			title = p.Subject
		}
		if err := q.UpsertSubject(ctx, db.UpsertSubjectParams{ID: p.Subject, Title: title}); err != nil {
			return err
		}
		meta, err := json.Marshal(map[string]any{"radicalTypes": p.RadicalTypes})
		if err != nil {
			return err
		}
		if err := q.UpsertPack(ctx, db.UpsertPackParams{ID: p.Pack, Version: p.Version, SubjectID: p.Subject, Source: source, ImportedAt: ts, Meta: string(meta)}); err != nil {
			return err
		}
		if err := q.UpsertCourse(ctx, db.UpsertCourseParams{ID: p.Course.ID, SubjectID: p.Subject, PackID: p.Pack, Grade: p.Course.Grade, Title: p.Course.Title}); err != nil {
			return err
		}
		unitOf := map[string]string{}
		for i, u := range p.Units {
			if err := q.UpsertUnit(ctx, db.UpsertUnitParams{ID: u.ID, CourseID: p.Course.ID, Title: u.Title, Sort: int64(i)}); err != nil {
				return err
			}
			for _, s := range u.Skills {
				unitOf[s] = u.ID
			}
		}
		for i, s := range p.Skills {
			data, err := json.Marshal(SkillData{Char: s.Char, Readings: s.Readings, Parts: s.Parts, Strokes: s.Strokes})
			if err != nil {
				return err
			}
			label := s.Char
			if label == "" {
				label = s.ID
			}
			if err := q.UpsertSkill(ctx, db.UpsertSkillParams{
				ID: s.ID, CourseID: p.Course.ID, UnitID: unitOf[s.ID], Sort: int64(i), Label: label, Grade: s.Grade,
				Radical: s.Radical, MonsterType: p.RadicalTypes[s.Radical], StrokeData: s.StrokeData, Data: string(data),
			}); err != nil {
				return err
			}
		}
		for _, it := range p.Items {
			ans, err := json.Marshal(it.Answer)
			if err != nil {
				return err
			}
			data := "{}"
			if it.Data != nil {
				b, err := json.Marshal(it.Data)
				if err != nil {
					return err
				}
				data = string(b)
			}
			if err := q.UpsertItemFromPack(ctx, db.UpsertItemFromPackParams{
				ID: it.ID, PackID: p.Pack, Type: it.Type, Prompt: it.Prompt, Answer: string(ans), Data: data,
				Reviewed: b2i(it.Reviewed), UpdatedAt: ts,
			}); err != nil {
				return err
			}
			if err := q.DeleteItemSkills(ctx, it.ID); err != nil {
				return err
			}
			for pos, s := range it.Skills {
				if err := q.InsertItemSkill(ctx, db.InsertItemSkillParams{ItemID: it.ID, SkillID: s, Pos: int64(pos)}); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

func b2i(b bool) int64 {
	if b {
		return 1
	}
	return 0
}

// ImportDir imports every content/packs/*/pack.yaml whose version is newer than the stored one
// (or all of them when force is set). Returns the imported pack IDs.
func ImportDir(ctx context.Context, st *store.Store, dir string, force bool, now time.Time) ([]string, error) {
	matches, err := filepath.Glob(filepath.Join(dir, "*", "pack.yaml"))
	if err != nil {
		return nil, fmt.Errorf("content: glob: %w", err)
	}
	sort.Strings(matches)
	var done []string
	for _, m := range matches {
		raw, err := os.ReadFile(m)
		if err != nil {
			return done, fmt.Errorf("content: read %s: %w", m, err)
		}
		p, err := ParsePack(raw)
		if err != nil {
			return done, fmt.Errorf("%s: %w", m, err)
		}
		if !force {
			cur, err := st.Q.GetPack(ctx, p.Pack)
			if err == nil && cur.Version >= p.Version {
				continue
			}
			if err != nil && !store.IsNotFound(err) {
				return done, err
			}
		}
		if err := Import(ctx, st, p, strings.TrimPrefix(filepath.ToSlash(m), filepath.ToSlash(dir)+"/"), now); err != nil {
			return done, fmt.Errorf("content: import %s: %w", p.Pack, err)
		}
		done = append(done, p.Pack)
	}
	return done, nil
}

// Package game holds rewards, the ledger, eggs, monsters, dungeon progress and the shop.
// All numbers come from content/game/*.json (CLAUDE.md rule 4).
package game

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
)

type Grant struct {
	Coins    int `json:"coins"`
	Exp      int `json:"exp"`
	EggSteps int `json:"eggSteps"`
	Eggs     int `json:"eggs"`
	RareEggs int `json:"rareEggs"`
	Medals   int `json:"medals"`
}

type Rewards struct {
	Correct            Grant `json:"correct"`
	ThreeStarBonus     Grant `json:"threeStarBonus"`
	ManaPerStar        int   `json:"manaPerStar"`
	Practice           Grant `json:"practice"`
	Quota              Grant `json:"quota"`
	ExtraCorrectFunMin int   `json:"extraCorrectFunMin"`
	BossWin            Grant `json:"bossWin"`
	Perfect            Grant `json:"perfect"`
	NigateOvercome     Grant `json:"nigateOvercome"`
	CardGold           Grant `json:"cardGold"`
	Streak7            Grant `json:"streak7"`
	WeeklyTickets      int   `json:"weeklyTickets"`
	MaxTickets         int   `json:"maxTickets"`
	EggStepsToHatch    int   `json:"eggStepsToHatch"`
	StarterEggs        int   `json:"starterEggs"`
	Music              Sets  `json:"music"`
}

// Sets are the rewards for short questions asked in sets: a whole set earns what one kanji
// question earns, so nothing is granted per question.
type Sets struct {
	QuestionsPerSet int         `json:"questionsPerSet"`
	PassCorrect     int         `json:"passCorrect"`
	MaxExtraSets    int         `json:"maxExtraSets"`
	NigateOvercome  Grant       `json:"nigateOvercome"`
	CardGold        Grant       `json:"cardGold"`
	Report          MusicReport `json:"report"`
}

// MusicReport are the thresholds of the parent page 音の記録.
type MusicReport struct {
	Days           int     `json:"days"`           // length of the daily charts
	RecentAnswers  int     `json:"recentAnswers"`  // accuracy looks at this many answers
	MinAnswers     int     `json:"minAnswers"`     // fewer answers: no verdict yet
	WeakAccuracy   float64 `json:"weakAccuracy"`   // below: まちがえやすい
	CompareAnswers int     `json:"compareAnswers"` // first n against latest n
	SlowRatio      float64 `json:"slowRatio"`      // times the topic's median: 時間がかかる
}

// Stars of a completed set: all correct ★3, passed ★2, otherwise ★1.
func (s Sets) Stars(right, size int) int {
	switch {
	case right >= size:
		return 3
	case right >= s.PassCorrect:
		return 2
	}
	return 1
}

type Balance struct {
	ExpToNext struct {
		Base     int `json:"base"`
		PerLevel int `json:"perLevel"`
	} `json:"expToNext"`
	MaxLevel             int       `json:"maxLevel"`
	EvolveLevels         []int     `json:"evolveLevels"`
	StatGrowthPerLevel   float64   `json:"statGrowthPerLevel"`
	StageStatBonus       []float64 `json:"stageStatBonus"`
	RadicalBonusPerGold  float64   `json:"radicalBonusPerGold"`
	RadicalBonusMax      float64   `json:"radicalBonusMax"`
	TypeStrongMultiplier float64   `json:"typeStrongMultiplier"`
	TypeWeakMultiplier   float64   `json:"typeWeakMultiplier"`
}

type Stats struct {
	HP  int `json:"hp"`
	Atk int `json:"atk"`
	Def int `json:"def"`
	Spd int `json:"spd"`
}

type Species struct {
	ID    string            `json:"id"`
	Type  string            `json:"type"`
	Rare  bool              `json:"rare"`
	Names []string          `json:"names"`
	Parts []json.RawMessage `json:"parts"`
	Stats Stats             `json:"stats"`
	Skill struct {
		Name  string `json:"name"`
		Power int    `json:"power"`
	} `json:"skill"`
}

type SpeciesFile struct {
	Starters map[string]string `json:"starters"`
	Species  []Species         `json:"species"`
}

type ShopItem struct {
	ID    string  `json:"id"`
	Name  string  `json:"name"`
	Price int     `json:"price"`
	Kind  string  `json:"kind"`
	Value float64 `json:"value"`
}

type Dungeon struct {
	BossEvery       int `json:"bossEvery"`
	CheckpointEvery int `json:"checkpointEvery"`
	CoinCapPerFloor struct {
		Base     int `json:"base"`
		PerFloor int `json:"perFloor"`
	} `json:"coinCapPerFloor"`
	ItemCapPerFloor int `json:"itemCapPerFloor"`
	ExpCapPerFloor  struct {
		Base     int `json:"base"`
		PerFloor int `json:"perFloor"`
	} `json:"expCapPerFloor"`
	Magic struct {
		ManaCost int `json:"manaCost"`
	} `json:"magic"`
}

type Types struct {
	Order []string `json:"order"`
	Types map[string]struct {
		Name   string `json:"name"`
		Strong string `json:"strong"`
	} `json:"types"`
}

// Data is all game configuration.
type Data struct {
	Rewards Rewards
	Balance Balance
	Species SpeciesFile
	Shop    []ShopItem
	Dungeon Dungeon
	Types   Types
	byID    map[string]Species
}

func readJSON(dir, name string, v any) error {
	b, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		return fmt.Errorf("game: read %s: %w", name, err)
	}
	if err := json.Unmarshal(b, v); err != nil {
		return fmt.Errorf("game: parse %s: %w", name, err)
	}
	return nil
}

// Load reads content/game.
func Load(dir string) (*Data, error) {
	d := &Data{}
	var shop struct {
		Items []ShopItem `json:"items"`
	}
	for name, v := range map[string]any{
		"rewards.json": &d.Rewards, "balance.json": &d.Balance, "species.json": &d.Species,
		"shop.json": &shop, "dungeon.json": &d.Dungeon, "types.json": &d.Types,
	} {
		if err := readJSON(dir, name, v); err != nil {
			return nil, err
		}
	}
	d.Shop = shop.Items
	d.byID = map[string]Species{}
	for _, s := range d.Species.Species {
		d.byID[s.ID] = s
	}
	if len(d.Species.Species) == 0 || d.Rewards.EggStepsToHatch <= 0 || d.Rewards.Music.QuestionsPerSet <= 0 || d.Rewards.Music.Report.CompareAnswers <= 0 {
		return nil, fmt.Errorf("game: incomplete data in %s", dir)
	}
	return d, nil
}

// SpeciesByID looks up a species.
func (d *Data) SpeciesByID(id string) (Species, bool) {
	s, ok := d.byID[id]
	return s, ok
}

// ShopItem looks up a shop item.
func (d *Data) ShopItem(id string) (ShopItem, bool) {
	for _, it := range d.Shop {
		if it.ID == id {
			return it, true
		}
	}
	return ShopItem{}, false
}

// ExpToNext is the exp needed to go from level to level+1.
func (d *Data) ExpToNext(level int) int {
	return d.Balance.ExpToNext.Base + d.Balance.ExpToNext.PerLevel*level
}

// Stage returns the evolution stage (0, 1, 2) for a level.
func (d *Data) Stage(level int) int {
	st := 0
	for _, l := range d.Balance.EvolveLevels {
		if level >= l {
			st++
		}
	}
	return min(st, 2)
}

// StatsAt computes stats at a level, with the radical bonus (gold cards of the same type).
func (d *Data) StatsAt(sp Species, level int, goldOfType int) Stats {
	stage := d.Stage(level)
	sb := 1.0
	if stage < len(d.Balance.StageStatBonus) {
		sb = d.Balance.StageStatBonus[stage]
	}
	bonus := 1 + math.Min(d.Balance.RadicalBonusMax, d.Balance.RadicalBonusPerGold*float64(goldOfType))
	f := (1 + d.Balance.StatGrowthPerLevel*float64(level-1)) * sb * bonus
	return Stats{
		HP:  int(math.Round(float64(sp.Stats.HP) * f)),
		Atk: int(math.Round(float64(sp.Stats.Atk) * f)),
		Def: int(math.Round(float64(sp.Stats.Def) * f)),
		Spd: int(math.Round(float64(sp.Stats.Spd) * f)),
	}
}

// RadicalBonus is the stat bonus ratio for a number of gold cards.
func (d *Data) RadicalBonus(goldOfType int) float64 {
	return math.Min(d.Balance.RadicalBonusMax, d.Balance.RadicalBonusPerGold*float64(goldOfType))
}

// FloorCaps are the server-side limits for one dungeon floor (7.3).
func (d *Data) FloorCaps(floor int) (coins, items, exp int) {
	coins = d.Dungeon.CoinCapPerFloor.Base + d.Dungeon.CoinCapPerFloor.PerFloor*floor
	exp = d.Dungeon.ExpCapPerFloor.Base + d.Dungeon.ExpCapPerFloor.PerFloor*floor
	return coins, d.Dungeon.ItemCapPerFloor, exp
}

package game

import (
	"context"
	"fmt"
	"math/rand/v2"
	"time"

	"kanjidungeon/server/internal/store"
	"kanjidungeon/server/internal/store/db"
)

// Ledger kinds. wallet columns must always equal the ledger sums for coin/ticket/medal.
const (
	KindCoin   = "coin"
	KindTicket = "ticket"
	KindMedal  = "medal"
	KindExp    = "exp"
	KindEgg    = "egg"
	KindItem   = "item"
	KindMana   = "mana"
)

// Event is something the child app celebrates.
type Event struct {
	Type   string         `json:"type"`
	Params map[string]any `json:"params,omitempty"`
}

// Ctx carries what every ledger write needs.
type Ctx struct {
	Q       *db.Queries
	ChildID int64
	Day     string
	Now     time.Time
	Rand    *rand.Rand
}

func (c Ctx) wallet(ctx context.Context) (db.Wallet, error) {
	w, err := c.Q.GetWallet(ctx, c.ChildID)
	if store.IsNotFound(err) {
		return db.Wallet{ChildID: c.ChildID}, nil
	}
	return w, err
}

// Add records a ledger entry and updates the wallet in the same transaction.
func (c Ctx) Add(ctx context.Context, kind string, amount int, reason string, attemptID int64, ref string) error {
	if amount == 0 {
		return nil
	}
	if err := c.Q.InsertLedger(ctx, db.InsertLedgerParams{
		ChildID: c.ChildID, Day: c.Day, Kind: kind, Amount: int64(amount), Reason: reason, AttemptID: attemptID, Ref: ref, CreatedAt: store.Now(c.Now),
	}); err != nil {
		return fmt.Errorf("ledger: %w", err)
	}
	if kind != KindCoin && kind != KindTicket && kind != KindMedal {
		return nil
	}
	w, err := c.wallet(ctx)
	if err != nil {
		return err
	}
	switch kind {
	case KindCoin:
		w.Coins += int64(amount)
	case KindTicket:
		w.Tickets += int64(amount)
	case KindMedal:
		w.Medals += int64(amount)
	}
	if w.Coins < 0 || w.Tickets < 0 {
		return ErrNotEnough
	}
	return c.Q.UpsertWallet(ctx, db.UpsertWalletParams{ChildID: c.ChildID, Coins: w.Coins, Tickets: w.Tickets, Medals: w.Medals})
}

// ErrNotEnough is returned when a purchase would make the balance negative.
var ErrNotEnough = fmt.Errorf("not enough")

// Apply grants a reward bundle. Exp goes to the partner monster.
func (c Ctx) Apply(ctx context.Context, d *Data, g Grant, reason string, attemptID int64) ([]Event, error) {
	var events []Event
	if err := c.Add(ctx, KindCoin, g.Coins, reason, attemptID, ""); err != nil {
		return nil, err
	}
	if err := c.Add(ctx, KindMedal, g.Medals, reason, attemptID, ""); err != nil {
		return nil, err
	}
	if g.Exp > 0 {
		ev, err := c.PartnerExp(ctx, d, g.Exp, reason, attemptID)
		if err != nil {
			return nil, err
		}
		events = append(events, ev...)
	}
	if g.EggSteps > 0 {
		ev, err := c.StepEggs(ctx, g.EggSteps)
		if err != nil {
			return nil, err
		}
		events = append(events, ev...)
	}
	for i := 0; i < g.Eggs; i++ {
		ev, err := c.GiveEgg(ctx, d, false, reason, "")
		if err != nil {
			return nil, err
		}
		events = append(events, ev)
	}
	for i := 0; i < g.RareEggs; i++ {
		ev, err := c.GiveEgg(ctx, d, true, reason, "")
		if err != nil {
			return nil, err
		}
		events = append(events, ev)
	}
	return events, nil
}

// PartnerExp gives exp to the あいぼう.
func (c Ctx) PartnerExp(ctx context.Context, d *Data, amount int, reason string, attemptID int64) ([]Event, error) {
	ms, err := c.Q.ListMonsters(ctx, c.ChildID)
	if err != nil {
		return nil, err
	}
	for _, m := range ms {
		if m.IsPartner == 1 {
			if err := c.Add(ctx, KindExp, amount, reason, attemptID, fmt.Sprintf("monster:%d", m.ID)); err != nil {
				return nil, err
			}
			return c.GrowMonster(ctx, d, m, amount)
		}
	}
	return nil, nil
}

// GrowMonster adds exp, handles level-ups and evolutions.
func (c Ctx) GrowMonster(ctx context.Context, d *Data, m db.Monster, amount int) ([]Event, error) {
	level := int(m.Level)
	exp := int(m.Exp) + amount
	var events []Event
	for level < d.Balance.MaxLevel && exp >= d.ExpToNext(level) {
		exp -= d.ExpToNext(level)
		before := d.Stage(level)
		level++
		events = append(events, Event{Type: "level_up", Params: map[string]any{"monsterId": m.ID, "level": level}})
		if d.Stage(level) > before {
			events = append(events, Event{Type: "evolve", Params: map[string]any{"monsterId": m.ID, "species": m.Species, "stage": d.Stage(level)}})
		}
	}
	if level >= d.Balance.MaxLevel {
		exp = 0
	}
	if err := c.Q.UpdateMonsterGrowth(ctx, db.UpdateMonsterGrowthParams{Level: int64(level), Exp: int64(exp), ID: m.ID}); err != nil {
		return nil, err
	}
	return events, nil
}

// GiveEgg gives an egg whose type is known immediately (no gacha, 5.5).
func (c Ctx) GiveEgg(ctx context.Context, d *Data, rare bool, source, typ string) (Event, error) {
	if typ == "" {
		typ = d.Types.Order[c.Rand.IntN(len(d.Types.Order))]
	}
	e, err := c.Q.InsertEgg(ctx, db.InsertEggParams{ChildID: c.ChildID, Type: typ, Rare: b2i(rare), StepsNeeded: int64(d.Rewards.EggStepsToHatch), Source: source, CreatedAt: store.Now(c.Now)})
	if err != nil {
		return Event{}, err
	}
	if err := c.Add(ctx, KindEgg, 1, source, 0, fmt.Sprintf("egg:%d", e.ID)); err != nil {
		return Event{}, err
	}
	return Event{Type: "egg", Params: map[string]any{"eggId": e.ID, "type": typ, "rare": rare}}, nil
}

// StepEggs advances the oldest egg that is still warming up.
func (c Ctx) StepEggs(ctx context.Context, steps int) ([]Event, error) {
	eggs, err := c.Q.ListEggs(ctx, c.ChildID)
	if err != nil {
		return nil, err
	}
	for _, e := range eggs {
		if e.Steps >= e.StepsNeeded {
			continue
		}
		n := min(e.StepsNeeded, e.Steps+int64(steps))
		if err := c.Q.SetEggSteps(ctx, db.SetEggStepsParams{Steps: n, ID: e.ID}); err != nil {
			return nil, err
		}
		if n >= e.StepsNeeded {
			return []Event{{Type: "egg_ready", Params: map[string]any{"eggId": e.ID, "type": e.Type}}}, nil
		}
		return nil, nil
	}
	return nil, nil
}

// Hatch turns a ready egg into a monster. The species is chosen among the egg's type.
func (c Ctx) Hatch(ctx context.Context, d *Data, eggID int64) (db.Monster, error) {
	e, err := c.Q.GetEgg(ctx, db.GetEggParams{ID: eggID, ChildID: c.ChildID})
	if err != nil {
		return db.Monster{}, err
	}
	if e.HatchedAt != "" || e.Steps < e.StepsNeeded {
		return db.Monster{}, fmt.Errorf("egg not ready")
	}
	var pool []Species
	for _, s := range d.Species.Species {
		if s.Type == e.Type && s.Rare == (e.Rare == 1) {
			pool = append(pool, s)
		}
	}
	if len(pool) == 0 {
		return db.Monster{}, fmt.Errorf("no species for type %s", e.Type)
	}
	// Prefer species the child does not have yet, so the collection grows.
	ms, err := c.Q.ListMonsters(ctx, c.ChildID)
	if err != nil {
		return db.Monster{}, err
	}
	owned := map[string]bool{}
	for _, m := range ms {
		owned[m.Species] = true
	}
	var fresh []Species
	for _, s := range pool {
		if !owned[s.ID] {
			fresh = append(fresh, s)
		}
	}
	if len(fresh) > 0 {
		pool = fresh
	}
	sp := pool[c.Rand.IntN(len(pool))]
	return c.NewMonster(ctx, sp.ID, eggID)
}

// NewMonster creates a monster; the first one becomes the partner and joins the party.
func (c Ctx) NewMonster(ctx context.Context, speciesID string, eggID int64) (db.Monster, error) {
	ms, err := c.Q.ListMonsters(ctx, c.ChildID)
	if err != nil {
		return db.Monster{}, err
	}
	partner := int64(0)
	if len(ms) == 0 {
		partner = 1
	}
	slot := int64(-1)
	used := map[int64]bool{}
	for _, m := range ms {
		if m.PartySlot >= 0 {
			used[m.PartySlot] = true
		}
	}
	for s := int64(0); s < 3; s++ {
		if !used[s] {
			slot = s
			break
		}
	}
	m, err := c.Q.InsertMonster(ctx, db.InsertMonsterParams{ChildID: c.ChildID, Species: speciesID, IsPartner: partner, PartySlot: slot, CreatedAt: store.Now(c.Now)})
	if err != nil {
		return db.Monster{}, err
	}
	if eggID > 0 {
		if err := c.Q.HatchEgg(ctx, db.HatchEggParams{HatchedAt: store.Now(c.Now), MonsterID: m.ID, ID: eggID}); err != nil {
			return db.Monster{}, err
		}
	}
	return m, nil
}

func b2i(b bool) int64 {
	if b {
		return 1
	}
	return 0
}

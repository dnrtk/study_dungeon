package app

import (
	"context"
	"sort"

	"kanjidungeon/server/internal/game"
	"kanjidungeon/server/internal/store"
	"kanjidungeon/server/internal/store/db"
)

// RunStart is returned when a dungeon run begins. The battle runs on the tablet with this seed.
type RunStart struct {
	RunID      int64            `json:"runId"`
	Seed       int64            `json:"seed"`
	StartFloor int              `json:"startFloor"`
	Party      []MonsterView    `json:"party"`
	Mana       int              `json:"mana"`
	Inventory  map[string]int64 `json:"inventory"`
}

// StartRun begins an adventure from a checkpoint or the saved floor.
func (a *App) StartRun(ctx context.Context, childID int64, startFloor int) (RunStart, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var rs RunStart
	err := a.St.Tx(ctx, func(q *db.Queries) error {
		d, err := a.loadDay(ctx, q, childID)
		if err != nil {
			return err
		}
		dp, err := q.GetDungeonProgress(ctx, childID)
		if err != nil && !store.IsNotFound(err) {
			return err
		}
		allowed := map[int]bool{}
		for _, c := range a.checkpoints(int(dp.Deepest)) {
			allowed[c] = true
		}
		if dp.ResumeFloor > 0 {
			allowed[int(dp.ResumeFloor)] = true
		}
		if !allowed[startFloor] {
			return coded(400, "bad_floor", "cannot start from this floor")
		}
		ms, err := q.ListMonsters(ctx, childID)
		if err != nil {
			return err
		}
		gold := a.goldByType(ctx, d)
		for _, m := range ms {
			if m.PartySlot >= 0 {
				rs.Party = append(rs.Party, a.monsterView(m, gold))
			}
		}
		if len(rs.Party) == 0 {
			return coded(409, "no_party", "no monsters in the party")
		}
		sort.Slice(rs.Party, func(i, j int) bool { return rs.Party[i].PartySlot < rs.Party[j].PartySlot })
		seed := int64(a.rnd.Uint32())
		run, err := q.InsertRun(ctx, db.InsertRunParams{ChildID: childID, Seed: seed, StartFloor: int64(startFloor), Floor: int64(startFloor), StartedAt: store.Now(a.Clock.Now())})
		if err != nil {
			return err
		}
		rs.RunID, rs.Seed, rs.StartFloor = run.ID, seed, startFloor
		if rs.Mana, err = a.manaAvailable(ctx, q, childID, d.day); err != nil {
			return err
		}
		inv, err := q.ListInventory(ctx, childID)
		if err != nil {
			return err
		}
		rs.Inventory = map[string]int64{}
		for _, i := range inv {
			rs.Inventory[i.Item] = i.Qty
		}
		return nil
	})
	return rs, err
}

// FloorInput is the result of one floor computed on the tablet.
type FloorInput struct {
	Floor      int            `json:"floor"`
	Outcome    string         `json:"outcome"` // cleared | wiped | quit | timeup
	Coins      int            `json:"coins"`
	Exp        int            `json:"exp"`
	ManaUsed   int            `json:"manaUsed"`
	ItemsFound map[string]int `json:"itemsFound"`
	ItemsUsed  map[string]int `json:"itemsUsed"`
}

// FloorResult is the server's answer (after caps).
type FloorResult struct {
	Coins     int            `json:"coins"`
	Exp       int            `json:"exp"`
	Items     map[string]int `json:"items"`
	Deepest   int            `json:"deepest"`
	NextFloor int            `json:"nextFloor"`
	Status    string         `json:"status"`
	Events    []game.Event   `json:"events"`
}

// SubmitFloor records a floor. Coins/items/exp are capped server-side (7.3); nothing is lost
// on a wipe (5.4).
func (a *App) SubmitFloor(ctx context.Context, childID, runID int64, in FloorInput) (FloorResult, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	fr := FloorResult{Events: []game.Event{}}
	err := a.St.Tx(ctx, func(q *db.Queries) error {
		run, err := q.GetRun(ctx, db.GetRunParams{ID: runID, ChildID: childID})
		if err != nil {
			return ErrNotFound
		}
		if run.Status != "active" || int(run.Floor) != in.Floor {
			return coded(409, "stale_floor", "floor already recorded")
		}
		day := a.Today(ctx)
		gc := game.Ctx{Q: q, ChildID: childID, Day: day, Now: a.Clock.Now(), Rand: a.rnd}
		coinCap, itemCap, expCap := a.Game.FloorCaps(in.Floor)
		fr.Coins = min(max(0, in.Coins), coinCap)
		fr.Exp = min(max(0, in.Exp), expCap)
		fr.Items = map[string]int{}
		left := itemCap
		keys := make([]string, 0, len(in.ItemsFound))
		for k := range in.ItemsFound {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			if _, ok := a.Game.ShopItem(k); !ok || left <= 0 {
				continue
			}
			n := min(max(0, in.ItemsFound[k]), left)
			left -= n
			if n > 0 {
				fr.Items[k] = n
				if err := q.AddInventory(ctx, db.AddInventoryParams{ChildID: childID, Item: k, Qty: int64(n)}); err != nil {
					return err
				}
				if err := gc.Add(ctx, game.KindItem, n, "dungeon", 0, k); err != nil {
					return err
				}
			}
		}
		for k, n := range in.ItemsUsed {
			if n <= 0 {
				continue
			}
			have, err := q.GetInventoryQty(ctx, db.GetInventoryQtyParams{ChildID: childID, Item: k})
			if err != nil {
				continue
			}
			use := min(int64(n), have)
			if use > 0 {
				if err := q.AddInventory(ctx, db.AddInventoryParams{ChildID: childID, Item: k, Qty: -use}); err != nil {
					return err
				}
				if err := gc.Add(ctx, game.KindItem, -int(use), "dungeon_use", 0, k); err != nil {
					return err
				}
			}
		}
		if in.ManaUsed > 0 {
			avail, err := a.manaAvailable(ctx, q, childID, day)
			if err != nil {
				return err
			}
			u, err := a.usageRow(ctx, q, childID, day)
			if err != nil {
				return err
			}
			u.ManaSpent += int64(min(in.ManaUsed, avail))
			if err := saveUsage(ctx, q, u); err != nil {
				return err
			}
		}
		if err := gc.Add(ctx, game.KindCoin, fr.Coins, "dungeon", 0, ""); err != nil {
			return err
		}
		if fr.Exp > 0 {
			ms, err := q.ListMonsters(ctx, childID)
			if err != nil {
				return err
			}
			for _, m := range ms {
				if m.PartySlot < 0 {
					continue
				}
				if err := gc.Add(ctx, game.KindExp, fr.Exp, "dungeon", 0, ""); err != nil {
					return err
				}
				ev, err := gc.GrowMonster(ctx, a.Game, m, fr.Exp)
				if err != nil {
					return err
				}
				fr.Events = append(fr.Events, ev...)
			}
		}
		dp, err := q.GetDungeonProgress(ctx, childID)
		if err != nil && !store.IsNotFound(err) {
			return err
		}
		status := "active"
		next := in.Floor
		switch in.Outcome {
		case "cleared":
			if int64(in.Floor) > dp.Deepest {
				dp.Deepest = int64(in.Floor)
				fr.Events = append(fr.Events, game.Event{Type: "deepest", Params: map[string]any{"floor": in.Floor}})
			}
			next = in.Floor + 1
			dp.ResumeFloor = int64(next)
		case "wiped":
			status = "wiped"
			cps := a.checkpoints(int(dp.Deepest))
			cp := 1
			for _, c := range cps {
				if c <= in.Floor {
					cp = c
				}
			}
			dp.ResumeFloor = int64(cp)
			next = cp
		case "quit", "timeup":
			status = "ended"
			dp.ResumeFloor = int64(in.Floor)
		default:
			return coded(400, "bad_request", "unknown outcome")
		}
		if err := q.UpsertDungeonProgress(ctx, db.UpsertDungeonProgressParams{ChildID: childID, Deepest: dp.Deepest, ResumeFloor: dp.ResumeFloor, Data: "{}"}); err != nil {
			return err
		}
		ended := ""
		if status != "active" {
			ended = store.Now(a.Clock.Now())
		}
		if err := q.UpdateRun(ctx, db.UpdateRunParams{Floor: int64(next), Status: status, Coins: run.Coins + int64(fr.Coins), EndedAt: ended, ID: run.ID}); err != nil {
			return err
		}
		fr.Deepest, fr.NextFloor, fr.Status = int(dp.Deepest), next, status
		return nil
	})
	return fr, err
}

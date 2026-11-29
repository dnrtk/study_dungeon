-- name: GetWallet :one
SELECT * FROM wallet WHERE child_id = ?;

-- name: UpsertWallet :exec
INSERT INTO wallet (child_id, coins, tickets, medals) VALUES (?, ?, ?, ?)
ON CONFLICT (child_id) DO UPDATE SET coins = excluded.coins, tickets = excluded.tickets, medals = excluded.medals;

-- name: InsertLedger :exec
INSERT INTO reward_ledger (child_id, day, kind, amount, reason, attempt_id, ref, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?);

-- name: SumLedger :one
SELECT CAST(COALESCE(SUM(amount), 0) AS INTEGER) FROM reward_ledger WHERE child_id = ? AND kind = ?;

-- name: SumLedgerDay :one
SELECT CAST(COALESCE(SUM(amount), 0) AS INTEGER) FROM reward_ledger WHERE child_id = ? AND kind = ? AND day = ?;

-- name: ListLedger :many
SELECT * FROM reward_ledger WHERE child_id = ? ORDER BY id DESC LIMIT ?;

-- ------------------------------------------------------------ monsters

-- name: ListMonsters :many
SELECT * FROM monsters WHERE child_id = ? ORDER BY id;

-- name: GetMonster :one
SELECT * FROM monsters WHERE id = ? AND child_id = ?;

-- name: InsertMonster :one
INSERT INTO monsters (child_id, species, nickname, level, exp, is_partner, party_slot, created_at)
VALUES (?, ?, ?, 1, 0, ?, ?, ?) RETURNING *;

-- name: UpdateMonsterGrowth :exec
UPDATE monsters SET level = ?, exp = ? WHERE id = ?;

-- name: UpdateMonsterNickname :exec
UPDATE monsters SET nickname = ? WHERE id = ? AND child_id = ?;

-- name: ClearPartner :exec
UPDATE monsters SET is_partner = 0 WHERE child_id = ?;

-- name: SetPartner :exec
UPDATE monsters SET is_partner = 1 WHERE id = ? AND child_id = ?;

-- name: ClearParty :exec
UPDATE monsters SET party_slot = -1 WHERE child_id = ?;

-- name: SetPartySlot :exec
UPDATE monsters SET party_slot = ? WHERE id = ? AND child_id = ?;

-- name: ListEggs :many
SELECT * FROM eggs WHERE child_id = ? AND hatched_at = '' ORDER BY id;

-- name: GetEgg :one
SELECT * FROM eggs WHERE id = ? AND child_id = ?;

-- name: InsertEgg :one
INSERT INTO eggs (child_id, type, rare, steps, steps_needed, source, created_at) VALUES (?, ?, ?, 0, ?, ?, ?) RETURNING *;

-- name: SetEggSteps :exec
UPDATE eggs SET steps = ? WHERE id = ?;

-- name: HatchEgg :exec
UPDATE eggs SET hatched_at = ?, monster_id = ? WHERE id = ?;

-- name: CountEggsBySource :one
SELECT COUNT(*) FROM eggs WHERE child_id = ? AND source = ?;

-- name: ListInventory :many
SELECT * FROM inventory WHERE child_id = ? AND qty > 0 ORDER BY item;

-- name: GetInventoryQty :one
SELECT qty FROM inventory WHERE child_id = ? AND item = ?;

-- name: AddInventory :exec
INSERT INTO inventory (child_id, item, qty) VALUES (?, ?, ?)
ON CONFLICT (child_id, item) DO UPDATE SET qty = inventory.qty + excluded.qty;

-- name: GetDungeonProgress :one
SELECT * FROM dungeon_progress WHERE child_id = ?;

-- name: UpsertDungeonProgress :exec
INSERT INTO dungeon_progress (child_id, deepest, resume_floor, data) VALUES (?, ?, ?, ?)
ON CONFLICT (child_id) DO UPDATE SET deepest = excluded.deepest, resume_floor = excluded.resume_floor, data = excluded.data;

-- name: InsertRun :one
INSERT INTO dungeon_runs (child_id, seed, start_floor, floor, started_at) VALUES (?, ?, ?, ?, ?) RETURNING *;

-- name: GetRun :one
SELECT * FROM dungeon_runs WHERE id = ? AND child_id = ?;

-- name: UpdateRun :exec
UPDATE dungeon_runs SET floor = ?, status = ?, coins = ?, ended_at = ? WHERE id = ?;

-- name: GetStreak :one
SELECT * FROM streaks WHERE child_id = ?;

-- name: UpsertStreak :exec
INSERT INTO streaks (child_id, current, best, last_day, last_ticket_week) VALUES (?, ?, ?, ?, ?)
ON CONFLICT (child_id) DO UPDATE SET current = excluded.current, best = excluded.best, last_day = excluded.last_day,
  last_ticket_week = excluded.last_ticket_week;

-- name: ListEnabled :many
SELECT * FROM child_skill_enabled WHERE child_id = ?;

-- name: SetEnabled :exec
INSERT INTO child_skill_enabled (child_id, skill_id, enabled) VALUES (?, ?, ?)
ON CONFLICT (child_id, skill_id) DO UPDATE SET enabled = excluded.enabled;

-- name: CountEnabledRows :one
SELECT COUNT(*) FROM child_skill_enabled WHERE child_id = ?;

-- name: ListStates :many
SELECT * FROM child_skill_state WHERE child_id = ?;

-- name: GetState :one
SELECT * FROM child_skill_state WHERE child_id = ? AND skill_id = ?;

-- name: UpsertState :exec
INSERT INTO child_skill_state (
  child_id, skill_id, status, card, due_day, stability, difficulty, reps, lapses, again_count, learning,
  nigate, nigate_streak, nigate_count, first_day, last_review_day, last_seen_day, three_stars, best_score,
  best_attempt_id, last_item_id, last_wrong_item_id, gold_rewarded, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (child_id, skill_id) DO UPDATE SET
  status = excluded.status, card = excluded.card, due_day = excluded.due_day, stability = excluded.stability,
  difficulty = excluded.difficulty, reps = excluded.reps, lapses = excluded.lapses, again_count = excluded.again_count,
  learning = excluded.learning, nigate = excluded.nigate, nigate_streak = excluded.nigate_streak,
  nigate_count = excluded.nigate_count, first_day = excluded.first_day, last_review_day = excluded.last_review_day,
  last_seen_day = excluded.last_seen_day, three_stars = excluded.three_stars, best_score = excluded.best_score,
  best_attempt_id = excluded.best_attempt_id, last_item_id = excluded.last_item_id,
  last_wrong_item_id = excluded.last_wrong_item_id, gold_rewarded = excluded.gold_rewarded, updated_at = excluded.updated_at;

-- name: DeleteState :exec
DELETE FROM child_skill_state WHERE child_id = ? AND skill_id = ?;

-- ------------------------------------------------------------ attempts

-- name: InsertAttempt :one
INSERT INTO attempts (
  child_id, item_id, skill_id, item_type, day, mode, correct, score, stars, understanding, hint_used, rewrote,
  dont_know, duration_ms, first_stroke_ms, judge_version, detail, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
RETURNING id;

-- name: GetAttempt :one
SELECT * FROM attempts WHERE id = ?;

-- name: ListAttemptsForSkill :many
SELECT attempts.* FROM attempts
JOIN attempt_skills ON attempt_skills.attempt_id = attempts.id
WHERE attempts.child_id = ? AND attempt_skills.skill_id = ?
ORDER BY attempts.id;

-- name: ListAttemptSkillRowsForSkill :many
SELECT attempt_skills.*, attempts.day, attempts.mode, attempts.hint_used, attempts.rewrote, attempts.dont_know,
       attempts.first_stroke_ms, attempts.duration_ms, attempts.created_at
FROM attempt_skills JOIN attempts ON attempts.id = attempt_skills.attempt_id
WHERE attempts.child_id = ? AND attempt_skills.skill_id = ?
ORDER BY attempts.id, attempt_skills.pos;

-- name: ListAttemptsRange :many
SELECT * FROM attempts WHERE child_id = ? AND day >= ? AND day <= ? ORDER BY id;

-- name: ListMusicAttempts :many
SELECT skill_id, item_id, item_type, day, correct, override, hint_used, dont_know, duration_ms, detail
FROM attempts WHERE child_id = ? AND item_type LIKE 'music.%' ORDER BY id;

-- name: ListAllAttempts :many
SELECT * FROM attempts ORDER BY id;

-- name: ListLastItemUse :many
SELECT item_id, CAST(MAX(id) AS INTEGER) AS last_attempt FROM attempts WHERE child_id = ? GROUP BY item_id;

-- name: SetAttemptOverride :exec
UPDATE attempts SET override = ?, override_at = ? WHERE id = ?;

-- name: InsertAttemptSkill :exec
INSERT INTO attempt_skills (attempt_id, skill_id, pos, correct, score, stars, issues) VALUES (?, ?, ?, ?, ?, ?, ?);

-- name: ListAttemptSkills :many
SELECT * FROM attempt_skills WHERE attempt_id = ? ORDER BY pos;

-- name: SetAttemptSkillOverride :exec
UPDATE attempt_skills SET override = ? WHERE attempt_id = ? AND pos = ?;

-- name: CountIssueCodes :many
SELECT attempt_skills.issues FROM attempt_skills JOIN attempts ON attempts.id = attempt_skills.attempt_id
WHERE attempts.child_id = ? AND attempt_skills.skill_id = ? AND attempt_skills.issues != '[]';

-- ------------------------------------------------------------ review logs

-- name: InsertReviewLog :exec
INSERT INTO review_logs (child_id, skill_id, attempt_id, pos, day, rating, stability, difficulty, due_day, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: ListReviewLogs :many
SELECT * FROM review_logs WHERE child_id = ? AND skill_id = ? ORDER BY day, id;

-- name: DeleteReviewLogs :exec
DELETE FROM review_logs WHERE child_id = ? AND skill_id = ?;

-- name: CountReviewLogsOnDay :one
SELECT COUNT(*) FROM review_logs WHERE child_id = ? AND skill_id = ? AND day = ?;

-- name: ListRecalc :many
SELECT * FROM recalc_queue;

-- name: DeleteRecalc :exec
DELETE FROM recalc_queue WHERE child_id = ? AND skill_id = ?;

-- name: EnqueueRecalc :exec
INSERT OR IGNORE INTO recalc_queue (child_id, skill_id) VALUES (?, ?);

-- ------------------------------------------------------------ plans & usage

-- name: GetPlan :one
SELECT data FROM daily_plans WHERE child_id = ? AND day = ?;

-- name: UpsertPlan :exec
INSERT INTO daily_plans (child_id, day, data) VALUES (?, ?, ?)
ON CONFLICT (child_id, day) DO UPDATE SET data = excluded.data;

-- name: DeletePlan :exec
DELETE FROM daily_plans WHERE child_id = ? AND day = ?;

-- name: GetUsage :one
SELECT * FROM daily_usage WHERE child_id = ? AND day = ?;

-- name: UpsertUsage :exec
INSERT INTO daily_usage (
  child_id, day, study_sec, fun_sec, continuous_sec, last_hb_at, quota_target, quota_done, quota_achieved_at,
  answers, correct_answers, extra_correct, stars, mana_spent, adjust_study_min, adjust_fun_min,
  limit_off_study, limit_off_fun, study_closed_at, fun_closed_at, break_until
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (child_id, day) DO UPDATE SET
  study_sec = excluded.study_sec, fun_sec = excluded.fun_sec, continuous_sec = excluded.continuous_sec,
  last_hb_at = excluded.last_hb_at, quota_target = excluded.quota_target, quota_done = excluded.quota_done,
  quota_achieved_at = excluded.quota_achieved_at, answers = excluded.answers, correct_answers = excluded.correct_answers,
  extra_correct = excluded.extra_correct, stars = excluded.stars, mana_spent = excluded.mana_spent,
  adjust_study_min = excluded.adjust_study_min, adjust_fun_min = excluded.adjust_fun_min,
  limit_off_study = excluded.limit_off_study, limit_off_fun = excluded.limit_off_fun,
  study_closed_at = excluded.study_closed_at, fun_closed_at = excluded.fun_closed_at, break_until = excluded.break_until;

-- name: ListUsageRange :many
SELECT * FROM daily_usage WHERE child_id = ? AND day >= ? AND day <= ? ORDER BY day;

-- name: ListAchievedDays :many
SELECT day FROM daily_usage WHERE child_id = ? AND quota_achieved_at != '' ORDER BY day DESC LIMIT 400;

-- ------------------------------------------------------------ tests

-- name: ListTests :many
SELECT * FROM tests WHERE child_id = ? ORDER BY test_day;

-- name: InsertTest :one
INSERT INTO tests (child_id, name, test_day, created_day, skills, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *;

-- name: DeleteTest :exec
DELETE FROM tests WHERE id = ? AND child_id = ?;

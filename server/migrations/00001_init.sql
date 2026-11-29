-- +goose Up
-- Timestamps are RFC3339 strings in UTC. "day" columns are logical dates (YYYY-MM-DD)
-- that switch at the configured hour (default 04:00 Asia/Tokyo).

CREATE TABLE app_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  role          TEXT    NOT NULL CHECK (role IN ('parent', 'child')),
  name          TEXT    NOT NULL,
  password_hash TEXT    NOT NULL DEFAULT '',
  pin_hash      TEXT    NOT NULL DEFAULT '',
  avatar        TEXT    NOT NULL DEFAULT '',
  grade         INTEGER NOT NULL DEFAULT 0,
  disabled      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL
);

CREATE TABLE auth_sessions (
  token_hash   TEXT PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role         TEXT    NOT NULL,
  created_at   TEXT    NOT NULL,
  last_seen_at TEXT    NOT NULL
);
CREATE INDEX auth_sessions_user ON auth_sessions (user_id);

CREATE TABLE child_settings (
  child_id       INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  schema_version INTEGER NOT NULL,
  data           TEXT    NOT NULL,
  updated_at     TEXT    NOT NULL
);

-- ---------------------------------------------------------------- content
CREATE TABLE packs (
  id          TEXT PRIMARY KEY,
  version     INTEGER NOT NULL,
  subject_id  TEXT    NOT NULL,
  source      TEXT    NOT NULL,
  imported_at TEXT    NOT NULL,
  meta        TEXT    NOT NULL DEFAULT '{}'
);

CREATE TABLE subjects (
  id    TEXT PRIMARY KEY,
  title TEXT NOT NULL
);

CREATE TABLE courses (
  id         TEXT PRIMARY KEY,
  subject_id TEXT    NOT NULL,
  pack_id    TEXT    NOT NULL,
  grade      INTEGER NOT NULL,
  title      TEXT    NOT NULL
);

CREATE TABLE units (
  id           TEXT PRIMARY KEY,
  course_id    TEXT    NOT NULL,
  title        TEXT    NOT NULL,
  sort         INTEGER NOT NULL,
  title_edited INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE skills (
  id           TEXT PRIMARY KEY,
  course_id    TEXT    NOT NULL,
  unit_id      TEXT    NOT NULL DEFAULT '',
  sort         INTEGER NOT NULL,
  label        TEXT    NOT NULL,
  grade        INTEGER NOT NULL,
  radical      TEXT    NOT NULL DEFAULT '',
  monster_type TEXT    NOT NULL DEFAULT '',
  stroke_data  TEXT    NOT NULL DEFAULT '',
  data         TEXT    NOT NULL DEFAULT '{}'
);
CREATE INDEX skills_course ON skills (course_id, sort);

CREATE TABLE items (
  id         TEXT PRIMARY KEY,
  pack_id    TEXT    NOT NULL,
  type       TEXT    NOT NULL,
  prompt     TEXT    NOT NULL,
  answer     TEXT    NOT NULL,
  data       TEXT    NOT NULL DEFAULT '{}',
  reviewed   INTEGER NOT NULL DEFAULT 0,
  disabled   INTEGER NOT NULL DEFAULT 0,
  edited     INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT    NOT NULL
);

CREATE TABLE item_skills (
  item_id  TEXT    NOT NULL,
  skill_id TEXT    NOT NULL,
  pos      INTEGER NOT NULL,
  PRIMARY KEY (item_id, skill_id)
);
CREATE INDEX item_skills_skill ON item_skills (skill_id);

-- ---------------------------------------------------------------- learning
CREATE TABLE child_skill_enabled (
  child_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  skill_id TEXT    NOT NULL,
  enabled  INTEGER NOT NULL,
  PRIMARY KEY (child_id, skill_id)
);

CREATE TABLE child_skill_state (
  child_id        INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  skill_id        TEXT    NOT NULL,
  status          TEXT    NOT NULL DEFAULT 'new',
  card            TEXT    NOT NULL,
  due_day         TEXT    NOT NULL DEFAULT '',
  stability       REAL    NOT NULL DEFAULT 0,
  difficulty      REAL    NOT NULL DEFAULT 0,
  reps            INTEGER NOT NULL DEFAULT 0,
  lapses          INTEGER NOT NULL DEFAULT 0,
  again_count     INTEGER NOT NULL DEFAULT 0,
  learning        INTEGER NOT NULL DEFAULT 0,
  nigate          INTEGER NOT NULL DEFAULT 0,
  nigate_streak   INTEGER NOT NULL DEFAULT 0,
  nigate_count    INTEGER NOT NULL DEFAULT 0,
  first_day       TEXT    NOT NULL DEFAULT '',
  last_review_day TEXT    NOT NULL DEFAULT '',
  last_seen_day   TEXT    NOT NULL DEFAULT '',
  three_stars     INTEGER NOT NULL DEFAULT 0,
  best_score      INTEGER NOT NULL DEFAULT -1,
  best_attempt_id INTEGER NOT NULL DEFAULT 0,
  last_item_id       TEXT NOT NULL DEFAULT '',
  last_wrong_item_id TEXT NOT NULL DEFAULT '',
  gold_rewarded   INTEGER NOT NULL DEFAULT 0,
  updated_at      TEXT    NOT NULL,
  PRIMARY KEY (child_id, skill_id)
);
CREATE INDEX child_skill_state_due ON child_skill_state (child_id, due_day);

CREATE TABLE attempts (
  id             INTEGER PRIMARY KEY,
  child_id       INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  item_id        TEXT    NOT NULL,
  skill_id       TEXT    NOT NULL,
  item_type      TEXT    NOT NULL,
  day            TEXT    NOT NULL,
  mode           TEXT    NOT NULL,
  correct        INTEGER NOT NULL,
  score          INTEGER NOT NULL DEFAULT 0,
  stars          INTEGER NOT NULL DEFAULT 0,
  understanding  INTEGER NOT NULL DEFAULT 0,
  hint_used      INTEGER NOT NULL DEFAULT 0,
  rewrote        INTEGER NOT NULL DEFAULT 0,
  dont_know      INTEGER NOT NULL DEFAULT 0,
  duration_ms    INTEGER NOT NULL DEFAULT 0,
  first_stroke_ms INTEGER NOT NULL DEFAULT 0,
  judge_version  TEXT    NOT NULL DEFAULT '',
  detail         TEXT    NOT NULL DEFAULT '{}',
  override       INTEGER NOT NULL DEFAULT -1,
  override_at    TEXT    NOT NULL DEFAULT '',
  created_at     TEXT    NOT NULL
);
CREATE INDEX attempts_child_day ON attempts (child_id, day);
CREATE INDEX attempts_child_skill ON attempts (child_id, skill_id);

-- per-character results (jukugo answers have one row per box)
CREATE TABLE attempt_skills (
  attempt_id INTEGER NOT NULL REFERENCES attempts (id) ON DELETE CASCADE,
  skill_id   TEXT    NOT NULL,
  pos        INTEGER NOT NULL,
  correct    INTEGER NOT NULL,
  score      INTEGER NOT NULL DEFAULT 0,
  stars      INTEGER NOT NULL DEFAULT 0,
  issues     TEXT    NOT NULL DEFAULT '[]',
  override   INTEGER NOT NULL DEFAULT -1,
  PRIMARY KEY (attempt_id, pos)
);
CREATE INDEX attempt_skills_skill ON attempt_skills (skill_id);

CREATE TABLE review_logs (
  id         INTEGER PRIMARY KEY,
  child_id   INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  skill_id   TEXT    NOT NULL,
  attempt_id INTEGER NOT NULL,
  pos        INTEGER NOT NULL DEFAULT 0,
  day        TEXT    NOT NULL,
  rating     INTEGER NOT NULL,
  stability  REAL    NOT NULL DEFAULT 0,
  difficulty REAL    NOT NULL DEFAULT 0,
  due_day    TEXT    NOT NULL DEFAULT '',
  created_at TEXT    NOT NULL
);
CREATE INDEX review_logs_child_skill ON review_logs (child_id, skill_id, day);

CREATE TABLE recalc_queue (
  child_id INTEGER NOT NULL,
  skill_id TEXT    NOT NULL,
  PRIMARY KEY (child_id, skill_id)
);

CREATE TABLE daily_plans (
  child_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day      TEXT    NOT NULL,
  data     TEXT    NOT NULL,
  PRIMARY KEY (child_id, day)
);

CREATE TABLE daily_usage (
  child_id          INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day               TEXT    NOT NULL,
  study_sec         INTEGER NOT NULL DEFAULT 0,
  fun_sec           INTEGER NOT NULL DEFAULT 0,
  continuous_sec    INTEGER NOT NULL DEFAULT 0,
  last_hb_at        TEXT    NOT NULL DEFAULT '',
  quota_target      INTEGER NOT NULL DEFAULT 0,
  quota_done        INTEGER NOT NULL DEFAULT 0,
  quota_achieved_at TEXT    NOT NULL DEFAULT '',
  answers           INTEGER NOT NULL DEFAULT 0,
  correct_answers   INTEGER NOT NULL DEFAULT 0,
  extra_correct     INTEGER NOT NULL DEFAULT 0,
  stars             INTEGER NOT NULL DEFAULT 0,
  mana_spent        INTEGER NOT NULL DEFAULT 0,
  adjust_study_min  INTEGER NOT NULL DEFAULT 0,
  adjust_fun_min    INTEGER NOT NULL DEFAULT 0,
  limit_off_study   INTEGER NOT NULL DEFAULT 0,
  limit_off_fun     INTEGER NOT NULL DEFAULT 0,
  study_closed_at   TEXT    NOT NULL DEFAULT '',
  fun_closed_at     TEXT    NOT NULL DEFAULT '',
  break_until       TEXT    NOT NULL DEFAULT '',
  PRIMARY KEY (child_id, day)
);

CREATE TABLE tests (
  id         INTEGER PRIMARY KEY,
  child_id   INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  test_day   TEXT    NOT NULL,
  created_day TEXT   NOT NULL,
  skills     TEXT    NOT NULL,
  created_at TEXT    NOT NULL
);

-- ---------------------------------------------------------------- game
CREATE TABLE wallet (
  child_id INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  coins    INTEGER NOT NULL DEFAULT 0,
  tickets  INTEGER NOT NULL DEFAULT 0,
  medals   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE reward_ledger (
  id         INTEGER PRIMARY KEY,
  child_id   INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day        TEXT    NOT NULL,
  kind       TEXT    NOT NULL,
  amount     INTEGER NOT NULL,
  reason     TEXT    NOT NULL,
  attempt_id INTEGER NOT NULL DEFAULT 0,
  ref        TEXT    NOT NULL DEFAULT '',
  created_at TEXT    NOT NULL
);
CREATE INDEX reward_ledger_child ON reward_ledger (child_id, kind);

CREATE TABLE monsters (
  id         INTEGER PRIMARY KEY,
  child_id   INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  species    TEXT    NOT NULL,
  nickname   TEXT    NOT NULL DEFAULT '',
  level      INTEGER NOT NULL DEFAULT 1,
  exp        INTEGER NOT NULL DEFAULT 0,
  is_partner INTEGER NOT NULL DEFAULT 0,
  party_slot INTEGER NOT NULL DEFAULT -1,
  created_at TEXT    NOT NULL
);

CREATE TABLE eggs (
  id           INTEGER PRIMARY KEY,
  child_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type         TEXT    NOT NULL,
  rare         INTEGER NOT NULL DEFAULT 0,
  steps        INTEGER NOT NULL DEFAULT 0,
  steps_needed INTEGER NOT NULL,
  source       TEXT    NOT NULL,
  created_at   TEXT    NOT NULL,
  hatched_at   TEXT    NOT NULL DEFAULT '',
  monster_id   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE inventory (
  child_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  item     TEXT    NOT NULL,
  qty      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (child_id, item)
);

CREATE TABLE dungeon_progress (
  child_id     INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  deepest      INTEGER NOT NULL DEFAULT 0,
  resume_floor INTEGER NOT NULL DEFAULT 0,
  data         TEXT    NOT NULL DEFAULT '{}'
);

CREATE TABLE dungeon_runs (
  id          INTEGER PRIMARY KEY,
  child_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  seed        INTEGER NOT NULL,
  start_floor INTEGER NOT NULL,
  floor       INTEGER NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'active',
  coins       INTEGER NOT NULL DEFAULT 0,
  started_at  TEXT    NOT NULL,
  ended_at    TEXT    NOT NULL DEFAULT ''
);

CREATE TABLE streaks (
  child_id       INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  current        INTEGER NOT NULL DEFAULT 0,
  best           INTEGER NOT NULL DEFAULT 0,
  last_day       TEXT    NOT NULL DEFAULT '',
  last_ticket_week TEXT  NOT NULL DEFAULT ''
);

-- +goose Down
DROP TABLE streaks;
DROP TABLE dungeon_runs;
DROP TABLE dungeon_progress;
DROP TABLE inventory;
DROP TABLE eggs;
DROP TABLE monsters;
DROP TABLE reward_ledger;
DROP TABLE wallet;
DROP TABLE tests;
DROP TABLE daily_usage;
DROP TABLE daily_plans;
DROP TABLE recalc_queue;
DROP TABLE review_logs;
DROP TABLE attempt_skills;
DROP TABLE attempts;
DROP TABLE child_skill_state;
DROP TABLE child_skill_enabled;
DROP TABLE item_skills;
DROP TABLE items;
DROP TABLE skills;
DROP TABLE units;
DROP TABLE courses;
DROP TABLE subjects;
DROP TABLE packs;
DROP TABLE child_settings;
DROP TABLE auth_sessions;
DROP TABLE users;
DROP TABLE app_meta;

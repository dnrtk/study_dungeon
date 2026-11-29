-- name: GetMeta :one
SELECT value FROM app_meta WHERE key = ?;

-- name: SetMeta :exec
INSERT INTO app_meta (key, value) VALUES (?, ?)
ON CONFLICT (key) DO UPDATE SET value = excluded.value;

-- ------------------------------------------------------------ users

-- name: CountParents :one
SELECT COUNT(*) FROM users WHERE role = 'parent';

-- name: CreateUser :one
INSERT INTO users (role, name, password_hash, pin_hash, avatar, grade, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?)
RETURNING *;

-- name: GetUser :one
SELECT * FROM users WHERE id = ?;

-- name: GetFirstParent :one
SELECT * FROM users WHERE role = 'parent' ORDER BY id LIMIT 1;

-- name: ListChildren :many
SELECT * FROM users WHERE role = 'child' AND disabled = 0 ORDER BY id;

-- name: UpdateChild :exec
UPDATE users SET name = ?, avatar = ?, grade = ? WHERE id = ? AND role = 'child';

-- name: SetPin :exec
UPDATE users SET pin_hash = ? WHERE id = ?;

-- name: SetPassword :exec
UPDATE users SET password_hash = ? WHERE id = ?;

-- name: DisableChild :exec
UPDATE users SET disabled = 1 WHERE id = ? AND role = 'child';

-- ------------------------------------------------------------ sessions

-- name: CreateSession :exec
INSERT INTO auth_sessions (token_hash, user_id, role, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?);

-- name: GetSession :one
SELECT * FROM auth_sessions WHERE token_hash = ?;

-- name: TouchSession :exec
UPDATE auth_sessions SET last_seen_at = ? WHERE token_hash = ?;

-- name: DeleteSession :exec
DELETE FROM auth_sessions WHERE token_hash = ?;

-- name: DeleteUserSessions :exec
DELETE FROM auth_sessions WHERE user_id = ?;

-- ------------------------------------------------------------ settings

-- name: GetChildSettings :one
SELECT * FROM child_settings WHERE child_id = ?;

-- name: UpsertChildSettings :exec
INSERT INTO child_settings (child_id, schema_version, data, updated_at) VALUES (?, ?, ?, ?)
ON CONFLICT (child_id) DO UPDATE SET schema_version = excluded.schema_version, data = excluded.data, updated_at = excluded.updated_at;

-- ------------------------------------------------------------ content

-- name: GetPack :one
SELECT * FROM packs WHERE id = ?;

-- name: ListPacks :many
SELECT * FROM packs ORDER BY id;

-- name: UpsertPack :exec
INSERT INTO packs (id, version, subject_id, source, imported_at, meta) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (id) DO UPDATE SET version = excluded.version, subject_id = excluded.subject_id, source = excluded.source,
  imported_at = excluded.imported_at, meta = excluded.meta;

-- name: UpsertSubject :exec
INSERT INTO subjects (id, title) VALUES (?, ?)
ON CONFLICT (id) DO UPDATE SET title = excluded.title;

-- name: UpsertCourse :exec
INSERT INTO courses (id, subject_id, pack_id, grade, title) VALUES (?, ?, ?, ?, ?)
ON CONFLICT (id) DO UPDATE SET subject_id = excluded.subject_id, pack_id = excluded.pack_id, grade = excluded.grade, title = excluded.title;

-- name: ListCourses :many
SELECT * FROM courses ORDER BY grade, id;

-- name: UpsertUnit :exec
INSERT INTO units (id, course_id, title, sort) VALUES (?, ?, ?, ?)
ON CONFLICT (id) DO UPDATE SET course_id = excluded.course_id, sort = excluded.sort,
  title = CASE WHEN units.title_edited = 1 THEN units.title ELSE excluded.title END;

-- name: ListUnits :many
SELECT * FROM units ORDER BY course_id, sort;

-- name: UpdateUnitTitle :exec
UPDATE units SET title = ?, title_edited = 1 WHERE id = ?;

-- name: UpsertSkill :exec
INSERT INTO skills (id, course_id, unit_id, sort, label, grade, radical, monster_type, stroke_data, data)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (id) DO UPDATE SET course_id = excluded.course_id, unit_id = excluded.unit_id, sort = excluded.sort,
  label = excluded.label, grade = excluded.grade, radical = excluded.radical, monster_type = excluded.monster_type,
  stroke_data = excluded.stroke_data, data = excluded.data;

-- name: ListSkills :many
SELECT skills.* FROM skills JOIN courses ON courses.id = skills.course_id ORDER BY courses.grade, skills.course_id, skills.sort;

-- name: GetSkill :one
SELECT * FROM skills WHERE id = ?;

-- name: GetItem :one
SELECT * FROM items WHERE id = ?;

-- name: UpsertItemFromPack :exec
INSERT INTO items (id, pack_id, type, prompt, answer, data, reviewed, disabled, edited, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)
ON CONFLICT (id) DO UPDATE SET
  pack_id = excluded.pack_id, type = excluded.type,
  prompt = CASE WHEN items.edited = 1 THEN items.prompt ELSE excluded.prompt END,
  answer = CASE WHEN items.edited = 1 THEN items.answer ELSE excluded.answer END,
  data = excluded.data,
  reviewed = MAX(items.reviewed, excluded.reviewed),
  updated_at = excluded.updated_at;

-- name: UpdateItemByParent :exec
UPDATE items SET prompt = ?, answer = ?, reviewed = ?, disabled = ?, edited = 1, updated_at = ? WHERE id = ?;

-- name: ListItems :many
SELECT * FROM items ORDER BY id;

-- name: DeleteItemSkills :exec
DELETE FROM item_skills WHERE item_id = ?;

-- name: InsertItemSkill :exec
INSERT OR REPLACE INTO item_skills (item_id, skill_id, pos) VALUES (?, ?, ?);

-- name: ListItemSkills :many
SELECT * FROM item_skills ORDER BY item_id, pos;

-- name: ListItemsForSkill :many
SELECT items.* FROM items JOIN item_skills ON item_skills.item_id = items.id
WHERE item_skills.skill_id = ? AND items.disabled = 0 ORDER BY items.id;

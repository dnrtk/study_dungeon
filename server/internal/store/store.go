// Package store opens the SQLite database, runs migrations and exposes the sqlc queries.
package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/pressly/goose/v3"
	_ "modernc.org/sqlite"

	"kanjidungeon/server/internal/store/db"
	"kanjidungeon/server/migrations"
)

// Store wraps the database handle and generated queries.
type Store struct {
	DB *sql.DB
	Q  *db.Queries
}

// Open opens (or creates) the database at path and applies migrations.
func Open(ctx context.Context, path string) (*Store, error) {
	if dir := filepath.Dir(path); dir != "" {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, fmt.Errorf("store: mkdir: %w", err)
		}
	}
	dsn := fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_pragma=busy_timeout(10000)&_pragma=synchronous(NORMAL)&_txlock=immediate", filepath.ToSlash(path))
	if path == ":memory:" {
		dsn = "file::memory:?_pragma=foreign_keys(1)"
	}
	d, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("store: open: %w", err)
	}
	// WAL allows readers next to the single writer; writers wait via busy_timeout.
	// (Reads of cached content / settings may happen while a transaction is open.)
	d.SetMaxOpenConns(4)
	if path == ":memory:" {
		d.SetMaxOpenConns(1)
	}
	if err := d.PingContext(ctx); err != nil {
		return nil, fmt.Errorf("store: ping: %w", err)
	}
	goose.SetBaseFS(migrations.FS)
	goose.SetLogger(goose.NopLogger())
	if err := goose.SetDialect("sqlite3"); err != nil {
		return nil, fmt.Errorf("store: dialect: %w", err)
	}
	if err := goose.UpContext(ctx, d, "."); err != nil {
		return nil, fmt.Errorf("store: migrate: %w", err)
	}
	return &Store{DB: d, Q: db.New(d)}, nil
}

// Close closes the database.
func (s *Store) Close() error { return s.DB.Close() }

// Tx runs fn in a transaction.
func (s *Store) Tx(ctx context.Context, fn func(q *db.Queries) error) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("store: begin: %w", err)
	}
	if err := fn(s.Q.WithTx(tx)); err != nil {
		if rbErr := tx.Rollback(); rbErr != nil {
			return errors.Join(err, rbErr)
		}
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: commit: %w", err)
	}
	return nil
}

// IsNotFound reports whether err means "no rows".
func IsNotFound(err error) bool { return errors.Is(err, sql.ErrNoRows) }

// Snapshot writes a consistent copy of the database to path (VACUUM INTO).
func (s *Store) Snapshot(ctx context.Context, path string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return fmt.Errorf("store: mkdir: %w", err)
	}
	_ = os.Remove(path)
	if _, err := s.DB.ExecContext(ctx, "VACUUM INTO ?", path); err != nil {
		return fmt.Errorf("store: vacuum into: %w", err)
	}
	return nil
}

// BackupName is the file name of the daily backup for a logical day.
func BackupName(day string) string {
	return "kanji-dungeon-" + strings.ReplaceAll(day, "-", "") + ".sqlite"
}

// Backup takes the daily backup into dir if it does not exist yet and keeps the newest `keep` files.
func (s *Store) Backup(ctx context.Context, dir, day string, keep int) (bool, error) {
	target := filepath.Join(dir, BackupName(day))
	if _, err := os.Stat(target); err == nil {
		return false, nil
	}
	if err := s.Snapshot(ctx, target); err != nil {
		return false, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return true, fmt.Errorf("store: list backups: %w", err)
	}
	var names []string
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), "kanji-dungeon-") && strings.HasSuffix(e.Name(), ".sqlite") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	for len(names) > keep {
		if err := os.Remove(filepath.Join(dir, names[0])); err != nil {
			return true, fmt.Errorf("store: prune: %w", err)
		}
		names = names[1:]
	}
	return true, nil
}

// Now formats a timestamp for storage.
func Now(t time.Time) string { return t.UTC().Format(time.RFC3339Nano) }

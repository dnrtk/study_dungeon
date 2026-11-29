// Command server runs かんじダンジョン: the API, the web app and the daily jobs.
package main

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"kanjidungeon/server/internal/api"
	"kanjidungeon/server/internal/app"
	"kanjidungeon/server/internal/clock"
	"kanjidungeon/server/internal/content"
	"kanjidungeon/server/internal/game"
	"kanjidungeon/server/internal/store"
	"kanjidungeon/server/internal/webui"
)

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// BackupKeep is the number of daily backups kept (7.1).
const BackupKeep = 14

func main() {
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})))
	if err := run(); err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	dataDir := env("DATA_DIR", "./data")
	contentDir := env("CONTENT_DIR", "./content")
	port := env("PORT", "8080")

	st, err := store.Open(ctx, filepath.Join(dataDir, "kanji-dungeon.sqlite"))
	if err != nil {
		return err
	}
	defer st.Close()

	g, err := game.Load(filepath.Join(contentDir, "game"))
	if err != nil {
		return err
	}
	real := clock.Real{}
	ids, err := content.ImportDir(ctx, st, filepath.Join(contentDir, "packs"), false, real.Now())
	if err != nil {
		return err
	}
	if len(ids) > 0 {
		slog.Info("imported content packs", "packs", ids)
	}
	a := app.New(st, real, g, contentDir, dataDir, uint64(time.Now().UnixNano()))

	var web fs.FS = webui.FS()
	if dir := os.Getenv("WEB_DIR"); dir != "" {
		web = os.DirFS(dir)
	}
	srv := &api.Server{App: a, Web: web, Secure: os.Getenv("COOKIE_SECURE") == "1"}
	httpSrv := &http.Server{Addr: ":" + port, Handler: srv.Handler(), ReadHeaderTimeout: 10 * time.Second}

	go jobs(ctx, a)
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = httpSrv.Shutdown(shutdown)
	}()
	slog.Info("listening", "addr", httpSrv.Addr, "data", dataDir, "content", contentDir, "web", web != nil)
	if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// jobs runs the daily backup (after the day switch at 04:00) and re-judge recalculations.
func jobs(ctx context.Context, a *app.App) {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		if made, err := a.BackupNow(ctx, BackupKeep); err != nil {
			slog.Error("backup", "err", err)
		} else if made {
			slog.Info("backup done")
		}
		if n, err := a.ProcessRecalcQueue(ctx); err != nil {
			slog.Error("recalc", "err", err)
		} else if n > 0 {
			slog.Info("recalculated skills", "count", n)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

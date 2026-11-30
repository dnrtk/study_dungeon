package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"kanjidungeon/server/internal/app"
)

func TestBGMFiles(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "bgm"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "bgm", "battle.ogg"), []byte("OggS"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "bgm", "secret.mp3"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	s := &Server{App: &app.App{DataDir: dir}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /bgm/index.json", s.bgmIndex)
	mux.HandleFunc("GET /bgm/{file}", s.bgmFile)

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/bgm/index.json", nil))
	var idx map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &idx); err != nil {
		t.Fatal(err)
	}
	if len(idx) != 1 || idx["battle"] != "/bgm/battle.ogg" {
		t.Fatalf("index = %v", idx)
	}
	for path, want := range map[string]int{"/bgm/battle.ogg": 200, "/bgm/secret.mp3": 404, "/bgm/dungeon.mp3": 404, "/bgm/..%2Fkanji-dungeon.sqlite": 404} {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		if rec.Code != want {
			t.Errorf("%s: %d, want %d", path, rec.Code, want)
		}
	}
}

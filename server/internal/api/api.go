// Package api exposes the JSON API under /api (7.3) and serves the web app and content files.
package api

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"kanjidungeon/server/internal/app"
	"kanjidungeon/server/internal/settings"
	"kanjidungeon/server/internal/store/db"
)

const (
	kidCookie    = "kd_kid"
	parentCookie = "kd_parent"
)

// Server holds the HTTP handlers.
type Server struct {
	App    *app.App
	Web    fs.FS // built web app (index.html + assets); may be nil
	Secure bool  // set Secure on cookies (behind HTTPS)
}

type ctxKey int

const userKey ctxKey = 1

// Handler builds the router.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	// public
	mux.HandleFunc("GET /api/me", s.me)
	mux.HandleFunc("POST /api/setup", s.setup)
	mux.HandleFunc("POST /api/auth/parent/login", s.parentLogin)
	mux.HandleFunc("POST /api/auth/child/login", s.childLogin)
	mux.HandleFunc("POST /api/auth/logout", s.logout)
	mux.HandleFunc("GET /api/auth/children", s.publicChildren)

	// kid
	kid := func(pattern string, gate string, h func(w http.ResponseWriter, r *http.Request, u db.User)) {
		mux.HandleFunc(pattern, s.withKid(gate, h))
	}
	kid("GET /api/kid/today", "", s.kidToday)
	kid("POST /api/kid/heartbeat", "", s.kidHeartbeat)
	kid("POST /api/kid/break-done", "", s.kidBreakDone)
	kid("POST /api/kid/study/next", "study", s.kidNext)
	kid("POST /api/kid/attempts", "answer", s.kidAttempt)
	kid("GET /api/kid/cards", "any", s.kidCards)
	kid("GET /api/kid/cards/{skillId}", "any", s.kidCard)
	kid("GET /api/kid/game", "any", s.kidGame)
	kid("POST /api/kid/starter", "any", s.kidStarter)
	kid("POST /api/kid/eggs/{id}/hatch", "any", s.kidHatch)
	kid("PUT /api/kid/party", "any", s.kidParty)
	kid("PUT /api/kid/partner", "any", s.kidPartner)
	kid("PUT /api/kid/monsters/{id}/nickname", "any", s.kidNickname)
	kid("POST /api/kid/monsters/{id}/feed", "any", s.kidFeed)
	kid("POST /api/kid/dungeon/runs", "fun", s.kidStartRun)
	kid("POST /api/kid/dungeon/runs/{id}/floors", "floor", s.kidFloor)
	kid("POST /api/kid/shop/buy", "any", s.kidBuy)

	// parent
	par := func(pattern string, h func(w http.ResponseWriter, r *http.Request, u db.User)) {
		mux.HandleFunc(pattern, s.withParent(h))
	}
	par("GET /api/parent/children", s.pChildren)
	par("POST /api/parent/children", s.pCreateChild)
	par("PUT /api/parent/children/{id}", s.pUpdateChild)
	par("GET /api/parent/children/{id}/settings", s.pGetSettings)
	par("PUT /api/parent/children/{id}/settings", s.pPutSettings)
	par("GET /api/parent/children/{id}/dashboard", s.pDashboard)
	par("GET /api/parent/children/{id}/skills", s.pSkillMap)
	par("GET /api/parent/children/{id}/skills/{skillId}", s.pSkillDetail)
	par("GET /api/parent/attempts/{id}", s.pAttempt)
	par("POST /api/parent/attempts/{id}/override", s.pOverride)
	par("POST /api/parent/children/{id}/time-adjust", s.pTimeAdjust)
	par("PUT /api/parent/children/{id}/today-limit-off", s.pLimitOff)
	par("POST /api/parent/children/{id}/tickets", s.pTicket)
	par("GET /api/parent/children/{id}/tests", s.pTests)
	par("POST /api/parent/children/{id}/tests", s.pCreateTest)
	par("DELETE /api/parent/children/{id}/tests/{testId}", s.pDeleteTest)
	par("GET /api/parent/children/{id}/scope", s.pScope)
	par("PUT /api/parent/children/{id}/scope", s.pPutScope)
	par("GET /api/parent/children/{id}/theme", s.pTheme)
	par("PUT /api/parent/children/{id}/theme", s.pPutTheme)
	par("GET /api/parent/children/{id}/music", s.pMusic)
	par("GET /api/parent/children/{id}/music/{skillId}", s.pMusicTrend)
	par("PUT /api/parent/units/{id}", s.pUnit)
	par("GET /api/parent/items", s.pItems)
	par("PUT /api/parent/items", s.pPutItem)
	par("GET /api/parent/packs", s.pPacks)
	par("POST /api/parent/packs/import", s.pImport)
	par("GET /api/parent/export", s.pExport)
	par("GET /api/parent/settings", s.pGlobal)
	par("PUT /api/parent/settings", s.pPutGlobal)
	par("POST /api/parent/password", s.pPassword)

	// static content (KanjiVG templates and game data) and the web app
	mux.Handle("GET /content/", http.StripPrefix("/content/", s.contentFiles()))
	mux.HandleFunc("GET /bgm/index.json", s.bgmIndex)
	mux.HandleFunc("GET /bgm/{file}", s.bgmFile)
	mux.Handle("GET /", s.webApp())
	return logRequests(mux)
}

// ---------------------------------------------------------------- helpers

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		slog.Warn("write json", "err", err)
	}
}

func writeErr(w http.ResponseWriter, err error) {
	if ce, ok := app.IsCoded(err); ok {
		writeJSON(w, ce.Status, map[string]string{"error": ce.Code, "message": ce.Msg})
		return
	}
	slog.Error("request failed", "err", err)
	writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal", "message": "internal error"})
}

func readJSON(r *http.Request, v any) error {
	dec := json.NewDecoder(io.LimitReader(r.Body, 8<<20))
	if err := dec.Decode(v); err != nil && !errors.Is(err, io.EOF) {
		return &app.CodedError{Status: 400, Code: "bad_json", Msg: err.Error()}
	}
	return nil
}

func pathID(r *http.Request, name string) (int64, error) {
	v, err := strconv.ParseInt(r.PathValue(name), 10, 64)
	if err != nil {
		return 0, &app.CodedError{Status: 400, Code: "bad_id", Msg: "bad id"}
	}
	return v, nil
}

func (s *Server) setCookie(w http.ResponseWriter, name, token string, maxAge int) {
	http.SetCookie(w, &http.Cookie{Name: name, Value: token, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: s.Secure, MaxAge: maxAge})
}

func cookie(r *http.Request, name string) string {
	c, err := r.Cookie(name)
	if err != nil {
		return ""
	}
	return c.Value
}

func (s *Server) withKid(gate string, h func(w http.ResponseWriter, r *http.Request, u db.User)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, ok := s.App.SessionUser(r.Context(), cookie(r, kidCookie), "child")
		if !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "login_required"})
			return
		}
		if gate != "" {
			if err := s.App.Gate(r.Context(), u.ID, gate); err != nil {
				writeErr(w, err)
				return
			}
		}
		h(w, r, u)
	}
}

func (s *Server) withParent(h func(w http.ResponseWriter, r *http.Request, u db.User)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, ok := s.App.SessionUser(r.Context(), cookie(r, parentCookie), "parent")
		if !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "parent_login_required"})
			return
		}
		h(w, r, u)
	}
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (s *statusRecorder) WriteHeader(code int) {
	s.status = code
	s.ResponseWriter.WriteHeader(code)
}

func logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: 200}
		next.ServeHTTP(rec, r)
		if strings.HasPrefix(r.URL.Path, "/api/") && r.URL.Path != "/api/kid/heartbeat" {
			slog.Info("api", "method", r.Method, "path", r.URL.Path, "status", rec.status, "ms", time.Since(start).Milliseconds())
		}
	})
}

// ---------------------------------------------------------------- static

// bgmTracks and bgmExts: optional music files the family puts in DATA_DIR/bgm (not bundled).
var (
	bgmTracks = []string{"dungeon", "battle", "boss"}
	bgmExts   = []string{".ogg", ".m4a", ".mp3"}
)

func (s *Server) bgmPath(track string) (string, string) {
	for _, ext := range bgmExts {
		full := filepath.Join(s.App.DataDir, "bgm", track+ext)
		if st, err := os.Stat(full); err == nil && st.Mode().IsRegular() {
			return full, track + ext
		}
	}
	return "", ""
}

// bgmIndex lists the tracks that have a file, e.g. {"battle": "/bgm/battle.ogg"}.
func (s *Server) bgmIndex(w http.ResponseWriter, _ *http.Request) {
	out := map[string]string{}
	for _, t := range bgmTracks {
		if _, name := s.bgmPath(t); name != "" {
			out[t] = "/bgm/" + name
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) bgmFile(w http.ResponseWriter, r *http.Request) {
	file := r.PathValue("file")
	for _, t := range bgmTracks {
		if full, name := s.bgmPath(t); name != "" && name == file {
			w.Header().Set("Cache-Control", "no-cache")
			http.ServeFile(w, r, full)
			return
		}
	}
	http.NotFound(w, r)
}

func (s *Server) contentFiles() http.Handler {
	root := s.App.ContentDir
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := path.Clean("/" + r.URL.Path)
		if !(strings.HasPrefix(p, "/kanjivg/") || strings.HasPrefix(p, "/game/")) || !strings.HasSuffix(p, ".json") {
			http.NotFound(w, r)
			return
		}
		full := filepath.Join(root, filepath.FromSlash(p))
		if _, err := os.Stat(full); err != nil {
			http.NotFound(w, r)
			return
		}
		if strings.HasPrefix(p, "/kanjivg/") {
			w.Header().Set("Cache-Control", "public, max-age=86400")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		http.ServeFile(w, r, full)
	})
}

func (s *Server) webApp() http.Handler {
	if s.Web == nil {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, "web app not built (run pnpm build or set WEB_DIR)", http.StatusNotFound)
		})
	}
	files := http.FileServer(http.FS(s.Web))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if p != "" {
			if f, err := s.Web.Open(p); err == nil {
				st, err := f.Stat()
				f.Close()
				if err == nil && !st.IsDir() {
					if strings.HasPrefix(p, "assets/") {
						w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
					}
					files.ServeHTTP(w, r)
					return
				}
			}
		}
		// SPA fallback
		b, err := fs.ReadFile(s.Web, "index.html")
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(b)
	})
}

// ---------------------------------------------------------------- public / auth

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	setup, err := s.App.SetupRequired(ctx)
	if err != nil {
		writeErr(w, err)
		return
	}
	out := map[string]any{"setupRequired": setup, "parent": nil, "child": nil, "day": s.App.Today(ctx)}
	if u, ok := s.App.SessionUser(ctx, cookie(r, parentCookie), "parent"); ok {
		out["parent"] = map[string]any{"id": u.ID, "name": u.Name}
	}
	if u, ok := s.App.SessionUser(ctx, cookie(r, kidCookie), "child"); ok {
		out["child"] = map[string]any{"id": u.ID, "name": u.Name, "avatar": u.Avatar, "grade": u.Grade}
	}
	writeJSON(w, 200, out)
}

func (s *Server) setup(w http.ResponseWriter, r *http.Request) {
	var in struct{ Name, Password string }
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	tok, err := s.App.Setup(r.Context(), in.Name, in.Password)
	if err != nil {
		writeErr(w, err)
		return
	}
	s.setCookie(w, parentCookie, tok, 0)
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) parentLogin(w http.ResponseWriter, r *http.Request) {
	var in struct{ Password string }
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	tok, err := s.App.ParentLogin(r.Context(), in.Password)
	if err != nil {
		writeErr(w, err)
		return
	}
	s.setCookie(w, parentCookie, tok, 0)
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) childLogin(w http.ResponseWriter, r *http.Request) {
	var in struct {
		ChildID int64  `json:"childId"`
		Pin     string `json:"pin"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	tok, err := s.App.ChildLogin(r.Context(), in.ChildID, in.Pin)
	if err != nil {
		writeErr(w, err)
		return
	}
	// the child stays logged in on the tablet (2.1)
	s.setCookie(w, kidCookie, tok, 400*24*3600)
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Role string `json:"role"`
	}
	_ = readJSON(r, &in)
	ctx := r.Context()
	if in.Role == "" || in.Role == "parent" {
		if t := cookie(r, parentCookie); t != "" {
			_ = s.App.Logout(ctx, t)
		}
		s.setCookie(w, parentCookie, "", -1)
	}
	if in.Role == "" || in.Role == "kid" {
		if t := cookie(r, kidCookie); t != "" {
			_ = s.App.Logout(ctx, t)
		}
		s.setCookie(w, kidCookie, "", -1)
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) publicChildren(w http.ResponseWriter, r *http.Request) {
	cs, err := s.App.ListChildren(r.Context())
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, cs)
}

// ---------------------------------------------------------------- kid

func (s *Server) kidToday(w http.ResponseWriter, r *http.Request, u db.User) {
	v, err := s.App.KidToday(r.Context(), u.ID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, v)
}

func (s *Server) kidHeartbeat(w http.ResponseWriter, r *http.Request, u db.User) {
	var in struct {
		Mode   string `json:"mode"`
		Active bool   `json:"active"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	res, err := s.App.Heartbeat(r.Context(), u.ID, in.Mode, in.Active)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, res)
}

func (s *Server) kidBreakDone(w http.ResponseWriter, r *http.Request, u db.User) {
	if err := s.App.BreakDone(r.Context(), u.ID); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) kidNext(w http.ResponseWriter, r *http.Request, u db.User) {
	res, err := s.App.Next(r.Context(), u.ID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, res)
}

func (s *Server) kidAttempt(w http.ResponseWriter, r *http.Request, u db.User) {
	var in app.AttemptInput
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	res, err := s.App.RecordAttempt(r.Context(), u.ID, in)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, res)
}

func (s *Server) kidCards(w http.ResponseWriter, r *http.Request, u db.User) {
	v, err := s.App.Cards(r.Context(), u.ID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, v)
}

func (s *Server) kidCard(w http.ResponseWriter, r *http.Request, u db.User) {
	v, err := s.App.CardDetail(r.Context(), u.ID, r.PathValue("skillId"))
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, v)
}

func (s *Server) kidGame(w http.ResponseWriter, r *http.Request, u db.User) {
	v, err := s.App.GameState(r.Context(), u.ID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, v)
}

func (s *Server) kidStarter(w http.ResponseWriter, r *http.Request, u db.User) {
	var in struct {
		Type string `json:"type"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	m, err := s.App.ChooseStarter(r.Context(), u.ID, in.Type)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, m)
}

func (s *Server) kidHatch(w http.ResponseWriter, r *http.Request, u db.User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, err)
		return
	}
	m, err := s.App.HatchEgg(r.Context(), u.ID, id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, m)
}

func (s *Server) kidParty(w http.ResponseWriter, r *http.Request, u db.User) {
	var in struct {
		IDs []int64 `json:"ids"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	if err := s.App.SetParty(r.Context(), u.ID, in.IDs); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) kidPartner(w http.ResponseWriter, r *http.Request, u db.User) {
	var in struct {
		ID int64 `json:"id"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	if err := s.App.SetPartner(r.Context(), u.ID, in.ID); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) kidNickname(w http.ResponseWriter, r *http.Request, u db.User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, err)
		return
	}
	var in struct {
		Name string `json:"name"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	if err := s.App.SetNickname(r.Context(), u.ID, id, in.Name); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) kidFeed(w http.ResponseWriter, r *http.Request, u db.User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, err)
		return
	}
	var in struct {
		Item string `json:"item"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	ev, err := s.App.Feed(r.Context(), u.ID, id, in.Item)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"events": ev})
}

func (s *Server) kidStartRun(w http.ResponseWriter, r *http.Request, u db.User) {
	var in struct {
		StartFloor int `json:"startFloor"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	v, err := s.App.StartRun(r.Context(), u.ID, in.StartFloor)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, v)
}

func (s *Server) kidFloor(w http.ResponseWriter, r *http.Request, u db.User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, err)
		return
	}
	var in app.FloorInput
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	v, err := s.App.SubmitFloor(r.Context(), u.ID, id, in)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, v)
}

func (s *Server) kidBuy(w http.ResponseWriter, r *http.Request, u db.User) {
	var in struct {
		Item string `json:"item"`
		Qty  int    `json:"qty"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	if in.Qty == 0 {
		in.Qty = 1
	}
	if err := s.App.Buy(r.Context(), u.ID, in.Item, in.Qty); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// ---------------------------------------------------------------- parent

func (s *Server) pChildren(w http.ResponseWriter, r *http.Request, _ db.User) {
	cs, err := s.App.ListChildren(r.Context())
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, cs)
}

func (s *Server) pCreateChild(w http.ResponseWriter, r *http.Request, _ db.User) {
	var in app.ChildInput
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	c, err := s.App.CreateChild(r.Context(), in)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, c)
}

func (s *Server) pUpdateChild(w http.ResponseWriter, r *http.Request, _ db.User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, err)
		return
	}
	var in app.ChildInput
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	if err := s.App.UpdateChild(r.Context(), id, in); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) pGetSettings(w http.ResponseWriter, r *http.Request, _ db.User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, err)
		return
	}
	st, err := s.App.ChildSettings(r.Context(), id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, st)
}

func (s *Server) pPutSettings(w http.ResponseWriter, r *http.Request, _ db.User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, err)
		return
	}
	st := settings.Defaults()
	if err := readJSON(r, &st); err != nil {
		writeErr(w, err)
		return
	}
	if st.Weekday == nil {
		st.Weekday = map[string]settings.DayLimits{}
	}
	if _, err := s.App.ChildSettings(r.Context(), id); err != nil {
		writeErr(w, err)
		return
	}
	if err := s.App.SaveSettings(r.Context(), id, st); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, st)
}

func (s *Server) withChildID(w http.ResponseWriter, r *http.Request, fn func(id int64) (any, error)) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, err)
		return
	}
	v, err := fn(id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, v)
}

func (s *Server) pDashboard(w http.ResponseWriter, r *http.Request, _ db.User) {
	s.withChildID(w, r, func(id int64) (any, error) { return s.App.Dashboard(r.Context(), id) })
}

func (s *Server) pSkillMap(w http.ResponseWriter, r *http.Request, _ db.User) {
	s.withChildID(w, r, func(id int64) (any, error) { return s.App.SkillMap(r.Context(), id) })
}

func (s *Server) pSkillDetail(w http.ResponseWriter, r *http.Request, _ db.User) {
	s.withChildID(w, r, func(id int64) (any, error) { return s.App.SkillDetail(r.Context(), id, r.PathValue("skillId")) })
}

func (s *Server) pAttempt(w http.ResponseWriter, r *http.Request, _ db.User) {
	s.withChildID(w, r, func(id int64) (any, error) { return s.App.AttemptDetail(r.Context(), id) })
}

func (s *Server) pOverride(w http.ResponseWriter, r *http.Request, _ db.User) {
	var in struct {
		Correct bool `json:"correct"`
		Pos     *int `json:"pos"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	pos := -1
	if in.Pos != nil {
		pos = *in.Pos
	}
	s.withChildID(w, r, func(id int64) (any, error) {
		return map[string]bool{"ok": true}, s.App.Override(r.Context(), id, in.Correct, pos)
	})
}

func (s *Server) pTimeAdjust(w http.ResponseWriter, r *http.Request, _ db.User) {
	var in struct {
		StudyMin int `json:"studyMin"`
		FunMin   int `json:"funMin"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	s.withChildID(w, r, func(id int64) (any, error) {
		return map[string]bool{"ok": true}, s.App.AdjustTime(r.Context(), id, in.StudyMin, in.FunMin)
	})
}

func (s *Server) pLimitOff(w http.ResponseWriter, r *http.Request, _ db.User) {
	var in struct {
		Study bool `json:"study"`
		Fun   bool `json:"fun"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	s.withChildID(w, r, func(id int64) (any, error) {
		return map[string]bool{"ok": true}, s.App.SetLimitOff(r.Context(), id, in.Study, in.Fun)
	})
}

func (s *Server) pTicket(w http.ResponseWriter, r *http.Request, _ db.User) {
	s.withChildID(w, r, func(id int64) (any, error) { return map[string]bool{"ok": true}, s.App.GiveTicket(r.Context(), id) })
}

func (s *Server) pTests(w http.ResponseWriter, r *http.Request, _ db.User) {
	s.withChildID(w, r, func(id int64) (any, error) { return s.App.ListTests(r.Context(), id) })
}

func (s *Server) pCreateTest(w http.ResponseWriter, r *http.Request, _ db.User) {
	var in app.TestInput
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	s.withChildID(w, r, func(id int64) (any, error) { return s.App.CreateTest(r.Context(), id, in) })
}

func (s *Server) pDeleteTest(w http.ResponseWriter, r *http.Request, _ db.User) {
	tid, err := pathID(r, "testId")
	if err != nil {
		writeErr(w, err)
		return
	}
	s.withChildID(w, r, func(id int64) (any, error) {
		return map[string]bool{"ok": true}, s.App.DeleteTest(r.Context(), id, tid)
	})
}

func (s *Server) pScope(w http.ResponseWriter, r *http.Request, _ db.User) {
	s.withChildID(w, r, func(id int64) (any, error) { return s.App.Scope(r.Context(), id) })
}

func (s *Server) pPutScope(w http.ResponseWriter, r *http.Request, _ db.User) {
	var in struct {
		Skills map[string]bool `json:"skills"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	s.withChildID(w, r, func(id int64) (any, error) {
		return map[string]bool{"ok": true}, s.App.SetScope(r.Context(), id, in.Skills)
	})
}

func (s *Server) pTheme(w http.ResponseWriter, r *http.Request, _ db.User) {
	s.withChildID(w, r, func(id int64) (any, error) { return s.App.Theme(r.Context(), id) })
}

func (s *Server) pMusic(w http.ResponseWriter, r *http.Request, _ db.User) {
	s.withChildID(w, r, func(id int64) (any, error) { return s.App.MusicReport(r.Context(), id) })
}

func (s *Server) pMusicTrend(w http.ResponseWriter, r *http.Request, _ db.User) {
	s.withChildID(w, r, func(id int64) (any, error) { return s.App.MusicTrend(r.Context(), id, r.PathValue("skillId")) })
}

func (s *Server) pPutTheme(w http.ResponseWriter, r *http.Request, _ db.User) {
	var in app.ThemeInput
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	s.withChildID(w, r, func(id int64) (any, error) { return s.App.SetTheme(r.Context(), id, in) })
}

func (s *Server) pUnit(w http.ResponseWriter, r *http.Request, _ db.User) {
	var in struct {
		Title string `json:"title"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	if err := s.App.UpdateUnitTitle(r.Context(), r.PathValue("id"), in.Title); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) pItems(w http.ResponseWriter, r *http.Request, _ db.User) {
	items, err := s.App.Items(r.Context())
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, items)
}

func (s *Server) pPutItem(w http.ResponseWriter, r *http.Request, _ db.User) {
	var in app.ItemUpdate
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	if err := s.App.UpdateItem(r.Context(), in); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) pPacks(w http.ResponseWriter, r *http.Request, _ db.User) {
	p, err := s.App.Packs(r.Context())
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, p)
}

func (s *Server) pImport(w http.ResponseWriter, r *http.Request, _ db.User) {
	ct := r.Header.Get("Content-Type")
	if strings.Contains(ct, "yaml") || strings.HasPrefix(ct, "text/") {
		raw, err := io.ReadAll(io.LimitReader(r.Body, 32<<20))
		if err != nil {
			writeErr(w, err)
			return
		}
		id, err := s.App.ImportPackYAML(r.Context(), raw)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"imported": []string{id}})
		return
	}
	var in struct {
		Force bool `json:"force"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	ids, err := s.App.ImportPacks(r.Context(), in.Force)
	if err != nil {
		writeErr(w, err)
		return
	}
	if ids == nil {
		ids = []string{}
	}
	writeJSON(w, 200, map[string]any{"imported": ids})
}

func (s *Server) pExport(w http.ResponseWriter, r *http.Request, _ db.User) {
	stamp := time.Now().Format("20060102-1504")
	switch r.URL.Query().Get("type") {
	case "csv":
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="kanji-dungeon-attempts-`+stamp+`.csv"`)
		if err := s.App.ExportCSV(r.Context(), w); err != nil {
			slog.Error("export csv", "err", err)
		}
	default:
		w.Header().Set("Content-Type", "application/vnd.sqlite3")
		w.Header().Set("Content-Disposition", `attachment; filename="kanji-dungeon-`+stamp+`.sqlite"`)
		if err := s.App.ExportDB(r.Context(), w); err != nil {
			slog.Error("export db", "err", err)
		}
	}
}

func (s *Server) pGlobal(w http.ResponseWriter, r *http.Request, _ db.User) {
	writeJSON(w, 200, map[string]any{"dayStartHour": s.App.Days(r.Context()).StartHour})
}

func (s *Server) pPutGlobal(w http.ResponseWriter, r *http.Request, _ db.User) {
	var in struct {
		DayStartHour int `json:"dayStartHour"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	if err := s.App.SetDayStartHour(r.Context(), in.DayStartHour); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) pPassword(w http.ResponseWriter, r *http.Request, u db.User) {
	var in struct {
		Old string `json:"old"`
		New string `json:"new"`
	}
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	if err := s.App.ChangePassword(r.Context(), u.ID, in.Old, in.New); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

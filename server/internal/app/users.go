package app

import (
	"context"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"kanjidungeon/server/internal/auth"
	"kanjidungeon/server/internal/store"
	"kanjidungeon/server/internal/store/db"
)

// ParentIdle is how long a parent session survives without activity (2.1).
const ParentIdle = 30 * time.Minute

var pinRe = regexp.MustCompile(`^\d{4}$`)

// SetupRequired is true until the first parent account exists.
func (a *App) SetupRequired(ctx context.Context) (bool, error) {
	n, err := a.St.Q.CountParents(ctx)
	return n == 0, err
}

// Setup creates the parent account (first run only).
func (a *App) Setup(ctx context.Context, name, password string) (string, error) {
	if utf8.RuneCountInString(password) < 6 {
		return "", coded(400, "weak_password", "password must be at least 6 characters")
	}
	if strings.TrimSpace(name) == "" {
		name = "ほごしゃ"
	}
	hash, err := auth.Hash(password, auth.Default)
	if err != nil {
		return "", err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	var token string
	err = a.St.Tx(ctx, func(q *db.Queries) error {
		n, err := q.CountParents(ctx)
		if err != nil {
			return err
		}
		if n > 0 {
			return coded(409, "already_setup", "setup already done")
		}
		u, err := q.CreateUser(ctx, db.CreateUserParams{Role: "parent", Name: name, PasswordHash: hash, CreatedAt: store.Now(a.Clock.Now())})
		if err != nil {
			return err
		}
		token, err = a.newSession(ctx, q, u)
		return err
	})
	return token, err
}

func (a *App) newSession(ctx context.Context, q *db.Queries, u db.User) (string, error) {
	tok, hash, err := auth.NewToken()
	if err != nil {
		return "", err
	}
	now := store.Now(a.Clock.Now())
	return tok, q.CreateSession(ctx, db.CreateSessionParams{TokenHash: hash, UserID: u.ID, Role: u.Role, CreatedAt: now, LastSeenAt: now})
}

// ParentLogin checks the parent password.
func (a *App) ParentLogin(ctx context.Context, password string) (string, error) {
	p, err := a.St.Q.GetFirstParent(ctx)
	if store.IsNotFound(err) {
		return "", coded(409, "setup_required", "setup required")
	}
	if err != nil {
		return "", err
	}
	if !auth.Verify(password, p.PasswordHash) {
		time.Sleep(300 * time.Millisecond)
		return "", coded(401, "bad_password", "wrong password")
	}
	return a.newSession(ctx, a.St.Q, p)
}

// ChangePassword updates the parent password.
func (a *App) ChangePassword(ctx context.Context, parentID int64, oldPw, newPw string) error {
	p, err := a.St.Q.GetUser(ctx, parentID)
	if err != nil {
		return err
	}
	if !auth.Verify(oldPw, p.PasswordHash) {
		return coded(401, "bad_password", "wrong password")
	}
	if utf8.RuneCountInString(newPw) < 6 {
		return coded(400, "weak_password", "password must be at least 6 characters")
	}
	h, err := auth.Hash(newPw, auth.Default)
	if err != nil {
		return err
	}
	return a.St.Q.SetPassword(ctx, db.SetPasswordParams{PasswordHash: h, ID: parentID})
}

type pinGuard struct {
	mu    sync.Mutex
	fails map[int64]int
	until map[int64]time.Time
}

var pins = &pinGuard{fails: map[int64]int{}, until: map[int64]time.Time{}}

// ChildLogin logs a child in with avatar + PIN (or no PIN).
func (a *App) ChildLogin(ctx context.Context, childID int64, pin string) (string, error) {
	u, err := a.child(ctx, a.St.Q, childID)
	if err != nil {
		return "", err
	}
	now := a.Clock.Now()
	pins.mu.Lock()
	locked := now.Before(pins.until[childID])
	pins.mu.Unlock()
	if locked {
		return "", coded(429, "pin_locked", "too many tries")
	}
	if u.PinHash != "" && !auth.Verify(pin, u.PinHash) {
		pins.mu.Lock()
		pins.fails[childID]++
		if pins.fails[childID] >= 5 {
			pins.until[childID] = now.Add(time.Minute)
			pins.fails[childID] = 0
		}
		pins.mu.Unlock()
		return "", coded(401, "bad_pin", "wrong pin")
	}
	pins.mu.Lock()
	pins.fails[childID] = 0
	pins.mu.Unlock()
	if err := a.Gate(ctx, childID, "any"); err != nil {
		return "", err
	}
	return a.newSession(ctx, a.St.Q, u)
}

// Logout removes a session.
func (a *App) Logout(ctx context.Context, token string) error {
	return a.St.Q.DeleteSession(ctx, auth.TokenHash(token))
}

// SessionUser resolves a session token; parent sessions expire after 30 idle minutes.
func (a *App) SessionUser(ctx context.Context, token, role string) (db.User, bool) {
	if token == "" {
		return db.User{}, false
	}
	h := auth.TokenHash(token)
	s, err := a.St.Q.GetSession(ctx, h)
	if err != nil || s.Role != role {
		return db.User{}, false
	}
	now := a.Clock.Now()
	if role == "parent" {
		last, err := time.Parse(time.RFC3339Nano, s.LastSeenAt)
		if err != nil || now.Sub(last) > ParentIdle {
			_ = a.St.Q.DeleteSession(ctx, h)
			return db.User{}, false
		}
	}
	u, err := a.St.Q.GetUser(ctx, s.UserID)
	if err != nil || u.Disabled == 1 {
		return db.User{}, false
	}
	if last, err := time.Parse(time.RFC3339Nano, s.LastSeenAt); err != nil || now.Sub(last) > time.Minute {
		_ = a.St.Q.TouchSession(ctx, db.TouchSessionParams{LastSeenAt: store.Now(now), TokenHash: h})
	}
	return u, true
}

// ChildSummary is shown on the avatar login screen.
type ChildSummary struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	Avatar string `json:"avatar"`
	Grade  int64  `json:"grade"`
	HasPin bool   `json:"hasPin"`
}

// ListChildren for the login screen and the parent pages.
func (a *App) ListChildren(ctx context.Context) ([]ChildSummary, error) {
	cs, err := a.St.Q.ListChildren(ctx)
	if err != nil {
		return nil, err
	}
	out := []ChildSummary{}
	for _, c := range cs {
		out = append(out, ChildSummary{ID: c.ID, Name: c.Name, Avatar: c.Avatar, Grade: c.Grade, HasPin: c.PinHash != ""})
	}
	return out, nil
}

// ChildInput is used to create or edit a child.
type ChildInput struct {
	Name   string  `json:"name"`
	Grade  int64   `json:"grade"`
	Avatar string  `json:"avatar"`
	Pin    *string `json:"pin"` // nil = unchanged, "" = no PIN
}

func validateChild(in ChildInput) error {
	if strings.TrimSpace(in.Name) == "" || utf8.RuneCountInString(in.Name) > 12 {
		return coded(400, "bad_name", "name must be 1..12 characters")
	}
	if in.Grade < 1 || in.Grade > 6 {
		return coded(400, "bad_grade", "grade must be 1..6")
	}
	if in.Pin != nil && *in.Pin != "" && !pinRe.MatchString(*in.Pin) {
		return coded(400, "bad_pin", "PIN must be 4 digits")
	}
	return nil
}

// CreateChild registers a child (兄弟対応: any number).
func (a *App) CreateChild(ctx context.Context, in ChildInput) (ChildSummary, error) {
	if err := validateChild(in); err != nil {
		return ChildSummary{}, err
	}
	pinHash := ""
	if in.Pin != nil && *in.Pin != "" {
		h, err := auth.Hash(*in.Pin, auth.Default)
		if err != nil {
			return ChildSummary{}, err
		}
		pinHash = h
	}
	u, err := a.St.Q.CreateUser(ctx, db.CreateUserParams{Role: "child", Name: in.Name, PinHash: pinHash, Avatar: in.Avatar, Grade: in.Grade, CreatedAt: store.Now(a.Clock.Now())})
	if err != nil {
		return ChildSummary{}, err
	}
	return ChildSummary{ID: u.ID, Name: u.Name, Avatar: u.Avatar, Grade: u.Grade, HasPin: pinHash != ""}, nil
}

// UpdateChild edits a child profile.
func (a *App) UpdateChild(ctx context.Context, id int64, in ChildInput) error {
	if err := validateChild(in); err != nil {
		return err
	}
	if _, err := a.child(ctx, a.St.Q, id); err != nil {
		return err
	}
	if err := a.St.Q.UpdateChild(ctx, db.UpdateChildParams{Name: in.Name, Avatar: in.Avatar, Grade: in.Grade, ID: id}); err != nil {
		return err
	}
	if in.Pin != nil {
		h := ""
		if *in.Pin != "" {
			var err error
			if h, err = auth.Hash(*in.Pin, auth.Default); err != nil {
				return err
			}
		}
		return a.St.Q.SetPin(ctx, db.SetPinParams{PinHash: h, ID: id})
	}
	return nil
}

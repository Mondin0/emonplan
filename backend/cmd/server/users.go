package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/mail"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

type authUserKey struct{}

type userRecord struct {
	ID        int64     `json:"id"`
	Name      string    `json:"name"`
	Email     string    `json:"email"`
	Role      string    `json:"role"`
	Active    bool      `json:"active"`
	CreatedAt time.Time `json:"created_at"`
}

type userAuthRow struct {
	User         userRecord
	PasswordHash string
}

var (
	errEmailTaken      = errors.New("email already exists")
	errUserNotFound    = errors.New("user not found")
	errLastAdmin       = errors.New("cannot remove or demote last active admin")
	errSelfAction      = errors.New("cannot perform this action on own account")
	errInvalidPassword = errors.New("invalid credentials")
	errUserInactive    = errors.New("user account is inactive")

	dummyBcryptHash, _ = bcrypt.GenerateFromPassword([]byte("dummy-timing-password-placeholder"), bcrypt.DefaultCost)
)

func withAuthUser(ctx context.Context, u userRecord) context.Context {
	return context.WithValue(ctx, authUserKey{}, u)
}

func authUserFromContext(ctx context.Context) (userRecord, bool) {
	u, ok := ctx.Value(authUserKey{}).(userRecord)
	return u, ok && u.ID > 0
}

func authUserID(ctx context.Context) int64 {
	u, ok := authUserFromContext(ctx)
	if !ok {
		return 0
	}
	return u.ID
}

func normalizeEmail(raw string) string {
	return strings.ToLower(strings.TrimSpace(raw))
}

func validEmail(raw string) bool {
	email := normalizeEmail(raw)
	if email == "" || len(email) > 254 || strings.ContainsAny(email, "\x00\r\n") {
		return false
	}
	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Address != email {
		return false
	}
	parts := strings.Split(email, "@")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return false
	}
	domain := parts[1]
	if !strings.Contains(domain, ".") || strings.HasPrefix(domain, ".") || strings.HasSuffix(domain, ".") || strings.Contains(domain, "..") {
		return false
	}
	return true
}

func validUserName(raw string) bool {
	name := strings.TrimSpace(raw)
	return name != "" && utf8.RuneCountInString(name) <= 120 && !strings.ContainsRune(name, 0)
}

func validPassword(password string) bool {
	return len(password) >= 8 && len(password) <= 72 && !strings.ContainsRune(password, 0)
}

func validRole(role string) bool {
	return role == "admin" || role == "user"
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

type userStore interface {
	authenticate(ctx context.Context, email, password string) (userRecord, error)
	createSession(ctx context.Context, userID int64, tokenHash []byte) error
	getUserBySession(ctx context.Context, tokenHash []byte) (userRecord, error)
	deleteSession(ctx context.Context, tokenHash []byte) error
	deleteOtherSessions(ctx context.Context, userID int64, keepTokenHash []byte) error

	registerUser(ctx context.Context, name, email, passwordHash string) (userRecord, error)
	listUsers(ctx context.Context) ([]userRecord, error)
	createUser(ctx context.Context, name, email, passwordHash, role string) (userRecord, error)
	updateUser(ctx context.Context, actorID, targetID int64, name, email, role string, active bool, newPasswordHash string) (userRecord, error)
	deleteUser(ctx context.Context, actorID, targetID int64) error

	updateOwnAccount(ctx context.Context, userID int64, name, email string) (userRecord, error)
	changeOwnPassword(ctx context.Context, userID int64, currentPassword, newPasswordHash string, keepTokenHash []byte) error
}

type userDB struct{ db *pgxpool.Pool }

func (s userDB) authenticate(ctx context.Context, email, password string) (userRecord, error) {
	norm := normalizeEmail(email)
	var u userRecord
	var hash string
	err := s.db.QueryRow(ctx, `SELECT id, name, email, role, active, created_at, password_hash FROM users WHERE lower(email) = $1`, norm).
		Scan(&u.ID, &u.Name, &u.Email, &u.Role, &u.Active, &u.CreatedAt, &hash)
	if errors.Is(err, pgx.ErrNoRows) {
		_ = bcrypt.CompareHashAndPassword(dummyBcryptHash, []byte(password))
		return userRecord{}, errInvalidPassword
	}
	if err != nil {
		return userRecord{}, err
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) != nil {
		return userRecord{}, errInvalidPassword
	}
	if !u.Active {
		return userRecord{}, errUserInactive
	}
	return u, nil
}

func (s userDB) createSession(ctx context.Context, userID int64, tokenHash []byte) error {
	_, _ = s.db.Exec(ctx, `DELETE FROM sessions WHERE expires_at <= now()`)
	_, err := s.db.Exec(ctx, `INSERT INTO sessions(token_hash, user_id, expires_at) VALUES($1, $2, now() + interval '24 hours')`, tokenHash, userID)
	return err
}

func (s userDB) getUserBySession(ctx context.Context, tokenHash []byte) (userRecord, error) {
	var u userRecord
	err := s.db.QueryRow(ctx, `SELECT u.id, u.name, u.email, u.role, u.active, u.created_at
		FROM sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active = true`, tokenHash).
		Scan(&u.ID, &u.Name, &u.Email, &u.Role, &u.Active, &u.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return userRecord{}, errUserNotFound
	}
	return u, err
}

func (s userDB) deleteSession(ctx context.Context, tokenHash []byte) error {
	_, err := s.db.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, tokenHash)
	return err
}

func (s userDB) deleteOtherSessions(ctx context.Context, userID int64, keepTokenHash []byte) error {
	_, err := s.db.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2`, userID, keepTokenHash)
	return err
}

func (s userDB) registerUser(ctx context.Context, name, email, passwordHash string) (userRecord, error) {
	return s.createUser(ctx, name, email, passwordHash, "user")
}

func (s userDB) createUser(ctx context.Context, name, email, passwordHash, role string) (userRecord, error) {
	var u userRecord
	err := s.db.QueryRow(ctx, `INSERT INTO users(name, email, password_hash, role, active)
		VALUES($1, $2, $3, $4, true)
		RETURNING id, name, email, role, active, created_at`,
		strings.TrimSpace(name), normalizeEmail(email), passwordHash, role).
		Scan(&u.ID, &u.Name, &u.Email, &u.Role, &u.Active, &u.CreatedAt)
	if isUniqueViolation(err) {
		return userRecord{}, errEmailTaken
	}
	return u, err
}

func (s userDB) listUsers(ctx context.Context) ([]userRecord, error) {
	rows, err := s.db.Query(ctx, `SELECT id, name, email, role, active, created_at FROM users ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []userRecord{}
	for rows.Next() {
		var u userRecord
		if err := rows.Scan(&u.ID, &u.Name, &u.Email, &u.Role, &u.Active, &u.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

func (s userDB) updateUser(ctx context.Context, actorID, targetID int64, name, email, role string, active bool, newPasswordHash string) (userRecord, error) {
	if actorID == targetID && (!active || role != "admin") {
		return userRecord{}, errSelfAction
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return userRecord{}, err
	}
	defer tx.Rollback(ctx)

	var currentRole string
	var currentActive bool
	err = tx.QueryRow(ctx, `SELECT role, active FROM users WHERE id = $1 FOR UPDATE`, targetID).Scan(&currentRole, &currentActive)
	if errors.Is(err, pgx.ErrNoRows) {
		return userRecord{}, errUserNotFound
	}
	if err != nil {
		return userRecord{}, err
	}
	if currentRole == "admin" && currentActive && (role != "admin" || !active) {
		var otherAdmins int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM users WHERE role = 'admin' AND active = true AND id <> $1`, targetID).Scan(&otherAdmins); err != nil {
			return userRecord{}, err
		}
		if otherAdmins == 0 {
			return userRecord{}, errLastAdmin
		}
	}

	var u userRecord
	if newPasswordHash != "" {
		err = tx.QueryRow(ctx, `UPDATE users
			SET name = $2, email = $3, role = $4, active = $5, password_hash = $6
			WHERE id = $1
			RETURNING id, name, email, role, active, created_at`,
			targetID, strings.TrimSpace(name), normalizeEmail(email), role, active, newPasswordHash).
			Scan(&u.ID, &u.Name, &u.Email, &u.Role, &u.Active, &u.CreatedAt)
	} else {
		err = tx.QueryRow(ctx, `UPDATE users
			SET name = $2, email = $3, role = $4, active = $5
			WHERE id = $1
			RETURNING id, name, email, role, active, created_at`,
			targetID, strings.TrimSpace(name), normalizeEmail(email), role, active).
			Scan(&u.ID, &u.Name, &u.Email, &u.Role, &u.Active, &u.CreatedAt)
	}
	if isUniqueViolation(err) {
		return userRecord{}, errEmailTaken
	}
	if err != nil {
		return userRecord{}, err
	}
	if !active || newPasswordHash != "" {
		if _, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1`, targetID); err != nil {
			return userRecord{}, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return userRecord{}, err
	}
	return u, nil
}

func (s userDB) deleteUser(ctx context.Context, actorID, targetID int64) error {
	if actorID == targetID {
		return errSelfAction
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var currentRole string
	var currentActive bool
	err = tx.QueryRow(ctx, `SELECT role, active FROM users WHERE id = $1 FOR UPDATE`, targetID).Scan(&currentRole, &currentActive)
	if errors.Is(err, pgx.ErrNoRows) {
		return errUserNotFound
	}
	if err != nil {
		return err
	}
	if currentRole == "admin" && currentActive {
		var otherAdmins int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM users WHERE role = 'admin' AND active = true AND id <> $1`, targetID).Scan(&otherAdmins); err != nil {
			return err
		}
		if otherAdmins == 0 {
			return errLastAdmin
		}
	}

	for _, stmt := range []string{
		`DELETE FROM sessions WHERE user_id = $1`,
		`DELETE FROM quotations WHERE project_id IN (SELECT id FROM projects WHERE user_id = $1)`,
		`DELETE FROM projects WHERE user_id = $1`,
		`DELETE FROM clients WHERE user_id = $1`,
		`DELETE FROM materials WHERE user_id = $1`,
		`DELETE FROM user_profiles WHERE user_id = $1`,
		`DELETE FROM users WHERE id = $1`,
	} {
		if _, err := tx.Exec(ctx, stmt, targetID); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func (s userDB) updateOwnAccount(ctx context.Context, userID int64, name, email string) (userRecord, error) {
	var u userRecord
	err := s.db.QueryRow(ctx, `UPDATE users SET name = $2, email = $3 WHERE id = $1 RETURNING id, name, email, role, active, created_at`,
		userID, strings.TrimSpace(name), normalizeEmail(email)).
		Scan(&u.ID, &u.Name, &u.Email, &u.Role, &u.Active, &u.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return userRecord{}, errUserNotFound
	}
	if isUniqueViolation(err) {
		return userRecord{}, errEmailTaken
	}
	return u, err
}

func (s userDB) changeOwnPassword(ctx context.Context, userID int64, currentPassword, newPasswordHash string, keepTokenHash []byte) error {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var currentHash string
	err = tx.QueryRow(ctx, `SELECT password_hash FROM users WHERE id = $1 FOR UPDATE`, userID).Scan(&currentHash)
	if errors.Is(err, pgx.ErrNoRows) {
		return errUserNotFound
	}
	if err != nil {
		return err
	}
	if bcrypt.CompareHashAndPassword([]byte(currentHash), []byte(currentPassword)) != nil {
		return errInvalidPassword
	}
	if _, err := tx.Exec(ctx, `UPDATE users SET password_hash = $2 WHERE id = $1`, userID, newPasswordHash); err != nil {
		return err
	}
	if len(keepTokenHash) > 0 {
		if _, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2`, userID, keepTokenHash); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func ensureInitialAdmin(ctx context.Context, db *pgxpool.Pool) error {
	var exists bool
	if err := db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users)`).Scan(&exists); err != nil {
		return err
	}
	if exists {
		return nil
	}
	email := normalizeEmail(os.Getenv("OWNER_EMAIL"))
	password := os.Getenv("OWNER_PASSWORD")
	if !validEmail(email) || len(password) < 12 || len(password) > 72 {
		return errors.New("OWNER_EMAIL and OWNER_PASSWORD (12 to 72 characters) required")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	var adminID int64
	if err := db.QueryRow(ctx, `INSERT INTO users(name, email, password_hash, role, active) VALUES('Administrador', $1, $2, 'admin', true) RETURNING id`, email, string(hash)).Scan(&adminID); err != nil {
		return err
	}
	for _, stmt := range []string{
		`UPDATE clients SET user_id = $1 WHERE user_id IS NULL`,
		`UPDATE projects SET user_id = $1 WHERE user_id IS NULL`,
		`UPDATE materials SET user_id = $1 WHERE user_id IS NULL`,
	} {
		if _, err := db.Exec(ctx, stmt, adminID); err != nil {
			return err
		}
	}
	return nil
}

func issueSessionCookie(ctx context.Context, w http.ResponseWriter, store userStore, userID int64) error {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return err
	}
	token := hex.EncodeToString(b)
	h := sha256.Sum256([]byte(token))
	if err := store.createSession(ctx, userID, h[:]); err != nil {
		return err
	}
	http.SetCookie(w, &http.Cookie{
		Name:     "session",
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   os.Getenv("SESSION_SECURE") == "true",
		SameSite: http.SameSiteStrictMode,
		MaxAge:   86400,
	})
	return nil
}

func requireAuthStore(store userStore, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie("session")
		if err != nil || c.Value == "" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		h := sha256.Sum256([]byte(c.Value))
		u, err := store.getUserBySession(r.Context(), h[:])
		if err != nil {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			if !validOrigin(r) {
				http.Error(w, "invalid origin", http.StatusForbidden)
				return
			}
		}
		next.ServeHTTP(w, r.WithContext(withAuthUser(r.Context(), u)))
	})
}

func requireAdmin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, ok := authUserFromContext(r.Context())
		if !ok || u.Role != "admin" {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next(w, r)
	}
}

func registerAuthPublic(r *http.ServeMux, store userStore) {
	r.HandleFunc("POST /api/login", func(w http.ResponseWriter, r *http.Request) {
		if !validOrigin(r) {
			http.Error(w, "invalid origin", http.StatusForbidden)
			return
		}
		var v struct {
			Email    string `json:"email"`
			Password string `json:"password"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		dec.DisallowUnknownFields()
		if dec.Decode(&v) != nil || dec.Decode(&struct{}{}) != io.EOF {
			http.Error(w, "invalid request", http.StatusBadRequest)
			return
		}
		u, err := store.authenticate(r.Context(), v.Email, v.Password)
		if errors.Is(err, errUserInactive) {
			http.Error(w, "Tu cuenta está desactivada. Contactá al administrador.", http.StatusForbidden)
			return
		}
		if errors.Is(err, errInvalidPassword) {
			http.Error(w, "Correo o contraseña incorrectos.", http.StatusUnauthorized)
			return
		}
		if err != nil {
			http.Error(w, "server error", http.StatusInternalServerError)
			return
		}
		if err := issueSessionCookie(r.Context(), w, store, u.ID); err != nil {
			http.Error(w, "server error", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})

	r.HandleFunc("POST /api/register", func(w http.ResponseWriter, r *http.Request) {
		if !validOrigin(r) {
			http.Error(w, "invalid origin", http.StatusForbidden)
			return
		}
		var v struct {
			Name     string `json:"name"`
			Email    string `json:"email"`
			Password string `json:"password"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		dec.DisallowUnknownFields()
		if dec.Decode(&v) != nil || dec.Decode(&struct{}{}) != io.EOF {
			http.Error(w, "Solicitud inválida.", http.StatusBadRequest)
			return
		}
		if !validUserName(v.Name) {
			http.Error(w, "Ingresá tu nombre completo.", http.StatusBadRequest)
			return
		}
		if !validEmail(v.Email) {
			http.Error(w, "Ingresá un correo electrónico válido.", http.StatusBadRequest)
			return
		}
		if !validPassword(v.Password) {
			http.Error(w, "La contraseña debe tener entre 8 y 72 caracteres.", http.StatusBadRequest)
			return
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(v.Password), bcrypt.DefaultCost)
		if err != nil {
			http.Error(w, "server error", http.StatusInternalServerError)
			return
		}
		u, err := store.registerUser(r.Context(), strings.TrimSpace(v.Name), normalizeEmail(v.Email), string(hash))
		if errors.Is(err, errEmailTaken) {
			http.Error(w, "Ya existe una cuenta registrada con ese correo.", http.StatusConflict)
			return
		}
		if err != nil {
			http.Error(w, "server error", http.StatusInternalServerError)
			return
		}
		if err := issueSessionCookie(r.Context(), w, store, u.ID); err != nil {
			http.Error(w, "server error", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(u)
	})
}

func registerUsersPrivate(r *http.ServeMux, store userStore) {
	r.HandleFunc("GET /api/me", func(w http.ResponseWriter, r *http.Request) {
		u, ok := authUserFromContext(r.Context())
		if !ok {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		json.NewEncoder(w).Encode(map[string]any{
			"authenticated": true,
			"user":          u,
		})
	})

	r.HandleFunc("POST /api/logout", func(w http.ResponseWriter, r *http.Request) {
		if c, err := r.Cookie("session"); err == nil && c.Value != "" {
			h := sha256.Sum256([]byte(c.Value))
			_ = store.deleteSession(r.Context(), h[:])
		}
		http.SetCookie(w, &http.Cookie{
			Name:     "session",
			Path:     "/",
			HttpOnly: true,
			Secure:   os.Getenv("SESSION_SECURE") == "true",
			MaxAge:   -1,
			SameSite: http.SameSiteStrictMode,
		})
		w.WriteHeader(http.StatusNoContent)
	})

	r.HandleFunc("PUT /api/account", func(w http.ResponseWriter, r *http.Request) {
		u, ok := authUserFromContext(r.Context())
		if !ok {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		var v struct {
			Name  string `json:"name"`
			Email string `json:"email"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		dec.DisallowUnknownFields()
		if dec.Decode(&v) != nil || dec.Decode(&struct{}{}) != io.EOF {
			http.Error(w, "Solicitud inválida.", http.StatusBadRequest)
			return
		}
		if !validUserName(v.Name) {
			http.Error(w, "Ingresá tu nombre completo.", http.StatusBadRequest)
			return
		}
		if !validEmail(v.Email) {
			http.Error(w, "Ingresá un correo electrónico válido.", http.StatusBadRequest)
			return
		}
		updated, err := store.updateOwnAccount(r.Context(), u.ID, strings.TrimSpace(v.Name), normalizeEmail(v.Email))
		if errors.Is(err, errEmailTaken) {
			http.Error(w, "Ya existe otra cuenta registrada con ese correo.", http.StatusConflict)
			return
		}
		if errors.Is(err, errUserNotFound) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		json.NewEncoder(w).Encode(updated)
	})

	r.HandleFunc("PUT /api/account/password", func(w http.ResponseWriter, r *http.Request) {
		u, ok := authUserFromContext(r.Context())
		if !ok {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		var v struct {
			CurrentPassword string `json:"current_password"`
			NewPassword     string `json:"new_password"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		dec.DisallowUnknownFields()
		if dec.Decode(&v) != nil || dec.Decode(&struct{}{}) != io.EOF {
			http.Error(w, "Solicitud inválida.", http.StatusBadRequest)
			return
		}
		if v.CurrentPassword == "" {
			http.Error(w, "Ingresá tu contraseña actual.", http.StatusBadRequest)
			return
		}
		if !validPassword(v.NewPassword) {
			http.Error(w, "La nueva contraseña debe tener entre 8 y 72 caracteres.", http.StatusBadRequest)
			return
		}
		newHash, err := bcrypt.GenerateFromPassword([]byte(v.NewPassword), bcrypt.DefaultCost)
		if err != nil {
			http.Error(w, "server error", http.StatusInternalServerError)
			return
		}
		var keepHash []byte
		if c, err := r.Cookie("session"); err == nil && c.Value != "" {
			sum := sha256.Sum256([]byte(c.Value))
			keepHash = sum[:]
		}
		err = store.changeOwnPassword(r.Context(), u.ID, v.CurrentPassword, string(newHash), keepHash)
		if errors.Is(err, errInvalidPassword) {
			http.Error(w, "La contraseña actual no es correcta.", http.StatusUnauthorized)
			return
		}
		if errors.Is(err, errUserNotFound) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})

	r.HandleFunc("GET /api/users", requireAdmin(func(w http.ResponseWriter, r *http.Request) {
		users, err := store.listUsers(r.Context())
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		json.NewEncoder(w).Encode(users)
	}))

	r.HandleFunc("POST /api/users", requireAdmin(func(w http.ResponseWriter, r *http.Request) {
		var v struct {
			Name     string `json:"name"`
			Email    string `json:"email"`
			Password string `json:"password"`
			Role     string `json:"role"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		dec.DisallowUnknownFields()
		if dec.Decode(&v) != nil || dec.Decode(&struct{}{}) != io.EOF {
			http.Error(w, "Solicitud inválida.", http.StatusBadRequest)
			return
		}
		if v.Role == "" {
			v.Role = "user"
		}
		if !validUserName(v.Name) {
			http.Error(w, "Ingresá el nombre del usuario.", http.StatusBadRequest)
			return
		}
		if !validEmail(v.Email) {
			http.Error(w, "Ingresá un correo electrónico válido.", http.StatusBadRequest)
			return
		}
		if !validPassword(v.Password) {
			http.Error(w, "La contraseña debe tener entre 8 y 72 caracteres.", http.StatusBadRequest)
			return
		}
		if !validRole(v.Role) {
			http.Error(w, "Rol inválido.", http.StatusBadRequest)
			return
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(v.Password), bcrypt.DefaultCost)
		if err != nil {
			http.Error(w, "server error", http.StatusInternalServerError)
			return
		}
		u, err := store.createUser(r.Context(), strings.TrimSpace(v.Name), normalizeEmail(v.Email), string(hash), v.Role)
		if errors.Is(err, errEmailTaken) {
			http.Error(w, "Ya existe un usuario con ese correo.", http.StatusConflict)
			return
		}
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(u)
	}))

	r.HandleFunc("PUT /api/users/{id}", requireAdmin(func(w http.ResponseWriter, r *http.Request) {
		actor, _ := authUserFromContext(r.Context())
		targetID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil || targetID <= 0 {
			http.Error(w, "ID inválido.", http.StatusBadRequest)
			return
		}
		var v struct {
			Name     string `json:"name"`
			Email    string `json:"email"`
			Role     string `json:"role"`
			Active   bool   `json:"active"`
			Password string `json:"password"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		dec.DisallowUnknownFields()
		if dec.Decode(&v) != nil || dec.Decode(&struct{}{}) != io.EOF {
			http.Error(w, "Solicitud inválida.", http.StatusBadRequest)
			return
		}
		if !validUserName(v.Name) {
			http.Error(w, "Ingresá el nombre del usuario.", http.StatusBadRequest)
			return
		}
		if !validEmail(v.Email) {
			http.Error(w, "Ingresá un correo electrónico válido.", http.StatusBadRequest)
			return
		}
		if !validRole(v.Role) {
			http.Error(w, "Rol inválido.", http.StatusBadRequest)
			return
		}
		var newHash string
		if v.Password != "" {
			if !validPassword(v.Password) {
				http.Error(w, "La nueva contraseña debe tener entre 8 y 72 caracteres.", http.StatusBadRequest)
				return
			}
			hashBytes, err := bcrypt.GenerateFromPassword([]byte(v.Password), bcrypt.DefaultCost)
			if err != nil {
				http.Error(w, "server error", http.StatusInternalServerError)
				return
			}
			newHash = string(hashBytes)
		}
		updated, err := store.updateUser(r.Context(), actor.ID, targetID, strings.TrimSpace(v.Name), normalizeEmail(v.Email), v.Role, v.Active, newHash)
		switch {
		case errors.Is(err, errUserNotFound):
			http.NotFound(w, r)
		case errors.Is(err, errSelfAction):
			http.Error(w, "No podés desactivar ni quitar el rol de administrador de tu propia cuenta.", http.StatusBadRequest)
		case errors.Is(err, errLastAdmin):
			http.Error(w, "Debe quedar al menos un administrador activo.", http.StatusConflict)
		case errors.Is(err, errEmailTaken):
			http.Error(w, "Ya existe otro usuario con ese correo.", http.StatusConflict)
		case err != nil:
			http.Error(w, "database error", http.StatusInternalServerError)
		default:
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Cache-Control", "no-store")
			json.NewEncoder(w).Encode(updated)
		}
	}))

	r.HandleFunc("DELETE /api/users/{id}", requireAdmin(func(w http.ResponseWriter, r *http.Request) {
		actor, _ := authUserFromContext(r.Context())
		targetID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil || targetID <= 0 {
			http.Error(w, "ID inválido.", http.StatusBadRequest)
			return
		}
		err = store.deleteUser(r.Context(), actor.ID, targetID)
		switch {
		case errors.Is(err, errUserNotFound):
			http.NotFound(w, r)
		case errors.Is(err, errSelfAction):
			http.Error(w, "No podés eliminar tu propia cuenta.", http.StatusBadRequest)
		case errors.Is(err, errLastAdmin):
			http.Error(w, "Debe quedar al menos un administrador activo.", http.StatusConflict)
		case err != nil:
			http.Error(w, "database error", http.StatusInternalServerError)
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}))
}

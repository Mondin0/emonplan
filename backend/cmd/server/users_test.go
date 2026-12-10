package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

type fakeUserStore struct {
	users    map[int64]userAuthRow
	nextID   int64
	sessions map[string]int64
}

func newFakeUserStore() *fakeUserStore {
	hash, _ := bcrypt.GenerateFromPassword([]byte("admin-pass-1234"), bcrypt.MinCost)
	return &fakeUserStore{
		users: map[int64]userAuthRow{
			1: {
				User: userRecord{
					ID:        1,
					Name:      "Admin",
					Email:     "admin@example.com",
					Role:      "admin",
					Active:    true,
					CreatedAt: time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC),
				},
				PasswordHash: string(hash),
			},
		},
		nextID:   2,
		sessions: map[string]int64{},
	}
}

func (f *fakeUserStore) findByEmail(email string) (userAuthRow, bool) {
	norm := normalizeEmail(email)
	for _, row := range f.users {
		if normalizeEmail(row.User.Email) == norm {
			return row, true
		}
	}
	return userAuthRow{}, false
}

func (f *fakeUserStore) authenticate(_ context.Context, email, password string) (userRecord, error) {
	row, ok := f.findByEmail(email)
	if !ok {
		return userRecord{}, errInvalidPassword
	}
	if bcrypt.CompareHashAndPassword([]byte(row.PasswordHash), []byte(password)) != nil {
		return userRecord{}, errInvalidPassword
	}
	if !row.User.Active {
		return userRecord{}, errUserInactive
	}
	return row.User, nil
}

func (f *fakeUserStore) createSession(_ context.Context, userID int64, tokenHash []byte) error {
	f.sessions[string(tokenHash)] = userID
	return nil
}

func (f *fakeUserStore) getUserBySession(_ context.Context, tokenHash []byte) (userRecord, error) {
	uid, ok := f.sessions[string(tokenHash)]
	if !ok {
		return userRecord{}, errUserNotFound
	}
	row, ok := f.users[uid]
	if !ok || !row.User.Active {
		return userRecord{}, errUserNotFound
	}
	return row.User, nil
}

func (f *fakeUserStore) deleteSession(_ context.Context, tokenHash []byte) error {
	delete(f.sessions, string(tokenHash))
	return nil
}

func (f *fakeUserStore) deleteOtherSessions(_ context.Context, userID int64, keepTokenHash []byte) error {
	for tok, uid := range f.sessions {
		if uid == userID && tok != string(keepTokenHash) {
			delete(f.sessions, tok)
		}
	}
	return nil
}

func (f *fakeUserStore) registerUser(_ context.Context, name, email, passwordHash string) (userRecord, error) {
	if _, exists := f.findByEmail(email); exists {
		return userRecord{}, errEmailTaken
	}
	id := f.nextID
	f.nextID++
	u := userRecord{
		ID:        id,
		Name:      name,
		Email:     email,
		Role:      "user",
		Active:    true,
		CreatedAt: time.Now().UTC(),
	}
	f.users[id] = userAuthRow{User: u, PasswordHash: passwordHash}
	return u, nil
}

func (f *fakeUserStore) listUsers(_ context.Context) ([]userRecord, error) {
	out := make([]userRecord, 0, len(f.users))
	for id := int64(1); id < f.nextID; id++ {
		if row, ok := f.users[id]; ok {
			out = append(out, row.User)
		}
	}
	return out, nil
}

func (f *fakeUserStore) createUser(_ context.Context, name, email, passwordHash, role string) (userRecord, error) {
	if _, exists := f.findByEmail(email); exists {
		return userRecord{}, errEmailTaken
	}
	id := f.nextID
	f.nextID++
	u := userRecord{
		ID:        id,
		Name:      name,
		Email:     email,
		Role:      role,
		Active:    true,
		CreatedAt: time.Now().UTC(),
	}
	f.users[id] = userAuthRow{User: u, PasswordHash: passwordHash}
	return u, nil
}

func (f *fakeUserStore) activeAdminsExcluding(excludeID int64) int {
	n := 0
	for id, row := range f.users {
		if id != excludeID && row.User.Role == "admin" && row.User.Active {
			n++
		}
	}
	return n
}

func (f *fakeUserStore) updateUser(_ context.Context, actorID, targetID int64, name, email, role string, active bool, newPasswordHash string) (userRecord, error) {
	row, ok := f.users[targetID]
	if !ok {
		return userRecord{}, errUserNotFound
	}
	if actorID == targetID && (!active || role != "admin") {
		return userRecord{}, errSelfAction
	}
	if row.User.Role == "admin" && row.User.Active && (role != "admin" || !active) && f.activeAdminsExcluding(targetID) == 0 {
		return userRecord{}, errLastAdmin
	}
	if existing, exists := f.findByEmail(email); exists && existing.User.ID != targetID {
		return userRecord{}, errEmailTaken
	}
	row.User.Name = name
	row.User.Email = email
	row.User.Role = role
	row.User.Active = active
	if newPasswordHash != "" {
		row.PasswordHash = newPasswordHash
	}
	f.users[targetID] = row
	if !active || newPasswordHash != "" {
		for tok, uid := range f.sessions {
			if uid == targetID {
				delete(f.sessions, tok)
			}
		}
	}
	return row.User, nil
}

func (f *fakeUserStore) deleteUser(_ context.Context, actorID, targetID int64) error {
	row, ok := f.users[targetID]
	if !ok {
		return errUserNotFound
	}
	if actorID == targetID {
		return errSelfAction
	}
	if row.User.Role == "admin" && row.User.Active && f.activeAdminsExcluding(targetID) == 0 {
		return errLastAdmin
	}
	delete(f.users, targetID)
	for tok, uid := range f.sessions {
		if uid == targetID {
			delete(f.sessions, tok)
		}
	}
	return nil
}

func (f *fakeUserStore) updateOwnAccount(_ context.Context, userID int64, name, email string) (userRecord, error) {
	row, ok := f.users[userID]
	if !ok {
		return userRecord{}, errUserNotFound
	}
	if existing, exists := f.findByEmail(email); exists && existing.User.ID != userID {
		return userRecord{}, errEmailTaken
	}
	row.User.Name = name
	row.User.Email = email
	f.users[userID] = row
	return row.User, nil
}

func (f *fakeUserStore) changeOwnPassword(_ context.Context, userID int64, currentPassword, newPasswordHash string, keepTokenHash []byte) error {
	row, ok := f.users[userID]
	if !ok {
		return errUserNotFound
	}
	if bcrypt.CompareHashAndPassword([]byte(row.PasswordHash), []byte(currentPassword)) != nil {
		return errInvalidPassword
	}
	row.PasswordHash = newPasswordHash
	f.users[userID] = row
	return f.deleteOtherSessions(context.Background(), userID, keepTokenHash)
}

func TestRegisterAndLoginFlow(t *testing.T) {
	store := newFakeUserStore()
	root := http.NewServeMux()
	registerAuthPublic(root, store)
	private := http.NewServeMux()
	registerUsersPrivate(private, store)
	root.Handle("/api/", requireAuthStore(store, private))

	// Rejects registration without valid Origin
	noOrigin := httptest.NewRequest("POST", "http://localhost:8080/api/register",
		bytes.NewBufferString(`{"name":"Juan Pérez","email":"juan@example.com","password":"clave-segura-1"}`))
	noOriginRes := httptest.NewRecorder()
	root.ServeHTTP(noOriginRes, noOrigin)
	if noOriginRes.Code != http.StatusForbidden {
		t.Fatalf("missing origin status = %d, want 403", noOriginRes.Code)
	}

	// Rejects short password
	shortReq := httptest.NewRequest("POST", "http://localhost:8080/api/register",
		bytes.NewBufferString(`{"name":"Juan Pérez","email":"juan@example.com","password":"123"}`))
	shortReq.Header.Set("Origin", "http://localhost:8080")
	shortRes := httptest.NewRecorder()
	root.ServeHTTP(shortRes, shortReq)
	if shortRes.Code != http.StatusBadRequest {
		t.Fatalf("short password status = %d, want 400", shortRes.Code)
	}

	// Successful registration creates standard user + sets session cookie
	regReq := httptest.NewRequest("POST", "http://localhost:8080/api/register",
		bytes.NewBufferString(`{"name":"Juan Pérez","email":"Juan@Example.com","password":"clave-segura-1"}`))
	regReq.Header.Set("Origin", "http://localhost:8080")
	regRes := httptest.NewRecorder()
	root.ServeHTTP(regRes, regReq)
	if regRes.Code != http.StatusCreated {
		t.Fatalf("register status = %d body=%s, want 201", regRes.Code, regRes.Body.String())
	}
	var created userRecord
	if err := json.NewDecoder(regRes.Body).Decode(&created); err != nil {
		t.Fatal(err)
	}
	if created.Email != "juan@example.com" || created.Role != "user" || !created.Active {
		t.Fatalf("unexpected registered user: %+v", created)
	}
	cookies := regRes.Result().Cookies()
	if len(cookies) == 0 || cookies[0].Name != "session" {
		t.Fatalf("expected session cookie on registration, got %+v", cookies)
	}

	// Duplicate email (case-insensitive) returns 409
	dupReq := httptest.NewRequest("POST", "http://localhost:8080/api/register",
		bytes.NewBufferString(`{"name":"Otro Juan","email":"JUAN@example.com","password":"clave-segura-2"}`))
	dupReq.Header.Set("Origin", "http://localhost:8080")
	dupRes := httptest.NewRecorder()
	root.ServeHTTP(dupRes, dupReq)
	if dupRes.Code != http.StatusConflict {
		t.Fatalf("duplicate register status = %d, want 409", dupRes.Code)
	}

	// /api/me with the session cookie returns user identity
	meReq := httptest.NewRequest("GET", "http://localhost:8080/api/me", nil)
	meReq.AddCookie(cookies[0])
	meRes := httptest.NewRecorder()
	root.ServeHTTP(meRes, meReq)
	if meRes.Code != http.StatusOK {
		t.Fatalf("GET /api/me status = %d, want 200", meRes.Code)
	}
	var meBody struct {
		Authenticated bool       `json:"authenticated"`
		User          userRecord `json:"user"`
	}
	if err := json.NewDecoder(meRes.Body).Decode(&meBody); err != nil {
		t.Fatal(err)
	}
	if !meBody.Authenticated || meBody.User.Email != "juan@example.com" || meBody.User.Role != "user" {
		t.Fatalf("unexpected /api/me payload: %+v", meBody)
	}

	// Standard user cannot access admin /api/users endpoint
	listReq := httptest.NewRequest("GET", "http://localhost:8080/api/users", nil)
	listReq.AddCookie(cookies[0])
	listRes := httptest.NewRecorder()
	root.ServeHTTP(listRes, listReq)
	if listRes.Code != http.StatusForbidden {
		t.Fatalf("standard user GET /api/users status = %d, want 403", listRes.Code)
	}
}

func TestAdminUserManagementAndAccountSelfService(t *testing.T) {
	store := newFakeUserStore()
	root := http.NewServeMux()
	registerAuthPublic(root, store)
	private := http.NewServeMux()
	registerUsersPrivate(private, store)
	root.Handle("/api/", requireAuthStore(store, private))

	// Admin logs in
	loginReq := httptest.NewRequest("POST", "http://localhost:8080/api/login",
		bytes.NewBufferString(`{"email":"admin@example.com","password":"admin-pass-1234"}`))
	loginReq.Header.Set("Origin", "http://localhost:8080")
	loginRes := httptest.NewRecorder()
	root.ServeHTTP(loginRes, loginReq)
	if loginRes.Code != http.StatusNoContent {
		t.Fatalf("admin login status = %d, want 204", loginRes.Code)
	}
	adminCookie := loginRes.Result().Cookies()[0]

	// Admin creates a new user
	createReq := httptest.NewRequest("POST", "http://localhost:8080/api/users",
		bytes.NewBufferString(`{"name":"María López","email":"maria@example.com","password":"maria-clave-1","role":"user"}`))
	createReq.Header.Set("Origin", "http://localhost:8080")
	createReq.AddCookie(adminCookie)
	createRes := httptest.NewRecorder()
	root.ServeHTTP(createRes, createReq)
	if createRes.Code != http.StatusCreated {
		t.Fatalf("admin create user status = %d body=%s, want 201", createRes.Code, createRes.Body.String())
	}
	if strings.Contains(createRes.Body.String(), "password_hash") {
		t.Fatal("response leaked password_hash")
	}
	var maria userRecord
	if err := json.NewDecoder(createRes.Body).Decode(&maria); err != nil {
		t.Fatal(err)
	}

	// Admin lists users
	listReq := httptest.NewRequest("GET", "http://localhost:8080/api/users", nil)
	listReq.AddCookie(adminCookie)
	listRes := httptest.NewRecorder()
	root.ServeHTTP(listRes, listReq)
	if listRes.Code != http.StatusOK {
		t.Fatalf("GET /api/users status = %d", listRes.Code)
	}
	var users []userRecord
	if err := json.NewDecoder(listRes.Body).Decode(&users); err != nil {
		t.Fatal(err)
	}
	if len(users) != 2 {
		t.Fatalf("got %d users, want 2", len(users))
	}

	// Admin cannot delete themselves
	selfDel := httptest.NewRequest("DELETE", "http://localhost:8080/api/users/1", nil)
	selfDel.Header.Set("Origin", "http://localhost:8080")
	selfDel.AddCookie(adminCookie)
	selfDelRes := httptest.NewRecorder()
	root.ServeHTTP(selfDelRes, selfDel)
	if selfDelRes.Code != http.StatusBadRequest {
		t.Fatalf("self delete status = %d, want 400", selfDelRes.Code)
	}

	// Maria logs in, then admin deactivates Maria -> Maria's session immediately stops working
	mLogin := httptest.NewRequest("POST", "http://localhost:8080/api/login",
		bytes.NewBufferString(`{"email":"maria@example.com","password":"maria-clave-1"}`))
	mLogin.Header.Set("Origin", "http://localhost:8080")
	mLoginRes := httptest.NewRecorder()
	root.ServeHTTP(mLoginRes, mLogin)
	if mLoginRes.Code != http.StatusNoContent {
		t.Fatalf("maria login status = %d", mLoginRes.Code)
	}
	mariaCookie := mLoginRes.Result().Cookies()[0]

	deactivateReq := httptest.NewRequest("PUT", "http://localhost:8080/api/users/2",
		bytes.NewBufferString(`{"name":"María López","email":"maria@example.com","role":"user","active":false}`))
	deactivateReq.Header.Set("Origin", "http://localhost:8080")
	deactivateReq.AddCookie(adminCookie)
	deactivateRes := httptest.NewRecorder()
	root.ServeHTTP(deactivateRes, deactivateReq)
	if deactivateRes.Code != http.StatusOK {
		t.Fatalf("deactivate user status = %d body=%s", deactivateRes.Code, deactivateRes.Body.String())
	}

	// Maria's existing session is rejected
	mMe := httptest.NewRequest("GET", "http://localhost:8080/api/me", nil)
	mMe.AddCookie(mariaCookie)
	mMeRes := httptest.NewRecorder()
	root.ServeHTTP(mMeRes, mMe)
	if mMeRes.Code != http.StatusUnauthorized {
		t.Fatalf("deactivated user session status = %d, want 401", mMeRes.Code)
	}

	// Deactivated user login returns 403
	mLogin2 := httptest.NewRequest("POST", "http://localhost:8080/api/login",
		bytes.NewBufferString(`{"email":"maria@example.com","password":"maria-clave-1"}`))
	mLogin2.Header.Set("Origin", "http://localhost:8080")
	mLogin2Res := httptest.NewRecorder()
	root.ServeHTTP(mLogin2Res, mLogin2)
	if mLogin2Res.Code != http.StatusForbidden {
		t.Fatalf("deactivated user login status = %d, want 403", mLogin2Res.Code)
	}

	// Admin updates own account name and changes own password
	updSelf := httptest.NewRequest("PUT", "http://localhost:8080/api/account",
		bytes.NewBufferString(`{"name":"Gabriel Admin","email":"admin@example.com"}`))
	updSelf.Header.Set("Origin", "http://localhost:8080")
	updSelf.AddCookie(adminCookie)
	updSelfRes := httptest.NewRecorder()
	root.ServeHTTP(updSelfRes, updSelf)
	if updSelfRes.Code != http.StatusOK {
		t.Fatalf("PUT /api/account status = %d", updSelfRes.Code)
	}

	pwdReq := httptest.NewRequest("PUT", "http://localhost:8080/api/account/password",
		bytes.NewBufferString(`{"current_password":"admin-pass-1234","new_password":"nueva-clave-segura"}`))
	pwdReq.Header.Set("Origin", "http://localhost:8080")
	pwdReq.AddCookie(adminCookie)
	pwdRes := httptest.NewRecorder()
	root.ServeHTTP(pwdRes, pwdReq)
	if pwdRes.Code != http.StatusNoContent {
		t.Fatalf("PUT /api/account/password status = %d body=%s", pwdRes.Code, pwdRes.Body.String())
	}

	// Admin deletes Maria
	delReq := httptest.NewRequest("DELETE", "http://localhost:8080/api/users/2", nil)
	delReq.Header.Set("Origin", "http://localhost:8080")
	delReq.AddCookie(adminCookie)
	delRes := httptest.NewRecorder()
	root.ServeHTTP(delRes, delReq)
	if delRes.Code != http.StatusNoContent {
		t.Fatalf("DELETE /api/users/2 status = %d", delRes.Code)
	}
}

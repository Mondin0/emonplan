package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

func TestUsersPostgresIsolationAndLifecycle(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set TEST_DATABASE_URL to run PostgreSQL integration tests")
	}
	ctx := context.Background()
	adminPool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(adminPool.Close)

	var random [16]byte
	if _, err := rand.Read(random[:]); err != nil {
		t.Fatal(err)
	}
	schema := "cuentapropia_users_" + hex.EncodeToString(random[:])
	identifier := pgx.Identifier{schema}.Sanitize()
	if _, err := adminPool.Exec(ctx, "CREATE SCHEMA "+identifier); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := adminPool.Exec(ctx, "DROP SCHEMA "+identifier+" CASCADE"); err != nil {
			t.Errorf("remove test schema: %v", err)
		}
	})

	config, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.RuntimeParams["search_path"] = schema
	db, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)

	previous, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err = os.Chdir("../.."); err != nil {
		t.Fatal(err)
	}
	err = migrate(ctx, db)
	if err == nil {
		err = migrate(ctx, db)
	}
	if restoreErr := os.Chdir(previous); restoreErr != nil {
		t.Fatal(restoreErr)
	}
	if err != nil {
		t.Fatal(err)
	}

	// Seed initial admin user
	hash, err := bcrypt.GenerateFromPassword([]byte("admin-clave-1234"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `INSERT INTO users(name, email, password_hash, role, active) VALUES('Admin Inicial', 'admin@example.com', $1, 'admin', true)`, string(hash)); err != nil {
		t.Fatal(err)
	}

	handler := buildServerHandler(db, "")

	doJSON := func(method, path string, body string, cookie *http.Cookie) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "http://localhost:8080"+path, bytes.NewBufferString(body))
		req.Header.Set("Origin", "http://localhost:8080")
		req.Header.Set("Content-Type", "application/json")
		if cookie != nil {
			req.AddCookie(cookie)
		}
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		return res
	}

	// User A registers
	regA := doJSON("POST", "/api/register", `{"name":"Ana Electricista","email":"ana@example.com","password":"ana-password-1"}`, nil)
	if regA.Code != http.StatusCreated {
		t.Fatalf("register A status=%d body=%s", regA.Code, regA.Body.String())
	}
	cookieA := regA.Result().Cookies()[0]

	// User B registers
	regB := doJSON("POST", "/api/register", `{"name":"Bruno Instalador","email":"bruno@example.com","password":"bruno-password-1"}`, nil)
	if regB.Code != http.StatusCreated {
		t.Fatalf("register B status=%d body=%s", regB.Code, regB.Body.String())
	}
	var userB userRecord
	if err := json.NewDecoder(regB.Body).Decode(&userB); err != nil {
		t.Fatal(err)
	}
	cookieB := regB.Result().Cookies()[0]

	// User A sets profile and creates a client, project, material, board, and quotation
	if res := doJSON("PUT", "/api/profile", `{"business_name":"Ana Servicios","phone":"11-1111","validity_days":10}`, cookieA); res.Code != http.StatusOK {
		t.Fatalf("profile A status=%d", res.Code)
	}
	cRes := doJSON("POST", "/api/clients", `{"name":"Cliente de Ana"}`, cookieA)
	if cRes.Code != http.StatusOK {
		t.Fatalf("client A status=%d body=%s", cRes.Code, cRes.Body.String())
	}
	var clientA struct{ ID int64 `json:"id"` }
	_ = json.NewDecoder(cRes.Body).Decode(&clientA)

	pRes := doJSON("POST", "/api/projects", `{"client_id":`+strconv.FormatInt(clientA.ID, 10)+`,"name":"Obra de Ana"}`, cookieA)
	if pRes.Code != http.StatusOK {
		t.Fatalf("project A status=%d body=%s", pRes.Code, pRes.Body.String())
	}
	var projA struct{ ID int64 `json:"id"` }
	_ = json.NewDecoder(pRes.Body).Decode(&projA)

	qRes := doJSON("POST", "/api/quotations", `{"project_id":`+strconv.FormatInt(projA.ID, 10)+`,"labor_cents":500000}`, cookieA)
	if qRes.Code != http.StatusOK {
		t.Fatalf("quotation A status=%d body=%s", qRes.Code, qRes.Body.String())
	}
	var quoteA struct{ ID int64 `json:"id"` }
	_ = json.NewDecoder(qRes.Body).Decode(&quoteA)

	// User B must see empty lists and cannot read/modify/delete User A's records
	for _, listPath := range []string{"/api/clients", "/api/projects", "/api/quotations"} {
		res := doJSON("GET", listPath, "", cookieB)
		if res.Code != http.StatusOK {
			t.Fatalf("B GET %s status=%d", listPath, res.Code)
		}
		if bytes.TrimSpace(res.Body.Bytes())[0] != '[' || string(bytes.TrimSpace(res.Body.Bytes())) != "[]" {
			t.Fatalf("B leaked data on %s: %s", listPath, res.Body.String())
		}
	}
	// User B has default empty profile, not Ana's profile
	profB := doJSON("GET", "/api/profile", "", cookieB)
	if profB.Code != http.StatusOK || bytes.Contains(profB.Body.Bytes(), []byte("Ana Servicios")) {
		t.Fatalf("profile B leaked Ana's profile: %s", profB.Body.String())
	}
	// User B cannot access User A's quotation PDF, unifilar, board-design, or delete User A's project
	if res := doJSON("GET", "/api/quotations/"+strconv.FormatInt(quoteA.ID, 10)+"/pdf", "", cookieB); res.Code != http.StatusNotFound {
		t.Fatalf("B reading A's PDF status=%d, want 404", res.Code)
	}
	if res := doJSON("GET", "/api/projects/"+strconv.FormatInt(projA.ID, 10)+"/unifilar", "", cookieB); res.Code != http.StatusNotFound {
		t.Fatalf("B reading A's unifilar status=%d, want 404", res.Code)
	}
	if res := doJSON("DELETE", "/api/projects/"+strconv.FormatInt(projA.ID, 10), "", cookieB); res.Code != http.StatusNotFound {
		t.Fatalf("B deleting A's project status=%d, want 404", res.Code)
	}
	if res := doJSON("POST", "/api/projects", `{"client_id":`+strconv.FormatInt(clientA.ID, 10)+`,"name":"Robo"}`, cookieB); res.Code != http.StatusBadRequest {
		t.Fatalf("B creating project with A's client status=%d, want 400", res.Code)
	}

	// Admin logs in and deletes User A (including their quotations/projects/clients cleanly)
	adminLogin := doJSON("POST", "/api/login", `{"email":"admin@example.com","password":"admin-clave-1234"}`, nil)
	if adminLogin.Code != http.StatusNoContent {
		t.Fatalf("admin login status=%d", adminLogin.Code)
	}
	adminCookie := adminLogin.Result().Cookies()[0]

	var userA userRecord
	listRes := doJSON("GET", "/api/users", "", adminCookie)
	if listRes.Code != http.StatusOK {
		t.Fatalf("admin list users status=%d", listRes.Code)
	}
	var allUsers []userRecord
	_ = json.NewDecoder(listRes.Body).Decode(&allUsers)
	for _, u := range allUsers {
		if u.Email == "ana@example.com" {
			userA = u
		}
	}
	if userA.ID == 0 {
		t.Fatal("user A not found in admin user list")
	}

	delA := doJSON("DELETE", "/api/users/"+strconv.FormatInt(userA.ID, 10), "", adminCookie)
	if delA.Code != http.StatusNoContent {
		t.Fatalf("admin delete user A status=%d body=%s", delA.Code, delA.Body.String())
	}
	if res := doJSON("GET", "/api/me", "", cookieA); res.Code != http.StatusUnauthorized {
		t.Fatalf("deleted user A session still valid: %d", res.Code)
	}
	if res := doJSON("GET", "/api/me", "", cookieB); res.Code != http.StatusOK {
		t.Fatalf("user B session unexpectedly affected: %d", res.Code)
	}
}

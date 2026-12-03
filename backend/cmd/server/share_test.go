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

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
)

type fakeShareLink struct {
	quotationID    int64
	accessCodeHash []byte
	failedAttempts int
	lockedUntil    *time.Time
	expiresAt      time.Time
	revokedAt      *time.Time
}

type fakeShareStore struct {
	quotations map[int64]quotationPDFData
	links      map[string]*fakeShareLink
}

func (f *fakeShareStore) createShareLink(_ context.Context, quotationID int64, tokenHash, accessCodeHash []byte, now time.Time) (time.Time, error) {
	q, ok := f.quotations[quotationID]
	if !ok {
		return time.Time{}, pgx.ErrNoRows
	}
	days := q.ValidityDays
	if days < 1 || days > 365 {
		days = 15
	}
	expiresAt := now.UTC().Add(time.Duration(days) * 24 * time.Hour)
	if f.links == nil {
		f.links = map[string]*fakeShareLink{}
	}
	f.links[string(tokenHash)] = &fakeShareLink{
		quotationID:    quotationID,
		accessCodeHash: append([]byte(nil), accessCodeHash...),
		expiresAt:      expiresAt,
	}
	return expiresAt, nil
}

func (f *fakeShareStore) revokeShareLinks(_ context.Context, quotationID int64, now time.Time) error {
	if _, ok := f.quotations[quotationID]; !ok {
		return pgx.ErrNoRows
	}
	t := now.UTC()
	for _, link := range f.links {
		if link.quotationID == quotationID && link.revokedAt == nil {
			link.revokedAt = &t
		}
	}
	return nil
}

func (f *fakeShareStore) getShareLinkInfo(_ context.Context, tokenHash []byte, now time.Time) (shareLinkStatus, error) {
	link, ok := f.links[string(tokenHash)]
	if !ok || link.revokedAt != nil || !link.expiresAt.After(now.UTC()) || len(link.accessCodeHash) == 0 {
		return shareLinkStatus{}, pgx.ErrNoRows
	}
	q, ok := f.quotations[link.quotationID]
	if !ok {
		return shareLinkStatus{}, pgx.ErrNoRows
	}
	return shareLinkStatus{
		QuotationID:    link.quotationID,
		IssuerName:     q.IssuerName,
		AccessCodeHash: link.accessCodeHash,
		FailedAttempts: link.failedAttempts,
		LockedUntil:    link.lockedUntil,
	}, nil
}

func (f *fakeShareStore) recordShareFailure(_ context.Context, tokenHash []byte, now time.Time) (bool, error) {
	link, ok := f.links[string(tokenHash)]
	if !ok {
		return false, pgx.ErrNoRows
	}
	link.failedAttempts++
	if link.failedAttempts >= maxShareFailedAttempts {
		until := now.UTC().Add(shareLockDuration)
		link.lockedUntil = &until
		return true, nil
	}
	return false, nil
}

func (f *fakeShareStore) resetShareFailures(_ context.Context, tokenHash []byte) error {
	link, ok := f.links[string(tokenHash)]
	if !ok {
		return pgx.ErrNoRows
	}
	link.failedAttempts = 0
	link.lockedUntil = nil
	return nil
}

func (f *fakeShareStore) getQuotationPDFByID(_ context.Context, quotationID int64) (quotationPDFData, error) {
	q, ok := f.quotations[quotationID]
	if !ok {
		return quotationPDFData{}, pgx.ErrNoRows
	}
	return q, nil
}

func TestResolvePublicShareURL(t *testing.T) {
	if got := resolvePublicShareURL("https://presupuestos.ejemplo.com/", "/p/abc"); got != "https://presupuestos.ejemplo.com/p/abc" {
		t.Fatalf("got %q", got)
	}
	if got := resolvePublicShareURL("http://192.168.0.195:8080", "/p/abc"); got != "http://192.168.0.195:8080/p/abc" {
		t.Fatalf("got %q", got)
	}
	if got := resolvePublicShareURL("", "/p/abc"); got != "" {
		t.Fatalf("empty base should return empty string, got %q", got)
	}
	if got := resolvePublicShareURL("ftp://malo.ejemplo.com", "/p/abc"); got != "" {
		t.Fatalf("non-http base should be ignored, got %q", got)
	}
}

func TestAccessCodeNormalizationAndGeneration(t *testing.T) {
	code, err := generateAccessCode()
	if err != nil {
		t.Fatal(err)
	}
	if len(code) != 6 {
		t.Fatalf("expected 6-char access code, got %q", code)
	}
	if normalizeAccessCode(" k7m-9p2 ") != "K7M9P2" {
		t.Fatalf("unexpected normalize result: %q", normalizeAccessCode(" k7m-9p2 "))
	}
}

func TestQuotationShareEndpointsWithAccessCode(t *testing.T) {
	store := &fakeShareStore{
		quotations: map[int64]quotationPDFData{
			42: {
				ID:           42,
				Version:      1,
				CreatedAt:    time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC),
				IssuerName:   "Gabriel Electricidad",
				IssuerPhone:  "11 5555-1234",
				ClientName:   "Martín",
				ProjectName:  "Casa de Martín",
				ValidityDays: 20,
				LaborCents:   6500000,
			},
		},
	}

	r := chi.NewRouter()
	registerQuotationSharePublic(r, store)
	registerQuotationSharePrivate(r, store, "https://emon.ejemplo.com/")

	// Missing quotation returns 404
	missingRes := httptest.NewRecorder()
	r.ServeHTTP(missingRes, httptest.NewRequest("POST", "/api/quotations/999/share-link", nil))
	if missingRes.Code != http.StatusNotFound {
		t.Fatalf("missing quotation status = %d, want 404", missingRes.Code)
	}

	// Create share link -> returns path, pdf_path, url, access_code, expires_at
	createRes := httptest.NewRecorder()
	r.ServeHTTP(createRes, httptest.NewRequest("POST", "/api/quotations/42/share-link", nil))
	if createRes.Code != http.StatusOK {
		t.Fatalf("create share link status = %d, body = %s", createRes.Code, createRes.Body.String())
	}
	var created struct {
		Path       string    `json:"path"`
		PDFPath    string    `json:"pdf_path"`
		URL        string    `json:"url"`
		AccessCode string    `json:"access_code"`
		ExpiresAt  time.Time `json:"expires_at"`
	}
	if err := json.NewDecoder(createRes.Body).Decode(&created); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(created.Path, "/p/") || len(strings.TrimPrefix(created.Path, "/p/")) != 43 {
		t.Fatalf("unexpected path = %q", created.Path)
	}
	if len(created.AccessCode) != 6 {
		t.Fatalf("unexpected access_code = %q", created.AccessCode)
	}
	token := strings.TrimPrefix(created.Path, "/p/")

	// Public GET without cookie asks for code and does NOT leak quote details
	gateRes := httptest.NewRecorder()
	r.ServeHTTP(gateRes, httptest.NewRequest("GET", "/api/share/"+token, nil))
	if gateRes.Code != http.StatusOK {
		t.Fatalf("gate status = %d, body = %s", gateRes.Code, gateRes.Body.String())
	}
	if strings.Contains(gateRes.Body.String(), "Casa de Martín") || strings.Contains(gateRes.Body.String(), "6500000") {
		t.Fatalf("gate response leaked quote details: %s", gateRes.Body.String())
	}
	var gateBody struct {
		RequiresCode bool   `json:"requires_code"`
		IssuerName   string `json:"issuer_name"`
	}
	if err := json.NewDecoder(gateRes.Body).Decode(&gateBody); err != nil {
		t.Fatal(err)
	}
	if !gateBody.RequiresCode || gateBody.IssuerName != "Gabriel Electricidad" {
		t.Fatalf("unexpected gateBody = %+v", gateBody)
	}

	// Direct GET PDF without unlocking returns 403
	directPDFRes := httptest.NewRecorder()
	r.ServeHTTP(directPDFRes, httptest.NewRequest("GET", created.PDFPath, nil))
	if directPDFRes.Code != http.StatusForbidden {
		t.Fatalf("direct pdf without unlock status = %d, want 403", directPDFRes.Code)
	}

	// Wrong code returns 403
	badUnlock := httptest.NewRequest("POST", "/api/share/"+token+"/unlock", bytes.NewBufferString(`{"code":"WRONG1"}`))
	badUnlockRes := httptest.NewRecorder()
	r.ServeHTTP(badUnlockRes, badUnlock)
	if badUnlockRes.Code != http.StatusForbidden {
		t.Fatalf("wrong code status = %d, want 403", badUnlockRes.Code)
	}

	// Valid code (case/hyphen insensitive) unlocks, sets HttpOnly cookie, and returns quote JSON
	formattedCode := strings.ToLower(created.AccessCode[:3] + "-" + created.AccessCode[3:])
	unlockReq := httptest.NewRequest("POST", "/api/share/"+token+"/unlock", bytes.NewBufferString(`{"code":"`+formattedCode+`"}`))
	unlockRes := httptest.NewRecorder()
	r.ServeHTTP(unlockRes, unlockReq)
	if unlockRes.Code != http.StatusOK {
		t.Fatalf("valid unlock status = %d, body = %s", unlockRes.Code, unlockRes.Body.String())
	}
	cookies := unlockRes.Result().Cookies()
	var unlockCookie *http.Cookie
	for _, c := range cookies {
		if c.Name == shareUnlockCookieName {
			unlockCookie = c
		}
	}
	if unlockCookie == nil || !unlockCookie.HttpOnly || unlockCookie.Path != "/api/share/"+token {
		t.Fatalf("unexpected unlock cookie = %+v", unlockCookie)
	}
	var unlockedQuote publicQuotationView
	if err := json.NewDecoder(unlockRes.Body).Decode(&unlockedQuote); err != nil {
		t.Fatal(err)
	}
	if unlockedQuote.ProjectName != "Casa de Martín" || unlockedQuote.TotalCents != 6500000 || unlockedQuote.PDFPath != created.PDFPath {
		t.Fatalf("unexpected unlocked quote = %+v", unlockedQuote)
	}

	// GET PDF with unlock cookie succeeds and serves PDF with security headers
	pdfReq := httptest.NewRequest("GET", created.PDFPath, nil)
	pdfReq.AddCookie(unlockCookie)
	pdfRes := httptest.NewRecorder()
	r.ServeHTTP(pdfRes, pdfReq)
	if pdfRes.Code != http.StatusOK {
		t.Fatalf("unlocked pdf status = %d", pdfRes.Code)
	}
	if !bytes.HasPrefix(pdfRes.Body.Bytes(), []byte("%PDF-")) {
		t.Fatalf("expected PDF header")
	}
	if got := pdfRes.Header().Get("Cache-Control"); got != "private, no-store" {
		t.Fatalf("Cache-Control = %q", got)
	}
	if got := pdfRes.Header().Get("X-Robots-Tag"); got != "noindex, nofollow" {
		t.Fatalf("X-Robots-Tag = %q", got)
	}

	// Subsequent GET /api/share/{token} with unlock cookie returns already unlocked quote
	reloadReq := httptest.NewRequest("GET", "/api/share/"+token, nil)
	reloadReq.AddCookie(unlockCookie)
	reloadRes := httptest.NewRecorder()
	r.ServeHTTP(reloadRes, reloadReq)
	if reloadRes.Code != http.StatusOK || !strings.Contains(reloadRes.Body.String(), `"requires_code":false`) {
		t.Fatalf("reloaded unlocked status = %d, body = %s", reloadRes.Code, reloadRes.Body.String())
	}

	// 5 failed attempts lock the link (429)
	for i := 0; i < maxShareFailedAttempts; i++ {
		attempt := httptest.NewRequest("POST", "/api/share/"+token+"/unlock", bytes.NewBufferString(`{"code":"BAD999"}`))
		attemptRes := httptest.NewRecorder()
		r.ServeHTTP(attemptRes, attempt)
		want := http.StatusForbidden
		if i == maxShareFailedAttempts-1 {
			want = http.StatusTooManyRequests
		}
		if attemptRes.Code != want {
			t.Fatalf("attempt %d status = %d, want %d", i+1, attemptRes.Code, want)
		}
	}
	lockedValid := httptest.NewRequest("POST", "/api/share/"+token+"/unlock", bytes.NewBufferString(`{"code":"`+created.AccessCode+`"}`))
	lockedValidRes := httptest.NewRecorder()
	r.ServeHTTP(lockedValidRes, lockedValid)
	if lockedValidRes.Code != http.StatusTooManyRequests {
		t.Fatalf("locked link should return 429 even with valid code, got %d", lockedValidRes.Code)
	}

	// Revoking invalidates everything (even with cookie) -> 404
	revokeRes := httptest.NewRecorder()
	r.ServeHTTP(revokeRes, httptest.NewRequest("DELETE", "/api/quotations/42/share-links", nil))
	if revokeRes.Code != http.StatusNoContent {
		t.Fatalf("revoke status = %d, want 204", revokeRes.Code)
	}
	afterRevokePDF := httptest.NewRequest("GET", created.PDFPath, nil)
	afterRevokePDF.AddCookie(unlockCookie)
	afterRevokePDFRes := httptest.NewRecorder()
	r.ServeHTTP(afterRevokePDFRes, afterRevokePDF)
	if afterRevokePDFRes.Code != http.StatusNotFound {
		t.Fatalf("revoked pdf status = %d, want 404", afterRevokePDFRes.Code)
	}
}

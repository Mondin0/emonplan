package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

type fakeProfileStore struct {
	profile installerProfile
	boards  map[int64]boardDesign
	exists  map[int64]bool
}

func (f *fakeProfileStore) getProfile(context.Context) (installerProfile, error) {
	return f.profile, nil
}

func (f *fakeProfileStore) saveProfile(_ context.Context, p installerProfile) error {
	f.profile = p
	return nil
}

func (f *fakeProfileStore) getBoardDesign(_ context.Context, projectID int64) (boardDesign, error) {
	if !f.exists[projectID] {
		return boardDesign{}, pgx.ErrNoRows
	}
	d, ok := f.boards[projectID]
	if !ok {
		return boardDesign{Parts: []boardDesignPart{}}, nil
	}
	return d, nil
}

func (f *fakeProfileStore) saveBoardDesign(_ context.Context, projectID int64, d boardDesign) error {
	if !f.exists[projectID] {
		return pgx.ErrNoRows
	}
	if f.boards == nil {
		f.boards = map[int64]boardDesign{}
	}
	f.boards[projectID] = d
	return nil
}

func TestProfileEndpoints(t *testing.T) {
	store := &fakeProfileStore{profile: defaultInstallerProfile()}
	r := http.NewServeMux()
	registerProfileAndBoards(r, store)

	// GET default profile
	req := httptest.NewRequest("GET", "/api/profile", nil)
	res := httptest.NewRecorder()
	r.ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("GET /api/profile status = %d", res.Code)
	}
	var got installerProfile
	if err := json.NewDecoder(res.Body).Decode(&got); err != nil {
		t.Fatal(err)
	}
	if got.ValidityDays != 15 {
		t.Fatalf("default validity_days = %d, want 15", got.ValidityDays)
	}

	// PUT invalid validity
	bad := httptest.NewRequest("PUT", "/api/profile", bytes.NewBufferString(`{"business_name":"Gabriel","phone":"11 5555","validity_days":0}`))
	badRes := httptest.NewRecorder()
	r.ServeHTTP(badRes, bad)
	if badRes.Code != http.StatusBadRequest {
		t.Fatalf("invalid validity status = %d, want 400", badRes.Code)
	}

	// PUT valid profile
	good := httptest.NewRequest("PUT", "/api/profile", bytes.NewBufferString(`{"business_name":"Gabriel Electricidad","phone":"11 5555-1234","validity_days":20}`))
	goodRes := httptest.NewRecorder()
	r.ServeHTTP(goodRes, good)
	if goodRes.Code != http.StatusOK {
		t.Fatalf("PUT /api/profile status = %d", goodRes.Code)
	}
	if store.profile.BusinessName != "Gabriel Electricidad" || store.profile.Phone != "11 5555-1234" || store.profile.ValidityDays != 20 {
		t.Fatalf("saved profile = %+v", store.profile)
	}
}

func TestBoardDesignEndpoints(t *testing.T) {
	store := &fakeProfileStore{exists: map[int64]bool{7: true}}
	r := http.NewServeMux()
	registerProfileAndBoards(r, store)

	// Missing project returns 404
	missing := httptest.NewRequest("GET", "/api/projects/99/board-design", nil)
	missingRes := httptest.NewRecorder()
	r.ServeHTTP(missingRes, missing)
	if missingRes.Code != http.StatusNotFound {
		t.Fatalf("missing project status = %d, want 404", missingRes.Code)
	}

	// Exceeding 12 modules returns 400
	tooMany := `{"parts":[
		{"kind":"dif40","name":"Diferencial","short":"DIF","width":2,"color":"#0e7c7b","price_cents":42000},
		{"kind":"tm16","name":"Térmica","short":"TM16","width":2,"color":"#b4690e","price_cents":15000},
		{"kind":"tm16","name":"Térmica","short":"TM16","width":2,"color":"#b4690e","price_cents":15000},
		{"kind":"tm16","name":"Térmica","short":"TM16","width":2,"color":"#b4690e","price_cents":15000},
		{"kind":"tm16","name":"Térmica","short":"TM16","width":2,"color":"#b4690e","price_cents":15000},
		{"kind":"tm16","name":"Térmica","short":"TM16","width":2,"color":"#b4690e","price_cents":15000},
		{"kind":"tm16","name":"Térmica","short":"TM16","width":2,"color":"#b4690e","price_cents":15000}
	]}`
	bad := httptest.NewRequest("PUT", "/api/projects/7/board-design", bytes.NewBufferString(tooMany))
	badRes := httptest.NewRecorder()
	r.ServeHTTP(badRes, bad)
	if badRes.Code != http.StatusBadRequest {
		t.Fatalf("over-capacity board status = %d, want 400", badRes.Code)
	}

	// Valid board persists and reads back
	valid := `{"parts":[{"kind":"dif40","name":"Diferencial 2x40A","short":"DIF 40A","width":2,"color":"#0e7c7b","price_cents":42000}]}`
	putReq := httptest.NewRequest("PUT", "/api/projects/7/board-design", bytes.NewBufferString(valid))
	putRes := httptest.NewRecorder()
	r.ServeHTTP(putRes, putReq)
	if putRes.Code != http.StatusOK {
		t.Fatalf("PUT board-design status = %d", putRes.Code)
	}

	getReq := httptest.NewRequest("GET", "/api/projects/7/board-design", nil)
	getRes := httptest.NewRecorder()
	r.ServeHTTP(getRes, getReq)
	if getRes.Code != http.StatusOK {
		t.Fatalf("GET board-design status = %d", getRes.Code)
	}
	var got boardDesign
	if err := json.NewDecoder(getRes.Body).Decode(&got); err != nil {
		t.Fatal(err)
	}
	if len(got.Parts) != 1 || got.Parts[0].Name != "Diferencial 2x40A" {
		t.Fatalf("got board = %+v", got)
	}
}

func TestRenderQuotationPDF(t *testing.T) {
	var buf bytes.Buffer
	err := renderQuotationPDF(&buf, quotationPDFData{
		ID:           12,
		Version:      2,
		CreatedAt:    time.Date(2026, 12, 3, 10, 0, 0, 0, time.UTC),
		IssuerName:   "Gabriel Electricidad",
		IssuerPhone:  "11 5555-1234",
		ClientName:   "Martín",
		ProjectName:  "Cambio de tablero cocina",
		ValidityDays: 15,
		LaborCents:   6500000,
		Items: []quotationPDFItem{
			{Name: "Diferencial 2x40A 30mA", Unit: "u", Quantity: "1", PriceCents: 4200000, TotalCents: 4200000},
		},
	})
	if err != nil {
		t.Fatalf("renderQuotationPDF error: %v", err)
	}
	if !bytes.HasPrefix(buf.Bytes(), []byte("%PDF-")) {
		t.Fatalf("expected PDF header, got %q", buf.Bytes()[:8])
	}
	if !bytes.Contains(buf.Bytes(), []byte("%%EOF")) {
		t.Fatalf("expected %%EOF trailer")
	}
	// Verifica que el contenido de texto (sin depender de gofpdf) incluya todos los campos esperados en WinAnsi.
	raw := buf.String()
	for _, want := range []string{
		"Gabriel Electricidad",
		"11 5555-1234",
		"Cliente: Mart\xedn",
		"Proyecto: Cambio de tablero cocina",
		"Presupuesto #12 - versi\xf3n 2 \xb7 03/12/2026",
		"Diferencial 2x40A 30mA",
		"Total: $107000,00",
		"15 d\xedas",
	} {
		if !bytes.Contains(buf.Bytes(), []byte(want)) {
			t.Errorf("PDF missing expected WinAnsi text %q (len=%d, sample=%q)", want, len(raw), raw[:min(len(raw), 120)])
		}
	}
}

func TestRenderQuotationPDFDefaultIssuer(t *testing.T) {
	var buf bytes.Buffer
	err := renderQuotationPDF(&buf, quotationPDFData{
		ID:           3,
		Version:      1,
		CreatedAt:    time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC),
		IssuerName:   "",
		ProjectName:  "Relevamiento general",
		ValidityDays: 15,
		LaborCents:   2500000,
	})
	if err != nil {
		t.Fatalf("renderQuotationPDF error: %v", err)
	}
	if !bytes.Contains(buf.Bytes(), []byte("Cuenta Propia")) {
		t.Fatalf("expected fallback issuer 'Cuenta Propia' in PDF")
	}
	if bytes.Contains(buf.Bytes(), []byte("EmonPlan")) {
		t.Fatalf("PDF must not contain legacy brand 'EmonPlan'")
	}
}

package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestValidFields(t *testing.T) {
	for _, tc := range []struct {
		fields map[string]any
		want   bool
	}{
		{map[string]any{"name": "Tablero"}, true},
		{map[string]any{"name": "  "}, false},
		{map[string]any{"identifier": 123}, false},
		{map[string]any{"description": "Circuito"}, true},
		{map[string]any{"supplier": "Electricidad Centro"}, true},
		{map[string]any{"supplier": ""}, true},
		{map[string]any{"supplier": json.Number("123")}, false},
		{map[string]any{"supplier": nil}, false},
		{map[string]any{"supplier": true}, false},
		{map[string]any{"supplier": map[string]any{}}, false},
	} {
		if got := validFields(tc.fields); got != tc.want {
			t.Errorf("validFields(%v) = %v", tc.fields, got)
		}
	}
}
func TestValidOrigin(t *testing.T) {
	req := httptest.NewRequest("POST", "http://localhost:8080/api/login", nil)
	for _, tc := range []struct {
		origin string
		want   bool
	}{{"http://localhost:8080", true}, {"http://evil.example", false}, {"", false}} {
		req.Header.Set("Origin", tc.origin)
		if got := validOrigin(req); got != tc.want {
			t.Errorf("origin %q got %v", tc.origin, got)
		}
	}
}
func TestRequiredFields(t *testing.T) {
	if requiredFields("clients", map[string]any{}) {
		t.Fatal("missing name accepted")
	}
	if requiredFields("clients", map[string]any{"name": " "}) {
		t.Fatal("blank name accepted")
	}
	if !requiredFields("clients", map[string]any{"name": "Ada"}) {
		t.Fatal("valid name rejected")
	}
}

func TestSPAHandler(t *testing.T) {
	fsys := fstest.MapFS{
		"index.html":       &fstest.MapFile{Data: []byte("<!doctype html><div id=root></div>")},
		"assets/app.js":    &fstest.MapFile{Data: []byte("console.log('ok')")},
		".keep":            &fstest.MapFile{Data: []byte("")},
	}
	h := spaHandler(fsys)

	// Archivo estático existente
	assetRec := httptest.NewRecorder()
	h.ServeHTTP(assetRec, httptest.NewRequest("GET", "/assets/app.js", nil))
	if assetRec.Code != http.StatusOK || !strings.Contains(assetRec.Body.String(), "console.log('ok')") {
		t.Fatalf("asset status=%d body=%q", assetRec.Code, assetRec.Body.String())
	}

	// Ruta SPA desconocida hace fallback a index.html
	spaRec := httptest.NewRecorder()
	h.ServeHTTP(spaRec, httptest.NewRequest("GET", "/p/token-demo", nil))
	if spaRec.Code != http.StatusOK || !strings.Contains(spaRec.Body.String(), "<div id=root>") {
		t.Fatalf("spa fallback status=%d body=%q", spaRec.Code, spaRec.Body.String())
	}

	// Ruta bajo /api/ nunca devuelve index.html
	apiRec := httptest.NewRecorder()
	h.ServeHTTP(apiRec, httptest.NewRequest("GET", "/api/no-existe", nil))
	if apiRec.Code != http.StatusNotFound {
		t.Fatalf("/api/ unknown status=%d, want 404", apiRec.Code)
	}

	// Archivos ocultos como .keep no se exponen
	keepRec := httptest.NewRecorder()
	h.ServeHTTP(keepRec, httptest.NewRequest("GET", "/.keep", nil))
	if keepRec.Code != http.StatusNotFound {
		t.Fatalf("/.keep status=%d, want 404", keepRec.Code)
	}
}

func TestCheckHealth(t *testing.T) {
	okSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("ok"))
	}))
	defer okSrv.Close()
	if err := checkHealth(okSrv.URL); err != nil {
		t.Fatalf("expected healthy, got %v", err)
	}

	badSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "down", http.StatusServiceUnavailable)
	}))
	defer badSrv.Close()
	if err := checkHealth(badSrv.URL); err == nil {
		t.Fatal("expected error for 503 health endpoint")
	}
}

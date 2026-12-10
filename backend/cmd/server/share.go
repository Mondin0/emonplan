package main

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	accessCodeAlphabet     = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	accessCodeLength       = 6
	maxShareFailedAttempts = 5
	shareLockDuration      = 15 * time.Minute
	shareUnlockCookieName  = "share_unlock"
)

type shareLinkStatus struct {
	QuotationID    int64
	IssuerName     string
	AccessCodeHash []byte
	FailedAttempts int
	LockedUntil    *time.Time
}

type shareStore interface {
	createShareLink(ctx context.Context, quotationID int64, tokenHash, accessCodeHash []byte, now time.Time) (time.Time, error)
	revokeShareLinks(ctx context.Context, quotationID int64, now time.Time) error
	getShareLinkInfo(ctx context.Context, tokenHash []byte, now time.Time) (shareLinkStatus, error)
	recordShareFailure(ctx context.Context, tokenHash []byte, now time.Time) (bool, error)
	resetShareFailures(ctx context.Context, tokenHash []byte) error
	getQuotationPDFByID(ctx context.Context, quotationID int64) (quotationPDFData, error)
}

type shareDB struct{ db *pgxpool.Pool }

func generateShareToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func generateAccessCode() (string, error) {
	b := make([]byte, accessCodeLength)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	out := make([]byte, accessCodeLength)
	for i := range b {
		// len(accessCodeAlphabet) == 32, so b[i]&31 is uniform with zero modulo bias.
		out[i] = accessCodeAlphabet[b[i]&31]
	}
	return string(out), nil
}

func normalizeAccessCode(raw string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(strings.TrimSpace(raw)) {
		if r == ' ' || r == '-' || r == '\t' || r == '\n' || r == '\r' {
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

func hashShareToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

func hashAccessCode(tokenHash []byte, normalizedCode string) []byte {
	mac := hmac.New(sha256.New, tokenHash)
	mac.Write([]byte(normalizedCode))
	return mac.Sum(nil)
}

func validShareToken(token string) bool {
	if len(token) != 43 {
		return false
	}
	for i := 0; i < len(token); i++ {
		c := token[i]
		isAlphaNum := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
		if !isAlphaNum && c != '-' && c != '_' {
			return false
		}
	}
	return true
}

func resolvePublicShareURL(baseURL, path string) string {
	trimmed := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if trimmed == "" {
		return ""
	}
	u, err := url.Parse(trimmed)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.RawQuery != "" || u.Fragment != "" {
		return ""
	}
	return trimmed + path
}

func hasValidUnlockCookie(r *http.Request, expectedHash []byte) bool {
	if len(expectedHash) == 0 {
		return false
	}
	c, err := r.Cookie(shareUnlockCookieName)
	if err != nil || c.Value == "" {
		return false
	}
	decoded, err := base64.RawURLEncoding.DecodeString(c.Value)
	if err != nil || len(decoded) != len(expectedHash) {
		return false
	}
	return subtle.ConstantTimeCompare(decoded, expectedHash) == 1
}

func setShareSecurityHeaders(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	w.Header().Set("X-Content-Type-Options", "nosniff")
}

func loadQuotationPDFData(ctx context.Context, db *pgxpool.Pool, id int64) (quotationPDFData, error) {
	return loadQuotationPDFDataForUser(ctx, db, id, 0)
}

func loadQuotationPDFDataForUser(ctx context.Context, db *pgxpool.Pool, id, userID int64) (quotationPDFData, error) {
	var data quotationPDFData
	data.ID = id
	err := db.QueryRow(ctx, `SELECT q.project_name,q.version,q.labor_cents,q.created_at,q.client_name,q.issuer_name,q.issuer_phone,q.validity_days
		FROM quotations q
		JOIN projects p ON p.id = q.project_id
		WHERE q.id=$1 AND ($2::bigint = 0 OR p.user_id=$2)`, id, userID).
		Scan(&data.ProjectName, &data.Version, &data.LaborCents, &data.CreatedAt, &data.ClientName, &data.IssuerName, &data.IssuerPhone, &data.ValidityDays)
	if err != nil {
		return quotationPDFData{}, err
	}
	rows, err := db.Query(ctx, `SELECT name,unit,quantity::text,price_cents,total_cents FROM quotation_items WHERE quotation_id=$1 ORDER BY id`, id)
	if err != nil {
		return quotationPDFData{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var item quotationPDFItem
		if err = rows.Scan(&item.Name, &item.Unit, &item.Quantity, &item.PriceCents, &item.TotalCents); err != nil {
			return quotationPDFData{}, err
		}
		data.Items = append(data.Items, item)
	}
	if err = rows.Err(); err != nil {
		return quotationPDFData{}, err
	}
	return data, nil
}

func (s shareDB) createShareLink(ctx context.Context, quotationID int64, tokenHash, accessCodeHash []byte, now time.Time) (time.Time, error) {
	uid := authUserID(ctx)
	var validityDays int
	err := s.db.QueryRow(ctx, `SELECT q.validity_days FROM quotations q JOIN projects p ON p.id=q.project_id WHERE q.id=$1 AND ($2::bigint = 0 OR p.user_id=$2)`, quotationID, uid).Scan(&validityDays)
	if err != nil {
		return time.Time{}, err
	}
	if validityDays < 1 || validityDays > 365 {
		validityDays = 15
	}
	expiresAt := now.UTC().Add(time.Duration(validityDays) * 24 * time.Hour)
	_, err = s.db.Exec(ctx, `INSERT INTO quotation_share_links(quotation_id, token_hash, access_code_hash, expires_at) VALUES($1, $2, $3, $4)`,
		quotationID, tokenHash, accessCodeHash, expiresAt)
	if err != nil {
		return time.Time{}, err
	}
	return expiresAt, nil
}

func (s shareDB) revokeShareLinks(ctx context.Context, quotationID int64, now time.Time) error {
	uid := authUserID(ctx)
	var exists bool
	if err := s.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM quotations q JOIN projects p ON p.id=q.project_id WHERE q.id=$1 AND ($2::bigint = 0 OR p.user_id=$2))`, quotationID, uid).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return pgx.ErrNoRows
	}
	_, err := s.db.Exec(ctx, `UPDATE quotation_share_links SET revoked_at=$2 WHERE quotation_id=$1 AND revoked_at IS NULL`,
		quotationID, now.UTC())
	return err
}

func (s shareDB) getShareLinkInfo(ctx context.Context, tokenHash []byte, now time.Time) (shareLinkStatus, error) {
	var st shareLinkStatus
	err := s.db.QueryRow(ctx, `SELECT l.quotation_id, q.issuer_name, l.access_code_hash, l.failed_attempts, l.locked_until
		FROM quotation_share_links l
		JOIN quotations q ON q.id = l.quotation_id
		WHERE l.token_hash=$1 AND l.revoked_at IS NULL AND l.expires_at > $2 AND octet_length(l.access_code_hash) > 0`,
		tokenHash, now.UTC()).
		Scan(&st.QuotationID, &st.IssuerName, &st.AccessCodeHash, &st.FailedAttempts, &st.LockedUntil)
	if err != nil {
		return shareLinkStatus{}, err
	}
	return st, nil
}

func (s shareDB) recordShareFailure(ctx context.Context, tokenHash []byte, now time.Time) (bool, error) {
	var locked bool
	err := s.db.QueryRow(ctx, `UPDATE quotation_share_links
		SET failed_attempts = failed_attempts + 1,
		    locked_until = CASE WHEN failed_attempts + 1 >= $3 THEN $4 ELSE locked_until END
		WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at > $2
		RETURNING (failed_attempts >= $3)`,
		tokenHash, now.UTC(), maxShareFailedAttempts, now.UTC().Add(shareLockDuration)).Scan(&locked)
	return locked, err
}

func (s shareDB) resetShareFailures(ctx context.Context, tokenHash []byte) error {
	_, err := s.db.Exec(ctx, `UPDATE quotation_share_links SET failed_attempts = 0, locked_until = NULL WHERE token_hash=$1`, tokenHash)
	return err
}

func (s shareDB) getQuotationPDFByID(ctx context.Context, quotationID int64) (quotationPDFData, error) {
	return loadQuotationPDFData(ctx, s.db, quotationID)
}

type publicQuotationItem struct {
	Name       string `json:"name"`
	Unit       string `json:"unit"`
	Quantity   string `json:"quantity"`
	PriceCents int64  `json:"price_cents"`
	TotalCents int64  `json:"total_cents"`
}

type publicQuotationView struct {
	Version      int                   `json:"version"`
	CreatedAt    string                `json:"created_at"`
	IssuerName   string                `json:"issuer_name"`
	IssuerPhone  string                `json:"issuer_phone"`
	ClientName   string                `json:"client_name"`
	ProjectName  string                `json:"project_name"`
	ValidityDays int                   `json:"validity_days"`
	LaborCents   int64                 `json:"labor_cents"`
	TotalCents   int64                 `json:"total_cents"`
	PDFPath      string                `json:"pdf_path"`
	Items        []publicQuotationItem `json:"items"`
}

func buildPublicQuotationView(data quotationPDFData, token string) publicQuotationView {
	items := make([]publicQuotationItem, 0, len(data.Items))
	total := data.LaborCents
	for _, it := range data.Items {
		items = append(items, publicQuotationItem{
			Name:       it.Name,
			Unit:       it.Unit,
			Quantity:   it.Quantity,
			PriceCents: it.PriceCents,
			TotalCents: it.TotalCents,
		})
		total += it.TotalCents
	}
	validity := data.ValidityDays
	if validity <= 0 {
		validity = 15
	}
	createdAt := ""
	if !data.CreatedAt.IsZero() {
		createdAt = data.CreatedAt.UTC().Format(time.RFC3339)
	}
	return publicQuotationView{
		Version:      data.Version,
		CreatedAt:    createdAt,
		IssuerName:   strings.TrimSpace(data.IssuerName),
		IssuerPhone:  strings.TrimSpace(data.IssuerPhone),
		ClientName:   strings.TrimSpace(data.ClientName),
		ProjectName:  strings.TrimSpace(data.ProjectName),
		ValidityDays: validity,
		LaborCents:   data.LaborCents,
		TotalCents:   total,
		PDFPath:      "/api/share/" + token + "/pdf",
		Items:        items,
	}
}

func registerQuotationSharePublic(r *http.ServeMux, store shareStore) {
	r.HandleFunc("GET /api/share/{token}", func(w http.ResponseWriter, r *http.Request) {
		token := r.PathValue("token")
		if !validShareToken(token) {
			http.NotFound(w, r)
			return
		}
		now := time.Now().UTC()
		status, err := store.getShareLinkInfo(r.Context(), hashShareToken(token), now)
		if errors.Is(err, pgx.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		setShareSecurityHeaders(w)
		w.Header().Set("Content-Type", "application/json")
		if hasValidUnlockCookie(r, status.AccessCodeHash) {
			data, err := store.getQuotationPDFByID(r.Context(), status.QuotationID)
			if errors.Is(err, pgx.ErrNoRows) {
				http.NotFound(w, r)
				return
			}
			if err != nil {
				http.Error(w, "database error", http.StatusInternalServerError)
				return
			}
			json.NewEncoder(w).Encode(map[string]any{
				"requires_code": false,
				"quote":         buildPublicQuotationView(data, token),
			})
			return
		}
		json.NewEncoder(w).Encode(map[string]any{
			"requires_code": true,
			"issuer_name":   strings.TrimSpace(status.IssuerName),
		})
	})

	r.HandleFunc("POST /api/share/{token}/unlock", func(w http.ResponseWriter, r *http.Request) {
		token := r.PathValue("token")
		if !validShareToken(token) {
			http.NotFound(w, r)
			return
		}
		var req struct {
			Code string `json:"code"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256))
		dec.DisallowUnknownFields()
		if dec.Decode(&req) != nil || dec.Decode(&struct{}{}) != io.EOF {
			http.Error(w, "invalid request", http.StatusBadRequest)
			return
		}
		now := time.Now().UTC()
		tokenHash := hashShareToken(token)
		status, err := store.getShareLinkInfo(r.Context(), tokenHash, now)
		if errors.Is(err, pgx.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		setShareSecurityHeaders(w)
		w.Header().Set("Content-Type", "application/json")
		if status.LockedUntil != nil && status.LockedUntil.After(now) {
			w.WriteHeader(http.StatusTooManyRequests)
			json.NewEncoder(w).Encode(map[string]string{"error": "Demasiados intentos fallidos. Intentá nuevamente en unos minutos."})
			return
		}
		normalized := normalizeAccessCode(req.Code)
		candidate := hashAccessCode(tokenHash, normalized)
		if normalized == "" || subtle.ConstantTimeCompare(candidate, status.AccessCodeHash) != 1 {
			locked, err := store.recordShareFailure(r.Context(), tokenHash, now)
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				http.Error(w, "database error", http.StatusInternalServerError)
				return
			}
			if locked {
				w.WriteHeader(http.StatusTooManyRequests)
				json.NewEncoder(w).Encode(map[string]string{"error": "Demasiados intentos fallidos. Intentá nuevamente en unos minutos."})
				return
			}
			w.WriteHeader(http.StatusForbidden)
			json.NewEncoder(w).Encode(map[string]string{"error": "Código incorrecto. Revisá los caracteres y volvé a intentar."})
			return
		}
		if err := store.resetShareFailures(r.Context(), tokenHash); err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		data, err := store.getQuotationPDFByID(r.Context(), status.QuotationID)
		if errors.Is(err, pgx.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		http.SetCookie(w, &http.Cookie{
			Name:     shareUnlockCookieName,
			Value:    base64.RawURLEncoding.EncodeToString(status.AccessCodeHash),
			Path:     "/api/share/" + token,
			HttpOnly: true,
			Secure:   os.Getenv("SESSION_SECURE") == "true",
			SameSite: http.SameSiteLaxMode,
			MaxAge:   3600,
		})
		json.NewEncoder(w).Encode(buildPublicQuotationView(data, token))
	})

	r.HandleFunc("GET /api/share/{token}/pdf", func(w http.ResponseWriter, r *http.Request) {
		token := r.PathValue("token")
		if !validShareToken(token) {
			http.NotFound(w, r)
			return
		}
		status, err := store.getShareLinkInfo(r.Context(), hashShareToken(token), time.Now().UTC())
		if errors.Is(err, pgx.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		if !hasValidUnlockCookie(r, status.AccessCodeHash) {
			http.Error(w, "access code required", http.StatusForbidden)
			return
		}
		data, err := store.getQuotationPDFByID(r.Context(), status.QuotationID)
		if errors.Is(err, pgx.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		setShareSecurityHeaders(w)
		w.Header().Set("Content-Type", "application/pdf")
		w.Header().Set("Content-Disposition", fmt.Sprintf("inline; filename=presupuesto-%d.pdf", data.ID))
		if err = renderQuotationPDF(w, data); err != nil {
			log.Printf("shared pdf: %v", err)
		}
	})
}

func registerQuotationSharePrivate(r *http.ServeMux, store shareStore, publicBaseURL string) {
	r.HandleFunc("POST /api/quotations/{id}/share-link", func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil || id <= 0 {
			http.Error(w, "invalid id", http.StatusBadRequest)
			return
		}
		token, err := generateShareToken()
		if err != nil {
			http.Error(w, "server error", http.StatusInternalServerError)
			return
		}
		code, err := generateAccessCode()
		if err != nil {
			http.Error(w, "server error", http.StatusInternalServerError)
			return
		}
		tokenHash := hashShareToken(token)
		codeHash := hashAccessCode(tokenHash, code)
		expiresAt, err := store.createShareLink(r.Context(), id, tokenHash, codeHash, time.Now().UTC())
		if errors.Is(err, pgx.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		pagePath := "/p/" + token
		pdfPath := "/api/share/" + token + "/pdf"
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		json.NewEncoder(w).Encode(map[string]any{
			"path":        pagePath,
			"pdf_path":    pdfPath,
			"url":         resolvePublicShareURL(publicBaseURL, pagePath),
			"access_code": code,
			"expires_at":  expiresAt.UTC().Format(time.RFC3339),
		})
	})

	r.HandleFunc("DELETE /api/quotations/{id}/share-links", func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil || id <= 0 {
			http.Error(w, "invalid id", http.StatusBadRequest)
			return
		}
		err = store.revokeShareLinks(r.Context(), id, time.Now().UTC())
		if errors.Is(err, pgx.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}

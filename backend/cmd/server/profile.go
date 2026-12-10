package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type installerProfile struct {
	BusinessName string `json:"business_name"`
	Phone        string `json:"phone"`
	ValidityDays int    `json:"validity_days"`
}

func defaultInstallerProfile() installerProfile {
	return installerProfile{ValidityDays: 15}
}

func (p installerProfile) valid() bool {
	if utf8.RuneCountInString(p.BusinessName) > 120 || strings.ContainsRune(p.BusinessName, 0) {
		return false
	}
	if utf8.RuneCountInString(p.Phone) > 50 || strings.ContainsRune(p.Phone, 0) {
		return false
	}
	return p.ValidityDays >= 1 && p.ValidityDays <= 365
}

type boardDesignPart struct {
	Kind       string `json:"kind"`
	Name       string `json:"name"`
	Short      string `json:"short"`
	Width      int    `json:"width"`
	Color      string `json:"color"`
	PriceCents int64  `json:"price_cents"`
}

type boardDesign struct {
	Parts []boardDesignPart `json:"parts"`
}

func (d boardDesign) valid() bool {
	if d.Parts == nil {
		return false
	}
	totalWidth := 0
	for _, p := range d.Parts {
		if strings.TrimSpace(p.Kind) == "" || strings.TrimSpace(p.Name) == "" || strings.TrimSpace(p.Short) == "" {
			return false
		}
		if utf8.RuneCountInString(p.Name) > 120 || utf8.RuneCountInString(p.Short) > 24 || utf8.RuneCountInString(p.Color) > 24 {
			return false
		}
		if p.Width < 1 || p.Width > 4 || p.PriceCents < 0 {
			return false
		}
		totalWidth += p.Width
	}
	return totalWidth <= 12
}

type profileBoardStore interface {
	getProfile(context.Context) (installerProfile, error)
	saveProfile(context.Context, installerProfile) error
	getBoardDesign(context.Context, int64) (boardDesign, error)
	saveBoardDesign(context.Context, int64, boardDesign) error
}

type profileBoardDB struct{ db *pgxpool.Pool }

func (s profileBoardDB) getProfile(ctx context.Context) (installerProfile, error) {
	p := defaultInstallerProfile()
	uid := authUserID(ctx)
	var err error
	if uid > 0 {
		err = s.db.QueryRow(ctx, `SELECT business_name, phone, validity_days FROM user_profiles WHERE user_id = $1`, uid).
			Scan(&p.BusinessName, &p.Phone, &p.ValidityDays)
	} else {
		err = s.db.QueryRow(ctx, `SELECT business_name, phone, validity_days FROM installer_profile WHERE id = true`).
			Scan(&p.BusinessName, &p.Phone, &p.ValidityDays)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return p, nil
	}
	return p, err
}

func (s profileBoardDB) saveProfile(ctx context.Context, p installerProfile) error {
	uid := authUserID(ctx)
	if uid > 0 {
		_, err := s.db.Exec(ctx, `INSERT INTO user_profiles(user_id, business_name, phone, validity_days)
			VALUES($1, $2, $3, $4)
			ON CONFLICT (user_id) DO UPDATE SET
				business_name = EXCLUDED.business_name,
				phone = EXCLUDED.phone,
				validity_days = EXCLUDED.validity_days`,
			uid, strings.TrimSpace(p.BusinessName), strings.TrimSpace(p.Phone), p.ValidityDays)
		return err
	}
	_, err := s.db.Exec(ctx, `INSERT INTO installer_profile(id, business_name, phone, validity_days)
		VALUES(true, $1, $2, $3)
		ON CONFLICT (id) DO UPDATE SET
			business_name = EXCLUDED.business_name,
			phone = EXCLUDED.phone,
			validity_days = EXCLUDED.validity_days`,
		strings.TrimSpace(p.BusinessName), strings.TrimSpace(p.Phone), p.ValidityDays)
	return err
}

func (s profileBoardDB) getBoardDesign(ctx context.Context, projectID int64) (boardDesign, error) {
	uid := authUserID(ctx)
	var exists bool
	if err := s.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM projects WHERE id=$1 AND ($2::bigint = 0 OR user_id=$2))`, projectID, uid).Scan(&exists); err != nil {
		return boardDesign{}, err
	}
	if !exists {
		return boardDesign{}, pgx.ErrNoRows
	}
	var raw []byte
	err := s.db.QueryRow(ctx, `SELECT design FROM project_board_designs WHERE project_id=$1`, projectID).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return boardDesign{Parts: []boardDesignPart{}}, nil
	}
	if err != nil {
		return boardDesign{}, err
	}
	var d boardDesign
	if err := json.Unmarshal(raw, &d); err != nil {
		return boardDesign{}, err
	}
	if d.Parts == nil {
		d.Parts = []boardDesignPart{}
	}
	return d, nil
}

func (s profileBoardDB) saveBoardDesign(ctx context.Context, projectID int64, d boardDesign) error {
	uid := authUserID(ctx)
	raw, err := json.Marshal(d)
	if err != nil {
		return err
	}
	var savedID int64
	return s.db.QueryRow(ctx, `INSERT INTO project_board_designs(project_id, design, updated_at)
		SELECT id, $2, now() FROM projects WHERE id=$1 AND ($3::bigint = 0 OR user_id=$3)
		ON CONFLICT (project_id) DO UPDATE SET design = EXCLUDED.design, updated_at = now()
		RETURNING project_id`, projectID, raw, uid).Scan(&savedID)
}

func registerProfileAndBoards(r *http.ServeMux, store profileBoardStore) {
	r.HandleFunc("GET /api/profile", func(w http.ResponseWriter, r *http.Request) {
		p, err := store.getProfile(r.Context())
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(p)
	})
	r.HandleFunc("PUT /api/profile", func(w http.ResponseWriter, r *http.Request) {
		var p installerProfile
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		dec.DisallowUnknownFields()
		if dec.Decode(&p) != nil || dec.Decode(&struct{}{}) != io.EOF || !p.valid() {
			http.Error(w, "invalid profile", http.StatusBadRequest)
			return
		}
		p.BusinessName = strings.TrimSpace(p.BusinessName)
		p.Phone = strings.TrimSpace(p.Phone)
		if err := store.saveProfile(r.Context(), p); err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(p)
	})

	boardPath := "/api/projects/{id}/board-design"
	r.HandleFunc("GET "+boardPath, func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil || id <= 0 {
			http.Error(w, "invalid id", http.StatusBadRequest)
			return
		}
		d, err := store.getBoardDesign(r.Context(), id)
		if errors.Is(err, pgx.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(d)
	})
	r.HandleFunc("PUT "+boardPath, func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil || id <= 0 {
			http.Error(w, "invalid id", http.StatusBadRequest)
			return
		}
		var d boardDesign
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 65536))
		dec.DisallowUnknownFields()
		if dec.Decode(&d) != nil || dec.Decode(&struct{}{}) != io.EOF || !d.valid() {
			http.Error(w, "invalid board design", http.StatusBadRequest)
			return
		}
		err = store.saveBoardDesign(r.Context(), id, d)
		if errors.Is(err, pgx.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, "database error", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(d)
	})
}

type quotationPDFItem struct {
	Name       string
	Unit       string
	Quantity   string
	PriceCents int64
	TotalCents int64
}

type quotationPDFData struct {
	ID           int64
	Version      int
	CreatedAt    time.Time
	IssuerName   string
	IssuerPhone  string
	ClientName   string
	ProjectName  string
	ValidityDays int
	LaborCents   int64
	Items        []quotationPDFItem
}

func formatCentsARS(cents int64) string {
	return fmt.Sprintf("$%d,%02d", cents/100, cents%100)
}

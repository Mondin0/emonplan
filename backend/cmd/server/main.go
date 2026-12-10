package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func buildServerHandler(db *pgxpool.Pool, publicBaseURL string) http.Handler {
	root := http.NewServeMux()
	root.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		if db.Ping(r.Context()) != nil {
			http.Error(w, "database unavailable", 503)
			return
		}
		w.Write([]byte("ok"))
	})
	users := userDB{db}
	registerAuthPublic(root, users)
	registerQuotationSharePublic(root, shareDB{db})

	private := http.NewServeMux()
	registerUsersPrivate(private, users)
	registerResources(private, db)
	registerPlanImages(private, planImageDB{db})
	registerUnifilar(private, unifilarDB{db})
	registerSchemes(private, db)
	registerQuotations(private, db)
	registerQuotationSharePrivate(private, shareDB{db}, publicBaseURL)
	registerProfileAndBoards(private, profileBoardDB{db})

	root.Handle("/api/", requireAuthStore(users, private))
	root.Handle("/", spaHandler(embeddedWebFS()))
	return root
}

func main() {
	healthcheck := flag.Bool("healthcheck", false, "check local /api/health and exit")
	flag.Parse()
	if *healthcheck {
		if err := checkHealth("http://127.0.0.1:8080/api/health"); err != nil {
			os.Exit(1)
		}
		return
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	if err = migrate(ctx, db); err != nil {
		log.Fatal(err)
	}
	if err = ensureInitialAdmin(ctx, db); err != nil {
		log.Fatal(err)
	}
	handler := buildServerHandler(db, os.Getenv("PUBLIC_BASE_URL"))
	server := http.Server{Addr: ":8080", Handler: handler, ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(server.ListenAndServe())
}

var resources = map[string][]string{
	"clients":           {"name", "email", "phone", "address"},
	"projects":          {"client_id", "name", "address", "description", "installation_type", "supply_type", "status"},
	"boards":            {"project_id", "name"},
	"circuits":          {"board_id", "identifier", "description", "circuit_type", "power_w", "voltage_v", "protection", "conductor_mm2", "length_m"},
	"materials":         {"name", "category", "unit", "price_cents", "supplier"},
	"project-materials": {"project_id", "material_id", "quantity"},
	"activities":        {"project_id", "description", "observation", "occurred_on"},
}

func hasDirectUserID(resource string) bool {
	return resource == "clients" || resource == "projects" || resource == "materials"
}

func resourceListQuery(resource, table string) string {
	switch resource {
	case "clients", "projects", "materials":
		return "SELECT row_to_json(t) FROM (SELECT * FROM " + table + " WHERE user_id=$1 ORDER BY id) t"
	case "boards", "project-materials", "activities":
		return "SELECT row_to_json(t) FROM (SELECT r.* FROM " + table + " r JOIN projects p ON p.id=r.project_id WHERE p.user_id=$1 ORDER BY r.id) t"
	case "circuits":
		return "SELECT row_to_json(t) FROM (SELECT c.* FROM circuits c JOIN boards b ON b.id=c.board_id JOIN projects p ON p.id=b.project_id WHERE p.user_id=$1 ORDER BY c.id) t"
	default:
		return "SELECT row_to_json(t) FROM (SELECT * FROM " + table + " ORDER BY id) t"
	}
}

func resourceOwnershipClause(resource string, userParam int) string {
	switch resource {
	case "clients", "projects", "materials":
		return fmt.Sprintf("user_id=$%d", userParam)
	case "boards", "project-materials", "activities":
		return fmt.Sprintf("project_id IN (SELECT id FROM projects WHERE user_id=$%d)", userParam)
	case "circuits":
		return fmt.Sprintf("board_id IN (SELECT b.id FROM boards b JOIN projects p ON p.id=b.project_id WHERE p.user_id=$%d)", userParam)
	default:
		return "true"
	}
}

func parseRefID(v any) (int64, bool) {
	switch n := v.(type) {
	case json.Number:
		id, err := n.Int64()
		return id, err == nil && id > 0
	case float64:
		id := int64(n)
		return id, float64(id) == n && id > 0
	case string:
		id, err := strconv.ParseInt(n, 10, 64)
		return id, err == nil && id > 0
	default:
		return 0, false
	}
}

func verifyResourceForeignRefs(ctx context.Context, db *pgxpool.Pool, userID int64, body map[string]any) bool {
	if raw, ok := body["client_id"]; ok {
		id, valid := parseRefID(raw)
		if !valid {
			return false
		}
		var owned bool
		if db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM clients WHERE id=$1 AND user_id=$2)`, id, userID).Scan(&owned) != nil || !owned {
			return false
		}
	}
	if raw, ok := body["project_id"]; ok {
		id, valid := parseRefID(raw)
		if !valid {
			return false
		}
		var owned bool
		if db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM projects WHERE id=$1 AND user_id=$2)`, id, userID).Scan(&owned) != nil || !owned {
			return false
		}
	}
	if raw, ok := body["board_id"]; ok {
		id, valid := parseRefID(raw)
		if !valid {
			return false
		}
		var owned bool
		if db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM boards b JOIN projects p ON p.id=b.project_id WHERE b.id=$1 AND p.user_id=$2)`, id, userID).Scan(&owned) != nil || !owned {
			return false
		}
	}
	if raw, ok := body["material_id"]; ok {
		id, valid := parseRefID(raw)
		if !valid {
			return false
		}
		var owned bool
		if db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM materials WHERE id=$1 AND user_id=$2)`, id, userID).Scan(&owned) != nil || !owned {
			return false
		}
	}
	return true
}

func registerResources(r *http.ServeMux, db *pgxpool.Pool) {
	for resource, fields := range resources {
		table := strings.ReplaceAll(resource, "-", "_")
		allowed := map[string]bool{}
		for _, f := range fields {
			allowed[f] = true
		}
		path := "/api/" + resource
		r.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) {
			userID := authUserID(r.Context())
			rows, err := db.Query(r.Context(), resourceListQuery(resource, table), userID)
			if err != nil {
				http.Error(w, "database error", 500)
				return
			}
			defer rows.Close()
			out := []json.RawMessage{}
			for rows.Next() {
				var v []byte
				if rows.Scan(&v) != nil {
					http.Error(w, "database error", 500)
					return
				}
				out = append(out, v)
			}
			if rows.Err() != nil {
				http.Error(w, "database error", 500)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(out)
		})
		save := func(w http.ResponseWriter, r *http.Request) {
			userID := authUserID(r.Context())
			var body map[string]any
			d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768))
			d.UseNumber()
			if d.Decode(&body) != nil || len(body) == 0 || !validFields(body) || (r.Method == "POST" && !requiredFields(resource, body)) {
				http.Error(w, "invalid body", 400)
				return
			}
			keys := make([]string, 0, len(body))
			for k := range body {
				if !allowed[k] {
					http.Error(w, "unknown field", 400)
					return
				}
				keys = append(keys, k)
			}
			if !verifyResourceForeignRefs(r.Context(), db, userID, body) {
				http.Error(w, "invalid data or conflicting record", 400)
				return
			}
			sort.Strings(keys)
			args := make([]any, 0, len(keys)+2)
			parts := make([]string, 0, len(keys))
			for i, k := range keys {
				v := body[k]
				if n, ok := v.(json.Number); ok {
					v = n.String()
				}
				args = append(args, v)
				parts = append(parts, fmt.Sprintf("%s=$%d", k, i+1))
			}
			var query string
			if r.Method == "POST" {
				insertKeys := append([]string{}, keys...)
				if hasDirectUserID(resource) {
					insertKeys = append(insertKeys, "user_id")
					args = append(args, userID)
				}
				place := make([]string, len(insertKeys))
				for i := range insertKeys {
					place[i] = fmt.Sprintf("$%d", i+1)
				}
				query = "INSERT INTO " + table + " (" + strings.Join(insertKeys, ",") + ") VALUES (" + strings.Join(place, ",") + ") RETURNING id"
			} else {
				id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
				if err != nil {
					http.Error(w, "invalid id", 400)
					return
				}
				args = append(args, id, userID)
				query = "UPDATE " + table + " SET " + strings.Join(parts, ",") +
					fmt.Sprintf(" WHERE id=$%d AND %s RETURNING id", len(args)-1, resourceOwnershipClause(resource, len(args)))
			}
			var id int64
			if err := db.QueryRow(r.Context(), query, args...).Scan(&id); err != nil {
				if r.Method == "PUT" && errors.Is(err, pgx.ErrNoRows) {
					http.NotFound(w, r)
					return
				}
				http.Error(w, "invalid data or conflicting record", 400)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(map[string]int64{"id": id})
		}
		r.HandleFunc("POST "+path, save)
		r.HandleFunc("PUT "+path+"/{id}", save)
		r.HandleFunc("DELETE "+path+"/{id}", func(w http.ResponseWriter, r *http.Request) {
			userID := authUserID(r.Context())
			id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
			if err != nil {
				http.Error(w, "invalid id", 400)
				return
			}
			tag, err := db.Exec(r.Context(), "DELETE FROM "+table+" WHERE id=$1 AND "+resourceOwnershipClause(resource, 2), id, userID)
			if err != nil {
				http.Error(w, "record is in use", 409)
				return
			}
			if tag.RowsAffected() == 0 {
				http.NotFound(w, r)
				return
			}
			w.WriteHeader(204)
		})
	}
}

func registerQuotations(r *http.ServeMux, db *pgxpool.Pool) {
	r.HandleFunc("GET /api/quotations/{id}/pdf", func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil || id <= 0 {
			http.Error(w, "invalid id", 400)
			return
		}
		data, err := loadQuotationPDFDataForUser(r.Context(), db, id, authUserID(r.Context()))
		if errors.Is(err, pgx.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		if err != nil {
			http.Error(w, "database error", 500)
			return
		}
		w.Header().Set("Content-Type", "application/pdf")
		w.Header().Set("Content-Disposition", fmt.Sprintf("inline; filename=presupuesto-%d.pdf", id))
		if err = renderQuotationPDF(w, data); err != nil {
			log.Printf("pdf: %v", err)
		}
	})

	r.HandleFunc("GET /api/quotations", func(w http.ResponseWriter, r *http.Request) {
		userID := authUserID(r.Context())
		rows, err := db.Query(r.Context(), `SELECT row_to_json(t) FROM (SELECT q.*, COALESCE((SELECT sum(total_cents) FROM quotation_items WHERE quotation_id=q.id),0)+q.labor_cents AS total_cents FROM quotations q JOIN projects p ON p.id=q.project_id WHERE p.user_id=$1 ORDER BY q.id) t`, userID)
		if err != nil {
			http.Error(w, "database error", 500)
			return
		}
		defer rows.Close()
		out := []json.RawMessage{}
		for rows.Next() {
			var b []byte
			if rows.Scan(&b) != nil {
				http.Error(w, "database error", 500)
				return
			}
			out = append(out, b)
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(out)
	})
	r.HandleFunc("POST /api/quotations", func(w http.ResponseWriter, r *http.Request) {
		userID := authUserID(r.Context())
		var v struct {
			ProjectID  int64 `json:"project_id"`
			LaborCents int64 `json:"labor_cents"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&v) != nil || v.ProjectID <= 0 || v.LaborCents < 0 {
			http.Error(w, "invalid data", 400)
			return
		}
		tx, err := db.Begin(r.Context())
		if err != nil {
			http.Error(w, "database error", 500)
			return
		}
		defer tx.Rollback(r.Context())
		var id int64
		err = tx.QueryRow(r.Context(), `INSERT INTO quotations(project_id,project_name,version,labor_cents,client_name,issuer_name,issuer_phone,validity_days)
            SELECT p.id, p.name, (SELECT COALESCE(MAX(version),0)+1 FROM quotations WHERE project_id=p.id), $2,
                   c.name,
                   COALESCE((SELECT business_name FROM user_profiles WHERE user_id=$3), ''),
                   COALESCE((SELECT phone FROM user_profiles WHERE user_id=$3), ''),
                   COALESCE((SELECT validity_days FROM user_profiles WHERE user_id=$3), 15)
            FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.id=$1 AND p.user_id=$3 RETURNING id`, v.ProjectID, v.LaborCents, userID).Scan(&id)
		if err == nil {
			_, err = tx.Exec(r.Context(), `INSERT INTO quotation_items(quotation_id,name,unit,quantity,price_cents,total_cents) SELECT $1,m.name,m.unit,pm.quantity,m.price_cents,round(pm.quantity*m.price_cents)::bigint FROM project_materials pm JOIN materials m ON m.id=pm.material_id WHERE pm.project_id=$2`, id, v.ProjectID)
		}
		if err != nil {
			http.Error(w, "invalid project or data", 400)
			return
		}
		if tx.Commit(r.Context()) != nil {
			http.Error(w, "database error", 500)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]int64{"id": id})
	})
}

// validFields rejects blank identifiers and names at the HTTP trust boundary.
func validFields(body map[string]any) bool {
	if value, present := body["supplier"]; present {
		if _, ok := value.(string); !ok {
			return false
		}
	}
	for _, key := range []string{"name", "identifier", "unit", "protection"} {
		if value, ok := body[key]; ok {
			s, ok := value.(string)
			if !ok || strings.TrimSpace(s) == "" {
				return false
			}
		}
	}
	return true
}
func validOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	return strings.EqualFold(origin, "http://"+r.Host) || strings.EqualFold(origin, "https://"+r.Host)
}

func requiredFields(resource string, body map[string]any) bool {
	required := map[string][]string{
		"clients": {"name"}, "projects": {"name", "client_id"}, "boards": {"name", "project_id"},
		"circuits":  {"board_id", "identifier", "power_w", "voltage_v", "protection", "conductor_mm2", "length_m"},
		"materials": {"name", "unit", "price_cents"}, "project-materials": {"project_id", "material_id", "quantity"},
		"activities": {"project_id", "description", "occurred_on"},
	}
	for _, field := range required[resource] {
		v, ok := body[field]
		if !ok || v == nil {
			return false
		}
		if x, ok := v.(string); ok && strings.TrimSpace(x) == "" {
			return false
		}
	}
	return true
}

func migrate(ctx context.Context, db *pgxpool.Pool) error {
	tx, err := db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(1735426)`); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`); err != nil {
		return err
	}
	entries, err := os.ReadDir("migrations")
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		var applied bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version=$1)`, entry.Name()).Scan(&applied); err != nil {
			return err
		}
		if applied {
			continue
		}
		sql, err := os.ReadFile("migrations/" + entry.Name())
		if err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, string(sql)); err != nil {
			return fmt.Errorf("migration %s: %w", entry.Name(), err)
		}
		if _, err = tx.Exec(ctx, `INSERT INTO schema_migrations(version) VALUES($1)`, entry.Name()); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

CREATE TABLE IF NOT EXISTS installer_profile (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  business_name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  validity_days int NOT NULL DEFAULT 15 CHECK (validity_days BETWEEN 1 AND 365)
);

CREATE TABLE IF NOT EXISTS project_board_designs (
  project_id bigint PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  design jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE quotations ADD COLUMN IF NOT EXISTS client_name text NOT NULL DEFAULT '';
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS issuer_name text NOT NULL DEFAULT '';
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS issuer_phone text NOT NULL DEFAULT '';
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS validity_days int NOT NULL DEFAULT 15;

UPDATE quotations q
SET client_name = c.name
FROM projects p
JOIN clients c ON c.id = p.client_id
WHERE q.project_id = p.id AND q.client_name = '';

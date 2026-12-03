ALTER TABLE quotation_share_links
  ADD COLUMN IF NOT EXISTS access_code_hash bytea NOT NULL DEFAULT ''::bytea,
  ADD COLUMN IF NOT EXISTS failed_attempts int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until timestamptz;

UPDATE quotation_share_links
SET revoked_at = now()
WHERE octet_length(access_code_hash) = 0 AND revoked_at IS NULL;

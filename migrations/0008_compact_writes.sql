-- Deploy the compatible rate limiter before applying this migration.
-- The public-only index from 0007 covers all views of the catalog.
DROP INDEX templates_catalog;

-- The expiry range and the per-minute lookup both use the primary key.
-- Only single-use challenge tokens must be unique across different expiries.
CREATE TABLE submission_limits_next (
  bucket TEXT NOT NULL,
  hits INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (expires_at, bucket)
) WITHOUT ROWID;
CREATE UNIQUE INDEX submission_token_once ON submission_limits_next(bucket)
  WHERE bucket GLOB 'token:*';
INSERT INTO submission_limits_next(bucket,hits,expires_at)
  SELECT bucket,hits,expires_at FROM submission_limits WHERE expires_at>unixepoch();
DROP TABLE submission_limits;
ALTER TABLE submission_limits_next RENAME TO submission_limits;

-- Sweep only when adding a new window or token, not for each counter hit.
CREATE TRIGGER submission_limits_cleanup AFTER INSERT ON submission_limits
WHEN EXISTS (SELECT 1 FROM submission_limits WHERE expires_at<=unixepoch())
BEGIN
  DELETE FROM submission_limits WHERE (expires_at,bucket) IN (
    SELECT expires_at,bucket FROM submission_limits
    WHERE expires_at<=unixepoch() ORDER BY expires_at LIMIT 32);
END;

-- A retry key may be reused after expiry, including during a cleanup backlog.
CREATE TRIGGER template_retries_cleanup BEFORE INSERT ON template_retries
WHEN EXISTS (SELECT 1 FROM template_retries WHERE expires_at<=unixepoch())
BEGIN
  DELETE FROM template_retries WHERE key_hash IN (
    SELECT key_hash FROM template_retries WHERE expires_at<=unixepoch() ORDER BY expires_at LIMIT 32);
END;

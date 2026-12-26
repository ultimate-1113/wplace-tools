ALTER TABLE templates ADD COLUMN owner_id TEXT;
ALTER TABLE templates ADD COLUMN state TEXT NOT NULL DEFAULT 'active'
  CHECK (state IN ('active', 'hidden', 'deleted') AND (official=0 OR state='active'));

DROP INDEX templates_public_catalog;
CREATE INDEX templates_public_catalog ON templates(official DESC, name, id)
  WHERE state='active' AND (official=1 OR listed=1);
CREATE INDEX templates_owner ON templates(owner_id, id) WHERE owner_id IS NOT NULL;

-- Keep template_requests intact: the previous release inserts two positional values.
CREATE TABLE template_retries (
  key_hash BLOB PRIMARY KEY,
  template_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX template_retries_expiry ON template_retries(expires_at);

CREATE TABLE submission_limits (
  bucket TEXT PRIMARY KEY,
  hits INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX submission_limits_expiry ON submission_limits(expires_at);

CREATE TABLE template_reports (
  template_id TEXT NOT NULL REFERENCES templates(id),
  reason TEXT NOT NULL CHECK (reason IN ('spam','abuse','rights','other')),
  hits INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(template_id, reason)
);
CREATE INDEX template_reports_order ON template_reports(updated_at, template_id, reason);

CREATE TABLE login_states (
  state_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX login_states_expiry ON login_states(expires_at);

CREATE TABLE login_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  login TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX login_sessions_expiry ON login_sessions(expires_at);

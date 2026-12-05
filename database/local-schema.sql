-- ============================================================================
-- NCC OD Form Generator — Localhost SQLite Schema (mirrors database/schema.sql)
-- Used in DB_MODE=local before migrating to Supabase PostgreSQL.
-- ============================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  auth_user_id TEXT UNIQUE,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'cadet'
    CHECK (role IN ('cadet', 'admin', 'super_admin')),
  account_status TEXT NOT NULL DEFAULT 'pending_verification'
    CHECK (account_status IN ('pending_verification', 'pending_approval', 'active', 'suspended', 'deactivated')),
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  avatar_emoji TEXT NOT NULL DEFAULT '🎖️',
  token_version INTEGER NOT NULL DEFAULT 1,
  verification_token_hash TEXT,
  verification_expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS cadets (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  register_number TEXT UNIQUE NOT NULL,
  department TEXT NOT NULL,
  shift TEXT NOT NULL,
  year TEXT NOT NULL,
  approval_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  approved_by TEXT REFERENCES profiles(id),
  approved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS face_data (
  id TEXT PRIMARY KEY,
  cadet_id TEXT NOT NULL UNIQUE REFERENCES cadets(id) ON DELETE CASCADE,
  embedding_encrypted TEXT NOT NULL,
  model_version TEXT NOT NULL,
  sample_count INTEGER NOT NULL DEFAULT 1 CHECK (sample_count >= 1),
  consent_given INTEGER NOT NULL DEFAULT 0 CHECK (consent_given = 1),
  consent_timestamp TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  retention_expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 're_enroll_required', 'deleted')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  event_name TEXT NOT NULL,
  location TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  default_particulars TEXT NOT NULL DEFAULT 'NCC ACTIVITY',
  default_on_duty_wording TEXT,
  created_by TEXT NOT NULL REFERENCES profiles(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS attendance_sessions (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  session_name TEXT NOT NULL,
  session_date TEXT NOT NULL,
  session_status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (session_status IN ('scheduled', 'open', 'closed')),
  created_by TEXT NOT NULL REFERENCES profiles(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (event_id, session_name, session_date)
);

-- Append-only / immutable attendance history
CREATE TABLE IF NOT EXISTS attendance_logs (
  id TEXT PRIMARY KEY,
  cadet_id TEXT NOT NULL REFERENCES cadets(id) ON DELETE RESTRICT,
  session_id TEXT NOT NULL REFERENCES attendance_sessions(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('sign_in', 'sign_out', 'correction')),
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  verification_method TEXT NOT NULL
    CHECK (verification_method IN ('face_match', 'manual_verification', 'admin_correction')),
  match_confidence REAL,
  recorded_by TEXT NOT NULL REFERENCES profiles(id),
  reason TEXT,
  is_correction INTEGER NOT NULL DEFAULT 0 CHECK (is_correction IN (0, 1)),
  corrects_log_id TEXT REFERENCES attendance_logs(id),
  CHECK (is_correction = 0 OR (reason IS NOT NULL AND length(trim(reason)) > 0))
);

CREATE TABLE IF NOT EXISTS od_documents (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  particulars TEXT NOT NULL,
  on_duty_wording TEXT NOT NULL,
  selected_cadets_snapshot TEXT NOT NULL,
  docx_storage_path TEXT,
  pdf_storage_path TEXT,
  generated_by TEXT NOT NULL REFERENCES profiles(id),
  generated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS attendance_reports (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES attendance_sessions(id) ON DELETE RESTRICT,
  summary_snapshot TEXT NOT NULL,
  docx_storage_path TEXT,
  pdf_storage_path TEXT,
  generated_by TEXT NOT NULL REFERENCES profiles(id),
  generated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Append-only / immutable audit log
CREATE TABLE IF NOT EXISTS admin_activity_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL REFERENCES profiles(id),
  action TEXT NOT NULL,
  target_table TEXT,
  target_id TEXT,
  reason TEXT,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_profiles_role ON profiles(role);
CREATE INDEX IF NOT EXISTS idx_cadets_register_number ON cadets(register_number);
CREATE INDEX IF NOT EXISTS idx_cadets_filter ON cadets(department, year, shift, approval_status);
CREATE INDEX IF NOT EXISTS idx_sessions_event_date ON attendance_sessions(event_id, session_date);
CREATE INDEX IF NOT EXISTS idx_attendance_session_cadet ON attendance_logs(session_id, cadet_id, recorded_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_session_cadet_action
  ON attendance_logs(session_id, cadet_id, action)
  WHERE action IN ('sign_in', 'sign_out');
CREATE INDEX IF NOT EXISTS idx_od_documents_event ON od_documents(event_id, generated_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_reports_session ON attendance_reports(session_id, generated_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor_time ON admin_activity_logs(actor_id, created_at DESC);

-- Immutability Triggers (prevent UPDATE/DELETE on append-only logs)
CREATE TRIGGER IF NOT EXISTS trg_attendance_logs_no_update
BEFORE UPDATE ON attendance_logs
BEGIN
  SELECT RAISE(ABORT, 'attendance_logs is append-only; UPDATE is not permitted.');
END;

CREATE TRIGGER IF NOT EXISTS trg_attendance_logs_no_delete
BEFORE DELETE ON attendance_logs
BEGIN
  SELECT RAISE(ABORT, 'attendance_logs is append-only; DELETE is not permitted.');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
BEFORE UPDATE ON admin_activity_logs
BEGIN
  SELECT RAISE(ABORT, 'admin_activity_logs is append-only; UPDATE is not permitted.');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
BEFORE DELETE ON admin_activity_logs
BEGIN
  SELECT RAISE(ABORT, 'admin_activity_logs is append-only; DELETE is not permitted.');
END;

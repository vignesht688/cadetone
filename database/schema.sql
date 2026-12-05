-- ============================================================================
-- NCC OD Form Generator — Supabase PostgreSQL Schema, RLS & Storage Policies
-- Institution: Sri Ramakrishna College of Arts & Science (Autonomous)
-- Aligned with Blueprint Sections 10 & 13 (Phase 2)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Core Tables
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'cadet'
    CHECK (role IN ('cadet', 'admin', 'super_admin')),
  account_status TEXT NOT NULL DEFAULT 'pending_verification'
    CHECK (account_status IN ('pending_verification', 'pending_approval', 'active', 'suspended', 'deactivated')),
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  avatar_emoji TEXT NOT NULL DEFAULT '🎖️',
  token_version INTEGER NOT NULL DEFAULT 1,
  verification_token_hash TEXT,
  verification_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.cadets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  register_number TEXT UNIQUE NOT NULL,
  department TEXT NOT NULL,
  shift TEXT NOT NULL,
  year TEXT NOT NULL,
  approval_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  approved_by UUID REFERENCES public.profiles(id),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.face_data (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cadet_id UUID NOT NULL UNIQUE REFERENCES public.cadets(id) ON DELETE CASCADE,
  embedding_encrypted TEXT NOT NULL,
  model_version TEXT NOT NULL,
  sample_count INTEGER NOT NULL DEFAULT 1 CHECK (sample_count >= 1),
  consent_given BOOLEAN NOT NULL DEFAULT FALSE CHECK (consent_given = TRUE),
  consent_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  retention_expires_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 're_enroll_required', 'deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_name TEXT NOT NULL,
  location TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  default_particulars TEXT NOT NULL DEFAULT 'NCC ACTIVITY',
  default_on_duty_wording TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS public.attendance_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  session_name TEXT NOT NULL,
  session_date DATE NOT NULL,
  session_status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (session_status IN ('scheduled', 'open', 'closed')),
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (event_id, session_name, session_date)
);

-- Append-only / immutable attendance history
CREATE TABLE IF NOT EXISTS public.attendance_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cadet_id UUID NOT NULL REFERENCES public.cadets(id) ON DELETE RESTRICT,
  session_id UUID NOT NULL REFERENCES public.attendance_sessions(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('sign_in', 'sign_out', 'correction')),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verification_method TEXT NOT NULL
    CHECK (verification_method IN ('face_match', 'manual_verification', 'admin_correction')),
  match_confidence NUMERIC(5, 4),
  recorded_by UUID NOT NULL REFERENCES public.profiles(id),
  reason TEXT,
  is_correction BOOLEAN NOT NULL DEFAULT FALSE,
  corrects_log_id UUID REFERENCES public.attendance_logs(id),
  CHECK ((is_correction = FALSE) OR (reason IS NOT NULL AND length(trim(reason)) > 0))
);

CREATE TABLE IF NOT EXISTS public.od_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  particulars TEXT NOT NULL,
  on_duty_wording TEXT NOT NULL,
  selected_cadets_snapshot JSONB NOT NULL,
  docx_storage_path TEXT,
  pdf_storage_path TEXT,
  generated_by UUID NOT NULL REFERENCES public.profiles(id),
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.attendance_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.attendance_sessions(id) ON DELETE RESTRICT,
  summary_snapshot JSONB NOT NULL,
  docx_storage_path TEXT,
  pdf_storage_path TEXT,
  generated_by UUID NOT NULL REFERENCES public.profiles(id),
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Append-only / immutable audit log
CREATE TABLE IF NOT EXISTS public.admin_activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID NOT NULL REFERENCES public.profiles(id),
  action TEXT NOT NULL,
  target_table TEXT,
  target_id UUID,
  reason TEXT,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 2. Indexes
-- ----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_cadets_register_number ON public.cadets(register_number);
CREATE INDEX IF NOT EXISTS idx_cadets_filter ON public.cadets(department, year, shift, approval_status);
CREATE INDEX IF NOT EXISTS idx_sessions_event_date ON public.attendance_sessions(event_id, session_date);
CREATE INDEX IF NOT EXISTS idx_attendance_session_cadet ON public.attendance_logs(session_id, cadet_id, recorded_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_session_cadet_action
  ON public.attendance_logs(session_id, cadet_id, action)
  WHERE action IN ('sign_in', 'sign_out');
CREATE INDEX IF NOT EXISTS idx_od_documents_event ON public.od_documents(event_id, generated_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_reports_session ON public.attendance_reports(session_id, generated_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor_time ON public.admin_activity_logs(actor_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. Updated-At & Immutability Triggers
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_immutable_modification()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; UPDATE and DELETE are not permitted.', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_cadets_updated_at ON public.cadets;
CREATE TRIGGER trg_cadets_updated_at BEFORE UPDATE ON public.cadets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_face_data_updated_at ON public.face_data;
CREATE TRIGGER trg_face_data_updated_at BEFORE UPDATE ON public.face_data
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_events_updated_at ON public.events;
CREATE TRIGGER trg_events_updated_at BEFORE UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_sessions_updated_at ON public.attendance_sessions;
CREATE TRIGGER trg_sessions_updated_at BEFORE UPDATE ON public.attendance_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_attendance_logs_immutable ON public.attendance_logs;
CREATE TRIGGER trg_attendance_logs_immutable BEFORE UPDATE OR DELETE ON public.attendance_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_modification();

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.admin_activity_logs;
CREATE TRIGGER trg_audit_logs_immutable BEFORE UPDATE OR DELETE ON public.admin_activity_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_modification();

-- ----------------------------------------------------------------------------
-- 4. Row Level Security (RLS) Helpers & Policies
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.current_profile_id()
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM public.profiles WHERE auth_user_id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_app_role()
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT role FROM public.profiles
  WHERE auth_user_id = auth.uid() AND account_status <> 'deactivated'
  LIMIT 1;
$$;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cadets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.face_data ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.od_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_activity_logs ENABLE ROW LEVEL SECURITY;

-- profiles: users read own profile; admins read cadet profiles; super_admin manages all
CREATE POLICY profiles_select_own ON public.profiles
  FOR SELECT USING (auth_user_id = auth.uid());

CREATE POLICY profiles_select_admin ON public.profiles
  FOR SELECT USING (
    public.current_app_role() = 'super_admin'
    OR (public.current_app_role() = 'admin' AND role = 'cadet')
  );

CREATE POLICY profiles_manage_super_admin ON public.profiles
  FOR ALL USING (public.current_app_role() = 'super_admin')
  WITH CHECK (public.current_app_role() = 'super_admin');

-- cadets: cadets read only their own row; admins & super_admins read/update cadets
CREATE POLICY cadets_select_own ON public.cadets
  FOR SELECT USING (profile_id = public.current_profile_id());

CREATE POLICY cadets_admin_all ON public.cadets
  FOR ALL USING (public.current_app_role() IN ('admin', 'super_admin'))
  WITH CHECK (public.current_app_role() IN ('admin', 'super_admin'));

-- face_data: cadets can insert/read status of own row; only admin/super_admin manage deletion/re-enrollment
CREATE POLICY face_data_select_own ON public.face_data
  FOR SELECT USING (
    cadet_id IN (SELECT id FROM public.cadets WHERE profile_id = public.current_profile_id())
  );

CREATE POLICY face_data_admin_all ON public.face_data
  FOR ALL USING (public.current_app_role() IN ('admin', 'super_admin'))
  WITH CHECK (public.current_app_role() IN ('admin', 'super_admin'));

-- events & sessions: admins & super_admins manage
CREATE POLICY events_admin_all ON public.events
  FOR ALL USING (public.current_app_role() IN ('admin', 'super_admin'))
  WITH CHECK (public.current_app_role() IN ('admin', 'super_admin'));

CREATE POLICY sessions_admin_all ON public.attendance_sessions
  FOR ALL USING (public.current_app_role() IN ('admin', 'super_admin'))
  WITH CHECK (public.current_app_role() IN ('admin', 'super_admin'));

-- attendance_logs: append-only (SELECT + INSERT only for admin/super_admin)
CREATE POLICY attendance_select_admin ON public.attendance_logs
  FOR SELECT USING (public.current_app_role() IN ('admin', 'super_admin'));

CREATE POLICY attendance_insert_admin ON public.attendance_logs
  FOR INSERT WITH CHECK (public.current_app_role() IN ('admin', 'super_admin'));

-- od_documents & attendance_reports: admin/super_admin only
CREATE POLICY od_docs_admin_all ON public.od_documents
  FOR ALL USING (public.current_app_role() IN ('admin', 'super_admin'))
  WITH CHECK (public.current_app_role() IN ('admin', 'super_admin'));

CREATE POLICY reports_admin_all ON public.attendance_reports
  FOR ALL USING (public.current_app_role() IN ('admin', 'super_admin'))
  WITH CHECK (public.current_app_role() IN ('admin', 'super_admin'));

-- admin_activity_logs: insert by admin/super_admin, read by super_admin only
CREATE POLICY audit_insert_admin ON public.admin_activity_logs
  FOR INSERT WITH CHECK (public.current_app_role() IN ('admin', 'super_admin'));

CREATE POLICY audit_select_super_admin ON public.admin_activity_logs
  FOR SELECT USING (public.current_app_role() = 'super_admin');

-- ----------------------------------------------------------------------------
-- 5. Supabase Storage Bucket & Policies (Private Generated Documents)
-- ----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public)
VALUES ('ncc-documents', 'ncc-documents', FALSE)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY storage_docs_admin_read ON storage.objects
  FOR SELECT USING (
    bucket_id = 'ncc-documents'
    AND public.current_app_role() IN ('admin', 'super_admin')
  );

CREATE POLICY storage_docs_admin_write ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'ncc-documents'
    AND public.current_app_role() IN ('admin', 'super_admin')
  );

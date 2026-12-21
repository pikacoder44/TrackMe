-- 00020_attendance_commands.sql
-- Phase 1 (additive): transactional attendance commands, idempotency records,
-- and a durable attendance audit trail. Nothing here removes or changes access
-- that existing code relies on, so the current app keeps working until the
-- app is switched over. Policy hardening is a separate, later migration.
--
-- Safety: this migration NEVER modifies or deletes existing rows. It aborts
-- (changing nothing) if time_entries already has more than one row per session,
-- so a human can review duplicates first.

-- 1. Guard: refuse to proceed if historical duplicates exist -----------------
DO $$
DECLARE
  dup_count integer;
BEGIN
  SELECT count(*) INTO dup_count FROM (
    SELECT session_id FROM public.time_entries
    WHERE session_id IS NOT NULL
    GROUP BY session_id HAVING count(*) > 1
  ) d;
  IF dup_count > 0 THEN
    RAISE EXCEPTION
      'time_entries has % session(s) with more than one entry. Review them with the read-only duplicate report before applying this migration.',
      dup_count;
  END IF;
END $$;

-- 2. Additive columns --------------------------------------------------------
-- flag_reason: why a time entry needs manager attention (for example a very
-- long shift). Informational only; it never changes the recorded times.
ALTER TABLE public.time_entries
  ADD COLUMN IF NOT EXISTS flag_reason text,
  ADD COLUMN IF NOT EXISTS review_note text,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

-- One time entry per work session, enforced by the database.
CREATE UNIQUE INDEX IF NOT EXISTS time_entries_session_id_unique_idx
  ON public.time_entries (session_id)
  WHERE session_id IS NOT NULL;

-- 3. Idempotency records (short lived) --------------------------------------
-- Only used to replay the result of a command that was already applied.
-- Durable records (work_sessions, time_entries, attendance_audit) stay
-- authoritative; losing a row here can never create a duplicate session
-- because state is re-checked on every command.
CREATE TABLE IF NOT EXISTS public.attendance_commands (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  idempotency_key uuid NOT NULL,
  operation text NOT NULL,
  fingerprint text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS attendance_commands_created_idx
  ON public.attendance_commands (created_at);
ALTER TABLE public.attendance_commands ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attendance_commands FROM PUBLIC, anon, authenticated;

-- 4. Attendance audit trail (durable, append only) ---------------------------
-- No foreign keys on purpose: history must outlive deleted accounts.
CREATE TABLE IF NOT EXISTS public.attendance_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid,           -- NULL when the caller was not a verified member
  user_id uuid NOT NULL,          -- the employee the record is about
  actor_id uuid NOT NULL,         -- who acted (the employee, or a manager)
  operation text NOT NULL,
  session_id uuid,
  time_entry_id uuid,
  source text NOT NULL,
  outcome text NOT NULL,
  idempotency_key uuid,           -- durable memory of keys, outlives attendance_commands
  detail jsonb NOT NULL DEFAULT '{}'::jsonb, -- old/new values, reason, error code
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_audit_source_chk
    CHECK (source IN ('dashboard', 'extension', 'api', 'manager', 'system')),
  CONSTRAINT attendance_audit_outcome_chk
    CHECK (outcome IN ('applied', 'noop', 'replayed', 'rejected'))
);
CREATE INDEX IF NOT EXISTS attendance_audit_user_idx
  ON public.attendance_audit (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS attendance_audit_key_idx
  ON public.attendance_audit (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_audit_org_idx
  ON public.attendance_audit (organization_id, created_at DESC);
ALTER TABLE public.attendance_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attendance_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.attendance_audit TO authenticated;

DROP POLICY IF EXISTS "Employees and their managers can read attendance audit"
  ON public.attendance_audit;
CREATE POLICY "Employees and their managers can read attendance audit"
ON public.attendance_audit FOR SELECT
USING (
  user_id = auth.uid()
  OR (
    public.is_org_member(organization_id)
    AND public.get_user_role(organization_id)::text = 'manager'
  )
);

CREATE OR REPLACE FUNCTION public.attendance_audit_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'attendance_audit is append-only' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS attendance_audit_no_change ON public.attendance_audit;
CREATE TRIGGER attendance_audit_no_change
  BEFORE UPDATE OR DELETE ON public.attendance_audit
  FOR EACH ROW EXECUTE FUNCTION public.attendance_audit_immutable();
DROP TRIGGER IF EXISTS attendance_audit_no_truncate ON public.attendance_audit;
CREATE TRIGGER attendance_audit_no_truncate
  BEFORE TRUNCATE ON public.attendance_audit
  FOR EACH STATEMENT EXECUTE FUNCTION public.attendance_audit_immutable();

-- 4b. Per-user attendance revision ------------------------------------------
-- One counter per user that only ever goes up, and goes up on EVERY change to
-- that user's work_sessions rows (clock-in, break, clock-out), whoever writes
-- them. A per-session counter cannot order "shift A", "no shift" and "shift B"
-- against each other; this one can, because it spans sessions. Clients apply a
-- response only if its revision is newer than the one they hold.
CREATE TABLE IF NOT EXISTS public.attendance_versions (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  revision bigint NOT NULL
);
ALTER TABLE public.attendance_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attendance_versions FROM PUBLIC, anon, authenticated;

-- SECURITY DEFINER so the bump also works for writers without access to the
-- table (including the older app until it is replaced). Concurrent bumps for
-- one user queue on the row lock, and a rolled-back change bumps nothing.
CREATE OR REPLACE FUNCTION public.attendance_bump_version()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.attendance_versions (user_id, revision)
  VALUES (NEW.user_id, 1)
  ON CONFLICT (user_id) DO UPDATE
    SET revision = public.attendance_versions.revision + 1;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS work_sessions_bump_version ON public.work_sessions;
CREATE TRIGGER work_sessions_bump_version
  AFTER INSERT OR UPDATE ON public.work_sessions
  FOR EACH ROW EXECUTE FUNCTION public.attendance_bump_version();

-- 5. Internal helpers (not callable by clients) ------------------------------

-- Warning threshold for long or forgotten shifts. Never closes anything.
-- One place to change (later: read from organization settings).
CREATE OR REPLACE FUNCTION public.attendance_stale_hours()
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT 16 $$;

-- The single implementation of break time. A break still open at p_until
-- counts up to p_until. A start followed by another start restarts the break,
-- and an end without a start is ignored (matches the old per-route logic).
CREATE OR REPLACE FUNCTION public.attendance_break_seconds(
  p_session uuid, p_until timestamptz
) RETURNS integer LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH ev AS (
    SELECT event_type, recorded_at,
           lead(event_type) OVER w AS next_type,
           lead(recorded_at) OVER w AS next_at
    FROM public.activity_events
    WHERE session_id = p_session
      AND event_type IN ('break_start', 'break_end')
    WINDOW w AS (ORDER BY recorded_at, id)
  )
  SELECT COALESCE(SUM(GREATEST(0, floor(extract(epoch FROM (
    LEAST(
      CASE next_type
        WHEN 'break_end' THEN next_at
        WHEN 'break_start' THEN recorded_at
        ELSE p_until
      END,
      p_until
    ) - recorded_at
  ))))), 0)::integer
  FROM ev WHERE event_type = 'break_start'
$$;

CREATE OR REPLACE FUNCTION public.attendance_revision(p_user uuid)
RETURNS bigint LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE((SELECT revision FROM public.attendance_versions WHERE user_id = p_user), 0)
$$;

-- Canonical attendance state for one user.
CREATE OR REPLACE FUNCTION public.attendance_state(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  s record;
BEGIN
  SELECT * INTO s FROM public.work_sessions
  WHERE user_id = p_user AND status IN ('active', 'paused');
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'state', 'clocked_out', 'session', NULL,
      'revision', public.attendance_revision(p_user), 'asOf', clock_timestamp());
  END IF;
  RETURN jsonb_build_object(
    'state', CASE WHEN s.status = 'paused' THEN 'on_break' ELSE 'clocked_in' END,
    'session', jsonb_build_object(
      'sessionId', s.id,
      'organizationId', s.organization_id,
      'status', s.status,
      'startedAt', s.started_at,
      'breakSeconds', public.attendance_break_seconds(s.id, clock_timestamp()),
      'stale', clock_timestamp() - s.started_at
               > make_interval(hours => public.attendance_stale_hours())
    ),
    'revision', public.attendance_revision(p_user),
    'asOf', clock_timestamp()
  );
END $$;

CREATE OR REPLACE FUNCTION public.attendance_log(
  p_org uuid, p_user uuid, p_actor uuid, p_operation text, p_session uuid,
  p_entry uuid, p_source text, p_outcome text, p_detail jsonb,
  p_key uuid DEFAULT NULL
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.attendance_audit
    (organization_id, user_id, actor_id, operation, session_id, time_entry_id,
     source, outcome, detail, idempotency_key)
  VALUES (p_org, p_user, p_actor, p_operation, p_session, p_entry,
          p_source, p_outcome, COALESCE(p_detail, '{}'::jsonb), p_key)
$$;

-- 6. Public commands --------------------------------------------------------

-- Is the signed-in user an approved, trackable member of this organization?
-- Mirrors decideTracking() in src/lib/tracking-access.ts.
CREATE OR REPLACE FUNCTION public.attendance_can_track(p_user uuid, p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members om
    JOIN public.profiles pr ON pr.id = om.user_id
    WHERE om.organization_id = p_org
      AND om.user_id = p_user
      AND om.approval_status::text = 'approved'
      AND om.role::text IN ('member', 'manager')
      AND pr.role::text <> 'super_admin'
      AND pr.approval_status::text <> 'rejected'
      AND (om.role::text <> 'manager' OR pr.approval_status::text = 'approved')
      AND NOT (COALESCE(pr.is_pending_signup, false)
               AND pr.approval_status::text <> 'approved')
  )
$$;

-- SECURITY DEFINER: clients have no write access to the attendance tables, so
-- these functions are the only writers. They take no user argument (the user is
-- auth.uid()), re-check approval and organization membership, use a pinned
-- search_path, and are executable by signed-in users only.
CREATE OR REPLACE FUNCTION public.attendance_command(
  p_operation text,
  p_organization_id uuid,
  p_session_id uuid DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL,
  p_source text DEFAULT 'api',
  p_project_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz;
  v_fp text;
  v_cmd record;
  v_open record;
  v_has_open boolean;
  v_done record;
  v_entry record;
  v_result jsonb;
  v_completed jsonb := NULL;
  v_outcome text := 'applied';
  v_break integer;
  v_duration integer;
  v_flag text;
  v_reject text := NULL;
  v_session uuid;
  v_entry_id uuid := NULL;
  v_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_operation NOT IN ('clock_in', 'clock_out', 'break_start', 'break_end')
     OR p_source NOT IN ('dashboard', 'extension', 'api') THEN
    RAISE EXCEPTION 'invalid argument' USING ERRCODE = '22023';
  END IF;
  IF length(COALESCE(v_notes, '')) > 1000 THEN
    RAISE EXCEPTION 'invalid argument' USING ERRCODE = '22023';
  END IF;
  IF NOT public.attendance_can_track(v_uid, p_organization_id) THEN
    -- Recorded durably (the function returns normally, so this commits). The
    -- organization is unverified, so it goes in detail, not in organization_id:
    -- managers of a guessed workspace must not see other people's attempts.
    -- One row per minute per operation keeps this from being a write amplifier.
    IF NOT EXISTS (
      SELECT 1 FROM public.attendance_audit
      WHERE user_id = v_uid AND operation = p_operation AND outcome = 'rejected'
        AND detail ->> 'code' = 'forbidden'
        AND created_at > clock_timestamp() - interval '1 minute'
    ) THEN
      PERFORM public.attendance_log(NULL, v_uid, v_uid, p_operation, p_session_id,
        NULL, p_source, 'rejected',
        jsonb_build_object('code', 'forbidden',
                           'claimed_organization_id', p_organization_id),
        p_idempotency_key);
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;

  -- Serialize every command of this user. FOR UPDATE cannot lock a session
  -- row that does not exist yet (clock-in), so lock the user instead.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));
  -- Taken after the lock so timestamps follow lock order (never ended < started).
  v_now := clock_timestamp();
  v_fp := encode(sha256(convert_to(
    p_operation || ':' || COALESCE(p_session_id::text, '') || ':'
    || COALESCE(p_project_id::text, '') || ':' || COALESCE(v_notes, ''),
    'UTF8')), 'hex');

  -- Idempotency: replay or reject a reused key.
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_cmd FROM public.attendance_commands
    WHERE user_id = v_uid AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF v_cmd.created_at < v_now - interval '7 days' THEN
        -- Expired: treat as unseen. State checks below still prevent duplicates.
        DELETE FROM public.attendance_commands
        WHERE user_id = v_uid AND idempotency_key = p_idempotency_key;
      ELSIF v_cmd.operation <> p_operation OR v_cmd.fingerprint <> v_fp THEN
        PERFORM public.attendance_log(p_organization_id, v_uid, v_uid, p_operation,
          p_session_id, NULL, p_source, 'rejected',
          jsonb_build_object('code', 'idempotency_conflict'), p_idempotency_key);
        RETURN jsonb_build_object('ok', false, 'code', 'idempotency_conflict',
          'attendance', public.attendance_state(v_uid));
      ELSE
        PERFORM public.attendance_log(p_organization_id, v_uid, v_uid, p_operation,
          p_session_id, NULL, p_source, 'replayed', '{}'::jsonb, p_idempotency_key);
        RETURN v_cmd.result || jsonb_build_object('replayed', true);
      END IF;
    END IF;

    -- The key was used before but its short-lived record is gone: this is a
    -- late retry, not a new request. Repeating it could start a new shift,
    -- redo a break, or close a newer shift, so it is refused. The caller may
    -- repeat the action on purpose with a fresh key. Finished-shift
    -- clock-outs addressed by session id are safe to answer from durable state.
    IF NOT (p_operation = 'clock_out' AND p_session_id IS NOT NULL)
       AND EXISTS (
         SELECT 1 FROM public.attendance_audit
         WHERE user_id = v_uid AND idempotency_key = p_idempotency_key
           AND outcome IN ('applied', 'noop')) THEN
      PERFORM public.attendance_log(p_organization_id, v_uid, v_uid, p_operation,
        p_session_id, NULL, p_source, 'rejected',
        jsonb_build_object('code', 'idempotency_expired'), p_idempotency_key);
      RETURN jsonb_build_object('ok', false, 'code', 'idempotency_expired',
        'attendance', public.attendance_state(v_uid));
    END IF;
  END IF;

  -- Bounded housekeeping: at most 100 of this user's expired records, inside
  -- this user's lock, so it cannot interfere with anyone's active command.
  IF p_operation = 'clock_in' THEN
    DELETE FROM public.attendance_commands
    WHERE ctid IN (
      SELECT ctid FROM public.attendance_commands
      WHERE user_id = v_uid AND created_at < v_now - interval '7 days'
      LIMIT 100);
  END IF;

  SELECT * INTO v_open FROM public.work_sessions
  WHERE user_id = v_uid AND status IN ('active', 'paused');
  v_has_open := FOUND;

  IF p_operation = 'clock_in' THEN
    IF v_has_open THEN
      v_outcome := 'noop'; -- already clocked in: return the existing session
    ELSIF p_project_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.projects
      WHERE id = p_project_id AND organization_id = p_organization_id) THEN
      v_reject := 'invalid_project';
    ELSE
      BEGIN
        INSERT INTO public.work_sessions
          (organization_id, user_id, project_id, status, started_at, updated_at, notes)
        VALUES (p_organization_id, v_uid, p_project_id, 'active', v_now, v_now, v_notes)
        RETURNING * INTO v_open;
      EXCEPTION WHEN unique_violation THEN
        -- A writer that does not take our lock got in first. Their session wins.
        SELECT * INTO v_open FROM public.work_sessions
        WHERE user_id = v_uid AND status IN ('active', 'paused');
        v_outcome := 'noop';
      END;
    END IF;
    IF v_reject IS NULL AND v_open.organization_id <> p_organization_id THEN
      v_reject := 'open_session_other_workspace';
    END IF;

  ELSIF p_operation IN ('break_start', 'break_end') THEN
    IF NOT v_has_open THEN
      v_reject := 'no_open_session';
    ELSIF v_open.organization_id <> p_organization_id THEN
      v_reject := 'open_session_other_workspace';
    ELSIF p_session_id IS NOT NULL AND p_session_id <> v_open.id THEN
      v_reject := 'session_mismatch';
    ELSIF (p_operation = 'break_start' AND v_open.status = 'paused')
       OR (p_operation = 'break_end' AND v_open.status = 'active') THEN
      v_outcome := 'noop'; -- already in that state: no second event
    ELSE
      UPDATE public.work_sessions
      SET status = CASE WHEN p_operation = 'break_start'
                        THEN 'paused'::public.session_status
                        ELSE 'active'::public.session_status END,
          updated_at = v_now
      WHERE id = v_open.id RETURNING * INTO v_open;
      INSERT INTO public.activity_events
        (organization_id, session_id, user_id, event_type, payload, recorded_at)
      VALUES (v_open.organization_id, v_open.id, v_uid, p_operation,
              jsonb_build_object('source', p_source), v_now);
    END IF;

  ELSE -- clock_out
    IF p_session_id IS NOT NULL AND (NOT v_has_open OR p_session_id <> v_open.id) THEN
      -- A retry for a shift that is already finished: report it, never touch
      -- the shift that is open now.
      SELECT * INTO v_done FROM public.work_sessions
      WHERE id = p_session_id AND user_id = v_uid
        AND organization_id = p_organization_id AND status = 'completed';
      IF FOUND THEN
        v_outcome := 'noop';
        v_session := v_done.id;
        SELECT * INTO v_entry FROM public.time_entries WHERE session_id = v_done.id;
        v_entry_id := v_entry.id;
        v_completed := jsonb_build_object(
          'sessionId', v_done.id, 'timeEntryId', v_entry.id,
          'durationSeconds', v_entry.duration_seconds,
          'breakSeconds', public.attendance_break_seconds(v_done.id, v_done.ended_at),
          'endedAt', v_done.ended_at, 'flagReason', v_entry.flag_reason);
      ELSIF v_has_open THEN
        v_reject := 'session_mismatch';
      ELSE
        v_reject := 'no_open_session';
      END IF;
    ELSIF NOT v_has_open THEN
      v_reject := 'no_open_session';
    ELSIF v_open.organization_id <> p_organization_id THEN
      v_reject := 'open_session_other_workspace';
    ELSE
      IF v_open.status = 'paused' THEN
        -- Close the open break at clock-out so it is not paid as work time.
        INSERT INTO public.activity_events
          (organization_id, session_id, user_id, event_type, payload, recorded_at)
        VALUES (v_open.organization_id, v_open.id, v_uid, 'break_end',
                jsonb_build_object('source', p_source, 'reason', 'clock_out'), v_now);
      END IF;
      v_break := public.attendance_break_seconds(v_open.id, v_now);
      v_duration := GREATEST(0,
        floor(extract(epoch FROM (v_now - v_open.started_at)))::integer - v_break);
      v_flag := CASE WHEN v_now - v_open.started_at
                          > make_interval(hours => public.attendance_stale_hours())
                     THEN 'long_shift' END;
      INSERT INTO public.time_entries
        (organization_id, session_id, user_id, project_id, entry_type,
         approval_status, started_at, ended_at, duration_seconds, description,
         flag_reason)
      VALUES (v_open.organization_id, v_open.id, v_uid, v_open.project_id,
              'automatic', 'pending', v_open.started_at, v_now, v_duration,
              v_open.notes, v_flag)
      ON CONFLICT (session_id) WHERE session_id IS NOT NULL DO NOTHING
      RETURNING id INTO v_entry_id;
      IF v_entry_id IS NULL THEN
        SELECT id INTO v_entry_id FROM public.time_entries
        WHERE session_id = v_open.id;
      END IF;
      UPDATE public.work_sessions
      SET status = 'completed', ended_at = v_now, updated_at = v_now
      WHERE id = v_open.id RETURNING * INTO v_open;
      v_session := v_open.id;
      v_completed := jsonb_build_object(
        'sessionId', v_open.id, 'timeEntryId', v_entry_id,
        'durationSeconds', v_duration, 'breakSeconds', v_break,
        'endedAt', v_now, 'flagReason', v_flag);
    END IF;
  END IF;

  IF v_reject IS NOT NULL THEN
    PERFORM public.attendance_log(p_organization_id, v_uid, v_uid, p_operation,
      p_session_id, NULL, p_source, 'rejected', jsonb_build_object('code', v_reject),
      p_idempotency_key);
    RETURN jsonb_build_object('ok', false, 'code', v_reject,
      'attendance', public.attendance_state(v_uid));
  END IF;

  v_result := jsonb_build_object(
    'ok', true, 'operation', p_operation, 'outcome', v_outcome,
    'replayed', false, 'attendance', public.attendance_state(v_uid));
  IF v_completed IS NOT NULL THEN
    v_result := v_result || jsonb_build_object('completed', v_completed);
  END IF;

  PERFORM public.attendance_log(p_organization_id, v_uid, v_uid, p_operation,
    COALESCE(v_session, v_open.id), v_entry_id, p_source, v_outcome,
    CASE WHEN v_completed IS NULL THEN '{}'::jsonb ELSE v_completed END,
    p_idempotency_key);

  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.attendance_commands
      (user_id, idempotency_key, operation, fingerprint, result)
    VALUES (v_uid, p_idempotency_key, p_operation, v_fp, v_result)
    ON CONFLICT (user_id, idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END $$;

-- Read-only canonical state for the signed-in user.
CREATE OR REPLACE FUNCTION public.attendance_current(p_organization_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.attendance_can_track(v_uid, p_organization_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;
  RETURN jsonb_build_object('ok', true, 'attendance', public.attendance_state(v_uid));
END $$;


-- 7. Manager review and explicit corrections --------------------------------
-- Managers decide on entries and may add notes. They never edit calculated
-- durations or timestamps in place: a correction is an explicit adjustment
-- with a required reason, and the old and new values go to the audit trail.
CREATE OR REPLACE FUNCTION public.attendance_is_manager_of(p_user uuid, p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members om
    JOIN public.profiles pr ON pr.id = om.user_id
    WHERE om.organization_id = p_org AND om.user_id = p_user
      AND om.role::text = 'manager'
      AND om.approval_status::text = 'approved'
      AND pr.role::text = 'manager'
      AND pr.approval_status::text = 'approved'
      AND NOT COALESCE(pr.is_pending_signup, false)
  )
$$;

CREATE OR REPLACE FUNCTION public.attendance_review_entry(
  p_entry uuid, p_decision text, p_note text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  e record;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected') OR length(COALESCE(v_note, '')) > 1000 THEN
    RAISE EXCEPTION 'invalid argument' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO e FROM public.time_entries WHERE id = p_entry;
  IF NOT FOUND OR NOT public.attendance_is_manager_of(v_uid, e.organization_id) THEN
    -- Same answer for "missing" and "not yours": no probing of other workspaces.
    PERFORM public.attendance_log(NULL, v_uid, v_uid, 'review_entry', NULL, NULL,
      'manager', 'rejected',
      jsonb_build_object('code', 'forbidden', 'claimed_entry_id', p_entry));
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_entry::text, 1));
  SELECT * INTO e FROM public.time_entries WHERE id = p_entry;
  IF e.user_id = v_uid THEN
    PERFORM public.attendance_log(e.organization_id, e.user_id, v_uid, 'review_entry',
      e.session_id, e.id, 'manager', 'rejected', jsonb_build_object('code', 'own_entry'));
    RETURN jsonb_build_object('ok', false, 'code', 'own_entry');
  END IF;
  IF e.approval_status::text = p_decision THEN
    RETURN jsonb_build_object('ok', true, 'outcome', 'noop', 'entryId', e.id,
                              'approvalStatus', e.approval_status);
  END IF;
  IF e.approval_status::text <> 'pending' THEN
    PERFORM public.attendance_log(e.organization_id, e.user_id, v_uid, 'review_entry',
      e.session_id, e.id, 'manager', 'rejected',
      jsonb_build_object('code', 'already_reviewed', 'current', e.approval_status));
    RETURN jsonb_build_object('ok', false, 'code', 'already_reviewed');
  END IF;
  UPDATE public.time_entries
  SET approval_status = p_decision::public.approval_status,
      review_note = v_note, reviewed_by = v_uid,
      reviewed_at = clock_timestamp(), updated_at = clock_timestamp()
  WHERE id = e.id;
  PERFORM public.attendance_log(e.organization_id, e.user_id, v_uid, 'review_entry',
    e.session_id, e.id, 'manager', 'applied',
    jsonb_build_object('old', e.approval_status, 'new', p_decision, 'note', v_note));
  RETURN jsonb_build_object('ok', true, 'outcome', 'applied', 'entryId', e.id,
                            'approvalStatus', p_decision);
END $$;

CREATE OR REPLACE FUNCTION public.attendance_adjust_entry(
  p_entry uuid, p_new_duration_seconds integer, p_reason text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  e record;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_new_duration_seconds IS NULL OR p_new_duration_seconds < 0
     OR p_new_duration_seconds > 172800 OR length(COALESCE(v_reason, '')) > 1000 THEN
    RAISE EXCEPTION 'invalid argument' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO e FROM public.time_entries WHERE id = p_entry;
  IF NOT FOUND OR NOT public.attendance_is_manager_of(v_uid, e.organization_id) THEN
    PERFORM public.attendance_log(NULL, v_uid, v_uid, 'adjust_entry', NULL, NULL,
      'manager', 'rejected',
      jsonb_build_object('code', 'forbidden', 'claimed_entry_id', p_entry));
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_entry::text, 1));
  SELECT * INTO e FROM public.time_entries WHERE id = p_entry;
  IF e.user_id = v_uid THEN
    PERFORM public.attendance_log(e.organization_id, e.user_id, v_uid, 'adjust_entry',
      e.session_id, e.id, 'manager', 'rejected', jsonb_build_object('code', 'own_entry'));
    RETURN jsonb_build_object('ok', false, 'code', 'own_entry');
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 5 THEN
    PERFORM public.attendance_log(e.organization_id, e.user_id, v_uid, 'adjust_entry',
      e.session_id, e.id, 'manager', 'rejected', jsonb_build_object('code', 'reason_required'));
    RETURN jsonb_build_object('ok', false, 'code', 'reason_required');
  END IF;
  -- started_at, ended_at and the session are never touched; only the counted
  -- duration changes, and the original value is kept in the audit trail.
  UPDATE public.time_entries
  SET duration_seconds = p_new_duration_seconds, flag_reason = 'adjusted',
      updated_at = clock_timestamp()
  WHERE id = e.id;
  PERFORM public.attendance_log(e.organization_id, e.user_id, v_uid, 'adjust_entry',
    e.session_id, e.id, 'manager', 'applied',
    jsonb_build_object('old_duration_seconds', e.duration_seconds,
                       'new_duration_seconds', p_new_duration_seconds,
                       'old_flag_reason', e.flag_reason, 'reason', v_reason));
  RETURN jsonb_build_object('ok', true, 'outcome', 'applied', 'entryId', e.id,
                            'durationSeconds', p_new_duration_seconds);
END $$;

-- Deploy readiness (used by /api/health). Says only yes or no: every attendance
-- function exists, the signed-in role can run the public ones, and anonymous
-- callers cannot. It returns no names, errors or other details.
CREATE OR REPLACE FUNCTION public.attendance_ready()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT bool_and(f.oid IS NOT NULL
                  AND has_function_privilege('authenticated', f.oid, 'EXECUTE')
                  AND NOT has_function_privilege('anon', f.oid, 'EXECUTE'))
         AND bool_and(g.oid IS NOT NULL)
  FROM (VALUES
    (to_regprocedure('public.attendance_command(text,uuid,uuid,uuid,text,uuid,text)')),
    (to_regprocedure('public.attendance_current(uuid)')),
    (to_regprocedure('public.attendance_review_entry(uuid,text,text)')),
    (to_regprocedure('public.attendance_adjust_entry(uuid,integer,text)'))
  ) AS f(oid),
  (VALUES
    (to_regprocedure('public.attendance_state(uuid)')),
    (to_regprocedure('public.attendance_break_seconds(uuid,timestamptz)')),
    (to_regprocedure('public.attendance_bump_version()'))
  ) AS g(oid)
$$;

-- 8. Execute permissions ----------------------------------------------------
REVOKE ALL ON FUNCTION
  public.attendance_stale_hours(),
  public.attendance_break_seconds(uuid, timestamptz),
  public.attendance_state(uuid),
  public.attendance_revision(uuid),
  public.attendance_bump_version(),
  public.attendance_log(uuid, uuid, uuid, text, uuid, uuid, text, text, jsonb, uuid),
  public.attendance_can_track(uuid, uuid),
  public.attendance_command(text, uuid, uuid, uuid, text, uuid, text),
  public.attendance_current(uuid),
  public.attendance_review_entry(uuid, text, text),
  public.attendance_adjust_entry(uuid, integer, text),
  public.attendance_is_manager_of(uuid, uuid),
  public.attendance_audit_immutable(),
  public.attendance_ready()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.attendance_command(text, uuid, uuid, uuid, text, uuid, text),
  public.attendance_current(uuid),
  public.attendance_review_entry(uuid, text, text),
  public.attendance_adjust_entry(uuid, integer, text)
TO authenticated;

GRANT EXECUTE ON FUNCTION public.attendance_ready() TO anon, authenticated;

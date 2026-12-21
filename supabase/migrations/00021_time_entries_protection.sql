-- 00021_time_entries_protection.sql
-- Contract step. Apply ONLY after the app that uses the attendance functions
-- (migration 00020) is deployed: the previous app inserted automatic time
-- entries and changed approval status straight from the browser session, and
-- those writes are refused from here on.
--
-- Signed-in users (the API roles) can no longer write attendance data on
-- time_entries directly. Calculated durations, original timestamps, the
-- session link and review decisions only change through the audited
-- attendance functions, which run as the table owner and are not affected.
-- Existing rows are never modified by this migration.

CREATE OR REPLACE FUNCTION public.time_entries_protect()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW; -- attendance functions (owner), migrations, service jobs
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- The only client-created entries are manual ones awaiting review.
    IF NEW.entry_type::text <> 'manual' OR NEW.session_id IS NOT NULL
       OR NEW.approval_status::text <> 'pending'
       OR NEW.reviewed_by IS NOT NULL OR NEW.reviewed_at IS NOT NULL
       OR NEW.review_note IS NOT NULL OR NEW.flag_reason IS NOT NULL THEN
      RAISE EXCEPTION 'time entries are created by clocking out, or as pending manual entries'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.session_id IS DISTINCT FROM OLD.session_id
     OR NEW.entry_type IS DISTINCT FROM OLD.entry_type
     OR NEW.started_at IS DISTINCT FROM OLD.started_at
     OR NEW.ended_at IS DISTINCT FROM OLD.ended_at
     OR NEW.duration_seconds IS DISTINCT FROM OLD.duration_seconds
     OR NEW.approval_status IS DISTINCT FROM OLD.approval_status
     OR NEW.flag_reason IS DISTINCT FROM OLD.flag_reason
     OR NEW.review_note IS DISTINCT FROM OLD.review_note
     OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
     OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'attendance data on a time entry can only be changed through the attendance functions'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS time_entries_protect ON public.time_entries;
CREATE TRIGGER time_entries_protect
  BEFORE INSERT OR UPDATE ON public.time_entries
  FOR EACH ROW EXECUTE FUNCTION public.time_entries_protect();

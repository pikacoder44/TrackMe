-- Remove the legacy pre-approved manager slot mechanism.
-- Existing users self-register and are governed by profiles.approval_status.

DROP FUNCTION IF EXISTS public.claim_preapproved_manager(UUID);
DROP FUNCTION IF EXISTS public.provision_manager_slot(TEXT, TEXT, TEXT);

ALTER TABLE public.profiles
  DROP COLUMN IF EXISTS is_pending_signup;

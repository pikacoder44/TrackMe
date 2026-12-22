-- Undo 00025. Restores the earlier insert rules (00001, 00017, 00022) as they were.
DROP POLICY IF EXISTS "Clients write only valid activity ticks" ON public.activity_events;
DROP FUNCTION IF EXISTS public.owns_work_session(uuid, uuid);

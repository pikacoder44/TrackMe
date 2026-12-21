-- Rollback for 00021_time_entries_protection.sql. NOT part of the migration run.
--
-- 00021 only added a trigger and its function. It changed no rows and no
-- grants, so undoing it is complete and loses nothing. After this, signed-in
-- users can again write time_entries directly (what the OLD app did), and the
-- attendance functions from 00020 keep working unchanged.
-- Manual entries and approvals made through the new app stay as they are.
-- Not part of any other rollback: 00020's columns, tables and functions are
-- additive and are deliberately left in place.

DROP TRIGGER IF EXISTS time_entries_protect ON public.time_entries;
DROP FUNCTION IF EXISTS public.time_entries_protect();

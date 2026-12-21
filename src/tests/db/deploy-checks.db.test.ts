import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rateKey } from "@/lib/rate-limit";
import { hasPostgres, startServer, type TestServer } from "./harness";

// The verification queries in docs/DEPLOYMENT.md, run for real after each
// migration, so the expected results written there are known to be true.
const required = process.env.TRACKME_REQUIRE_DB === "1";
const suite = hasPostgres || required ? describe : describe.skip;
const MIG = path.join(__dirname, "../../../supabase/migrations");
const f = (n: string) => path.join(MIG, n);

let server: TestServer;
beforeAll(async () => {
  if (hasPostgres) server = await startServer();
}, 120_000);
afterAll(() => server?.stop());

const one = async (db: string, sql: string) => (await server.pool(db).query(sql)).rows;

suite("deployment verification queries", () => {
  it("give the documented answers after each migration", async () => {
    const db = "verify";
    await server.createDatabase(db, "00019_realtime_activity_publication.sql");
    await server.applyFile(db, path.join(__dirname, "legacy-manager-slots.sql"));

    // Before: the read-only pre-checks.
    expect(await one(db, `select session_id from public.time_entries where session_id is not null group by 1 having count(*)>1`)).toEqual([]);
    expect((await one(db, `select count(*)::int n from pg_type where typname in ('approval_status','user_role','session_status','time_entry_type')`))[0].n).toBe(4);
    expect((await one(db, `select count(*)::int n from information_schema.columns where table_schema='public' and (
      (table_name='organizations' and column_name in ('id','name','slug','color','team_code','require_approval','created_at','updated_at')) or
      (table_name='organization_members' and column_name in ('id','organization_id','user_id','role','approval_status','updated_at')) or
      (table_name='profiles' and column_name in ('role','approval_status','is_pending_signup','email','username','updated_at')) or
      (table_name='work_sessions' and column_name in ('notes','project_id','updated_at','ended_at')) or
      (table_name='time_entries' and column_name in ('session_id','entry_type','approval_status','duration_seconds','description','updated_at')))`))[0].n).toBe(30);
    const sigs = await one(db, `select p.oid::regprocedure::text fn, pg_get_function_result(p.oid) returns from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('join_org_by_team_code','verify_team_code','get_email_by_username','manager_set_member_approval','is_super_admin','is_org_member','get_user_role','handle_new_user','sync_member_profile_approval') order by 1`);
    expect(sigs.map((r) => r.fn)).toEqual([
      "get_email_by_username(text)", "get_user_role(uuid)", "handle_new_user()", "is_org_member(uuid)", "is_super_admin()",
      "join_org_by_team_code(uuid,text)", "manager_set_member_approval(uuid,approval_status)", "sync_member_profile_approval()", "verify_team_code(text)",
    ]);
    expect(sigs.find((r) => r.fn.startsWith("join_org"))!.returns).toBe("jsonb");
    expect(sigs.find((r) => r.fn.startsWith("get_email"))!.returns).toBe("text");
    expect(sigs.find((r) => r.fn.startsWith("verify"))!.returns).toBe("TABLE(organization_id uuid, organization_name text)");

    expect((await one(db, `select tgrelid::regclass::text as tbl, tgname from pg_trigger
      where not tgisinternal and tgrelid in ('auth.users'::regclass, 'public.profiles'::regclass,
      'public.organization_members'::regclass, 'public.organizations'::regclass,
      'public.time_entries'::regclass, 'public.work_sessions'::regclass) order by 1,2`)).map((r) => r.tgname)).toEqual(expect.arrayContaining(["on_auth_user_created", "sync_member_profile_approval"]));
    expect((await one(db, `select indexdef from pg_indexes where schemaname='public' and tablename='work_sessions' and indexdef ilike '%unique%' and indexdef ilike '% where %'`)).length).toBe(1);
    expect(await one(db, `select policyname from pg_policies where schemaname='public' and tablename='work_sessions' and cmd='ALL'`)).toEqual([]);
    expect(await one(db, `select c.relname, pg_get_userbyid(a.grantee) as grantee, pg_get_userbyid(a.grantor) as grantor
      from pg_class c join pg_namespace n on n.oid=c.relnamespace and n.nspname='public',
           lateral aclexplode(c.relacl) a
      where c.relkind in ('r','p') and pg_get_userbyid(a.grantee) in ('anon','authenticated')
        and a.grantor <> c.relowner`)).toEqual([]);
    expect(await one(db, `select policyname from pg_policies where tablename='organization_members' and qual like '%organization_members caller%'`)).toEqual([]);
    expect(Object.keys((await one(db, `select count(*) filter (where email_confirmed_at is null) as unconfirmed, count(*) as total from auth.users`))[0])).toEqual(["unconfirmed", "total"]);

    await server.applyFile(db, f("00020_attendance_commands.sql"));
    expect((await one(db, `select public.attendance_ready() r`))[0].r).toBe(true);
    expect((await one(db, `select has_function_privilege('anon','public.attendance_command(text,uuid,uuid,uuid,text,uuid,text)','execute') a, has_function_privilege('authenticated','public.attendance_command(text,uuid,uuid,uuid,text,uuid,text)','execute') u`))[0]).toEqual({ a: false, u: true });

    await server.applyFile(db, f("00021_time_entries_protection.sql"));
    expect((await one(db, `select count(*)::int n from pg_trigger where tgrelid='public.time_entries'::regclass and tgname='time_entries_protect' and not tgisinternal`))[0].n).toBe(1);

    await server.applyFile(db, f("00022_attendance_write_lockdown.sql"));
    expect((await one(db, `select has_table_privilege('authenticated','public.work_sessions','INSERT') i, has_table_privilege('authenticated','public.work_sessions','SELECT') s`))[0]).toEqual({ i: false, s: true });
    expect((await one(db, `select count(*)::int n from pg_policies where tablename='work_sessions' and cmd in ('INSERT','UPDATE','DELETE')`))[0].n).toBe(0);
    expect((await one(db, `select count(*)::int n from public.attendance_lockdown_snapshot`))[0].n).toBeGreaterThan(0);

    await server.applyFile(db, f("00023_security_cleanup.sql"));
    expect((await one(db, `select to_regprocedure('public.claim_preapproved_manager(uuid,uuid,text,text,text)') a, to_regprocedure('public.provision_manager_slot(text,text,text)') b`))[0]).toEqual({ a: null, b: null });
    expect((await one(db, `select has_table_privilege('anon','public.profiles','INSERT') p, has_table_privilege('authenticated','public.time_entries','TRUNCATE') t`))[0]).toEqual({ p: false, t: false });
    expect((await one(db, `select count(*)::int n from pg_trigger where tgname in ('profiles_protect','organization_members_protect') and not tgisinternal`))[0].n).toBe(2);

    await server.applyFile(db, f("00024_registration_invitations_rate_limits.sql"));
    for (const fn of ["get_email_by_username(text)", "verify_team_code(text)", "join_org_by_team_code(uuid,text)", "rate_limit_hit(text,integer,integer)"]) {
      expect((await one(db, `select has_function_privilege('anon','public.${fn}','execute') a, has_function_privilege('authenticated','public.${fn}','execute') u, has_function_privilege('service_role','public.${fn}','execute') s`))[0], fn).toEqual({ a: false, u: false, s: true });
    }
    expect((await one(db, `select count(*)::int n from pg_policies where tablename='organizations' and permissive='RESTRICTIVE'`))[0].n).toBe(2);
    expect((await one(db, `select to_regclass('public.team_invitations') t, to_regclass('public.rate_limits') r`))[0]).toEqual({ t: "team_invitations", r: "rate_limits" });
    expect((await one(db, `select has_table_privilege('authenticated','public.team_invitations','SELECT') a, has_table_privilege('authenticated','public.rate_limits','SELECT') b`))[0]).toEqual({ a: false, b: false });
  });

  it("the address-check query in the guide matches the key the app writes", async () => {
    await server.createDatabase("keyfmt", "00019_realtime_activity_publication.sql");
    const sqlKey = (await one("keyfmt", `select 'pair:ip:' || left(encode(sha256(convert_to('203.0.113.77','UTF8')),'hex'),32) k`))[0].k;
    expect(sqlKey).toBe(rateKey("pair:ip", "203.0.113.77"));
  });
});

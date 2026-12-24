#!/usr/bin/env bash
# Runs the 00036/00037 rollout of docs/DEPLOYMENT.md on a throwaway Supabase
# PostgreSQL container: the SQL is read from that file, not copied. Touches no
# other database. Needs docker. Takes about a minute.
# Usage: bash scripts/test-release-00036.sh [supabase/postgres image tag]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMAGE="supabase/postgres:${1:-17.4.1.054}"
NAME="trackme-00036-test-$$"
TMP="$(mktemp -d)"
LOG="$TMP/log"
PASS=0
FAIL=0
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT

docker run -d --name "$NAME" -e POSTGRES_PASSWORD=local -v "$ROOT/supabase:/repo/supabase:ro" "$IMAGE" >/dev/null
for _ in $(seq 60); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$NAME")" = healthy ] && break
  sleep 1
done

PSQL=(docker exec -i "$NAME" psql -U postgres -d postgres -X -v ON_ERROR_STOP=1)
ADMIN=(docker exec -i -e PGPASSWORD=local "$NAME" psql -h 127.0.0.1 -U supabase_admin -d postgres -X -v ON_ERROR_STOP=1)
q() { "${PSQL[@]}" -qAt -c "$1"; }
as() { "${PSQL[@]}" -qAt 2>&1 <<SQL
begin;
set local role authenticated;
set local "request.jwt.claim.sub" = '$1';
$2;
commit;
SQL
}
ok() { PASS=$((PASS + 1)); echo "PASS  $1"; }
bad() { FAIL=$((FAIL + 1)); echo "FAIL  $1"; [ -z "${2:-}" ] || echo "      $2"; }
is() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected '$3', got '$2'"; fi; }
has() { if grep -qF -- "$3" <<<"$2"; then ok "$1"; else bad "$1" "no '$3' in: $(head -c 300 <<<"$2")"; fi; }
# The documented way: one transaction with a lock timeout. $1 is a file under supabase/.
apply() { { echo "begin; set local lock_timeout = '5s';"; cat "$ROOT/supabase/$1"; echo "${2:-}"; echo "commit;"; } | "${PSQL[@]}" -q >"$LOG" 2>&1; }
runs() { if apply "$2"; then ok "$1"; else bad "$1" "$(grep ERROR "$LOG" | head -3)"; fi; }
# The SQL block of the guide that holds the line $1.
doc() { awk -v mark="$1" '/^```sql/{on=1;buf="";next} /^```/{if(on&&index(buf,mark))printf "%s",buf;on=0;next} on{buf=buf $0 "\n"}' "$ROOT/docs/DEPLOYMENT.md"; }
schema() { docker exec "$NAME" pg_dump -U postgres -d postgres --schema-only --schema=public --no-comments | grep -vE '^\\(un)?restrict|^--|^$'; }
same() { if diff <(schema) "$TMP/$2" >"$TMP/diff"; then ok "$1"; else bad "$1" "$(head -20 "$TMP/diff")"; fi; }

# ------------------------------------------------------------ database at 00035
"${ADMIN[@]}" -qc "alter table auth.users add column if not exists email_confirmed_at timestamptz default now()"
for f in "$ROOT"/supabase/migrations/000*.sql; do
  n=$(basename "$f"); [[ "$n" < 00036 ]] || continue
  if [[ "$n" == 00034* ]]; then # one missing: 00036 must refuse
    if apply migrations/00036_access_hardening.sql; then bad "00036 refuses without 00034"; else has "00036 refuses without 00034" "$(cat "$LOG")" "Apply 00020 to 00034 first."; fi
  fi
  "${PSQL[@]}" -q -f "/repo/supabase/migrations/$n" >"$LOG" 2>&1 || { echo "setup failed: $n"; tail -5 "$LOG"; exit 1; }
done
echo "server: $(q 'show server_version')"

ORG=10000000-0000-0000-0000-000000000001; ORG2=10000000-0000-0000-0000-000000000002
SA=20000000-0000-0000-0000-000000000000
MGR=20000000-0000-0000-0000-000000000001; MGR2=20000000-0000-0000-0000-000000000002
GONE=20000000-0000-0000-0000-000000000003
M1=30000000-0000-0000-0000-000000000001; M2=30000000-0000-0000-0000-000000000002
PEND=30000000-0000-0000-0000-000000000003
"${PSQL[@]}" -q >"$LOG" <<SQL
insert into public.organizations (id,name,slug,team_code,require_approval) values
  ('$ORG','Alpha','alpha','ALPHA123',true), ('$ORG2','Beta','beta','BETA1234',true);
create function pg_temp.person(p_id uuid, p_role text, p_org uuid, p_status text) returns void language plpgsql as \$f\$
begin
  insert into auth.users (id,email,raw_user_meta_data)
    values (p_id, p_id || '@test.invalid', jsonb_build_object('role', p_role, 'username', 'u' || right(p_id::text, 8) || left(p_id::text, 1)));
  update public.profiles set role = p_role, approval_status = p_status::public.approval_status, is_pending_signup = false where id = p_id;
  if p_org is not null then
    insert into public.organization_members (organization_id,user_id,role,approval_status)
      values (p_org, p_id, p_role::public.user_role, p_status::public.approval_status) on conflict do nothing;
  end if;
end \$f\$;
select pg_temp.person('$SA','super_admin',null,'approved'),
       pg_temp.person('$MGR','manager','$ORG','approved'), pg_temp.person('$MGR2','manager','$ORG2','approved'),
       pg_temp.person('$GONE','manager','$ORG','approved'), pg_temp.person('$M1','member','$ORG','approved'),
       pg_temp.person('$M2','member','$ORG','approved'), pg_temp.person('$PEND','member','$ORG','pending');
SQL
cmd() { as "$1" "select public.attendance_command('$2','$ORG',$3,null,'dashboard',null,null)->>'ok'"; }
shifts() { q "select coalesce(string_agg(status::text || '/' || coalesce(end_reason,'-'), ',' order by started_at),'none') from public.work_sessions where user_id='$1'"; }
status() { q "select coalesce((select approval_status::text from public.organization_members where user_id='$1'),'gone')"; }
cmd "$M1" clock_in null >/dev/null; cmd "$M2" clock_in null >/dev/null; cmd "$MGR" clock_in null >/dev/null

# Hosted was set up by hand: open policies, and no trigger that copies approval to the profile.
q "create policy \"hand-made members\" on public.organization_members for all to authenticated using (true) with check (true);
   create policy \"hand-made profiles\" on public.profiles for select using (true);
   drop trigger if exists sync_member_profile_approval on public.organization_members" >/dev/null
q "update public.profiles set approval_status='rejected' where id='$GONE'" >/dev/null
q "update public.organization_members set approval_status='approved' where user_id='$GONE'" >/dev/null

# The faults are real before 00036. Each attempt is rolled back.
is "before: a manager can reject an approved member directly" \
  "$(as "$MGR" "update public.organization_members set approval_status='rejected' where user_id='$M1' returning approval_status; rollback; begin")" rejected
is "before: a rejected manager reads the team's shifts" "$(as "$GONE" "select count(*) > 0 from public.work_sessions")" t

TABLES="profiles organizations organization_members work_sessions time_entries activity_events daily_reports attendance_audit"
rows() { for t in $TABLES; do q "select '$t', count(*), md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from public.$t x"; done; }
rows >"$TMP/rows"; schema >"$TMP/before"

# ------------------------------------------------------------ guide, step 2
doc "Managers who lose team access" >"$TMP/pre.sql"
"${PSQL[@]}" -qAt -f - <"$TMP/pre.sql" >"$TMP/pre.out"
has "pre-check 1 lists the rejected manager" "$(cat "$TMP/pre.out")" "$ORG|$GONE|manager|rejected"
is "pre-check 1 lists nobody else" "$(grep -c '^10000000' "$TMP/pre.out")" 1
is "pre-check 2 gives three definitions" "$(grep -c 'CREATE OR REPLACE FUNCTION' "$TMP/pre.out")" 3
is "the extra save gives one definition" "$(doc '-- 00036 save' | "${PSQL[@]}" -qAt | grep -c 'CREATE OR REPLACE FUNCTION')" 1
FIX="$(doc 'is_pending_signup = false' | sed "s/<user_id from check 1>/$GONE/")"
is "approving the manager again clears pre-check 1" "$(echo "begin; $FIX
$(cat "$TMP/pre.sql") rollback;" | "${PSQL[@]}" -qAt | grep -c '^10000000' || true)" 0

# ------------------------------------------------------------ steps 3 to 5
if apply migrations/00036_access_hardening.sql "select 1/0;"; then bad "an error in the file stops it"; else has "an error in the file stops it" "$(cat "$LOG")" "division by zero"; fi
same "... and nothing is applied" before
docker exec -d "$NAME" psql -U postgres -d postgres -c "begin; lock table public.organization_members; select pg_sleep(8); commit;"
sleep 1
if apply migrations/00036_access_hardening.sql; then bad "gives up on a busy table"; else has "gives up on a busy table" "$(cat "$LOG")" "lock timeout"; fi
sleep 3
same "... and nothing is applied then either" before
runs "00036 applies" migrations/00036_access_hardening.sql
schema >"$TMP/after"
verify() { doc '-- 00036 verify' | "${PSQL[@]}" -qAt; }
is "verification: 8 checks" "$(verify | wc -l)" 8
is "verification: all true" "$(verify | grep -cv '|t$' || true)" 0
runs "00036 applies a second time" migrations/00036_access_hardening.sql
same "... and changes nothing" after
rows >"$TMP/rows2"
is "no row was changed" "$(diff "$TMP/rows" "$TMP/rows2" >/dev/null && echo same || echo differs)" same
runs "00037 applies" migrations/00037_query_indexes.sql
is "00037 verification" "$(doc '-- 00037 verify' | "${PSQL[@]}" -qAt)" t
runs "00037 rolls back" rollbacks/00037_query_indexes.down.sql
same "... completely" after
runs "00037 applies again" migrations/00037_query_indexes.sql

# ------------------------------------------------------------ behaviour, with the hand-made policies in place
MID() { q "select id from public.organization_members where user_id='$1'"; }
is "manager cannot reject directly" "$(as "$MGR" "update public.organization_members set approval_status='rejected' where user_id='$M1' returning 1")" ""
is "manager cannot delete directly" "$(as "$MGR" "delete from public.organization_members where user_id='$M1' returning 1")" ""
is "super admin cannot either" "$(as "$SA" "delete from public.organization_members where user_id='$M1' returning 1")" ""
has "manager cannot reject an approved member with the approval function" "$(as "$MGR" "select public.manager_set_member_approval('$(MID "$M1")','rejected')" || true)" "manager_remove_member"
is "the member and the shift are untouched" "$(status "$M1") $(shifts "$M1")" "approved active/-"
has "a rejected manager decides nothing" "$(as "$GONE" "select public.manager_set_member_approval('$(MID "$PEND")','approved')" || true)" "Only an approved manager"
has "another team's manager decides nothing" "$(as "$MGR2" "select public.manager_set_member_approval('$(MID "$PEND")','approved')" || true)" "Only an approved manager"
is "a rejected manager reads no shifts" "$(as "$GONE" "select count(*) from public.work_sessions")" 0
is "someone waiting sees only their own profile" "$(as "$PEND" "select count(*) from public.profiles")" 1
is "a manager still sees the team's profiles" "$(as "$MGR" "select count(*) from public.profiles where id in ('$M1','$M2','$PEND')")" 3
as "$MGR" "select public.manager_set_member_approval('$(MID "$PEND")','approved')" >/dev/null
is "a manager still approves a request" "$(status "$PEND") $(q "select approval_status from public.profiles where id='$PEND'")" "approved approved"
is "a manager still removes a member" "$(as "$MGR" "select public.manager_remove_member('$ORG','$M1','Left the company')->>'ok'")" true
is "... the shift ended with it" "$(status "$M1") $(q "select status from public.work_sessions where user_id='$M1'") $(q "select count(*) from public.time_entries where user_id='$M1'")" "gone completed 1"
is "... and it is audited" "$(q "select count(*) from public.attendance_audit where user_id='$M1' and operation='member_removed'")" 1
as "$SA" "delete from public.organization_members where user_id='$MGR'" >/dev/null
is "a super admin removes a manager and the shift ends" "$(status "$MGR") $(shifts "$MGR")" "gone completed/membership_ended"
is "clocking in and out still works" "$(cmd "$PEND" clock_in null) $(cmd "$PEND" clock_out "(select id from public.work_sessions where user_id='$PEND' and status='active')")" "true true"

# ------------------------------------------------------------ undo
apply rollbacks/00037_query_indexes.down.sql
rows >"$TMP/rows"
runs "00036 rolls back" rollbacks/00036_access_hardening.down.sql
same "... to exactly the schema before it" before
rows >"$TMP/rows2"
is "... without touching a row" "$(diff "$TMP/rows" "$TMP/rows2" >/dev/null && echo same || echo differs)" same
runs "00036 applies after a rollback" migrations/00036_access_hardening.sql
same "... with the same result" after
is "... and verifies" "$(verify | grep -cv '|t$' || true)" 0

echo "$IMAGE: passed $PASS, failed $FAIL"
[ "$FAIL" = 0 ]

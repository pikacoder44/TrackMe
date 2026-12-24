// Read-only rollout check. Usage:
//   APP_URL=https://app.example.com SUPABASE_URL=https://xyz.supabase.co SUPABASE_ANON_KEY=... node scripts/smoke-check.mjs
// It sends no credentials of real users and writes nothing: a health request, security headers,
// and two anonymous calls that only look up a random name and code.
const { APP_URL, SUPABASE_URL, SUPABASE_ANON_KEY } = process.env;
if (!APP_URL || !SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error("Set APP_URL, SUPABASE_URL and SUPABASE_ANON_KEY.");
  process.exit(2);
}
const rand = () => `smoke-${Math.random().toString(36).slice(2, 10)}`;
const rpc = (name, body) =>
  fetch(`${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

let failed = 0;
const check = (name, ok, note = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${note ? `  (${note})` : ""}`);
};

const health = await fetch(`${APP_URL.replace(/\/$/, "")}/api/health`);
check("app health is ok (attendance functions present: migration 00020)", health.status === 200, `status ${health.status}`);
check("security headers are sent", health.headers.get("x-content-type-options") === "nosniff" && health.headers.get("x-frame-options") === "DENY");
check("other sites cannot frame the app (release with 00036)", /frame-ancestors 'none'/.test(health.headers.get("content-security-policy") ?? ""));

const lookup = await rpc("get_email_by_username", { p_username: rand() });
const locked = lookup.status === 401 || lookup.status === 403;
console.log(`INFO  username lookup by anonymous callers is ${locked ? "CLOSED (migration 00024 applied)" : "OPEN (migration 00024 not applied yet)"}`);
const code = await rpc("verify_team_code", { p_team_code: rand().toUpperCase() });
check("Team Code check and username lookup agree on 00024 state", (code.status === 401 || code.status === 403) === locked);
process.exit(failed ? 1 : 0);

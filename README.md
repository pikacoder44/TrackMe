# TrackMe

Multi-team work tracking. Members clock in and out on the website, a browser
extension records activity while they work, and managers review their team's
hours. Built with Next.js 16 (App Router), Supabase (PostgreSQL, Auth, Realtime)
and a Manifest V3 extension for Chrome, Firefox and Brave.

## Roles

| Role | Where | What they do |
|---|---|---|
| Super Admin | `/admin` | Creates teams, approves self-registered managers, assigns managers to teams, reviews daily reports. Never manages individual employees. |
| Manager | `/manager` | Registers at `/register` and waits for approval. Then manages members and approvals for assigned teams, reviews hours and uploads daily reports. A manager can lead several teams. |
| Member | `/member`, `/extension` | Joins with a Team Code from a manager. Clocks in and out, takes breaks and sees their own history. |

`CLAUDE.md` is the source of truth for architecture and rules (attendance,
security guardrails, permissions). Read it before changing attendance, roles or
database policies.

## How it fits together

- **Attendance** lives only in `work_sessions`. Clock in, break and clock out are
  PostgreSQL functions called through `/api/v1/sessions/*`; the dashboard and the
  extension are both clients of them. Every command is audited and idempotent.
- **Activity** from the extension is uploaded to `POST /api/v1/events/sync` in
  batches (offline buffer, one UUID per event). The extension never changes
  attendance.
- **Access** is enforced by server code and Supabase Row Level Security, never by
  what the page hides. `src/proxy.ts` only routes and sets CORS.
- **Health**: `GET /api/health` returns 200 only when Supabase is reachable and
  the attendance functions (migration 00020) are installed.

## Setup

Requirements: Node.js 20+, a Supabase project.

```bash
npm install
cp .env.local.example .env.local   # then fill it in
npm run dev
```

Environment variables (`.env.local`):

| Variable | Needed for |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Everything |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only. Manager approval, team creation, extension pairing. Never expose it to the browser. |

### Database

Apply `supabase/migrations/*.sql` in filename order in the Supabase SQL Editor
or with the Supabase CLI. Important notes:

- `00020` is additive. Deploy the matching app next. `00021` and `00022`
  remove old write access and break the previous app version, so apply them
  only after the new app is live. `00023` closes legacy security holes and can
  be applied at any time after a backup.
- `00024` (needs 00023) restricts `join_org_by_team_code`, `verify_team_code`
  and `get_email_by_username` to the service role, locks organization creation
  to super admins, adds email invitations and a rate-limit counter. **Deploy
  the matching app first and wait for old instances to drain**: the old app calls those functions as an anonymous
  user and would break registration and username login. The new app needs
  `SUPABASE_SERVICE_ROLE_KEY` for employee registration and username login
  (email login works without it). Turn on email confirmation in Supabase Auth:
  invitations are matched on the confirmed sign-in email.
- The full compatibility matrix, the safe sequence (it is not simply "in filename order")
  and the rate-limit and proxy settings are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- `supabase/rollbacks/` holds hand-run undo scripts for 00022, 00023 and 00024. They
  are not part of the migration run.
- Take a backup before applying anything to a live project.
- Create a Storage bucket named `daily-reports` if you want report files kept in
  Storage. Without it, reports are stored inside the database row (slower, limited to 5 MB).

### Browser extension

```bash
npm run extension:build   # writes public/trackme-extension.zip and public/trackme-extension-firefox.zip
npm run extension:lint
```

Chrome and Brave load `trackme-extension.zip`; Firefox loads
`trackme-extension-firefox.zip`. Reload the extension after every rebuild.

## Testing

```bash
npx tsc --noEmit
npm run lint
npm test            # unit and component tests
npm run test:db     # real PostgreSQL: needs initdb/pg_ctl on PATH
npm run build
```

`npm run test:db` starts a throwaway local PostgreSQL with a small Supabase
stand-in and checks locking, row-level security, grants and the migrations.

## License

MIT

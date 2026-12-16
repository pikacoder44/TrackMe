# AI Agent Guide

Use [CLAUDE.md](CLAUDE.md) as the concise product, architecture, route, data-model, and permissions reference. This file is the execution checklist. Inspect the repository before assuming a documented path or behavior exists.

## Before Editing

- Start from the named file, symbol, failing behavior, test, or command. Read only the nearby implementation and tests needed to identify the controlling code path and a focused check.
- State a falsifiable local hypothesis and the cheapest check that could disprove it; then make the smallest testable change.
- Check the worktree and preserve existing user changes. Do not edit unrelated files or revert work you did not make.
- For Next.js changes, consult the relevant installed guide under `node_modules/next/dist/docs/` before coding; follow the version installed in this repository.

## Implementation Checklist

- Keep changes scoped, type-safe, and consistent with existing patterns. Avoid duplicate abstractions, unnecessary dependencies, and unrelated cleanup. Do not use `any`.
- Keep server components as the default. Use client components only when interaction requires them; clean up subscriptions, timers, and listeners.
- Validate untrusted input at API, Server Action, registration, and ingestion boundaries. Keep extension and server payload contracts aligned.
- Treat the verified Supabase session and trusted database records as the authority for identity, role, approval, organization, and team.
- Authorize every protected server route, Server Action, and data access. UI hiding is not authorization. Preserve RLS and tenant isolation.
- Never expose `SUPABASE_SERVICE_ROLE_KEY` to client code. Any server-side service-role operation needs a narrow scope and explicit authorization.
- For database changes, inspect the current schema, migrations, and policies first. Add versioned migrations; enforce important invariants with constraints and indexes; test relevant RLS behavior.
- Preserve the RBAC guardrails in [CLAUDE.md](CLAUDE.md): manager self-registration and pending lock, approved-manager-only assignment, co-manager support, no manager placeholders, and zero direct employee scope for Super Admin.
- For extension changes, preserve least privilege, offline buffering, unique UUID idempotency keys, verified authentication, and server-derived scope. Do not rely on service-worker memory for persistent state.
- Keep Realtime subscriptions scoped to authorized data and unsubscribe during cleanup. Never trust client-supplied user, role, organization, or team IDs as authorization.

## Validation and Completion

- After the first substantive edit, immediately run the narrowest relevant test, typecheck, lint, or compile check. Do not broaden scope before this check unless blocked.
- If it fails, repair the same slice and rerun that check before expanding validation.
- For applicable full-project verification, run `npx tsc --noEmit`, `npm run lint`, `npm test`, and `npm run build`. Report commands that were not run and why; never claim an unrun check passed.
- For authentication or authorization changes, cover pending-manager blocking, approval and assignment, multi-manager access, employee-only team boundaries, cross-tenant access, and any affected registration or invitation behavior.
- For migration changes, verify the migration against the current schema and test the relevant policies and data invariants.
- Do not commit or create branches unless explicitly requested. Do not leave required command sessions running.
- Finish with a concise summary, clickable links to changed files, and actual validation results.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

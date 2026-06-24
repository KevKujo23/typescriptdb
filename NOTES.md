# NOTES

## RLS approach

The `notes` feature is tenant-isolated entirely at the database layer. The
table enables row-level security and defines two policies for the
`authenticated` role: a `SELECT` policy that exposes a row only when the caller
is a member of that row's `group_id` (via an `exists` check against
`memberships`), and an `INSERT` policy whose `with check` requires **both** that
the caller is a member of the target group **and** that `author_id` equals the
caller — so a request cannot forge a note as another user. `author_id` is never
accepted from the request body; it is filled by a column default and re-verified
by the policy, making the database the single source of truth (the API route
does no tenant filtering, mirroring the existing `documents` route).

I identify the caller with the inline expression
`(current_setting('request.jwt.claims', true)::json ->> 'sub')::uuid` rather than
`auth.uid()`. The two are functionally equivalent in Supabase, but the inline
form is exactly what both code paths supply — the raw `pg` test harness sets
`request.jwt.claims` directly, and real requests set the same GUC through
PostgREST — so it works with no dependency on the `auth` schema or its grants.
`auth.uid()` is a drop-in substitute if preferred. The route validates input
with `zod` (`group_id` must be a uuid, `body` a non-empty string), returns `400`
on bad input, `403` when RLS rejects a cross-tenant write (Postgres `42501`),
`500` on other DB errors, and `201` with the created row on success. The
service-role key is never used in a handler.

## How I used AI

I used Claude Code (Anthropic's Opus 4.8) to do the work in this exercise: it
read the existing migration, `lib/supabase.ts`, the documents route, and the
test harness to confirm the conventions, then scaffolded `0002_notes.sql`, the
`app/api/notes/route.ts` handler, and `tests/notes.test.ts`. I directed the key
design decisions — the membership-scoped policies, the anti-spoofing
`author_id = auth.uid()` check on insert, and the choice of the inline JWT-claim
expression over `auth.uid()` — and reviewed the generated SQL and TypeScript for
correctness and for fit with the repo's style.

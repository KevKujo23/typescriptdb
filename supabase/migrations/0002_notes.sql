-- ===========================================================================
-- 0002_notes.sql — tenant-scoped `notes` feature
--
-- Unlike `documents` (which is intentionally NOT tenant-isolated in this
-- sandbox), `notes` is strictly isolated: a signed-in user may read and create
-- notes ONLY for groups they belong to (see `memberships`). That rule is
-- enforced entirely by the RLS policies below — never in application code.
--
-- Re-runnable: 0001_init.sql already `drop table if exists notes cascade;` at
-- the top, so `pnpm db:reset` applies this file fresh each time.
-- ===========================================================================

create table notes (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references groups(id) on delete cascade,
  -- author_id is filled from the caller's JWT (never from the request body) and
  -- is double-checked by the INSERT policy, so it cannot be forged.
  author_id  uuid not null
               default (current_setting('request.jwt.claims', true)::json ->> 'sub')::uuid
               references users(id) on delete cascade,
  body       text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index notes_group_id_idx on notes (group_id);

-- Mirrors `documents`: the grant decides whether the role may touch the table
-- at all; the policies below decide WHICH rows.
grant select, insert on notes to authenticated;

-- ---------------------------------------------------------------------------
-- Row-Level Security
-- ---------------------------------------------------------------------------
alter table notes enable row level security;

-- The caller's id == auth.uid() == request.jwt.claims ->> 'sub'. We read the
-- claim inline so the policies behave identically whether reached through
-- PostgREST (real requests) or the raw `pg` test harness, with no dependency on
-- the `auth` schema being present. `auth.uid()` is an equivalent drop-in.

-- READ: a note is visible only to members of its group.
create policy "notes are visible to group members"
  on notes for select
  to authenticated
  using (
    exists (
      select 1 from memberships m
      where m.group_id = notes.group_id
        and m.user_id  = (current_setting('request.jwt.claims', true)::json ->> 'sub')::uuid
    )
  );

-- WRITE: a caller may insert a note only INTO a group they belong to, and only
-- AS themselves (author_id must equal the caller — no spoofing another user).
create policy "group members can add notes"
  on notes for insert
  to authenticated
  with check (
    author_id = (current_setting('request.jwt.claims', true)::json ->> 'sub')::uuid
    and exists (
      select 1 from memberships m
      where m.group_id = notes.group_id
        and m.user_id  = (current_setting('request.jwt.claims', true)::json ->> 'sub')::uuid
    )
  );

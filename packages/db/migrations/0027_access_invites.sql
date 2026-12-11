-- Access invites: a link or a short code that opens Rezeptor at once.
--
-- The platform grant stays the first door. This is the second: a member makes
-- one code, and the server records the redeemer's platform subject in
-- access_grants. The code is a bearer capability, so only its hash is stored.
-- The sealed copy lets the member read the same code again from the app.

create table access_invites (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references users(id) on delete cascade,
  code_hash text not null unique,
  code_sealed text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by_sub text,
  used_by_email text,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index access_invites_creator_idx on access_invites (creator_id, created_at desc);

create table access_grants (
  platform_sub text primary key,
  email text,
  invite_id uuid references access_invites(id) on delete set null,
  granted_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create index access_grants_active_idx on access_grants (platform_sub) where revoked_at is null;

-- One new kind: the announcement that a member can now hand out access.
alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications
  add constraint notifications_kind_check
  check (kind in ('comment','reply','friend_request','friend_accepted','variation','timer','import_ready','access_invite'));

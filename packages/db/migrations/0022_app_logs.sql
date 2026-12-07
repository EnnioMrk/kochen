-- Operator log: warnings and errors of the web server and the worker.
-- The admin page searches and filters these rows. A row lives 90 days.
create table if not exists app_logs (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  level text not null,
  source text not null,
  code text,
  ref text,
  message text not null,
  detail jsonb,
  path text,
  method text,
  user_id uuid references users(id) on delete set null,
  job_id uuid
);

create index if not exists app_logs_created_idx on app_logs (created_at desc);
create index if not exists app_logs_level_idx on app_logs (level, created_at desc);
create index if not exists app_logs_source_idx on app_logs (source, created_at desc);

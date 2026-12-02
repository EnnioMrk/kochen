-- Search results live in memory, one cache per web process. A recipe write in
-- one process must clear the others, so the version lives in the database.
-- The web reads it at most every two seconds; a write bumps it at once.
create table if not exists search_cache_state (
  id text primary key,
  version bigint not null default 0,
  bumped_at timestamptz not null default now()
);

insert into search_cache_state (id) values ('search') on conflict (id) do nothing;

create or replace function bump_search_cache()
returns bigint as $$
  update search_cache_state
     set version = version + 1, bumped_at = now()
   where id = 'search'
  returning version
$$ language sql;

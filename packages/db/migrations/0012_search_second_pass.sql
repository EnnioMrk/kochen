-- Search, second pass. Three fixes:
-- 1. One key per ingredient line, so "Nüsse", "Nuss" and "Nussbutter" meet.
-- 2. Indexes that the actual WHERE clauses can use.
-- 3. A table that records each search, so a week of wishes becomes a test set.

-- The key: folded (äöüß lose their marks), single spaced, short plural ending
-- removed. TypeScript builds the same key in packages/core/src/filter.ts.
-- Change both together.
create or replace function ingredient_key(raw text)
returns text as $$
  select case
    when length(folded) >= 6 then regexp_replace(folded, '(en|er|es|e|n|s)$', '')
    when length(folded) >= 4 then regexp_replace(folded, '(en|er|es|e)$', '')
    else folded
  end
  from (
    select trim(regexp_replace(translate(lower(coalesce(raw, '')), 'äöüß', 'aous'), '[^a-z0-9]+', ' ', 'g')) as folded
  ) folded_key
$$ language sql immutable;

-- The old expression index served the old pattern. Replace it.
drop index if exists recipe_ingredients_name_trgm_idx;
create index if not exists recipe_ingredients_key_trgm_idx
  on recipe_ingredients using gin (ingredient_key(name) gin_trgm_ops);

-- ILIKE on the raw column needs an index on the raw column. The old index was
-- built on lower(title), which ILIKE on title cannot use.
drop index if exists recipes_title_trgm_idx;
create index if not exists recipes_title_trgm_idx on recipes using gin (title gin_trgm_ops);
create index if not exists recipes_description_trgm_idx on recipes using gin (description gin_trgm_ops);

-- One row per search. The wish, the filter, what came back, how much the model
-- had to repair. The ops query answers "which wishes never land".
create table if not exists search_events (
  id bigserial primary key,
  user_id uuid not null references users (id) on delete cascade,
  wish text not null,
  filter jsonb not null,
  recipes int not null,
  total int not null,
  repairs int not null default 0,
  relaxed int not null default 0,
  latency_ms int not null default 0,
  cached boolean not null default false,
  refined boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists search_events_user_idx on search_events (user_id, created_at desc);
create index if not exists search_events_created_idx on search_events (created_at desc);

-- A member can mark a visible recipe as a favorite. The mark is private to
-- that member and follows the account across devices.
create table if not exists recipe_favorites (
  user_id uuid not null references users(id) on delete cascade,
  recipe_id uuid not null references recipes(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, recipe_id)
);
create index if not exists recipe_favorites_recipe_idx on recipe_favorites (recipe_id);
create index if not exists recipe_favorites_user_created_idx on recipe_favorites (user_id, created_at desc);

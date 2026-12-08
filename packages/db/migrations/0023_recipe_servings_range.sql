-- A recipe can state a yield range ("6–8 Portionen"). The lower bound stays in
-- servings; servings_max holds the upper bound. A null servings_max means one
-- number, which is the default.
alter table recipes add column servings_max integer;

alter table recipes
  add constraint recipes_servings_max_check
  check (
    servings_max is null
    or (servings_max > servings and servings_max <= 100)
  );

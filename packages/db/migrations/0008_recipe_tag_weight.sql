-- A tag carries how well it fits one recipe. The model states it at capture,
-- a hand-picked tag counts as certain. The page shows strong tags first and
-- hides the rest behind a control.
alter table recipe_tags
  add column weight numeric(3,2) not null default 1
  check (weight >= 0 and weight <= 1);

create index recipe_tags_weight_idx on recipe_tags (recipe_id, weight desc);

-- Search reads ingredient names, titles and ratings by pattern. Without these
-- indexes every such wish scans the table.
create index recipe_ingredients_name_trgm_idx
  on recipe_ingredients using gin (translate(lower(name), 'äöüß', 'aous') gin_trgm_ops);

create index recipes_title_trgm_idx on recipes using gin (lower(title) gin_trgm_ops);

-- The rating sort reads the sum and the count per recipe.
create index ratings_recipe_stars_idx on ratings (recipe_id, stars);

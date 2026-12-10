-- One recipe has one cover. An older attach route left every added cover as
-- kind 'cover', so the first one showed. Keep the lowest position and demote
-- the rest to 'original'.

with ranked as (
  select id, row_number() over (partition by recipe_id order by position, created_at) as rn
  from images
  where kind = 'cover'
)
update images set kind = 'original'
where id in (select id from ranked where rn > 1);

-- A recipe with images but no cover promotes its first image, so every list
-- card keeps a picture.
update images i set kind = 'cover'
where i.id in (
  select distinct on (recipe_id) id
  from images
  where kind in ('cover', 'original')
  order by recipe_id, position
)
and not exists (
  select 1 from images c where c.recipe_id = i.recipe_id and c.kind = 'cover'
);

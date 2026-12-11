-- A screen-sized copy of a photo. The full image stays the source of truth.
alter table images add column if not exists display_key text;

-- One partial index covers both variants the backfill still has to build.
create index if not exists images_variant_missing_idx on images (created_at) where card_key is null or display_key is null;

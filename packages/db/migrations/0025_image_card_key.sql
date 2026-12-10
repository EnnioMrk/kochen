-- A card-sized copy of a photo. The full image stays the source of truth.
-- The column is nullable: old rows keep working and the backfill fills it.
alter table images add column if not exists card_key text;

-- The backfill asks for rows without a card. A partial index keeps that scan
-- small once the work is done.
create index if not exists images_card_missing_idx on images (created_at) where card_key is null;

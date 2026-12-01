-- A tag belongs to one genus. The genus decides which old tag a new one may
-- reuse, so the same idea cannot split across two genera.
alter table tags add column genus text;
create index tags_genus_idx on tags (genus);

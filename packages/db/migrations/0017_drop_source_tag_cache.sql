-- Drop the analysed-link cache again: the page's own words are not tags.
--
-- Versions 2 and 3 cached drafts whose tags came from the page keywords, the
-- category or the cuisine. The model names the tags now, so those drafts are
-- stale. The worker reads only version 4, and this run removes the old ones.
--
-- Recipes, ingredients, steps and tags stay untouched: this table holds drafts,
-- not recipes. A new import of a link analyses it again.
delete from import_analysis_cache where version < 4;

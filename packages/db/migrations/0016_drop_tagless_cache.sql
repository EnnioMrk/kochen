-- Drop the analysed-link cache again, now that a structured link is classified.
--
-- Version 2 cached the draft of a page with schema.org data before the tag
-- classifier existed, so such a row carries no tags at all. The worker reads
-- only its current version (3), and this run removes the tag-less drafts.
--
-- Recipes, ingredients, steps and tags stay untouched: this table holds drafts,
-- not recipes. A new import of a link analyses it again.
delete from import_analysis_cache where version < 3;

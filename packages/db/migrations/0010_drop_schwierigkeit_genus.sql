-- Schwierigkeit was a second way to say how easy a recipe is. The model put
-- "einfach" under Aufwand and "leicht" under Schwierigkeit, and Sättigung
-- also uses light words. Aufwand now covers time, work and skill, so the
-- genus goes and its tags and links go with it.
delete from recipe_tags where tag_id in (select id from tags where genus = 'schwierigkeit');
delete from tags where genus = 'schwierigkeit';

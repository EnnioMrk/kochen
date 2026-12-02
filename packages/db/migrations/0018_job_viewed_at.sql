-- A job knows when the member last looked at it.
--
-- The review page polls its import every two seconds while the job runs, so a
-- recent value means the page is open. A finished import then needs no
-- notification: the member already watches the result appear.
alter table jobs add column viewed_at timestamptz;

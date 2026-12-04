-- A friendship is one row with the two ids in ascending order. The primary key
-- (user_low, user_high) covers lookups by user_low only. The friends-of-friends
-- suggestion reads the other side too, so give user_high its own index.
create index friendships_user_high_idx on friendships (user_high);

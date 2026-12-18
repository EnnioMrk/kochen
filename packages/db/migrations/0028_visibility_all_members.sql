-- Every non-private recipe is visible to every member. The friends-only tier
-- is gone, so existing rows move to members and new rows default to members.
update recipes set visibility = 'members' where visibility = 'friends';
alter table recipes alter column visibility set default 'members';

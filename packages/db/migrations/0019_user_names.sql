-- A member states a first and last name once, after the first sign-in.
--
-- The platform handle in `users.name` was the display name before this change.
-- An empty `first_name` marks an account that still needs the name screen, so
-- existing accounts are asked once too; the server does not use the handle.
alter table users add column first_name text not null default '';
alter table users add column last_name text not null default '';

alter table users add constraint users_first_name_length
  check (length(first_name) <= 60);
alter table users add constraint users_last_name_length
  check (length(last_name) <= 60);

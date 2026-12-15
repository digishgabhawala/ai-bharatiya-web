-- Waitless joins the suite: memberships may name it, and everyone already approved gets it.
alter table platform.app_memberships drop constraint if exists app_memberships_app_check;
alter table platform.app_memberships
  add constraint app_memberships_app_check check (app in ('linkedin', 'queue', 'showrun', 'waitless'));
insert into platform.app_memberships (user_id, app)
  select user_id, 'waitless' from platform.profiles where status = 'approved'
  on conflict do nothing;

-- Admin control center: the admin can review every in-app notification and whether it was read.
-- Recipients still see only their own (notif_read). Notifications stay read-only to the app;
-- only mark_notifications_read() changes read_at, for the caller's own rows. Safe to run more than once.
drop policy if exists notif_admin_read on public.notifications;
create policy notif_admin_read on public.notifications for select to authenticated using (public.is_admin());

-- delivery overview per recipient (admin only)
create or replace function public.notification_overview(p_days int default 30) returns table (
  recipient_id uuid, recipient_name text, recipient_role text, recipient_active boolean,
  total bigint, unread bigint, unread_over_24h bigint, last_at timestamptz, last_read_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  return query
  select s.id, s.full_name, s.role::text, s.active, count(n.id), count(n.id) filter (where n.read_at is null),
         count(n.id) filter (where n.read_at is null and n.created_at < now() - interval '24 hours'), max(n.created_at), max(n.read_at)
    from public.notifications n join public.staff s on s.id = n.recipient_id
   where n.created_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 366)))
   group by s.id, s.full_name, s.role, s.active
   order by count(n.id) filter (where n.read_at is null) desc, s.full_name;
end $$;
revoke execute on function public.notification_overview(int) from public, anon;
grant execute on function public.notification_overview(int) to authenticated;

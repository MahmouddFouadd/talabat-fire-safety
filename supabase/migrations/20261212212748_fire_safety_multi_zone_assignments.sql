-- Multi-zone assignments for fire-safety technicians.
-- Keeps refrigeration/AC zone_technicians separate.

create table if not exists public.fire_staff_zones (
  staff_id uuid not null references public.staff(id) on delete cascade,
  zone_id uuid not null references public.zones(id) on delete cascade,
  active boolean not null default true,
  assigned_by uuid references public.staff(id) on delete set null,
  assigned_at timestamptz not null default now(),
  primary key (staff_id, zone_id)
);

create index if not exists fire_staff_zones_zone_idx on public.fire_staff_zones(zone_id, staff_id);

alter table public.fire_staff_zones enable row level security;
drop policy if exists fire_staff_zones_read on public.fire_staff_zones;
create policy fire_staff_zones_read on public.fire_staff_zones for select to authenticated
  using (public.is_admin() or staff_id = public.current_staff_id());
drop policy if exists fire_staff_zones_admin on public.fire_staff_zones;
create policy fire_staff_zones_admin on public.fire_staff_zones for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

grant select on public.fire_staff_zones to authenticated;
grant insert, update, delete on public.fire_staff_zones to authenticated;
grant all on public.fire_staff_zones to service_role;

-- Preserve the existing one-zone assignment for current fire-safety technicians.
insert into public.fire_staff_zones (staff_id, zone_id, assigned_by)
select s.id, s.zone_id, null
from public.staff s
where s.active and s.role::text = 'technician' and s.zone_id is not null
on conflict (staff_id, zone_id) do update set active = true;

create or replace function public.can_access_store(p_store text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.stores s
      join public.staff me on me.auth_user_id = auth.uid() and me.active
     where s.store_code = p_store
       and (
         me.role::text = 'admin'
         or (
           me.role::text = 'technician'
           and (
             s.assigned_tech_id = me.id
             or (
               coalesce((select value #>> '{}' from public.app_settings where key = 'tech_store_scope'), 'assigned') = 'zone'
               and exists (
                 select 1 from public.fire_staff_zones fz
                 where fz.staff_id = me.id and fz.zone_id = s.zone_id and fz.active
               )
             )
           )
         )
       )
  )
$$;

-- Make direct table reads follow the same scope as the access function.
drop policy if exists stores_read on public.stores;
create policy stores_read on public.stores for select to authenticated
  using (public.can_access_store(store_code));

drop policy if exists se_read on public.store_equipment;
create policy se_read on public.store_equipment for select to authenticated
  using (public.is_admin() or public.can_access_store(store_code));

drop policy if exists iss_read on public.issues;
create policy iss_read on public.issues for select to authenticated
  using (public.is_admin() or public.can_access_store(store_code));

-- Zone technicians can read inspection history for accessible stores; writes remain RPC-only.
drop policy if exists ins_read on public.inspections;
create policy ins_read on public.inspections for select to authenticated
  using (public.is_admin() or public.can_access_store(store_code));

revoke execute on function public.can_access_store(text) from public, anon;
grant execute on function public.can_access_store(text) to authenticated;

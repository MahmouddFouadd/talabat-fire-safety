-- ═══════════════════════════════════════════════════════════════════
-- Refrigeration & AC maintenance — roles, zone assignments, equipment registry
--  • staff.branch_code: the branch a Branch Manager reports for
--  • zone_technicians: many-to-many technician ↔ zone per discipline
--      refrigeration: 1 or 2 technicians per zone (enforced), ac: any number
--  • assets: permanent identity for every refrigeration unit (RE / FR / WC / WF / Fresh, 1–15
--    per type per branch) and AC unit (AC 1, AC 2 …). Registered by admins only; never deleted
--    once it has history (deactivate instead), so its log survives every reassignment.
--  • can_access_assets(): one rule used by RLS and every RPC
--  • fire-safety access (can_access_store) is limited to admins + fire-safety technicians
-- Safe to run more than once.
-- ═══════════════════════════════════════════════════════════════════

-- ── who am I ─────────────────────────────────────────────────────────
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role::text from public.staff where auth_user_id = auth.uid() and active limit 1
$$;

-- ── branch manager → branch ──────────────────────────────────────────
alter table public.staff add column if not exists branch_code text references public.stores(store_code) on update cascade on delete set null;
alter table public.staff drop constraint if exists staff_branch_role_chk;
alter table public.staff add constraint staff_branch_role_chk check (branch_code is null or role::text = 'branch_manager');
create index if not exists staff_branch_idx on public.staff(branch_code) where branch_code is not null;

-- ── fire-safety store access: only admins and fire-safety technicians ─
create or replace function public.can_access_store(p_store text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.stores s
    join public.staff me on me.auth_user_id = auth.uid() and me.active
    where s.store_code = p_store
      and me.role::text in ('admin', 'technician')
      and ( me.role::text = 'admin'
         or s.assigned_tech_id = me.id
         or ( coalesce((select value #>> '{}' from public.app_settings where key = 'tech_store_scope'), 'assigned') = 'zone'
              and me.zone_id is not null and s.zone_id = me.zone_id ) )
  )
$$;

-- ── technician ↔ zone assignments ────────────────────────────────────
create table if not exists public.zone_technicians (
  zone_id     uuid not null references public.zones(id) on delete cascade,
  staff_id    uuid not null references public.staff(id) on delete cascade,
  discipline  text not null check (discipline in ('refrigeration', 'ac')),
  assigned_at timestamptz not null default now(),
  assigned_by uuid references public.staff(id) on delete set null,
  primary key (zone_id, staff_id, discipline)
);
create index if not exists zone_techs_staff_idx on public.zone_technicians(staff_id);

create or replace function public.zone_tech_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text; n int;
begin
  select role::text into r from public.staff where id = new.staff_id and active;
  if r is null then raise exception 'STAFF_NOT_FOUND'; end if;
  if (new.discipline = 'refrigeration' and r <> 'refrigeration_tech') or (new.discipline = 'ac' and r <> 'ac_tech') then
    raise exception 'ROLE_MISMATCH';
  end if;
  if new.discipline = 'refrigeration' then
    perform pg_advisory_xact_lock(hashtextextended('zone-tech:' || new.zone_id::text, 0));
    select count(*) into n from public.zone_technicians
     where zone_id = new.zone_id and discipline = 'refrigeration' and staff_id <> new.staff_id;
    if n >= 2 then raise exception 'ZONE_TECH_LIMIT'; end if;
  end if;
  new.assigned_by := coalesce(new.assigned_by, public.current_staff_id());
  return new;
end $$;
drop trigger if exists trg_zone_tech_guard on public.zone_technicians;
create trigger trg_zone_tech_guard before insert or update on public.zone_technicians for each row execute function public.zone_tech_guard();

-- ── equipment registry ───────────────────────────────────────────────
create table if not exists public.assets (
  id         uuid primary key default gen_random_uuid(),
  store_code text not null references public.stores(store_code) on update cascade,   -- no cascade delete: history stays
  category   text not null check (category in ('refrigeration', 'ac')),
  type_code  text not null check (type_code in ('RE', 'FR', 'WC', 'WF', 'FRESH', 'AC')),
  number     int  not null,
  label      text generated always as (
               case when type_code = 'AC' then 'AC ' || number::text
                    when type_code = 'FRESH' then 'Fresh-' || number::text
                    else type_code || '-' || number::text end) stored,
  active     boolean not null default true,
  notes      text check (notes is null or length(notes) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid references public.staff(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint assets_unique_number unique (store_code, type_code, number),
  constraint assets_category_type check ((category = 'ac') = (type_code = 'AC')),
  constraint assets_number_range check (number >= 1 and number <= case when type_code = 'AC' then 99 else 15 end)
);
create index if not exists assets_store_idx on public.assets(store_code, category);

create or replace function public.asset_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then new.created_by := public.current_staff_id(); end if;
  new.category := case when new.type_code = 'AC' then 'ac' else 'refrigeration' end;
  return new;
end $$;
drop trigger if exists trg_asset_defaults on public.assets;
create trigger trg_asset_defaults before insert or update on public.assets for each row execute function public.asset_defaults();

-- ── the one access rule for maintenance data ─────────────────────────
-- admin: everything · branch manager: own branch · refrigeration / AC technician: stores in
-- zones assigned to them for that discipline.
create or replace function public.can_access_assets(p_store text, p_category text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff me
    where me.auth_user_id = auth.uid() and me.active
      and ( me.role::text = 'admin'
         or (me.role::text = 'branch_manager' and me.branch_code is not null and me.branch_code = p_store)
         or (me.role::text = 'refrigeration_tech' and p_category = 'refrigeration'
             and exists (select 1 from public.stores s join public.zone_technicians zt on zt.zone_id = s.zone_id
                          where s.store_code = p_store and zt.staff_id = me.id and zt.discipline = 'refrigeration'))
         or (me.role::text = 'ac_tech' and p_category = 'ac'
             and exists (select 1 from public.stores s join public.zone_technicians zt on zt.zone_id = s.zone_id
                          where s.store_code = p_store and zt.staff_id = me.id and zt.discipline = 'ac')) )
  )
$$;

-- stores a maintenance user may see (names / zone of their branches)
create or replace function public.can_see_store_maint(p_store text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_access_assets(p_store, 'refrigeration') or public.can_access_assets(p_store, 'ac')
$$;

-- ── RLS ──────────────────────────────────────────────────────────────
alter table public.zone_technicians enable row level security;
alter table public.assets enable row level security;

drop policy if exists zt_read on public.zone_technicians;
create policy zt_read on public.zone_technicians for select to authenticated
  using (public.is_admin() or staff_id = public.current_staff_id());
drop policy if exists zt_admin on public.zone_technicians;
create policy zt_admin on public.zone_technicians for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists assets_read on public.assets;
create policy assets_read on public.assets for select to authenticated using (public.can_access_assets(store_code, category));
drop policy if exists assets_admin_ins on public.assets;
create policy assets_admin_ins on public.assets for insert to authenticated with check (public.is_admin());
drop policy if exists assets_admin_upd on public.assets;
create policy assets_admin_upd on public.assets for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- maintenance users see the stores they serve (fire-safety access is unchanged)
drop policy if exists stores_read_maint on public.stores;
create policy stores_read_maint on public.stores for select to authenticated using (public.can_see_store_maint(store_code));

grant select, insert, update, delete on public.zone_technicians to authenticated;
grant select, insert, update on public.assets to authenticated;
grant all on public.zone_technicians, public.assets to service_role;

-- history: every assignment / registry change is in the audit log
do $$ declare t text; begin
  foreach t in array array['zone_technicians', 'assets'] loop
    execute format('drop trigger if exists trg_audit on public.%I', t);
    execute format('create trigger trg_audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;
drop trigger if exists trg_touch on public.assets;
create trigger trg_touch before update on public.assets for each row execute function public.touch_updated_at();

-- ── admin: delete equipment only while it has no history ─────────────
create or replace function public.admin_delete_asset(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  -- later migrations add history tables; any row referencing the asset blocks deletion (FK restrict)
  begin
    delete from public.assets where id = p_id;
  exception when foreign_key_violation then raise exception 'HAS_HISTORY';
  end;
  if not found then raise exception 'ASSET_NOT_FOUND'; end if;
end $$;

-- ── stores with registered equipment are not deleted (equipment history would go) ──
create or replace function public.admin_delete_store(p_code text, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n_ins int; n_iss int;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if exists (select 1 from public.assets where store_code = p_code) then raise exception 'HAS_ASSETS'; end if;
  select count(*) into n_ins from public.inspections where store_code = p_code;
  select count(*) into n_iss from public.issues where store_code = p_code;
  if (n_ins > 0 or n_iss > 0) and not p_force then
    return jsonb_build_object('needs_force', true, 'inspections', n_ins, 'issues', n_iss);
  end if;
  delete from public.issues where store_code = p_code;
  delete from public.inspections where store_code = p_code;
  delete from public.stores where store_code = p_code;
  if not found then raise exception 'STORE_NOT_FOUND'; end if;
  return jsonb_build_object('deleted', true, 'inspections', n_ins, 'issues', n_iss);
end $$;

-- ── privileges ───────────────────────────────────────────────────────
revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_settings(), public.login_email(text) to anon, authenticated;
grant execute on function public.my_role(), public.can_access_store(text), public.can_access_assets(text, text), public.can_see_store_maint(text),
  public.admin_delete_asset(uuid), public.admin_delete_store(text, boolean) to authenticated;
revoke execute on function public.zone_tech_guard(), public.asset_defaults() from authenticated;
grant execute on function public.request_source() to authenticated;

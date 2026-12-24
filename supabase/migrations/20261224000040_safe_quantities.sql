-- Migration 40 — base quantities can no longer be overwritten by values nobody typed.
-- The app used to send the whole row of a branch (all four quantities). When the current quantities had not loaded, it sent
-- zeros for everything the person did not touch, and the real numbers were lost.
--   1. save_store_quantities: saves only what was changed, all or nothing, and only if the number is still the one the
--      person saw (otherwise QTY_CHANGED and nothing is written). Sending the same request twice is harmless.
--   2. admin_save_store: the branch and its quantities in one step, so a failure never leaves a branch half saved.
--   3. A direct write from an older app that turns an existing quantity into 0 is refused (APP_UPDATE_REQUIRED).
-- Additive: no table or row is changed. Rollback: supabase/ops/40_safe_quantities_rollback.sql

-- ── 1. quantities: [{store_code, type_code, from, to}] ───────────────
-- type_code: p6 | co2 | fs | hc, or a type added in Settings. "from" = the value on the person's screen (null = not registered yet).
create or replace function public.save_store_quantities(p_changes jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  c record; v_store text; base public.store_equipment; v_has boolean; v_now int; v_n int := 0;
  v_new int[]; v_i int; v_dirty boolean;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) > 20000 then raise exception 'INVALID_INPUT'; end if;
  -- a missing or odd number is refused, never read as 0
  if exists (select 1 from jsonb_array_elements(p_changes) e
              where jsonb_typeof(e) <> 'object' or not (e ? 'from') or coalesce(e->>'store_code', '') = '' or coalesce(e->>'type_code', '') = ''
                 or coalesce(jsonb_typeof(e->'to'), '') <> 'number' or e->>'to' !~ '^[0-9]{1,4}$'
                 or jsonb_typeof(e->'from') not in ('number', 'null') or (e->>'from') !~ '^[0-9]{1,4}$') then raise exception 'INVALID_COUNT'; end if;
  if exists (select 1 from jsonb_array_elements(p_changes) e group by e->>'store_code', e->>'type_code' having count(*) > 1) then raise exception 'INVALID_INPUT'; end if;
  if exists (select 1 from jsonb_array_elements(p_changes) e where e->>'type_code' not in ('p6', 'co2', 'fs', 'hc')
              and not exists (select 1 from public.equipment_types t where t.code = e->>'type_code' and t.kind in ('count', 'check'))) then raise exception 'INVALID_INPUT'; end if;

  for v_store in select distinct e->>'store_code' from jsonb_array_elements(p_changes) e order by 1 loop
    perform 1 from public.stores where store_code = v_store for update;
    if not found then raise exception 'STORE_NOT_FOUND'; end if;
    select * into base from public.store_equipment where store_code = v_store for update;   -- an older app writes here without locking the branch
    v_has := found;
    v_new := array[coalesce(base.p6_qty, 0), coalesce(base.co2_qty, 0), coalesce(base.fs_qty, 0), coalesce(base.hc_total, 0)];
    v_dirty := false;
    for c in select e->>'type_code' as code, (e->>'from')::int as seen, (e->>'to')::int as want
               from jsonb_array_elements(p_changes) e where e->>'store_code' = v_store order by 1 loop
      v_i := array_position(array['p6', 'co2', 'fs', 'hc'], c.code);
      if v_i is not null then
        v_now := case when v_has then v_new[v_i] end;
      else
        select qty into v_now from public.store_items where store_code = v_store and type_code = c.code for update;
        v_now := coalesce(v_now, 0);
      end if;
      continue when v_now is not distinct from c.want;               -- already there (e.g. the first answer was lost)
      if v_now is distinct from (case when v_i is null then coalesce(c.seen, 0) else c.seen end) then
        raise exception 'QTY_CHANGED' using detail = v_store || ' ' || c.code;
      end if;
      if v_i is not null then v_new[v_i] := c.want; v_dirty := true;
      elsif c.want = 0 then delete from public.store_items where store_code = v_store and type_code = c.code;
      else insert into public.store_items(store_code, type_code, qty) values (v_store, c.code, c.want)
             on conflict (store_code, type_code) do update set qty = excluded.qty;
      end if;
      v_n := v_n + 1;
    end loop;
    if v_dirty then
      insert into public.store_equipment(store_code, p6_qty, co2_qty, fs_qty, hc_total) values (v_store, v_new[1], v_new[2], v_new[3], v_new[4])
        on conflict (store_code) do update set p6_qty = excluded.p6_qty, co2_qty = excluded.co2_qty, fs_qty = excluded.fs_qty, hc_total = excluded.hc_total;
    end if;
  end loop;
  return v_n;
end $$;

-- ── 2. branch + quantities in one transaction (the caller's own rights apply to the branch row) ──
create or replace function public.admin_save_store(p_store jsonb, p_is_new boolean, p_changes jsonb default '[]') returns void
language plpgsql security invoker set search_path = public as $$
declare v_code text := p_store->>'store_code';
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_changes, '[]')) e where e->>'store_code' is distinct from v_code) then raise exception 'INVALID_INPUT'; end if;
  if p_is_new then
    insert into public.stores(store_code, name, zone_id, assigned_tech_id, notes, flagged)
    values (v_code, p_store->>'name', (p_store->>'zone_id')::uuid, (p_store->>'assigned_tech_id')::uuid, p_store->>'notes', coalesce((p_store->>'flagged')::boolean, false));
  else
    update public.stores set name = p_store->>'name', zone_id = (p_store->>'zone_id')::uuid, assigned_tech_id = (p_store->>'assigned_tech_id')::uuid,
      notes = p_store->>'notes', flagged = coalesce((p_store->>'flagged')::boolean, flagged) where store_code = v_code;
    if not found then raise exception 'STORE_NOT_FOUND'; end if;
  end if;
  if jsonb_array_length(coalesce(p_changes, '[]')) > 0 then perform public.save_store_quantities(p_changes); end if;
end $$;

revoke execute on function public.save_store_quantities(jsonb), public.admin_save_store(jsonb, boolean, jsonb) from public, anon;
grant execute on function public.save_store_quantities(jsonb), public.admin_save_store(jsonb, boolean, jsonb) to authenticated;

-- ── 3. older apps: a direct write may change quantities, not erase them ──
-- The functions above run as their owner, so this only sees direct API writes (role "authenticated"); server scripts are not affected.
create or replace function public._quantity_wipe_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' and ((old.p6_qty > 0 and new.p6_qty = 0) or (old.co2_qty > 0 and new.co2_qty = 0)
      or (old.fs_qty > 0 and new.fs_qty = 0) or (old.hc_total > 0 and new.hc_total = 0)) then
    raise exception 'APP_UPDATE_REQUIRED';
  end if;
  return new;
end $$;
revoke execute on function public._quantity_wipe_guard() from public, anon, authenticated;
drop trigger if exists trg_quantity_wipe_guard on public.store_equipment;
create trigger trg_quantity_wipe_guard before update on public.store_equipment for each row execute function public._quantity_wipe_guard();

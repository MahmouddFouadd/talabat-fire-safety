-- ═══════════════════════════════════════════════════════════════════
-- Migration 37 — move a unit to another branch, keeping its identity and its whole history
--
-- A unit's id never changes, so its QR label, faults, maintenance, audits and photos stay attached.
-- Records written before the move keep the branch they happened in (asset_faults.store_code etc.).
--   transfer_asset(p jsonb)  {asset_id, to_store, number?, reason}  — admin, or "equipment.edit" for the
--                            unit where it is AND for its type in the destination branch (DENY wins)
--   asset_transfers          append-only log of every move (who, when, from → to, old/new number, reason)
-- Refused while the unit has an open fault (it is routed to the current branch's technicians).
--   trg_asset_store_guard    a unit's branch can change only (a) together with its asset_transfers row written in
--                            the same transaction (transfer_asset), or (b) as the cascade of a branch-code rename.
--                            A direct UPDATE of assets.store_code is refused (TRANSFER_REQUIRED) for everyone,
--                            admins included — so every move has its immutable log row.
-- Additive: no existing row is changed. Safe to run again. Depends on migrations 31 and 33.
-- ═══════════════════════════════════════════════════════════════════

create table if not exists public.asset_transfers (
  id           bigserial primary key,
  asset_id     uuid not null references public.assets(id),
  from_store   text not null references public.stores(store_code) on update cascade,
  to_store     text not null references public.stores(store_code) on update cascade,
  from_number  int  not null,
  to_number    int  not null,
  reason       text not null check (length(trim(reason)) between 3 and 300),
  moved_by     uuid references public.staff(id) on delete set null,
  moved_at     timestamptz not null default now(),
  tx_id        bigint not null default txid_current(),   -- binds the log row to the update it authorises
  check (from_store <> to_store)
);
alter table public.asset_transfers add column if not exists tx_id bigint not null default txid_current();
create index if not exists asset_transfers_asset_idx on public.asset_transfers(asset_id, moved_at desc);

-- history is never edited or removed (same rule as team membership)
-- The one change allowed is the FK cascade of a branch-code rename (old code gone from stores), which only
-- re-labels the branch: nothing else in the row may change.
create or replace function public._asset_transfers_append_only() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - 'from_store' - 'to_store') = (to_jsonb(old) - 'from_store' - 'to_store')
     and (new.from_store = old.from_store or not exists (select 1 from public.stores where store_code = old.from_store))
     and (new.to_store = old.to_store or not exists (select 1 from public.stores where store_code = old.to_store)) then
    return new;
  end if;
  raise exception 'HISTORY_IS_APPEND_ONLY';
end $$;
drop trigger if exists trg_append_only on public.asset_transfers;
create trigger trg_append_only before update or delete on public.asset_transfers for each row execute function public._asset_transfers_append_only();
drop trigger if exists trg_audit on public.asset_transfers;
create trigger trg_audit after insert on public.asset_transfers for each row execute function public.audit_row();

alter table public.asset_transfers enable row level security;
-- whoever may see the unit sees where it has been (the assets policy decides, through the subquery)
drop policy if exists asset_transfers_read on public.asset_transfers;
create policy asset_transfers_read on public.asset_transfers for select to authenticated
  using (exists (select 1 from public.assets a where a.id = asset_transfers.asset_id));
revoke all on public.asset_transfers from anon, authenticated;
grant select on public.asset_transfers to authenticated;          -- writes only through transfer_asset()
grant all on public.asset_transfers to service_role;
revoke all on sequence public.asset_transfers_id_seq from anon, authenticated;

create or replace function public.transfer_asset(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare me public.staff; a public.assets; v_id uuid; v_to text := upper(trim(coalesce(p->>'to_store', '')));
        v_reason text := trim(coalesce(p->>'reason', '')); v_num int; v_max int; st public.stores;
begin
  select * into me from public.staff where auth_user_id = auth.uid() and active;
  if me.id is null then raise exception 'NOT_AUTHORIZED'; end if;
  if length(v_reason) < 3 then raise exception 'REASON_REQUIRED'; end if;
  begin v_id := (p->>'asset_id')::uuid; exception when others then raise exception 'ASSET_NOT_FOUND'; end;
  select * into a from public.assets where id = v_id for update;
  if a.id is null then raise exception 'ASSET_NOT_FOUND'; end if;
  -- the right to edit the unit where it is, and to edit units of its type in the destination
  if not public._gate(me.role::text = 'admin', 'equipment.edit', a.store_code, a.category, a.type_code, a.id) then raise exception 'NOT_AUTHORIZED'; end if;
  select * into st from public.stores where store_code = v_to;
  if st.store_code is null or not st.active then raise exception 'STORE_NOT_FOUND'; end if;
  if v_to = a.store_code then raise exception 'SAME_STORE'; end if;
  if not public._gate(me.role::text = 'admin', 'equipment.edit', v_to, a.category, a.type_code, null) then raise exception 'NOT_AUTHORIZED'; end if;
  if exists (select 1 from public.asset_faults f where f.asset_id = a.id and f.status <> 'resolved') then raise exception 'FAULT_OPEN'; end if;
  -- number in the destination: the one asked for, else the same if free, else the first free one
  select max_number into v_max from public.asset_types where code = a.type_code;
  v_max := coalesce(v_max, 99);
  if nullif(p->>'number', '') is not null then
    begin v_num := (p->>'number')::int; exception when others then raise exception 'UNIT_NUMBER_RANGE'; end;
    if v_num < 1 or v_num > v_max then raise exception 'UNIT_NUMBER_RANGE'; end if;
    if exists (select 1 from public.assets x where x.store_code = v_to and x.type_code = a.type_code and x.number = v_num) then raise exception 'UNIT_NUMBER_TAKEN'; end if;
  elsif not exists (select 1 from public.assets x where x.store_code = v_to and x.type_code = a.type_code and x.number = a.number) then
    v_num := a.number;
  else
    select n into v_num from generate_series(1, v_max) n
     where not exists (select 1 from public.assets x where x.store_code = v_to and x.type_code = a.type_code and x.number = n) order by n limit 1;
    if v_num is null then raise exception 'UNIT_NUMBER_RANGE'; end if;
  end if;
  perform set_config('app.change_reason', left(v_reason, 300), true);
  insert into public.asset_transfers(asset_id, from_store, to_store, from_number, to_number, reason, moved_by)
  values (a.id, a.store_code, v_to, a.number, v_num, v_reason, me.id);
  update public.assets set store_code = v_to, number = v_num where id = a.id;
  return jsonb_build_object('id', a.id, 'store_code', v_to, 'number', v_num,
                            'label', (select label from public.assets where id = a.id));
end $$;

-- A unit changes branch only through transfer_asset() (its log row, same transaction) or a branch-code rename.
-- SECURITY DEFINER so row visibility of the caller can never make the old branch look "gone".
create or replace function public._asset_store_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.store_code is not distinct from old.store_code then return new; end if;
  -- branch-code rename: stores.store_code changed and the FK cascades it here (old code no longer exists)
  if not exists (select 1 from public.stores where store_code = old.store_code)
     and exists (select 1 from public.stores where store_code = new.store_code) then
    return new;
  end if;
  -- a move: its log row must have been written in this same transaction, for exactly this change
  if exists (select 1 from public.asset_transfers t
              where t.asset_id = new.id and t.from_store = old.store_code and t.to_store = new.store_code
                and t.from_number = old.number and t.to_number = new.number and t.tx_id = txid_current()) then
    return new;
  end if;
  raise exception 'TRANSFER_REQUIRED';
end $$;
drop trigger if exists trg_asset_store_guard on public.assets;
create trigger trg_asset_store_guard before update on public.assets for each row execute function public._asset_store_guard();

revoke execute on function public._asset_transfers_append_only() from public, anon, authenticated;
revoke execute on function public._asset_store_guard() from public, anon, authenticated;
revoke execute on function public.transfer_asset(jsonb) from public, anon;
grant execute on function public.transfer_asset(jsonb) to authenticated;

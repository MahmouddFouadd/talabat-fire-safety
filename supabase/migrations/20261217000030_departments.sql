-- ═══════════════════════════════════════════════════════════════════
-- Migration 30 — departments (sections) registry for the app-wide department filter
-- One list the admin manages from Settings; every filter in the app reads it, so a department added here appears
-- in the filters without code changes. `source` says where its operational data lives:
--   fire   → stores / weekly inspections / issues (fire-safety module)
--   assets → refrigeration / AC style units (assets, faults, audits, plans); code = assets.category
--   none   → no data yet (e.g. electrical until its equipment is registered)
-- Which rows a user sees is still decided by RLS / RPC scope (can_access_store, can_access_assets) — the filter only
-- narrows queries that are already limited to the user's permissions.
-- Additive: one table + seed rows (kept if they exist). Safe to run again.
-- ═══════════════════════════════════════════════════════════════════
create table if not exists public.departments (
  code       text primary key check (code ~ '^[a-z][a-z0-9_]{1,29}$'),
  name_ar    text not null check (length(trim(name_ar)) between 1 and 60),
  name_en    text not null check (length(trim(name_en)) between 1 and 60),
  icon       text not null default 'wrench' check (icon ~ '^[a-z0-9_-]{1,30}$'),
  source     text not null default 'none' check (source in ('fire', 'assets', 'none')),
  builtin    boolean not null default false,
  active     boolean not null default true,
  sort       int not null default 100,
  updated_at timestamptz not null default now()
);
insert into public.departments(code, name_ar, name_en, icon, source, builtin, sort) values
  ('fire', 'السلامة من الحريق', 'Fire safety', 'flame', 'fire', true, 10),
  ('refrigeration', 'التبريد والتجميد', 'Refrigeration', 'fridge', 'assets', true, 20),
  ('ac', 'التكييف', 'Air conditioning', 'ac', 'assets', true, 30),
  ('electrical', 'الكهرباء', 'Electrical', 'bolt', 'none', true, 40)
on conflict (code) do nothing;

alter table public.departments enable row level security;
drop policy if exists dept_read on public.departments;
create policy dept_read on public.departments for select to authenticated using (true);
drop policy if exists dept_admin on public.departments;
create policy dept_admin on public.departments for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.departments to authenticated;   -- RLS: admin only writes
grant all on public.departments to service_role;

-- built-in departments keep their code and data source and cannot be deleted (switch them off instead);
-- new ones start without data ('none') until their equipment exists
create or replace function public._dept_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.builtin then raise exception 'DEPARTMENT_BUILTIN'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.builtin and (new.code <> old.code or new.source <> old.source or not new.builtin) then raise exception 'DEPARTMENT_BUILTIN'; end if;
  if tg_op = 'INSERT' then new.builtin := false; new.source := 'none'; end if;
  if tg_op = 'UPDATE' and not old.builtin then new.source := old.source; new.builtin := false; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_dept_guard on public.departments;
create trigger trg_dept_guard before insert or update or delete on public.departments for each row execute function public._dept_guard();
drop trigger if exists trg_audit on public.departments;
create trigger trg_audit after insert or update or delete on public.departments for each row execute function public.audit_row();
revoke execute on function public._dept_guard() from public, anon, authenticated;

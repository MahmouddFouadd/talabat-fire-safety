-- Work saved on the phone without internet and sent later (fault report, repair, weekly check, periodic maintenance, checklist,
-- note / status of a fault, work on a fire issue).
--   • submit_work: one door for all of them. It calls the functions that already exist, unchanged, so every permission and rule is
--     the same; installed app versions keep calling those functions directly.
--   • work_receipts: what was received, by its client id. The same work sent again (lost answer, two tabs, restart) is answered
--     from here and never done twice, also for notes and status changes, which had no protection.
--   • the work keeps the time it was done: the phone sends how long it waited (a length, not a date). More than 7 days, or less than
--     two minutes, keeps the time of arrival. Both times stay in work_receipts.
-- Adds one table and two functions; changes no existing table, function or row. Rollback: supabase/ops/43_offline_work_rollback.sql
begin;

create table if not exists public.work_receipts (
  client_id   uuid primary key,
  staff_id    uuid not null references public.staff(id) on delete cascade,
  kind        text not null check (kind in ('fault', 'repair', 'audit', 'periodic', 'checklist', 'faultnote', 'issue')),
  record_id   uuid,
  result      jsonb not null default '{}',
  done_at     timestamptz not null,
  received_at timestamptz not null default now()
);
create index if not exists work_receipts_staff_idx on public.work_receipts(staff_id, received_at desc);
alter table public.work_receipts enable row level security;
drop policy if exists wr_read on public.work_receipts;
create policy wr_read on public.work_receipts for select to authenticated using (public.is_admin() or staff_id = public.current_staff_id());
revoke all on public.work_receipts from anon, authenticated;
grant select on public.work_receipts to authenticated;
grant all on public.work_receipts to service_role;

/** Moves what this transaction just saved to the time the work was done. */
create or replace function public._work_done_at(p_kind text, p_record uuid, p_done timestamptz) returns void
language plpgsql security definer set search_path = public as $$
declare v_at timestamptz := p_done; v_fault uuid; v_asset uuid; v_week date; v_late text; v_cur date := public.week_start_of(public.cairo_today());
begin
  if p_kind = 'fault' then
    v_fault := p_record;
    update public.asset_faults set reported_at = v_at where id = p_record;
    update public.asset_fault_events set at = v_at where fault_id = p_record and at = now();
    v_late := 'وقت البلاغ الفعلي: ';
  elsif p_kind in ('repair', 'faultnote') then
    v_fault := case when p_kind = 'faultnote' then p_record else (select fault_id from public.asset_maintenance where id = p_record) end;
    -- never before something already written in the fault's log: the log is read in this order
    select greatest(v_at, coalesce(max(e.at) + interval '1 millisecond', v_at)) into v_at from public.asset_fault_events e where e.fault_id = v_fault and e.at < now();
    v_at := least(v_at, now());
    update public.asset_fault_events set at = v_at where fault_id = v_fault and at = now();
    if p_kind = 'repair' then update public.asset_maintenance set performed_at = v_at where id = p_record;
    else
      update public.asset_faults set resolved_at = case when resolved_at = now() then v_at else resolved_at end,
             close_requested_at = case when close_requested_at = now() then v_at else close_requested_at end
       where id = v_fault and (resolved_at = now() or close_requested_at = now());
    end if;
  elsif p_kind = 'issue' then
    select greatest(v_at, coalesce(max(e.at) + interval '1 millisecond', v_at)) into v_at from public.issue_events e where e.issue_id = p_record and e.at < now();
    select greatest(v_at, i.created_at) into v_at from public.issues i where i.id = p_record;
    v_at := least(v_at, now());
    update public.issue_events set at = v_at where issue_id = p_record and at = now();
    update public.issues set resolved_at = v_at where id = p_record and resolved_at = now();
  elsif p_kind = 'checklist' then
    update public.checklist_audits set submitted_at = v_at, started_at = least(started_at, v_at) where id = p_record and submitted_at = now() returning fault_id into v_fault;
    -- a fault opened by this very submission (the audit's own log keeps the time of arrival: it cannot be changed)
    if v_fault is not null then
      update public.asset_faults set reported_at = v_at where id = v_fault and reported_at = now();
      update public.asset_fault_events set at = v_at where fault_id = v_fault and at = now();
    end if;
  elsif p_kind in ('audit', 'periodic') then
    v_week := public.week_start_of((v_at at time zone 'Africa/Cairo')::date);
    if p_kind = 'audit' then update public.asset_audits set performed_at = v_at, week_start = v_week where id = p_record returning asset_id into v_asset;
    else update public.asset_maintenance set performed_at = v_at where id = p_record returning asset_id into v_asset; end if;
    -- a finished week that is already archived: the unit now counts there
    if v_week < v_cur then
      update public.weekly_snapshots w set done = greatest(w.done, least(w.total, r.done)), by_me = greatest(w.by_me, least(w.total, r.by_me))
        from public._week_rows(v_week) r
       where w.week_start = v_week and w.staff_id = r.staff_id and w.discipline = r.discipline
         and w.discipline = (select category from public.assets where id = v_asset);
    end if;
  end if;
  if v_late is not null then
    update public.notifications set body = body || E'\n' || v_late || to_char(v_at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') where fault_id = v_fault and created_at = now();
  end if;
end $$;

/** p: {client_id, staff_id, kind, offline_seconds, body}. body is what the existing function of that kind takes.
    staff_id: whose work it is; somebody else signing in while it is being sent must never save it under their name. */
create or replace function public.submit_work(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.current_staff_id(); v_client uuid; v_kind text := p->>'kind'; b jsonb := coalesce(p->'body', '{}'); w public.work_receipts;
        r jsonb := '{}'; v_record uuid; v_wait numeric; v_done timestamptz := now();
begin
  if me is null then raise exception 'NOT_AUTHORIZED'; end if;
  if coalesce(p->>'staff_id', me::text) <> me::text then raise exception 'NOT_AUTHENTICATED'; end if;
  begin v_client := (p->>'client_id')::uuid; exception when others then raise exception 'CLIENT_ID_REQUIRED'; end;
  if v_client is null then raise exception 'CLIENT_ID_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('work-client:' || v_client::text, 0));
  select * into w from public.work_receipts where client_id = v_client;
  if w.client_id is not null then
    if w.staff_id <> me then raise exception 'NOT_AUTHORIZED'; end if;
    return w.result || jsonb_build_object('replayed', true);
  end if;

  b := b || jsonb_build_object('client_id', coalesce(b->>'client_id', v_client::text));
  case v_kind
    when 'fault'     then r := public.report_fault(b);
    when 'repair'    then r := public.add_repair(b);
    when 'audit'     then r := public.submit_asset_audit(b);
    when 'periodic'  then r := public.add_periodic_maintenance(b);
    when 'checklist' then r := public.save_checklist_audit(b || jsonb_build_object('submit', true));
    when 'faultnote' then
      begin v_record := (b->>'fault_id')::uuid; exception when others then raise exception 'FAULT_NOT_FOUND'; end;
      -- «start work» pressed without internet after a repair, which starts the fault by itself: it is as asked already
      begin perform public.update_fault(v_record, nullif(b->>'status', ''), b->>'note');
      exception when raise_exception then
        if sqlerrm <> 'NOTE_REQUIRED' or not exists (select 1 from public.asset_faults f where f.id = v_record and f.status = b->>'status') then raise; end if;
      end;
    when 'issue' then
      begin v_record := (b->>'issue_id')::uuid; exception when others then raise exception 'ISSUE_NOT_FOUND'; end;
      if coalesce(b->>'status', '') not in ('in_progress', 'resolved') then raise exception 'INVALID_TRANSITION'; end if;
      begin perform public.work_on_issue(v_record, (b->>'status')::public.issue_status, b->>'note');
      exception when raise_exception then
        if sqlerrm <> 'INVALID_TRANSITION' or b->>'status' <> 'in_progress' or nullif(trim(b->>'note'), '') is not null
           or not exists (select 1 from public.issues i where i.id = v_record and i.status = 'in_progress') then raise; end if;
      end;
    else raise exception 'INVALID_WORK_KIND';
  end case;
  v_record := coalesce(v_record, (r->>'id')::uuid);

  if jsonb_typeof(p->'offline_seconds') = 'number' then
    v_wait := (p->>'offline_seconds')::numeric;
    if v_wait > 120 and v_wait <= 366 * 86400 then
      v_done := now() - make_interval(secs => v_wait::double precision);
      -- saved before under the same id by an older way of sending: its time stands
      if v_wait <= 7 * 86400 and not coalesce((r->>'replayed')::boolean, false) then perform public._work_done_at(v_kind, v_record, v_done); end if;
    end if;
  end if;
  insert into public.work_receipts(client_id, staff_id, kind, record_id, result, done_at) values (v_client, me, v_kind, v_record, r, v_done);
  return r || jsonb_build_object('id', v_record, 'replayed', coalesce((r->>'replayed')::boolean, false));
end $$;

revoke execute on function public._work_done_at(text, uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.submit_work(jsonb) from public, anon;
grant execute on function public.submit_work(jsonb) to authenticated;

commit;

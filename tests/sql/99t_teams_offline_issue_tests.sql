-- Migration 39: names and candidates for the teams screen, the day of an inspection done offline, the assignee works on
-- a fire issue. Checks what is allowed, what is refused, and that old app versions behave as before. Rolled back.
\set ON_ERROR_STOP 1
reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claim.role','authenticated', false); end $$;
create or replace function pg_temp.expect(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
-- call one function as a signed-in API user; the result, or {"error": first word of the error}
create or replace function pg_temp.call(uid text, stmt text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform pg_temp.as_user(uid);
  execute 'set local role authenticated';
  begin execute 'select to_jsonb(' || stmt || ')' into r;
  exception when others then execute 'reset role'; return jsonb_build_object('error', split_part(sqlerrm, ':', 1), 'state', sqlstate); end;
  execute 'reset role';
  return r;
end $$;
-- payload for a store with no counted equipment, healthy alarm
create or replace function pg_temp.pl(store text, client text, extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('client_id', client, 'store_code', store, 'p6', '{"good":0,"dmg":0,"miss":0}'::jsonb, 'co2', '{"good":0,"dmg":0,"miss":0}'::jsonb,
    'fs', '{"good":0,"dmg":0,"miss":0}'::jsonb, 'hc', '{"ok":0}'::jsonb, 'al', '{"battery":"good","detectors":"good","mcp":"good","sounders":"working"}'::jsonb,
    'fp', '{"available":false}'::jsonb) || extra $$;
create or replace function pg_temp.send(uid text, p jsonb) returns jsonb language sql as $$ select pg_temp.call(uid, format('public.submit_inspection(%L::jsonb)', p)) $$;
\set ADMIN '00000000-0000-0000-0000-00000000000a'
\set TECH2 '00000000-0000-0000-0000-000000000002'
\set TECH3 '00000000-0000-0000-0000-000000000003'
\set T1 '00000000-0000-0000-0000-0000000039a1'
\set T2 '00000000-0000-0000-0000-0000000039a2'
\set T3 '00000000-0000-0000-0000-0000000039a3'
\set TM '00000000-0000-0000-0000-0000000039a5'
begin;

-- ════ 1. teams: names and candidates ════
select id as zra from public.zones where code = 'ZR-A' \gset
select id as zrb from public.zones where code = 'ZR-B' \gset
insert into auth.users values (:'T1', 't39-1@fs.local'), (:'T2', 't39-2@fs.local'), (:'T3', 't39-3@fs.local'), (:'TM', 't39-m@fs.local');
insert into public.staff(full_name, username, role, auth_user_id, zone_id) values ('T39 Lead', 't39lead', 'custom', :'T1', :'zra') returning id as t1 \gset
insert into public.staff(full_name, username, role, auth_user_id, zone_id) values ('T39 Zone A', 't39za', 'custom', :'T2', :'zra') returning id as t2 \gset
insert into public.staff(full_name, username, role, auth_user_id, zone_id) values ('T39 Zone B', 't39zb', 'custom', :'T3', :'zrb') returning id as t3 \gset
insert into public.staff(full_name, username, role, auth_user_id, zone_id) values ('T39 Manager', 't39tm', 'custom', :'TM', :'zra') returning id as tm \gset
insert into public.staff(full_name, username, role, zone_id, active) values ('T39 Left the company', 't39off', 'custom', :'zra', false) returning id as toff \gset
insert into public.staff(full_name, username, role) values ('T39 No zone', 't39nz', 'custom') returning id as tnz \gset
select pg_temp.as_user(:'ADMIN');
set role authenticated;
select public.save_team(jsonb_build_object('name', 'T39-EL', 'department', 'electrical', 'reason', 'test team')) as el \gset
select public.save_team(jsonb_build_object('name', 'T39-RF', 'department', 'refrigeration', 'reason', 'test team')) as rf \gset
select public.add_team_member(jsonb_build_object('team_id', :'el', 'staff_id', :'t1', 'role', 'lead', 'reason', 'lead'));
select public.add_team_member(jsonb_build_object('team_id', :'el', 'staff_id', :'t3', 'reason', 'zone B member'));
select public.remove_team_member(jsonb_build_object('team_id', :'el', 'staff_id', :'t3', 'reason', 'left'));
select public.add_team_member(jsonb_build_object('team_id', :'rf', 'staff_id', :'tnz', 'reason', 'fridge member'));
select (public.save_access_role(jsonb_build_object('code', 't39_tm', 'name_ar', 'فرق', 'name_en', 'Teams', 'reason', 'manages teams',
  'permissions', jsonb_build_array(jsonb_build_object('code', 'team.manage')),
  'scopes', jsonb_build_array(jsonb_build_object('kind', 'dept', 'value', 'electrical'), jsonb_build_object('kind', 'zone', 'value', :'zra'))))->>'id') as role_tm \gset
select public.set_staff_access(jsonb_build_object('staff_id', :'tm', 'roles', jsonb_build_array(:'role_tm'), 'reason', 'team manager'));
reset role;

select pg_temp.call(:'TM', 'public.team_people()') as r \gset
select pg_temp.expect((:'r'::jsonb #>> array['people', :'t1', 'name']) = 'T39 Lead', 'a team manager reads the name of a member');
select pg_temp.expect((:'r'::jsonb #>> array['people', :'t3', 'name']) = 'T39 Zone B', 'and of someone who left the team (history)');
select pg_temp.expect((:'r'::jsonb -> 'candidates' -> :'el') ? :'t2', 'a person of their zone can be picked');
select pg_temp.expect(not (:'r'::jsonb -> 'candidates' -> :'el') ?| array[:'t1', :'t3', :'tm', :'toff', :'tnz'],
  'not offered: a current member, another zone, themselves, a deactivated person, a person without a zone');
select pg_temp.expect(not (:'r'::jsonb -> 'candidates') ? :'rf' and not (:'r'::jsonb -> 'people') ? :'tnz', 'a team of another department stays invisible (no names, no candidates)');
select pg_temp.expect(not exists (select 1 from jsonb_each(:'r'::jsonb -> 'people') x, jsonb_object_keys(x.value) k where k not in ('name', 'role', 'active')), 'only name, role and state are returned (no phone, e-mail or username)');
-- exactly the people add_team_member accepts: compare with the real rule for everybody
select pg_temp.as_user(:'TM');
select pg_temp.expect((select coalesce(array_agg(s.id::text order by s.id), '{}') from public.staff s, public.teams t where t.id = :'el' and s.active and s.role::text <> 'admin'
    and not exists (select 1 from public.team_members m where m.team_id = t.id and m.staff_id = s.id and m.left_at is null) and public._team_can(t, s.id, 'member'))
  = (select array_agg(x order by x::uuid) from jsonb_array_elements_text(:'r'::jsonb -> 'candidates' -> :'el') x), 'the list is exactly what add_team_member() accepts');
select pg_temp.expect(pg_temp.call(:'TM', format('public.add_team_member(jsonb_build_object(''team_id'', %L, ''staff_id'', %L, ''reason'', ''picked''))', :'el', :'t2')) ->> 'error' is null, 'and adding the person works');
-- lead: nobody while the setting is off, their zone when on
select pg_temp.call(:'T1', 'public.team_people()') as r \gset
select pg_temp.expect((:'r'::jsonb #>> array['people', :'t2', 'name']) = 'T39 Zone A' and jsonb_array_length(:'r'::jsonb -> 'candidates' -> :'el') = 0, 'a lead reads the names of the team; nobody to add while the setting is off');
update public.team_settings set leads_manage_members = true;
select pg_temp.call(:'T1', 'public.team_people()') as r \gset
select pg_temp.expect((:'r'::jsonb -> 'candidates' -> :'el') ? :'tm' and not (:'r'::jsonb -> 'candidates' -> :'el') ?| array[:'t3', :'t1', :'tnz'], 'with the setting on a lead can pick people of their own zones only');
-- plain member / outsider / admin / anon
select pg_temp.call(:'T2', 'public.team_people()') as r \gset
select pg_temp.expect((:'r'::jsonb -> 'people') ? :'t1' and jsonb_array_length(:'r'::jsonb -> 'candidates' -> :'el') = 0, 'a plain member reads team names and can add nobody');
select pg_temp.expect(pg_temp.call(:'T3', 'public.team_people()') = '{"people": {}, "candidates": {}}'::jsonb, 'someone in no team gets nothing');
select pg_temp.call(:'ADMIN', 'public.team_people()') as r \gset
select pg_temp.expect((:'r'::jsonb -> 'candidates' -> :'rf') ?& array[:'t1', :'t2', :'t3'] and not (:'r'::jsonb -> 'candidates' -> :'rf') ?| array[:'toff', :'tnz'], 'the admin can pick any active person not already in the team');
select pg_temp.expect(not has_function_privilege('anon', 'public.team_people()', 'execute') and not has_function_privilege('anon', 'public.my_fire_issues()', 'execute')
  and not has_function_privilege('anon', 'public.work_on_issue(uuid, public.issue_status, text)', 'execute'), 'nothing is open without signing in');
select pg_temp.expect((select count(*) from public.role_permissions where permission = 'team.manage' and role_id <> :'role_tm') = 0, 'the migration grants nobody anything');

-- ════ 2. inspections done offline ════
insert into public.stores(store_code, name) select 'OF' || i, 'Offline test ' || i from generate_series(1, 9) i;
insert into public.store_equipment(store_code) select 'OF' || i from generate_series(1, 9) i;
update public.stores set assigned_tech_id = (select id from public.staff where auth_user_id = :'TECH2') where store_code like 'OF_';
select pg_temp.send(:'TECH2', pg_temp.pl('OF1', 'cccccccc-0000-4000-8000-000000000001'));
select pg_temp.expect((select inspection_date = public.cairo_today() and week_start = public.week_start_of(public.cairo_today()) and performed_at is null from public.inspections where store_code = 'OF1'),
  'old app / sent directly: today, as before');
select pg_temp.send(:'TECH2', pg_temp.pl('OF2', 'cccccccc-0000-4000-8000-000000000002', jsonb_build_object('offline_seconds', 3 * 86400)));
select pg_temp.expect((select inspection_date = public.cairo_today() - 3 and week_start = public.week_start_of(public.cairo_today() - 3)
    and abs(extract(epoch from performed_at - (now() - interval '3 days'))) < 5 and submitted_at > now() - interval '1 minute' from public.inspections where store_code = 'OF2'),
  'sent 3 days later: the day and week of the work; submitted_at is the sending time');
select pg_temp.expect((select inspection_code like 'INS-' || to_char(public.cairo_today() - 3, 'YYMMDD') || '-%' from public.inspections where store_code = 'OF2'), 'the code carries the day of the work');
select pg_temp.expect((pg_temp.send(:'TECH2', pg_temp.pl('OF2', 'cccccccc-0000-4000-8000-000000000002', '{"offline_seconds": 400000}')) ->> 'replayed')::boolean
  and (select count(*) = 1 and bool_and(inspection_date = public.cairo_today() - 3) from public.inspections where store_code = 'OF2'), 'sending the same one again changes nothing');
-- week rules follow the day of the work
select pg_temp.send(:'TECH2', pg_temp.pl('OF3', 'cccccccc-0000-4000-8000-000000000003', '{"offline_seconds": 604800}'));
select pg_temp.expect((select week_start = public.week_start_of(public.cairo_today()) - 7 from public.inspections where store_code = 'OF3'), 'exactly 7 days: last week');
select pg_temp.expect(pg_temp.send(:'TECH2', pg_temp.pl('OF3', 'cccccccc-0000-4000-8000-000000000031')) ->> 'error' is null, 'this week is still free for the branch');
select pg_temp.expect(pg_temp.send(:'TECH2', pg_temp.pl('OF3', 'cccccccc-0000-4000-8000-000000000032', '{"offline_seconds": 604800}')) ->> 'error' = 'DUPLICATE_WEEK', 'a second one for last week is refused');
select pg_temp.expect(pg_temp.send(:'TECH2', pg_temp.pl('OF3', 'cccccccc-0000-4000-8000-000000000033')) ->> 'error' = 'DUPLICATE_WEEK', 'and a second one for this week too');
-- values that make no sense keep the old behaviour
select pg_temp.send(:'TECH2', pg_temp.pl('OF4', 'cccccccc-0000-4000-8000-000000000004', '{"offline_seconds": 691200}'));
select pg_temp.expect((select inspection_date = public.cairo_today() and performed_at < now() - interval '7 days' from public.inspections where store_code = 'OF4'), 'more than 7 days: today''s date, the reported time is kept');
select pg_temp.send(:'TECH2', pg_temp.pl('OF5', 'cccccccc-0000-4000-8000-000000000005', '{"offline_seconds": -86400}'));
select pg_temp.expect((select inspection_date = public.cairo_today() and performed_at is null from public.inspections where store_code = 'OF5'), 'a negative wait (a day in the future) is ignored');
select pg_temp.send(:'TECH2', pg_temp.pl('OF6', 'cccccccc-0000-4000-8000-000000000006', '{"offline_seconds": "3 days"}'));
select pg_temp.expect((select inspection_date = public.cairo_today() and performed_at is null from public.inspections where store_code = 'OF6'), 'text is ignored');
select pg_temp.send(:'TECH2', pg_temp.pl('OF7', 'cccccccc-0000-4000-8000-000000000007', '{"offline_seconds": 1e300}'));
select pg_temp.expect((select inspection_date = public.cairo_today() and performed_at is null from public.inspections where store_code = 'OF7'), 'an absurd number is ignored');
select pg_temp.expect(pg_temp.send(:'TECH3', pg_temp.pl('OF8', 'cccccccc-0000-4000-8000-000000000008', '{"offline_seconds": 60}')) ->> 'error' in ('STORE_NOT_ASSIGNED', 'STORE_NOT_FOUND'), 'the branch check is unchanged');
-- an archived week counts the late one
insert into public.weekly_snapshots(week_start, staff_id, discipline, staff_name, done, by_me, total, zones)
  select public.week_start_of(public.cairo_today()) - 7, s.id, 'fire', s.full_name,
    (select count(distinct i.store_code) from public.inspections i where i.tech_id = s.id
      and i.inspection_date between public.week_start_of(public.cairo_today()) - 7 and public.week_start_of(public.cairo_today()) - 1),
    (select count(distinct i.store_code) from public.inspections i where i.tech_id = s.id
      and i.inspection_date between public.week_start_of(public.cairo_today()) - 7 and public.week_start_of(public.cairo_today()) - 1),
    9, '{}' from public.staff s where auth_user_id = :'TECH2'
  on conflict (week_start, staff_id, discipline) do update
    set done = excluded.done, by_me = excluded.by_me, total = 9;
select pg_temp.send(:'TECH2', pg_temp.pl('OF9', 'cccccccc-0000-4000-8000-000000000009', '{"offline_seconds": 604800}'));
select pg_temp.expect((select w.done = n.c and w.by_me = n.c and n.c >= 2 and w.total = 9 from public.weekly_snapshots w,
    (select count(distinct store_code) c from public.inspections i join public.staff s on s.id = i.tech_id where s.auth_user_id = :'TECH2'
      and i.inspection_date between public.week_start_of(public.cairo_today()) - 7 and public.week_start_of(public.cairo_today()) - 1) n
  where w.week_start = public.week_start_of(public.cairo_today()) - 7 and w.discipline = 'fire' and w.staff_id = (select id from public.staff where auth_user_id = :'TECH2')),
  'an archived week counts the inspection that arrived late');
select pg_temp.expect((select count(*) = 1 from public.audit_logs l join public.inspections i on i.id::text = l.entity_id where l.action = 'late_inspection' and i.store_code = 'OF9'
    and (l.detail ->> 'offline_seconds')::int = 604800 and l.detail ->> 'week_start' = (public.week_start_of(public.cairo_today()) - 7)::text and l.actor_staff = i.tech_id),
  'an inspection counted in a past week is in the audit log');
select pg_temp.expect(not exists (select 1 from public.audit_logs l join public.inspections i on i.id::text = l.entity_id where l.action = 'late_inspection' and i.store_code in ('OF1', 'OF4', 'OF5')),
  'one of this week is not');

-- ════ 3. the assignee works on a fire issue ════
select id as f2 from public.staff where auth_user_id = :'TECH2' \gset
select id as f3 from public.staff where auth_user_id = :'TECH3' \gset
insert into public.issues(issue_code, store_code, equipment, description, priority) values ('ISS-T39-1', 'OF1', 'al', 'siren silent', 'high') returning id as i1 \gset
insert into public.issues(issue_code, store_code, equipment, description, priority) values ('ISS-T39-2', 'OF1', 'al', 'battery low', 'high') returning id as i2 \gset
select pg_temp.expect(pg_temp.call(:'TECH3', format('public.work_on_issue(%L, ''in_progress'')', :'i1')) ->> 'error' = 'ISSUE_NOT_FOUND', 'before assignment: not theirs');
select pg_temp.call(:'ADMIN', format('public.update_issue(%L, ''assigned'', %L, ''please fix'')', :'i1', :'f3'));
select pg_temp.call(:'TECH3', 'public.my_fire_issues()') as r \gset
select pg_temp.expect(jsonb_array_length(:'r') = 1 and :'r'::jsonb #>> '{0,issue_code}' = 'ISS-T39-1' and :'r'::jsonb #>> '{0,store_name}' = 'Offline test 1'
  and :'r'::jsonb #>> '{0,events,0,note}' = 'please fix', 'the assignee sees their issue with the branch and the admin''s note, even in a branch they do not cover');
select pg_temp.expect(not exists (select 1 from jsonb_array_elements(pg_temp.call(:'TECH2', 'public.my_fire_issues()')) x where x ->> 'id' = :'i1'), 'others do not get it in their list');
select pg_temp.expect(pg_temp.call(:'TECH2', format('public.work_on_issue(%L, ''resolved'', ''x'')', :'i1')) ->> 'error' = 'ISSUE_NOT_FOUND', 'nor can they work on it');
select pg_temp.expect(pg_temp.call(:'TECH3', format('public.work_on_issue(%L, ''resolved'')', :'i1')) ->> 'error' = 'RESOLUTION_NOTES_REQUIRED', 'finishing needs a note');
select pg_temp.expect(pg_temp.call(:'TECH3', format('public.work_on_issue(%L, ''resolved'', ''  '')', :'i1')) ->> 'error' = 'RESOLUTION_NOTES_REQUIRED', 'a blank note does not count');
select pg_temp.expect(pg_temp.call(:'TECH3', format('public.work_on_issue(%L, %L, ''x'')', :'i1', s)) ->> 'error' = 'INVALID_TRANSITION', 'the assignee cannot set: ' || s) from unnest(array['closed', 'open', 'assigned']) s;
select pg_temp.expect(pg_temp.call(:'TECH3', format('public.update_issue(%L, ''closed'', null, ''x'')', :'i1')) ->> 'error' = 'NOT_AUTHORIZED', 'the admin function stays with the admin');
select pg_temp.expect(pg_temp.call(:'TECH3', format('public.work_on_issue(%L, ''in_progress'')', :'i1')) ->> 'error' is null, 'the assignee starts');
select pg_temp.expect((select status = 'in_progress' from public.issues where id = :'i1'), 'the issue is in progress');
select pg_temp.expect(pg_temp.call(:'TECH3', format('public.work_on_issue(%L, ''in_progress'')', :'i1')) ->> 'error' = 'INVALID_TRANSITION', 'starting twice is refused');
select pg_temp.expect(pg_temp.call(:'TECH3', format('public.work_on_issue(%L, ''in_progress'', ''waiting for a part'')', :'i1')) ->> 'error' is null, 'a comment while working');
select pg_temp.expect(pg_temp.call(:'TECH3', format('public.work_on_issue(%L, ''resolved'', ''siren replaced'')', :'i1')) ->> 'error' is null, 'the assignee finishes');
select pg_temp.expect((select status = 'resolved' and resolved_by = :'f3' and resolved_at is not null and resolution_notes = 'siren replaced' and assigned_to = :'f3' from public.issues where id = :'i1'), 'with who, when and how');
select pg_temp.expect((select array_agg(to_status::text || coalesce(':' || note, '') order by id) = array['assigned:please fix', 'in_progress', 'in_progress:waiting for a part', 'resolved:siren replaced']
  from public.issue_events where issue_id = :'i1'), 'every step is in the history');
select pg_temp.expect(exists (select 1 from public.notifications n join public.staff s on s.id = n.recipient_id where n.issue_id = :'i1' and s.auth_user_id = :'ADMIN' and n.body like '%siren replaced%'), 'the admin is told');
select pg_temp.expect(pg_temp.call(:'TECH3', format('public.work_on_issue(%L, ''in_progress'', ''again'')', :'i1')) ->> 'error' = 'INVALID_TRANSITION', 'a finished issue is reopened by the admin only');
select pg_temp.expect(pg_temp.call(:'ADMIN', format('public.update_issue(%L, ''closed'')', :'i1')) ->> 'error' is null, 'the admin closes it');
select pg_temp.call(:'ADMIN', format('public.update_issue(%L, ''assigned'', %L)', :'i2', :'f3'));
select pg_temp.call(:'ADMIN', format('public.update_issue(%L, ''assigned'', %L)', :'i2', :'f2'));
select pg_temp.expect(pg_temp.call(:'TECH3', format('public.work_on_issue(%L, ''in_progress'')', :'i2')) ->> 'error' = 'ISSUE_NOT_FOUND', 'after reassignment the previous person has no access');
update public.staff set active = false where id = :'f2';
select pg_temp.expect(pg_temp.call(:'TECH2', format('public.work_on_issue(%L, ''in_progress'')', :'i2')) ->> 'error' = 'NOT_AUTHORIZED' and pg_temp.call(:'TECH2', 'public.my_fire_issues()') = '[]'::jsonb, 'a deactivated person can do nothing');
rollback;

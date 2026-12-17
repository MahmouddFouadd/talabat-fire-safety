-- ═══════════════════════════════════════════════════════════════════
-- READ-ONLY preflight — merge of branch DS_CITYSTARS2 into DS72 ("City Stars 2 Rabwa Mall (DS72)")
-- Changes nothing. Run in the Supabase SQL editor and send the result back before the merge script.
-- One row per table that mentions either branch, with counts for both codes.
-- ═══════════════════════════════════════════════════════════════════
with c as (select 'DS_CITYSTARS2'::text as src, 'DS72'::text as dst)
select 'stores' as tbl,
       (select count(*) from stores, c where store_code = c.src) as src_rows,
       (select count(*) from stores, c where store_code = c.dst) as dst_rows,
       (select string_agg(store_code || ' | ' || name || ' | active=' || active || ' | zone=' || coalesce((select code from zones z where z.id = s.zone_id), '?')
                          || ' | tech=' || coalesce(assigned_tech_id::text, '-'), E'\n' order by store_code)
          from stores s, c where store_code in (c.src, c.dst)) as detail
union all select 'assets (all)',
       (select count(*) from assets, c where store_code = c.src), (select count(*) from assets, c where store_code = c.dst),
       (select string_agg(label || case when active then '' else ' (inactive)' end, ', ' order by type_code, number) from assets, c where store_code = c.src)
union all select 'assets — same type+number at both (would block the move)',
       (select count(*) from assets a, c where a.store_code = c.src and exists (select 1 from assets b where b.store_code = c.dst and b.type_code = a.type_code and b.number = a.number)), null, null
union all select 'asset_faults', (select count(*) from asset_faults, c where store_code = c.src), (select count(*) from asset_faults, c where store_code = c.dst),
       (select string_agg(status || '=' || n, ', ') from (select status, count(*) n from asset_faults, c where store_code = c.src group by status) x)
union all select 'asset_maintenance', (select count(*) from asset_maintenance, c where store_code = c.src), (select count(*) from asset_maintenance, c where store_code = c.dst), null
union all select 'asset_audits', (select count(*) from asset_audits, c where store_code = c.src), (select count(*) from asset_audits, c where store_code = c.dst), null
union all select 'checklist_audits', (select count(*) from checklist_audits, c where store_code = c.src), (select count(*) from checklist_audits, c where store_code = c.dst), null
union all select 'notifications', (select count(*) from notifications, c where store_code = c.src), (select count(*) from notifications, c where store_code = c.dst), null
union all select 'staff.branch_code (branch managers)', (select count(*) from staff, c where branch_code = c.src), (select count(*) from staff, c where branch_code = c.dst),
       (select string_agg(full_name || ' (' || role || ')', ', ') from staff, c where branch_code = c.src)
union all select 'manager_scopes (store rows)', (select count(*) from manager_scopes, c where kind = 'store' and value = c.src), (select count(*) from manager_scopes, c where kind = 'store' and value = c.dst), null
union all select 'FIRE: inspections', (select count(*) from inspections, c where store_code = c.src), (select count(*) from inspections, c where store_code = c.dst), null
union all select 'FIRE: issues', (select count(*) from issues, c where store_code = c.src), (select count(*) from issues, c where store_code = c.dst), null
union all select 'FIRE: store_equipment', (select count(*) from store_equipment, c where store_code = c.src), (select count(*) from store_equipment, c where store_code = c.dst),
       (select 'src: p6=' || p6_qty || ' co2=' || co2_qty || ' fs=' || fs_qty || ' hc=' || hc_total from store_equipment, c where store_code = c.src)
union all select 'FIRE: store_items', (select count(*) from store_items, c where store_code = c.src), (select count(*) from store_items, c where store_code = c.dst), null
union all select 'audit_logs mentioning either', (select count(*) from audit_logs, c where entity_id = c.src), (select count(*) from audit_logs, c where entity_id = c.dst), null;

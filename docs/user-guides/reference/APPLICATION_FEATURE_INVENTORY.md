# جرد وظائف التطبيق

> الإصدار الموثّق: 1.27.0 (`e804c77`) — تاريخ الإعداد: 2026-12-23 — المصدر: كود المستودع + تجربة على نسخة محلية ببيانات تجريبية. الإنتاج اتراجع بالقراءة فقط.
>
> **بعد المراجعة:** الملف بيوصف 1.27.0. اللي اتغيّر في 1.28.0 مكتوب في `../fixes-1.28.0/README.md`. ملفات الأدلة الكبيرة (العروض والـ PDF والصور) متسلّمة برّه المستودع، فأي إشارة ليها هنا مش رابط لملف موجود في GitHub.

## الشاشات

| الكود | الشاشة | المسار | الملف | الأدوار | الجداول | RPC | الحالة | اتأكدت فين |
|---|---|---|---|---|---|---|---|---|
| SCR-001 | شاشة الدخول | مشترك | `src/pages/Login.tsx` | admin، technician، branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom | staff، staff_pins، pin_attempts، app_settings، audit_logs | public_settings، login_email، pin_check | Implemented & Verified | Local |
| SCR-002 | تغيير كلمة المرور الإجباري | مشترك | `src/pages/ChangePassword.tsx` | admin، technician، branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom | — | — | Implemented & Verified | Local |
| SCR-003 | القوائم وشريط التطبيق | مشترك | `src/components/Shell.tsx` | admin، technician، branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom | staff، notifications، team_members، team_settings | my_access، dashboard_summary | Implemented & Verified | Local |
| SCR-004 | نافذة تعيين PIN | مشترك | `src/components/PinDialog.tsx` | admin، technician، branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom | staff_pins، audit_logs | my_pin_status، set_my_pin، clear_my_pin، admin_set_pin | Implemented & Verified | Local |
| SCR-005 | شريط التحديث | مشترك | `src/components/UpdateBanner.tsx` | admin، technician، branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom | — | — | Implemented but Not Fully Verified | الكود فقط |
| SCR-006 | شريط الفلاتر المشترك | مشترك | `src/components/FilterBar.tsx` | admin، branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom | departments، zones، stores | — | Implemented & Verified | Local |
| SCR-007 | الصور: الرفع والعرض | مشترك | `src/components/Photos.tsx` | admin، branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom / photos.view، photos.upload | asset_photos | — | Implemented & Verified | Local |
| SCR-008 | عناصر مشتركة | مشترك | `src/components/ui.tsx` | admin، technician، branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom | — | — | Implemented & Verified | Local |
| SCR-009 | الشغل بدون إنترنت | مشترك | `src/lib/offline.ts` | admin، technician | inspections | submit_inspection | Implemented & Verified | Local |
| SCR-010 | الإشعارات | /inbox | `src/pages/maint/Inbox.tsx` | admin، technician، branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom | notifications | mark_notifications_read | Implemented & Verified | Local |
| SCR-011 | لوحة المتابعة | /admin | `src/pages/admin/Dashboard.tsx` | admin | dashboard_layouts، stores، inspections، issues، assets، asset_faults، notifications، departments، zones | dashboard_summary، maint_dashboard، weekly_achievement، save_dashboard_layout، set_default_dashboard_layout، delete_dashboard_layout، search_equipment | Implemented & Verified | Local |
| SCR-012 | الفروع | /admin/stores | `src/pages/admin/Stores.tsx` | admin | stores، v_store_status، store_equipment، zones، staff، audit_logs | admin_delete_store، admin_set_store_active، store_impact، log_event | Implemented & Verified | Local |
| SCR-013 | صفحة الفرع | /admin/branch/:code | `src/pages/admin/Places.tsx` | admin | v_store_status، zones، staff، zone_technicians، assets، asset_faults، departments | maintenance_due | Implemented & Verified | Local |
| SCR-014 | المناطق | /admin/zones | `src/pages/admin/Zones.tsx` | admin | zones، stores، v_store_status، zone_technicians، fire_staff_zones | admin_delete_zone، dashboard_summary | Implemented & Verified | Local |
| SCR-015 | صفحة المنطقة | /admin/zone/:id | `src/pages/admin/Places.tsx` | admin | zones، v_store_status، staff، zone_technicians، asset_faults، assets | — | Implemented & Verified | Local |
| SCR-016 | إعداد المعدات | /admin/equipment | `src/pages/admin/Equipment.tsx` | admin | stores، store_equipment، store_items، equipment_types، zones | — | Implemented & Verified | Local |
| SCR-017 | المستخدمين | /admin/staff | `src/pages/admin/Staff.tsx` | admin | staff، zones، stores، zone_technicians، fire_staff_zones، staff_pins، audit_logs | admin_pin_list، admin_set_pin، my_pin_status، revoke_user_sessions | Implemented & Verified | Local |
| SCR-018 | الفرق | /teams | `src/pages/admin/Teams.tsx` | admin، branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom / team.manage | teams، team_members، team_settings، staff، departments | save_team، add_team_member، remove_team_member | Implemented & Verified | Local |
| SCR-019 | إنجاز الأسبوع | /admin/weekly | `src/pages/admin/Weekly.tsx` | admin | weekly_snapshots، inspections، stores، assets، asset_audits، asset_maintenance، zone_technicians، departments | weekly_achievement، capture_weekly_snapshots | Implemented & Verified | Local |
| SCR-020 | الأعطال | /admin/issues | `src/pages/admin/Issues.tsx` | admin | issues، issue_events، stores، staff، zones، equipment_types، inspections، inspection_items، notifications، audit_logs | update_issue، admin_delete_issue، dashboard_summary، admin_delete_inspection | Implemented & Verified | Local |
| SCR-021 | سجل الفحوصات | /admin/inspections | `src/pages/admin/Inspections.tsx` | admin | inspections، inspection_items، equipment_types، staff، zones، audit_logs | admin_delete_inspection، log_event | Implemented & Verified | Local |
| SCR-022 | فحوصاتي | /tech/history | `src/pages/admin/Inspections.tsx` | admin، technician | inspections، inspection_items، equipment_types | admin_delete_inspection | Implemented & Verified | Local |
| SCR-023 | حالة المعدات | /admin/reports | `src/pages/admin/Reports.tsx` | admin | inspections، inspection_items، equipment_types | admin_delete_inspection | Implemented & Verified | Local |
| SCR-024 | فروعي | /tech | `src/pages/tech/MyStores.tsx` | admin، technician | stores، store_equipment، store_items، equipment_types، inspections، issues، fire_staff_zones، app_settings | submit_inspection، my_pin_status، set_my_pin، clear_my_pin | Implemented & Verified | Local |
| SCR-025 | تنفيذ فحص السلامة | /tech/inspect/:code | `src/pages/tech/Inspect.tsx` | admin، technician | stores، store_equipment، store_items، equipment_types، app_settings، inspections، inspection_items، issues، notifications، audit_logs | submit_inspection | Implemented & Verified | Local |
| SCR-026 | تفاصيل فحص السلامة | مشترك | `src/components/InspectionDetail.tsx` | admin، technician | inspections، inspection_items، issues، audit_logs | admin_delete_inspection | Implemented & Verified | Local |
| SCR-027 | فرعي (مدير الفرع) | /m | `src/pages/maint/Home.tsx` | branch_manager | assets، asset_faults، stores، zones، zone_technicians | search_equipment، maintenance_due، weekly_achievement | Implemented & Verified | Local |
| SCR-028 | منطقتي (فني تبريد / تكييف) | /m | `src/pages/maint/Home.tsx` | refrigeration_tech، ac_tech | assets، asset_faults، stores، zones، zone_technicians، departments | maintenance_due، weekly_achievement، search_equipment | Implemented & Verified | Local |
| SCR-029 | متابعة الصيانة (مدير الصيانة) | /m | `src/pages/maint/Home.tsx` | maintenance_manager | asset_faults، checklist_audits، app_settings، manager_scopes | maintenance_due، my_team، search_equipment | Implemented & Verified | Local |
| SCR-030 | شغلي (دور مخصّص) | /m | `src/pages/maint/Home.tsx` | custom | asset_faults، assets، stores | my_access، search_equipment | Implemented & Verified | Local |
| SCR-031 | البحث السريع عن معدة | مشترك | `src/components/QuickEquipmentSearch.tsx` | branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom، admin / equipment.view، equipment.history | assets، stores، asset_types | search_equipment | Implemented & Verified | Local |
| SCR-032 | بلّغ عن عطل | /faults/new | `src/pages/maint/ReportFault.tsx` | branch_manager، admin / faults.report | asset_faults، asset_fault_events، asset_photos، notifications، assets | report_fault | Implemented & Verified | Local |
| SCR-033 | الأعطال | /faults | `src/pages/maint/Faults.tsx` | admin، branch_manager، refrigeration_tech، ac_tech، maintenance_manager / faults.view | asset_faults، stores، zones، departments، asset_types | — | Implemented & Verified | Local |
| SCR-034 | صفحة العطل | /faults/:id | `src/pages/maint/Faults.tsx` | admin، branch_manager، refrigeration_tech، ac_tech، maintenance_manager / faults.view | asset_faults، asset_fault_events، asset_photos، asset_maintenance، notifications، app_settings | update_fault، add_repair، review_fault_close، assign_fault، eligible_assignees | Implemented & Verified | Local |
| SCR-035 | تسجيل الصيانة / المراجعة | /service/:id | `src/pages/maint/Service.tsx` | admin، refrigeration_tech، ac_tech / maintenance.perform، audits.perform | asset_audits، asset_maintenance، asset_photos، assets، departments | submit_asset_audit، add_periodic_maintenance | Implemented & Verified | Local |
| SCR-036 | تاريخ المعدة | /asset/:id | `src/pages/maint/AssetHistory.tsx` | admin، branch_manager، refrigeration_tech، ac_tech، maintenance_manager / equipment.history، equipment.view | assets، asset_faults، asset_fault_events، asset_maintenance، asset_audits، checklist_audits، asset_transfers، asset_photos | asset_overview، asset_timeline، transfer_asset، asset_history_full | Implemented & Verified | Local |
| SCR-037 | تاريخ الوحدة — العرض البديل | /asset/:id | `src/pages/maint/AssetHistory.tsx` | admin، branch_manager، refrigeration_tech، ac_tech، maintenance_manager / equipment.history، equipment.view | assets، asset_faults، asset_maintenance، asset_audits، checklist_audits، asset_transfers | asset_history_full، transfer_asset | Implemented but Not Fully Verified | الكود فقط |
| SCR-038 | بحث المعدات | /equipment-search | `src/pages/maint/EquipmentSearch.tsx` | admin، branch_manager، refrigeration_tech، ac_tech، maintenance_manager / equipment.view، equipment.history | assets، stores، zones، asset_types، departments، asset_faults | search_equipment | Implemented & Verified | Local |
| SCR-039 | الصيانة الوقائية المستحقة | /due | `src/pages/admin/Due.tsx` | admin، maintenance_manager / maintenance.view | assets، maintenance_plans، asset_plan_overrides، asset_audits، asset_maintenance، checklist_audits | maintenance_due | Implemented & Verified | Local |
| SCR-040 | أداء الفنيين | /performance | `src/pages/admin/Performance.tsx` | admin، maintenance_manager / reports.performance | asset_fault_events، asset_faults، asset_audits، asset_maintenance، zone_technicians، teams، team_members | tech_performance | Implemented & Verified | Local |
| SCR-041 | الفحوصات | /audits | `src/pages/audits/Audits.tsx` | admin، branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom / audits.view، audits.perform | checklist_audits | — | Implemented & Verified | Local |
| SCR-042 | فحص جديد | /audits/new | `src/pages/audits/Audits.tsx` | admin، refrigeration_tech، ac_tech / audits.perform | stores، assets، audit_templates، audit_template_items | save_checklist_audit | Implemented & Verified | Local |
| SCR-043 | تعبئة الفحص | مشترك | `src/pages/audits/Audits.tsx` | admin، refrigeration_tech، ac_tech / audits.perform | checklist_audits، checklist_audit_events، asset_photos، asset_faults، asset_fault_events، notifications، app_settings | save_checklist_audit | Implemented & Verified | Local |
| SCR-044 | صفحة الفحص والمراجعة | /audits/:id | `src/pages/audits/Audits.tsx` | admin، branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom / audits.view، audits.perform | checklist_audits، checklist_audit_events، asset_photos | review_checklist_audit، save_checklist_audit | Implemented & Verified | Local |
| SCR-045 | قوالب الفحص | /admin/audit-templates | `src/pages/admin/AuditTemplates.tsx` | admin / audits.templates | audit_templates، audit_template_items، departments، asset_types | save_audit_template، delete_audit_template | Implemented & Verified | Local |
| SCR-046 | إعدادات الصيانة والمرافق | /admin/maintenance-settings | `src/pages/admin/MaintenanceSettings.tsx` | admin | app_settings، departments، maintenance_plans، asset_plan_overrides، manager_scopes، stores، audit_logs، asset_types، assets، staff، zones، zone_technicians | save_maintenance_plan، delete_maintenance_plan، admin_reset_settings، admin_set_store_active، store_impact | Implemented & Verified | Local |
| SCR-047 | فترات الصيانة الوقائية | /plans | `src/pages/admin/MaintenanceSettings.tsx` | admin / maintenance.plans | maintenance_plans، asset_types، departments، audit_logs | save_maintenance_plan، delete_maintenance_plan | Implemented & Verified | Local |
| SCR-048 | معدات التبريد والتكييف | /admin/assets | `src/pages/admin/Assets.tsx` | admin / equipment.catalog، equipment.register، equipment.edit، equipment.activate | assets، asset_types، departments، stores، zones، asset_transfers | admin_delete_asset | Implemented & Verified | Local |
| SCR-049 | فنيين المناطق | /admin/assets?tab=techs | `src/pages/admin/Assets.tsx` | admin | zone_technicians، zones، staff، departments | — | Implemented & Verified | Local |
| SCR-050 | دليل المعدات | /admin/assets?tab=catalog | `src/pages/admin/Catalog.tsx` | admin / equipment.catalog | asset_types، departments | — | Implemented & Verified | Local |
| SCR-051 | خطط الصيانة (تبويب) | /admin/assets?tab=plans | `src/pages/admin/Assets.tsx` | admin | maintenance_plans، asset_types | — | Implemented & Verified | Local |
| SCR-052 | إعدادات الأقسام | /admin/maintenance-settings | `src/pages/admin/MaintenanceSettings.tsx` | admin | departments، zone_technicians، asset_types | — | Implemented & Verified | Local |
| SCR-053 | لوحات المعدات (QR) | /admin/labels | `src/pages/admin/Labels.tsx` | admin / labels.print،  | assets، stores، label_templates، label_defaults، label_type_defaults، label_settings | label_data، save_label_template، archive_label_template، set_label_default | Implemented & Verified | Local |
| SCR-054 | مصمم الملصقات | مشترك | `src/pages/admin/Labels.tsx` | admin / labels.templates | label_templates، audit_logs | save_label_template | Implemented & Verified | Local |
| SCR-055 | نقل الوحدة | /asset/:id | `src/pages/maint/AssetHistory.tsx` | admin / equipment.edit، equipment.history، equipment.view | assets، asset_transfers، asset_faults، stores، audit_logs | transfer_asset | Implemented & Verified | Local |
| SCR-056 | فتح رابط QR | /u/:id | `src/App.tsx` | admin، branch_manager، refrigeration_tech، ac_tech، maintenance_manager / equipment.history، equipment.view | assets | asset_overview | Implemented & Verified | Local |
| SCR-057 | الإعدادات | /admin/settings | `src/pages/admin/Settings.tsx` | admin | app_settings، equipment_types، store_items، zones، staff، stores، store_equipment، inspections، inspection_items، issues، issue_events، audit_logs | admin_reset_settings، admin_delete_equipment_type، log_event | Implemented & Verified | Local |
| SCR-058 | الأدوار | /admin/access | `src/pages/admin/Access.tsx` | admin | access_roles، role_permissions، role_scopes، staff_roles، staff، permissions، audit_logs | save_access_role | Implemented & Verified | Local |
| SCR-059 | محرر الصلاحيات والنطاقات | مشترك | `src/pages/admin/Access.tsx` | admin | permissions، role_permissions، role_scopes، staff_permissions، staff_scopes، departments، zones، stores، teams، asset_types، assets | save_access_role، set_staff_access | Implemented & Verified | Local |
| SCR-060 | صلاحيات المستخدمين | /admin/access | `src/pages/admin/Access.tsx` | admin | staff، staff_roles، staff_permissions، staff_scopes، access_roles، permissions، audit_logs | set_staff_access، access_preview، access_check | Implemented & Verified | Local |
| SCR-061 | سجل الصلاحيات | /admin/access | `src/pages/admin/Access.tsx` | admin | audit_logs، staff | access_history | Implemented & Verified | Local |
| SCR-062 | متابعة الإشعارات | /admin/notifications | `src/pages/admin/Notifications.tsx` | admin | notifications، staff | notification_overview | Implemented & Verified | Local |
| SCR-063 | سجل التدقيق | /admin/audit | `src/pages/admin/Audit.tsx` | admin | audit_logs، staff | — | Implemented & Verified | Local |

معنى «Verified» للشاشة: اتفتحت واتصوّرت وشغلها الأساسي اشتغل. مش معناها إن كل زر فيها اتجرّب باليد؛ راجع سجل الأدلة.

## الوظائف (Workflows)

| الكود | الوظيفة | بيبدأها | الشاشات | الحالة | الاختبار | الدليل |
|---|---|---|---|---|---|---|
| WF-01 | أول دخول لمستخدم جديد | مدير النظام ينشئ حساب الدخول ثم يبدأ المستخدم | المستخدمين، شاشة الدخول، تغيير كلمة المرور الإجباري، القوائم وشريط التطبيق | Implemented & Verified | M03، L | Complete-Application-Manual ش134 |
| WF-02 | تعيين PIN والدخول به | أي مستخدم له حساب دخول، أو مدير النظام لموظف | القوائم وشريط التطبيق، نافذة تعيين PIN، شاشة الدخول | Implemented & Verified | L01–L11 | Complete-Application-Manual ش136 |
| WF-03 | تسجيل الخروج | أي مستخدم؛ أو تلقائياً بعد عدم النشاط | القوائم وشريط التطبيق، شاشة الدخول | Implemented & Verified | L، H1 | Complete-Application-Manual ش138 |
| WF-04 | تخصيص لوحة المتابعة | مدير النظام | لوحة المتابعة | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش140 |
| WF-05 | فتح إشعار والتصرف فيه | النظام ينشئ الإشعار عند بلاغ أو تغيير حالة أو مراجعة، والمستلم يفتحه | الإشعارات، القوائم وشريط التطبيق، متابعة الإشعارات | Implemented & Verified | F07 | Complete-Application-Manual ش142 |
| WF-06 | إضافة فرع جديد | مدير النظام | الفروع، المستخدمين | Implemented & Verified | M01–M02 | Complete-Application-Manual ش232 |
| WF-07 | إيقاف فرع أو إعادة تفعيله | مدير النظام | الفروع | Implemented & Verified | M10 | Complete-Application-Manual ش234 |
| WF-08 | إضافة فني وإنشاء حساب دخوله | مدير النظام | المستخدمين، الفروع | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش236 |
| WF-09 | إضافة مدير فرع وحساب دخوله | مدير النظام | الفروع، المستخدمين | Implemented & Verified | M03 | Complete-Application-Manual ش238 |
| WF-10 | تعديل مستخدم أو نقله | مدير النظام | المستخدمين | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش240 |
| WF-11 | تغيير كلمة مرور مستخدم | مدير النظام | المستخدمين | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش242 |
| WF-12 | تعيين PIN لمستخدم | مدير النظام | المستخدمين | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش244 |
| WF-13 | إيقاف مستخدم ترك العمل | مدير النظام | الفروع، المستخدمين | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش246 |
| WF-14 | تعيين فني تبريد أو تكييف على منطقة | مدير النظام | المناطق، المستخدمين، صفحة المنطقة | Implemented but Not Fully Verified | اتجهزت ببيانات عن طريق السيرفر | Complete-Application-Manual ش248 |
| WF-15 | إنشاء فريق وإضافة أعضاء | مدير النظام | الفرق | Implemented & Verified | M11 | Complete-Application-Manual ش250 |
| WF-16 | تحديد كميات السلامة الأساسية للفروع | مدير النظام | إعداد المعدات | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش252 |
| WF-17 | الفحص الأسبوعي للسلامة من الحريق | فني السلامة لكل فرع متاح له، مرة واحدة من السبت إلى الجمعة بتوقيت القاهرة. | فروعي، تنفيذ فحص السلامة، الأعطال | Implemented & Verified | I01–I05 | Complete-Application-Manual ش342 |
| WF-18 | الفحص بدون إنترنت وقائمة الإرسال | فني فتح التطبيق وحمّل البيانات قبل انقطاع الإنترنت. | تنفيذ فحص السلامة، فروعي | Implemented & Verified | I07 | Complete-Application-Manual ش344 |
| WF-19 | دورة عطل الحريق من الفتح إلى القفل | النظام تلقائيًا عند إرسال فحص به مشكلة. | الأعطال | Implemented & Verified | I10 | Complete-Application-Manual ش346 |
| WF-20 | تكرار فحص فرع في نفس الأسبوع | مدير النظام فقط، وبسبب مكتوب. | تنفيذ فحص السلامة | Implemented & Verified | I06 | Complete-Application-Manual ش348 |
| WF-21 | مراجعة حالة المعدات وتصدير الفحوصات | مدير النظام. | حالة المعدات، سجل الفحوصات | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش350 |
| WF-22 | قاعدة الأسبوع وحالة التأخير | النظام يحسبها تلقائيًا في كل قراءة. | فروعي | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش352 |
| WF-23 | كيف تُسجل معدات الحريق: كميات وليست وحدات | المدير يسجل الكميات من «إعداد المعدات». | إعداد المعدات، تنفيذ فحص السلامة | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش354 |
| WF-24 | عطل تلاجة من البلاغ لحد الإغلاق باعتماد | مدير الفرع | بلّغ عن عطل، صفحة العطل، متابعة الصيانة (مدير الصيانة)، تاريخ المعدة | Implemented & Verified | F01–F18 | Complete-Application-Manual ش502 |
| WF-25 | عطل تكييف | مدير الفرع | بلّغ عن عطل، صفحة العطل | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش504 |
| WF-26 | إغلاق مباشر من الفني | مدير النظام يغيّر السياسة | صفحة العطل | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش506 |
| WF-27 | تسجيل إصلاح بصور | الفني | صفحة العطل، تاريخ المعدة | Implemented & Verified | F09 | Complete-Application-Manual ش508 |
| WF-28 | صيانة تكييف دورية | فني التكييف | منطقتي (فني تبريد / تكييف)، تسجيل الصيانة / المراجعة | Implemented & Verified | S03 | Complete-Application-Manual ش510 |
| WF-29 | مراجعة التلاجة الأسبوعية | فني التبريد | منطقتي (فني تبريد / تكييف)، تسجيل الصيانة / المراجعة | Implemented & Verified | S01–S02 | Complete-Application-Manual ش512 |
| WF-30 | البحث عن معدة | أي دور صيانة | البحث السريع عن معدة، بحث المعدات، تاريخ المعدة | Implemented & Verified | M06 | Complete-Application-Manual ش514 |
| WF-31 | مراجعة تاريخ المعدة ونقلها | أي دور صيانة | تاريخ المعدة | Implemented & Verified | F18، M05 | Complete-Application-Manual ش516 |
| WF-32 | متابعة الصيانة المستحقة | مدير الصيانة أو مدير النظام | الصيانة الوقائية المستحقة، تاريخ المعدة، تسجيل الصيانة / المراجعة | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش518 |
| WF-33 | إعادة فتح عطل | مدير النظام (أو مدير الصيانة لو الإعداد شغال) | الأعطال، صفحة العطل | Implemented & Verified | F16 | Complete-Application-Manual ش520 |
| WF-34 | إنشاء قالب فحص | مدير النظام أو حامل صلاحية القوالب | قوالب الفحص | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش612 |
| WF-35 | تنفيذ فحص وإرساله | فني التبريد أو فني التكييف أو مدير النظام | الفحوصات، فحص جديد، تعبئة الفحص | Implemented & Verified | A01–A03 | Complete-Application-Manual ش614 |
| WF-36 | حفظ مسودة وتكملتها | صاحب الفحص | تعبئة الفحص، الفحوصات | Implemented & Verified | A02 | Complete-Application-Manual ش616 |
| WF-37 | بند فيه مشكلة ← بلاغ عطل | صاحب الفحص | تعبئة الفحص، صفحة الفحص والمراجعة | Implemented & Verified | A03 | Complete-Application-Manual ش618 |
| WF-38 | مراجعة الفحص: اعتماد أو إرجاع | مدير النظام، أو مدير الصيانة في نطاقه لو «يراجع ويعتمد الفحوصات» مفعّل | الفحوصات، صفحة الفحص والمراجعة، تعبئة الفحص | Implemented & Verified | A04–A06 | Complete-Application-Manual ش620 |
| WF-39 | الجرد الأسبوعي القديم (asset_audits) — منفصل عن القوالب | الفني المدمج لقسم «جرد أسبوعي» أو «جرد أسبوعي + صيانة دورية» (التبريد افتراضيًا) أو مدير النظام؛ والسيرفر يقبل أيضًا المستخدم المخصّص الذي معه audits.perform في النطاق، لكن زر الخدمة في صفحة المعدة لا يظهر له فيفتحها بالرابط المباشر | تسجيل الصيانة / المراجعة، إعدادات الصيانة والمرافق | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش622 |
| WF-40 | ضبط واعتماد فترة صيانة | مدير النظام أو حامل maintenance.plans | إعدادات الصيانة والمرافق | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش624 |
| WF-41 | فترة خاصة لمعدة | مدير النظام | إعدادات الصيانة والمرافق | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش626 |
| WF-42 | تحديد نطاق مدير الصيانة | مدير النظام | إعدادات الصيانة والمرافق | Implemented & Verified | F12 | Complete-Application-Manual ش628 |
| WF-43 | تسجيل وحدة جديدة | مدير النظام أو من عنده «تسجيل معدات» مع «عرض المعدات» في نفس النطاق. | معدات التبريد والتكييف | Implemented & Verified | M04 | Complete-Application-Manual ش721 |
| WF-44 | طباعة وتركيب ملصق QR | مدير النظام أو من عنده labels.print (مع equipment.view لرؤية الفروع). | لوحات المعدات (QR) | Implemented but Not Fully Verified | Q (12 ملصق من الشاشة فقط) | Complete-Application-Manual ش723 |
| WF-45 | فتح وحدة من ملصق QR | أي موظف معه موبايل وحساب له صلاحية على الوحدة. | فتح رابط QR، تاريخ المعدة | Partially Implemented | Q01–Q02 (عيب بعد فتح التطبيق على نفس المتصفح) | Complete-Application-Manual ش725 |
| WF-46 | نقل وحدة لفرع آخر | مدير النظام أو من عنده equipment.edit في الفرعين. | نقل الوحدة، لوحات المعدات (QR) | Implemented & Verified | M05 | Complete-Application-Manual ش727 |
| WF-47 | إضافة نوع معدة جديد | مدير النظام أو من عنده equipment.catalog. | دليل المعدات، خطط الصيانة (تبويب) | Implemented & Verified | M15 | Complete-Application-Manual ش729 |
| WF-48 | تشغيل قسم الكهرباء | مدير النظام. | إعدادات الأقسام، دليل المعدات، معدات التبريد والتكييف، فنيين المناطق، لوحات المعدات (QR) | Implemented & Verified | M12، M13، M15–M18 | Complete-Application-Manual ش731 |
| WF-49 | تغيير إعداد عام | مدير النظام | الإعدادات، سجل التدقيق | Implemented & Verified | M07 | Complete-Application-Manual ش816 |
| WF-50 | إضافة نوع معدات لفحص السلامة | مدير النظام | الإعدادات، إعداد المعدات | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش818 |
| WF-51 | تنزيل نسخة من البيانات | مدير النظام | الإعدادات | Partially Implemented | H12 (ناقصة: 11 جدول) | Complete-Application-Manual ش820 |
| WF-52 | عمل دور ومنحه لمستخدم | مدير النظام | الأدوار، صلاحيات المستخدمين | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش822 |
| WF-53 | منع صلاحية أو تضييق نطاق مستخدم | مدير النظام | صلاحيات المستخدمين | Implemented but Not Fully Verified | مراجعة كود فقط | Complete-Application-Manual ش824 |
| WF-54 | متابعة الإشعارات غير المقروءة | مدير النظام | متابعة الإشعارات | Implemented & Verified | F06 | Complete-Application-Manual ش826 |

## وظائف مش موجودة في الإصدار ده

- تسجيل حساب ذاتي
- استعادة كلمة المرور بالإيميل أو SMS
- تغيير كلمة المرور لاحقاً بدون المدير
- معرفة الـ PIN القديم
- بصمة أو Face ID
- إجبار الموظف على تغيير PIN حدده المدير
- اختيار الخروج من جهاز واحد فقط
- سؤال تأكيد قبل الخروج
- مشاركة عرض مع مدير آخر
- عرض مختلف لكل قسم
- حفظ تلقائي
- تراجع خطوة بخطوة
- إشعار Push أو SMS أو إيميل
- حذف إشعار أو إرجاعه غير مقروء
- فلترة أو بحث في الإشعارات
- إيقاف أنواع معينة للمستخدم
- استيراد الفروع من Excel
- تغيير كود الفرع بعد الحفظ
- جدولة الإيقاف بتاريخ
- إرسال بيانات الدخول برسالة أو بريد تلقائيًا
- إنشاء المستخدم والحساب في خطوة واحدة
- تعيين عدة فروع لفني كهرباء دفعة واحدة
- ربط مدير واحد بأكثر من فرع من هذه الشاشة
- تغيير اسم المستخدم بعد إنشاء الحساب
- استعادة الموظف كلمته بنفسه من شاشة المستخدمين
- عرض الكلمة الحالية
- عرض الـ PIN الحالي
- نقل العهدة تلقائيًا لفني آخر
- تعيين مؤقت بتاريخ نهاية
- تغيير اسم الفريق أو حذفه
- فريق لقسم السلامة من الحريق
- إدارة فعلية من غير المدير بسبب قيد قراءة الموظفين
- استيراد من Excel
- تعديل الكمية بواسطة الفني
- مسح QR لكل طفاية أو تسجيل رقمها
- إرفاق صور
- تعديل فحص مرسل
- اعتماد أو مراجعة الفحص من المدير قبل حفظه
- تعديل الكمية المثبتة أثناء الفحص
- الإرسال في الخلفية والتطبيق مقفول أو على شاشة أخرى
- فتح التطبيق من البداية بدون إنترنت
- نقل المسودة إلى جهاز آخر
- حذف المسودة نفسها من الشاشة
- أن يبدأ الفني الإصلاح أو يسجل الحل بنفسه
- فتح عطل حريق يدويًا
- تعديل الوصف أو الأولوية
- تغيير المسؤول بعد «جاري الإصلاح» أو إلغاء التعيين
- صور قبل/بعد أو اعتماد مستقل للإغلاق
- ملاحظة: السيرفر يقبل من المدير انتقالات أوسع (مثل «مفتوح» إلى «مقفول» مباشرة) لكن الشاشة لا تعرضها
- لا يوجد زر في التطبيق يفتح الفحص للمدير بعد أن يصبح الفرع مفحوصًا؛ يلزم كتابة رابط الشاشة في المتصفح. البديل المتاح: حذف الفحص الخاطئ من تفاصيله ثم يعيده الفني، مع العلم أن الحذف يمسح أعطاله.
- تصدير الأعطال من شاشة «الأعطال»
- تصدير «حالة المعدات»
- PDF أو طباعة
- المعدات الإضافية داخل CSV
- تغيير يوم بداية الأسبوع من الشاشة (إعداد week_deadline_dow موجود في قاعدة البيانات لكن لا يستخدمه أي حساب)
- إشعار تلقائي عند تأخر فرع
- رقم أو QR لكل طفاية
- تاريخ صيانة أو صلاحية أو نقل لكل طفاية
- تاريخ أعطال لوحدة بعينها؛ التاريخ المتاح لكل فرع ونوع فقط
- مدير الفرع يأكد أو يرفض الإصلاح.
- سحب طلب الإغلاق من الفني.
- تحديد أولوية أو ميعاد نهائي للعطل.
- تعديل أو حذف البلاغ.
- تسجيل تكلفة أو قطع غيار.
- تحويل العطل لقسم تاني.
- نفس اللي مش مدعوم في عطل التلاجة.
- اعتماد مدير الصيانة لطلب قديم مستني بعد تغيير السياسة لمباشرة (الزر بيختفي عنده؛ مدير النظام بس).
- إصلاح من غير بلاغ عطل.
- تعديل أو حذف إصلاح متسجّل.
- عرض الإصلاح في صفحة العطل نفسها.
- اعتماد الصيانة الدورية من مدير.
- حفظ من غير نت.
- فتح بلاغ عطل تلقائي من المراجعة الأسبوعية.
- البحث بالكود بتاع العطل.
- التراجع عن النقل بزر (لازم نقل عكسي).
- تصدير التاريخ.
- إرسال تذكير للفني من القائمة.
- تعيين صيانة لفني معيّن.
- مدير الفرع يعيد الفتح؛ لازم بلاغ جديد.
- إشعار تلقائي للفني اللي حل العطل لو مش متعيّن.
- نسخ قالب
- جدولة القالب أو تعيينه لفني
- إدخال الوصف أو الترتيب من الشاشة
- تنفيذ فحص بدون نت
- تعديل الفحص بعد الإرسال
- تنفيذ المستخدم المخصّص للفحص من الشاشة رغم صلاحيته
- حذف مسودة
- تحويل المسودة لفني آخر
- حذف صورة محفوظة
- بلاغ منفصل لكل بند
- نقل صور البنود إلى البلاغ (تبقى على الفحص)
- تنبيه لو على المعدة بلاغ مفتوح
- ربط الفحص ببلاغ قائم من الشاشة
- مراجعة صاحب الفحص لنفسه من الشاشة، حتى مع تفعيل الإعداد
- إلغاء الاعتماد
- مراجعة مجمّعة
- تعديل المراجع لإجابات الفني
- ظهوره في «الفحوصات»
- مراجعته أو تعديله
- فتح بلاغ منه مباشرة
- إنشاء أمر شغل أو مهمة تلقائيًا
- إشعار عند حلول الموعد
- أكثر من خطة لنفس النوع
- اعتماد من شخص ثانٍ
- جدول ثابت لمعدة واحدة
- حذف الفترة
- نسخ نطاق مدير لآخر
- تاريخ انتهاء للنطاق
- استيراد وحدات من Excel.
- اختيار رقم معيّن للأنواع الأكبر من 30.
- تغيير رقم الوحدة بعد التسجيل بدون نقل.
- ربط ملصق فاضي مطبوع مسبقًا بوحدة.
- طباعة أكثر من فرع مرة واحدة أو عدد نسخ من الشاشة.
- سجل طباعة.
- مسح QR من داخل التطبيق.
- فتح تطبيق الأندرويد تلقائيًا من الرابط.
- عرض بيانات الوحدة بدون تسجيل دخول.
- نقل مجموعة وحدات مرة واحدة.
- موافقة الفرع المستلم.
- نقل وحدة موقوفة من الواجهة.
- تغيير كود النوع.
- نقل النوع لقسم آخر من الواجهة.
- حذف نوع مستخدم.
- لا يوجد دور حساب أساسي لفني الكهرباء؛ يوجد فقط دور نموذجي «فني كهرباء (نموذج)» موقوف وبدون مناطق، يحتاج استكمالًا وتفعيلًا.
- لا توجد أنواع معدات كهرباء ولا خطط صيانة ولا قوالب فحص جاهزة؛ كلها تُدخل يدويًا.
- فني الدور المخصّص لا يظهر له زر الصيانة أو الفحص في صفحة الوحدة حتى مع الصلاحية (انظر العيوب)؛ رابط /service/<رقم> المباشر مسموح له.
- عنوان القائمة يبقى «معدات التبريد والتكييف».
- تراجع تلقائي عن التغيير
- موافقة شخص ثاني قبل التطبيق
- جدولة التغيير لوقت لاحق
- تغيير الكود أو طريقة الفحص بعد الحفظ من الشاشة
- إضافة نوع أساسي
- ترتيب الأنواع
- استرجاع البيانات من الملف داخل التطبيق
- نسخ تلقائي مجدول من التطبيق
- نسخ معدات التبريد والتكييف وأعطالها وصيانتها والصلاحيات والصور
- حذف دور
- ربط مجموعة مستخدمين مرة واحدة
- تاريخ انتهاء للصلاحية
- تعديل الأدوار الأساسية
- منع مؤقت بتاريخ انتهاء
- تقييد مدير النظام
- إعادة إرسال الإشعار
- إرسال SMS أو إيميل
- تعليمه مقروء بدل المستلم
- لا يوجد تنبيه بموعد صيانة مستحق أو فحص أسبوعي متأخر.
- لا يوجد إشعار على الموبايل والتطبيق مقفول.
- لا يوجد حذف أو أرشفة للإشعارات القديمة.
- الجدولة الوحيدة في الكود هي أرشفة الإنجاز الأسبوعي، وتعمل فقط لو pg_cron مفعّل، ولا ترسل إشعارات. حالتها على الإنتاج: غير متحقق: لم يتم الاتصال بالإنتاج.

# مرجع قاعدة البيانات والسيرفر

> الإصدار الموثّق: 1.27.0 (`e804c77`) — تاريخ الإعداد: 2026-12-23 — المصدر: كود المستودع + تجربة على نسخة محلية ببيانات تجريبية. الإنتاج اتراجع بالقراءة فقط.
>
> **بعد المراجعة:** الملف بيوصف 1.27.0. اللي اتغيّر في 1.28.0 مكتوب في `../fixes-1.28.0/README.md`. ملفات الأدلة الكبيرة (العروض والـ PDF والصور) متسلّمة برّه المستودع، فأي إشارة ليها هنا مش رابط لملف موجود في GitHub.

## الجداول (49)

### DB-01 `access_roles`

الأدوار: ستة أدوار أساسية ثابتة (system_role) وأدوار يصنعها مدير النظام من «المستخدمين والصلاحيات».

المصدر: `supabase/migrations/20261217000033_dynamic_access.sql:76`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| code | text | لا | — | (code ~ '^[a-z][a-z0-9_]{1,39}$'::text) |
| name_ar | text | لا | — | ((length(TRIM(BOTH FROM name_ar)) >= 1) AND (length(TRIM(BOTH FROM name_ar)) <= 80)) |
| name_en | text | لا | — | ((length(TRIM(BOTH FROM name_en)) >= 1) AND (length(TRIM(BOTH FROM name_en)) <= 80)) |
| description | text | نعم | — | ((description IS NULL) OR (length(description) <= 500)) |
| system_role | text | نعم | — | ((system_role IS NULL) OR (system_role = ANY (ARRAY['admin'::text, 'technician'::text, 'branch_manager'::text, 'refrigeration_tech'::text, 'ac_tech'::text, 'maintenance_manager'::text]))) |
| active | boolean | لا | true | — |
| created_at | timestamp with time zone | لا | now() | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| arole_read | SELECT | authenticated | مسموح لـ: أي مستخدم نشط. |

### DB-02 `app_settings`

إعدادات التطبيق كمفتاح وقيمة: اسم التطبيق، سياسة إغلاق الأعطال، المراجعة، مدة الخمول وغيرها.

المصدر: `supabase/migrations/20261120000001_schema.sql:88`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| key | text | لا | — | (key = ANY (ARRAY['app_name_ar'::text, 'app_name_en'::text, 'login_message_ar'::text, 'login_message_en'::text, 'overdue_days'::text, 'require_remarks_on_issue'::text, 'session_idle_minutes'::text, 'week_deadline_dow'::text, 'tech_store_scope'::text, 'audit_review_mode'::text, 'audit_allow_drafts'::text, 'audit_self_review'::text, 'audit_max_photos'::text, 'fault_close_policy'::text, 'fault_close_require_photo'::text, 'fault_close_require_before_photo'::text, 'pm_count_scheduled_audits'::text, 'pm_count_spot_audits'::text, 'pm_count_fault_audits'::text, 'mm_can_review_audits'::text, 'mm_can_approve_fault_close'::text, 'mm_can_reopen_faults'::text, 'notify_managers_on_fault'::text, 'notify_branch_manager_on_audit_fault'::text])) |
| value | jsonb | لا | — | — |
| updated_by | uuid | نعم | — | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| settings_admin | ALL | authenticated | مسموح لـ: مدير النظام. |
| settings_read | SELECT | authenticated | مسموح لـ: أي مستخدم نشط. |

### DB-03 `asset_audits`

الفحص الأسبوعي القديم لوحدات التبريد (حرارة الراجع، الديجيتال، النظافة، وصورها) من شاشة الخدمة.

المصدر: `supabase/migrations/20261212000015_fridge_audit_ac_periodic_plans.sql:15`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| client_id | uuid | لا | — | — |
| asset_id | uuid | لا | — | — |
| store_code | text | لا | — | — |
| zone_id | uuid | نعم | — | — |
| asset_label | text | لا | — | — |
| week_start | date | لا | — | (EXTRACT(dow FROM week_start) = (6)::numeric) |
| condition | text | لا | — | (condition = ANY (ARRAY['ok'::text, 'problem'::text])) AND ((condition = 'ok'::text) OR (length(TRIM(BOTH FROM COALESCE(notes, ''::text))) > 0)) |
| temp_reading | text | لا | — | ((length(TRIM(BOTH FROM temp_reading)) >= 1) AND (length(TRIM(BOTH FROM temp_reading)) <= 60)) |
| digital_reading | text | لا | — | ((length(TRIM(BOTH FROM digital_reading)) >= 1) AND (length(TRIM(BOTH FROM digital_reading)) <= 60)) |
| cleaning_notes | text | لا | — | ((length(TRIM(BOTH FROM cleaning_notes)) >= 1) AND (length(TRIM(BOTH FROM cleaning_notes)) <= 2000)) |
| notes | text | نعم | — | ((notes IS NULL) OR (length(notes) <= 2000)) AND ((condition = 'ok'::text) OR (length(TRIM(BOTH FROM COALESCE(notes, ''::text))) > 0)) |
| performed_by | uuid | نعم | — | — |
| performer_name | text | لا | — | — |
| performed_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| aa_read | SELECT | authenticated | مسموح لـ: من يرى الوحدة (equipment.view). |

### DB-04 `asset_fault_events`

سجل حركات كل عطل: بلاغ، تغيير حالة، ملاحظة، تعيين. منه يظهر «سجل العطل».

المصدر: `supabase/migrations/20261212000014_refrigeration_faults_history.sql:41`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | bigint | لا | nextval('asset_fault_events_id_seq'::regclass) | — |
| fault_id | uuid | لا | — | — |
| kind | text | لا | — | (kind = ANY (ARRAY['reported'::text, 'status'::text, 'note'::text, 'assigned'::text])) |
| from_status | text | نعم | — | — |
| to_status | text | نعم | — | — |
| note | text | نعم | — | ((note IS NULL) OR (length(note) <= 2000)) |
| actor_id | uuid | نعم | — | — |
| actor_name | text | لا | — | — |
| actor_role | text | لا | — | — |
| at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| afe_read | SELECT | authenticated | مسموح لـ: من يرى العطل (faults.view). |

### DB-05 `asset_faults`

أعطال وحدات المعدات (تبريد وتكييف وأي قسم معداته مسجلة كوحدات) بحالتها وتعيينها وطلب إغلاقها واعتماده.

المصدر: `supabase/migrations/20261212000014_refrigeration_faults_history.sql:17`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| fault_code | text | لا | — | — |
| client_id | uuid | لا | — | — |
| asset_id | uuid | لا | — | — |
| store_code | text | لا | — | — |
| zone_id | uuid | نعم | — | — |
| asset_label | text | لا | — | — |
| type_code | text | لا | — | — |
| description | text | لا | — | ((length(TRIM(BOTH FROM description)) >= 1) AND (length(TRIM(BOTH FROM description)) <= 2000)) |
| status | text | لا | 'open'::text | ((status <> 'resolved'::text) OR ((resolved_at IS NOT NULL) AND (length(TRIM(BOTH FROM COALESCE(resolution_notes, ''::text))) > 0))) AND (status = ANY (ARRAY['open'::text, 'in_progress'::text, 'pending_close'::text, 'resolved'::text])) |
| reported_by | uuid | نعم | — | — |
| reporter_name | text | لا | — | — |
| reported_at | timestamp with time zone | لا | now() | — |
| resolved_at | timestamp with time zone | نعم | — | ((status <> 'resolved'::text) OR ((resolved_at IS NOT NULL) AND (length(TRIM(BOTH FROM COALESCE(resolution_notes, ''::text))) > 0))) |
| resolved_by | uuid | نعم | — | — |
| resolution_notes | text | نعم | — | ((resolution_notes IS NULL) OR (length(resolution_notes) <= 2000)) AND ((status <> 'resolved'::text) OR ((resolved_at IS NOT NULL) AND (length(TRIM(BOTH FROM COALESCE(resolution_notes, ''::text))) > 0))) |
| updated_at | timestamp with time zone | لا | now() | — |
| source_audit_id | uuid | نعم | — | — |
| close_requested_by | uuid | نعم | — | — |
| close_requested_at | timestamp with time zone | نعم | — | — |
| approved_by | uuid | نعم | — | — |
| approver_name | text | نعم | — | — |
| approved_at | timestamp with time zone | نعم | — | — |
| assigned_to | uuid | نعم | — | — |
| assigned_at | timestamp with time zone | نعم | — | — |
| assigned_by | uuid | نعم | — | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| af_read | SELECT | authenticated | مسموح لـ: من يرى العطل (faults.view). |

### DB-06 `asset_maintenance`

الصيانة المسجلة على الوحدة: إصلاح مرتبط بعطل (corrective) أو صيانة دورية (periodic).

المصدر: `supabase/migrations/20261212000014_refrigeration_faults_history.sql:55`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| client_id | uuid | لا | — | — |
| asset_id | uuid | لا | — | — |
| store_code | text | لا | — | — |
| kind | text | لا | — | (kind = ANY (ARRAY['corrective'::text, 'periodic'::text])) AND ((kind <> 'corrective'::text) OR (length(TRIM(BOTH FROM COALESCE(notes, ''::text))) > 0)) |
| fault_id | uuid | نعم | — | — |
| notes | text | نعم | — | ((notes IS NULL) OR (length(notes) <= 2000)) AND ((kind <> 'corrective'::text) OR (length(TRIM(BOTH FROM COALESCE(notes, ''::text))) > 0)) |
| performed_by | uuid | نعم | — | — |
| performer_name | text | لا | — | — |
| performed_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| am_read | SELECT | authenticated | مسموح لـ: من يرى الوحدة (equipment.view). |

### DB-07 `asset_photos`

ربط كل صورة مرفوعة بالوحدة وبالسجل الذي تخصه (عطل، إصلاح، فحص، صيانة).

المصدر: `supabase/migrations/20261212000014_refrigeration_faults_history.sql:71`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| path | text | لا | — | — |
| asset_id | uuid | لا | — | — |
| record_kind | text | لا | — | (record_kind = ANY (ARRAY['fault'::text, 'maintenance'::text, 'audit'::text, 'checklist'::text])) |
| record_id | uuid | لا | — | — |
| slot | text | لا | 'main'::text | (slot ~ '^[a-z0-9_]{1,40}$'::text) |
| uploaded_by | uuid | نعم | — | — |
| created_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| ap_read | SELECT | authenticated | مسموح لـ: من نفّذ الفحص، أو من عنده photos.view على الوحدة. |

### DB-08 `asset_plan_overrides`

استثناء فترة الصيانة لوحدة بعينها بدل فترة نوعها.

المصدر: `supabase/migrations/20261217000027_maintenance_policies.sql:139`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| asset_id | uuid | لا | — | — |
| interval_value | integer | لا | — | (((interval_unit = 'day'::text) AND ((interval_value >= 1) AND (interval_value <= 730))) OR ((interval_unit = 'week'::text) AND ((interval_value >= 1) AND (interval_value <= 104))) OR ((interval_unit = 'month'::text) AND ((interval_value >= 1) AND (interval_value <= 36)))) |
| interval_unit | text | لا | — | (interval_unit = ANY (ARRAY['day'::text, 'week'::text, 'month'::text])) AND (((interval_unit = 'day'::text) AND ((interval_value >= 1) AND (interval_value <= 730))) OR ((interval_unit = 'week'::text) AND ((interval_value >= 1) AND (interval_value <= 104))) OR ((interval_unit = 'month'::text) AND ((interval_value >= 1) AND (interval_value <= 36)))) |
| active | boolean | لا | true | — |
| reason | text | نعم | — | ((reason IS NULL) OR (length(reason) <= 500)) |
| updated_by | uuid | نعم | — | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| apo_admin | ALL | authenticated | مسموح لـ: مدير النظام. |
| apo_read | SELECT | authenticated | مسموح لـ: من يرى الوحدة (equipment.view). |

### DB-09 `asset_transfers`

سجل نقل الوحدات بين الفروع بالسبب والمنفذ والوقت. إضافة فقط، لا يعدّل ولا يحذف.

المصدر: `supabase/migrations/20261218000037_asset_transfers.sql:17`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | bigint | لا | nextval('asset_transfers_id_seq'::regclass) | — |
| asset_id | uuid | لا | — | — |
| from_store | text | لا | — | (from_store <> to_store) |
| to_store | text | لا | — | (from_store <> to_store) |
| from_number | integer | لا | — | — |
| to_number | integer | لا | — | — |
| reason | text | لا | — | ((length(TRIM(BOTH FROM reason)) >= 3) AND (length(TRIM(BOTH FROM reason)) <= 300)) |
| moved_by | uuid | نعم | — | — |
| moved_at | timestamp with time zone | لا | now() | — |
| tx_id | bigint | لا | txid_current() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| asset_transfers_read | SELECT | authenticated | مسموح لـ: من يرى الوحدة نفسها. |

### DB-10 `asset_types`

دليل المعدات: التصنيفات والأنواع داخل كل قسم وأقصى رقم لكل نوع.

المصدر: `supabase/migrations/20261217000031_equipment_catalog.sql:51`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| code | text | لا | — | (code ~ '^[A-Z]{2,10}$'::text) AND ((parent_code IS NULL) OR (parent_code <> code)) |
| department | text | لا | — | — |
| parent_code | text | نعم | — | ((parent_code IS NULL) OR (parent_code <> code)) |
| kind | text | لا | 'type'::text | (kind = ANY (ARRAY['group'::text, 'type'::text])) |
| name_ar | text | لا | — | ((length(TRIM(BOTH FROM name_ar)) >= 1) AND (length(TRIM(BOTH FROM name_ar)) <= 80)) |
| name_en | text | لا | — | ((length(TRIM(BOTH FROM name_en)) >= 1) AND (length(TRIM(BOTH FROM name_en)) <= 80)) |
| max_number | integer | لا | 99 | ((max_number >= 1) AND (max_number <= 9999)) |
| active | boolean | لا | true | — |
| builtin | boolean | لا | false | — |
| sort | integer | لا | 100 | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| atype_read | SELECT | authenticated | كل من سجل الدخول بدون شرط (حتى لو حسابه موقوف وجلسته ما زالت تعمل). |
| atype_admin | ALL | authenticated | مسموح لـ: مدير النظام، أو من عنده equipment.catalog. |

### DB-11 `assets`

الوحدات المسجلة في الفروع (مثال RE-3 في فرع) وبياناتها وحالتها: نشطة أو موقوفة.

المصدر: `supabase/migrations/20261212000013_maintenance_roles_zones_assets.sql:74`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| store_code | text | لا | — | — |
| category | text | لا | — | — |
| type_code | text | لا | — | — |
| number | integer | لا | — | CHECK ((number >= 1)) NOT VALID |
| label | text | نعم | — | — |
| active | boolean | لا | true | — |
| notes | text | نعم | — | ((notes IS NULL) OR (length(notes) <= 500)) |
| created_at | timestamp with time zone | لا | now() | — |
| created_by | uuid | نعم | — | — |
| updated_at | timestamp with time zone | لا | now() | — |
| name | text | نعم | — | CHECK ((((name IS NULL) OR (length(name) <= 120)) AND ((brand IS NULL) OR (length(brand) <= 80)) AND ((model IS NULL) OR (length(model) <= 80)) AND ((serial_no IS NULL) OR (length(serial_no) <= 80)) AND (jsonb_typeof(specs) = 'object'::text) AND (length((specs)::text) <= 4000))) NOT VALID |
| brand | text | نعم | — | CHECK ((((name IS NULL) OR (length(name) <= 120)) AND ((brand IS NULL) OR (length(brand) <= 80)) AND ((model IS NULL) OR (length(model) <= 80)) AND ((serial_no IS NULL) OR (length(serial_no) <= 80)) AND (jsonb_typeof(specs) = 'object'::text) AND (length((specs)::text) <= 4000))) NOT VALID |
| model | text | نعم | — | CHECK ((((name IS NULL) OR (length(name) <= 120)) AND ((brand IS NULL) OR (length(brand) <= 80)) AND ((model IS NULL) OR (length(model) <= 80)) AND ((serial_no IS NULL) OR (length(serial_no) <= 80)) AND (jsonb_typeof(specs) = 'object'::text) AND (length((specs)::text) <= 4000))) NOT VALID |
| serial_no | text | نعم | — | CHECK ((((name IS NULL) OR (length(name) <= 120)) AND ((brand IS NULL) OR (length(brand) <= 80)) AND ((model IS NULL) OR (length(model) <= 80)) AND ((serial_no IS NULL) OR (length(serial_no) <= 80)) AND (jsonb_typeof(specs) = 'object'::text) AND (length((specs)::text) <= 4000))) NOT VALID |
| install_date | date | نعم | — | — |
| specs | jsonb | لا | '{}'::jsonb | CHECK ((((name IS NULL) OR (length(name) <= 120)) AND ((brand IS NULL) OR (length(brand) <= 80)) AND ((model IS NULL) OR (length(model) <= 80)) AND ((serial_no IS NULL) OR (length(serial_no) <= 80)) AND (jsonb_typeof(specs) = 'object'::text) AND (length((specs)::text) <= 4000))) NOT VALID |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| assets_admin_upd | UPDATE | authenticated | مسموح لـ: مدير النظام، أو من عنده equipment.edit، أو من عنده equipment.activate. |
| assets_admin_ins | INSERT | authenticated | مسموح لـ: مدير النظام، أو من عنده equipment.register. |
| assets_read | SELECT | authenticated | مسموح لـ: من يرى الوحدة (equipment.view). |

### DB-12 `audit_logs`

سجل التدقيق: من غيّر ماذا ومتى، بالقيمة القديمة والجديدة. لا يعدّل ولا يحذف.

المصدر: `supabase/migrations/20261120000001_schema.sql:190`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | bigint | لا | nextval('audit_logs_id_seq'::regclass) | — |
| at | timestamp with time zone | لا | now() | — |
| actor_auth | uuid | نعم | — | — |
| actor_staff | uuid | نعم | — | — |
| action | text | لا | — | — |
| entity | text | لا | — | — |
| entity_id | text | نعم | — | — |
| detail | jsonb | نعم | — | — |
| source | jsonb | نعم | request_source() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| audit_read | SELECT | authenticated | مسموح لـ: مدير النظام. |

### DB-13 `audit_template_items`

بنود كل قالب فحص: نوع الإجابة، الحدود، الصورة، والملاحظة عند المشكلة.

المصدر: `supabase/migrations/20261217000024_flexible_audits_settings.sql:40`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| template_id | uuid | لا | — | — |
| sort | integer | لا | 0 | — |
| label_ar | text | لا | — | ((length(TRIM(BOTH FROM label_ar)) >= 1) AND (length(TRIM(BOTH FROM label_ar)) <= 200)) |
| label_en | text | لا | — | ((length(TRIM(BOTH FROM label_en)) >= 1) AND (length(TRIM(BOTH FROM label_en)) <= 200)) |
| answer | text | لا | — | (answer = ANY (ARRAY['pass_fail'::text, 'number'::text, 'text'::text, 'choice'::text])) AND ((answer <> 'choice'::text) OR (choices IS NOT NULL)) |
| choices | _text | نعم | — | ((choices IS NULL) OR ((cardinality(choices) >= 2) AND (cardinality(choices) <= 12))) AND ((answer <> 'choice'::text) OR (choices IS NOT NULL)) |
| unit | text | نعم | — | ((unit IS NULL) OR (length(unit) <= 20)) |
| min_value | numeric | نعم | — | ((min_value IS NULL) OR (max_value IS NULL) OR (min_value <= max_value)) |
| max_value | numeric | نعم | — | ((min_value IS NULL) OR (max_value IS NULL) OR (min_value <= max_value)) |
| required | boolean | لا | true | — |
| photo | text | لا | 'optional'::text | (photo = ANY (ARRAY['none'::text, 'optional'::text, 'required'::text, 'on_fail'::text])) |
| note_on_fail | boolean | لا | true | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| atpli_read | SELECT | authenticated | مسموح لـ: أي مستخدم نشط. |

### DB-14 `audit_templates`

قوالب الفحوصات (قوائم الفحص) وعلى أي قسم أو أنواع تنطبق وهل تحتاج مراجعة.

المصدر: `supabase/migrations/20261217000024_flexible_audits_settings.sql:22`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| code | text | نعم | — | ((code IS NULL) OR (code ~ '^[a-z0-9_]{2,40}$'::text)) |
| name_ar | text | لا | — | ((length(TRIM(BOTH FROM name_ar)) >= 1) AND (length(TRIM(BOTH FROM name_ar)) <= 120)) |
| name_en | text | لا | — | ((length(TRIM(BOTH FROM name_en)) >= 1) AND (length(TRIM(BOTH FROM name_en)) <= 120)) |
| description | text | نعم | — | ((description IS NULL) OR (length(description) <= 1000)) |
| kind | text | لا | 'checklist'::text | (kind = ANY (ARRAY['general'::text, 'type'::text, 'discipline'::text, 'checklist'::text, 'custom'::text, 'fault_linked'::text, 'scheduled'::text, 'spot'::text])) |
| discipline | text | نعم | — | — |
| type_codes | _text | نعم | — | — |
| requires_review | boolean | لا | true | — |
| active | boolean | لا | true | — |
| sort | integer | لا | 0 | — |
| updated_by | uuid | نعم | — | — |
| created_at | timestamp with time zone | لا | now() | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| atpl_read | SELECT | authenticated | مسموح لـ: أي مستخدم نشط. |

### DB-15 `checklist_audit_events`

سجل حركات الفحص: إنشاء، إرسال، اعتماد، إرجاع. لا يعدّل ولا يحذف.

المصدر: `supabase/migrations/20261217000024_flexible_audits_settings.sql:98`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | bigint | لا | nextval('checklist_audit_events_id_seq'::regclass) | — |
| audit_id | uuid | لا | — | — |
| action | text | لا | — | (action = ANY (ARRAY['created'::text, 'saved'::text, 'submitted'::text, 'approved'::text, 'returned'::text, 'closed'::text, 'fault_opened'::text])) |
| from_status | text | نعم | — | — |
| to_status | text | نعم | — | — |
| note | text | نعم | — | ((note IS NULL) OR (length(note) <= 2000)) |
| actor_id | uuid | نعم | — | — |
| actor_name | text | لا | — | — |
| actor_role | text | لا | — | — |
| at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| cae_read | SELECT | authenticated | مسموح لـ: من نفّذ الفحص، أو من يرى الوحدة (equipment.view). |

### DB-16 `checklist_audits`

الفحوصات المنفذة من القوالب: نسخة من البنود وقت التنفيذ والإجابات والنتيجة والمراجعة.

المصدر: `supabase/migrations/20261217000024_flexible_audits_settings.sql:60`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| client_id | uuid | لا | — | — |
| audit_code | text | لا | — | — |
| template_id | uuid | نعم | — | — |
| template_name_ar | text | لا | — | — |
| template_name_en | text | لا | — | — |
| items | jsonb | لا | — | — |
| asset_id | uuid | لا | — | — |
| store_code | text | لا | — | — |
| zone_id | uuid | نعم | — | — |
| asset_label | text | لا | — | — |
| category | text | لا | — | — |
| type_code | text | لا | — | — |
| kind | text | لا | 'spot'::text | (kind = ANY (ARRAY['spot'::text, 'scheduled'::text, 'fault_linked'::text])) |
| related_fault_id | uuid | نعم | — | — |
| status | text | لا | 'draft'::text | (status = ANY (ARRAY['draft'::text, 'submitted'::text, 'returned'::text, 'approved'::text, 'closed'::text])) AND ((status = 'draft'::text) OR (submitted_at IS NOT NULL)) AND ((status = ANY (ARRAY['draft'::text, 'returned'::text])) OR (result IS NOT NULL)) |
| result | text | نعم | — | ((result IS NULL) OR (result = ANY (ARRAY['ok'::text, 'remarks'::text, 'fault'::text]))) AND ((status = ANY (ARRAY['draft'::text, 'returned'::text])) OR (result IS NOT NULL)) |
| answers | jsonb | لا | '[]'::jsonb | — |
| notes | text | نعم | — | ((notes IS NULL) OR (length(notes) <= 2000)) |
| fault_id | uuid | نعم | — | — |
| performed_by | uuid | نعم | — | — |
| performer_name | text | لا | — | — |
| started_at | timestamp with time zone | لا | now() | — |
| updated_at | timestamp with time zone | لا | now() | — |
| submitted_at | timestamp with time zone | نعم | — | ((status = 'draft'::text) OR (submitted_at IS NOT NULL)) |
| reviewed_by | uuid | نعم | — | — |
| reviewer_name | text | نعم | — | — |
| reviewed_at | timestamp with time zone | نعم | — | — |
| review_note | text | نعم | — | ((review_note IS NULL) OR (length(review_note) <= 2000)) |
| pm_counted | boolean | لا | false | — |
| pm_reason | text | نعم | — | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| ca_read | SELECT | authenticated | مسموح لـ: من نفّذ الفحص، أو من يرى فحوصات الوحدة (audits.view). |

### DB-17 `dashboard_layouts`

عروض لوحة المتابعة المحفوظة لكل مستخدم.

المصدر: `supabase/migrations/20261212000018_dashboard_layouts.sql:6`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| staff_id | uuid | لا | — | — |
| name | text | لا | — | ((length(TRIM(BOTH FROM name)) >= 1) AND (length(TRIM(BOTH FROM name)) <= 60)) |
| layout | jsonb | لا | — | — |
| is_default | boolean | لا | false | — |
| created_at | timestamp with time zone | لا | now() | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| dash_own_read | SELECT | authenticated | مسموح لـ: صاحب الصف نفسه. |

### DB-18 `departments`

الأقسام (السلامة من الحريق، التبريد، التكييف، الكهرباء…) وسلوك كل قسم في التطبيق.

المصدر: `supabase/migrations/20261217000030_departments.sql:12`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| code | text | لا | — | (code ~ '^[a-z][a-z0-9_]{1,29}$'::text) |
| name_ar | text | لا | — | ((length(TRIM(BOTH FROM name_ar)) >= 1) AND (length(TRIM(BOTH FROM name_ar)) <= 60)) |
| name_en | text | لا | — | ((length(TRIM(BOTH FROM name_en)) >= 1) AND (length(TRIM(BOTH FROM name_en)) <= 60)) |
| icon | text | لا | 'wrench'::text | (icon ~ '^[a-z0-9_-]{1,30}$'::text) |
| source | text | لا | 'none'::text | (source = ANY (ARRAY['fire'::text, 'assets'::text, 'none'::text])) |
| builtin | boolean | لا | false | — |
| active | boolean | لا | true | — |
| sort | integer | لا | 100 | — |
| updated_at | timestamp with time zone | لا | now() | — |
| unit_check | text | لا | 'periodic'::text | (unit_check = ANY (ARRAY['weekly_audit'::text, 'periodic'::text, 'both'::text, 'none'::text])) |
| weekly_target | boolean | لا | false | — |
| fault_prefix | text | نعم | — | ((fault_prefix IS NULL) OR (fault_prefix ~ '^[A-Z]{2,5}$'::text)) |
| zone_techs | boolean | لا | false | — |
| zone_tech_limit | integer | نعم | — | ((zone_tech_limit IS NULL) OR ((zone_tech_limit >= 1) AND (zone_tech_limit <= 50))) |
| builtin_role | text | نعم | — | ((builtin_role IS NULL) OR (builtin_role = ANY (ARRAY['refrigeration_tech'::text, 'ac_tech'::text]))) |
| notify_name_ar | text | نعم | — | ((notify_name_ar IS NULL) OR ((length(TRIM(BOTH FROM notify_name_ar)) >= 1) AND (length(TRIM(BOTH FROM notify_name_ar)) <= 30))) |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| dept_admin | ALL | authenticated | مسموح لـ: مدير النظام. |
| dept_read | SELECT | authenticated | كل من سجل الدخول بدون شرط (حتى لو حسابه موقوف وجلسته ما زالت تعمل). |

### DB-19 `equipment_types`

أنواع معدات السلامة من الحريق التي تظهر في الفحص الأسبوعي للفرع.

المصدر: `supabase/migrations/20261120000001_schema.sql:66`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| code | text | لا | — | (code ~ '^[a-z][a-z0-9_]{1,30}$'::text) |
| name_ar | text | لا | — | — |
| name_en | text | لا | — | — |
| has_quantity | boolean | لا | — | — |
| active | boolean | لا | true | — |
| sort | integer | لا | 0 | — |
| updated_at | timestamp with time zone | لا | now() | — |
| kind | text | لا | 'builtin'::text | (kind = ANY (ARRAY['builtin'::text, 'count'::text, 'check'::text])) |
| icon | text | نعم | — | ((icon IS NULL) OR (icon ~ '^[a-z0-9_]{1,20}$'::text)) |
| issue_priority | issue_priority | لا | 'medium'::issue_priority | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| eqt_admin_ins | INSERT | authenticated | مسموح لـ: مدير النظام. |
| eqt_admin | UPDATE | authenticated | مسموح لـ: مدير النظام. |
| eqt_read | SELECT | authenticated | مسموح لـ: أي مستخدم نشط. |

### DB-20 `fire_staff_zones`

مناطق كل فني كهرباء (سلامة من الحريق)، وتستخدم عندما يكون نطاق الفنيين «كل فروع منطقته».

المصدر: `supabase/migrations/20261212212748_fire_safety_multi_zone_assignments.sql:4`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| staff_id | uuid | لا | — | — |
| zone_id | uuid | لا | — | — |
| active | boolean | لا | true | — |
| assigned_by | uuid | نعم | — | — |
| assigned_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| fire_staff_zones_admin | ALL | authenticated | مسموح لـ: مدير النظام. |
| fire_staff_zones_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو صاحب الصف نفسه. |

### DB-21 `inspection_items`

بنود الفحص الأسبوعي للأنواع الإضافية (غير الأعمدة الثابتة في inspections).

المصدر: `supabase/migrations/20261121000008_admin_full_control.sql:25`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| inspection_id | uuid | لا | — | — |
| type_code | text | لا | — | — |
| kind | text | لا | — | (kind = ANY (ARRAY['count'::text, 'check'::text])) AND ((kind <> 'count'::text) OR ((((good + dmg) + miss) = qty) AND (LEAST(good, dmg, miss) >= 0))) |
| qty | integer | لا | 0 | ((kind <> 'count'::text) OR ((((good + dmg) + miss) = qty) AND (LEAST(good, dmg, miss) >= 0))) |
| good | integer | نعم | — | ((kind <> 'count'::text) OR ((((good + dmg) + miss) = qty) AND (LEAST(good, dmg, miss) >= 0))) |
| dmg | integer | نعم | — | ((kind <> 'count'::text) OR ((((good + dmg) + miss) = qty) AND (LEAST(good, dmg, miss) >= 0))) |
| miss | integer | نعم | — | ((kind <> 'count'::text) OR ((((good + dmg) + miss) = qty) AND (LEAST(good, dmg, miss) >= 0))) |
| ok | boolean | نعم | — | — |
| status | text | لا | — | (status = ANY (ARRAY['ok'::text, 'issue'::text])) |
| rmk | text | نعم | — | ((rmk IS NULL) OR (length(rmk) <= 1000)) |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| ii_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو الفني الذي عمل الفحص، أو من يرى الفرع في السلامة من الحريق. |

### DB-22 `inspections`

الفحص الأسبوعي لمعدات السلامة من الحريق في الفرع: الكميات السليمة والتالفة والمفقودة وحالة كل نظام.

المصدر: `supabase/migrations/20261120000001_schema.sql:98`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| inspection_code | text | لا | ('INS-'::text \|\| upper(substr(replace((gen_random_uuid())::text, '-'::text, ''::text), 1, 10))) | — |
| client_id | uuid | لا | — | — |
| store_code | text | لا | — | — |
| tech_id | uuid | لا | — | — |
| week_start | date | لا | — | (EXTRACT(dow FROM week_start) = ANY (ARRAY[(0)::numeric, (6)::numeric])) |
| inspection_date | date | لا | — | — |
| submitted_at | timestamp with time zone | لا | now() | — |
| store_name_snapshot | text | لا | — | — |
| zone_snapshot | text | لا | — | — |
| tech_name_snapshot | text | لا | — | — |
| p6_qty | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (((p6_good + p6_dmg) + p6_miss) = p6_qty) |
| p6_good | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (((p6_good + p6_dmg) + p6_miss) = p6_qty) |
| p6_dmg | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (((p6_good + p6_dmg) + p6_miss) = p6_qty) |
| p6_miss | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (((p6_good + p6_dmg) + p6_miss) = p6_qty) |
| p6_status | text | لا | 'na'::text | (p6_status = ANY (ARRAY['ok'::text, 'issue'::text, 'na'::text])) |
| p6_rmk | text | نعم | — | ((COALESCE(length(general_remarks), 0) <= 2000) AND (COALESCE(length(p6_rmk), 0) <= 1000) AND (COALESCE(length(co2_rmk), 0) <= 1000) AND (COALESCE(length(fs_rmk), 0) <= 1000) AND (COALESCE(length(hc_rmk), 0) <= 1000) AND (COALESCE(length(al_rmk), 0) <= 1000) AND (COALESCE(length(fp_rmk), 0) <= 1000)) |
| co2_qty | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (((co2_good + co2_dmg) + co2_miss) = co2_qty) |
| co2_good | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (((co2_good + co2_dmg) + co2_miss) = co2_qty) |
| co2_dmg | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (((co2_good + co2_dmg) + co2_miss) = co2_qty) |
| co2_miss | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (((co2_good + co2_dmg) + co2_miss) = co2_qty) |
| co2_status | text | لا | 'na'::text | (co2_status = ANY (ARRAY['ok'::text, 'issue'::text, 'na'::text])) |
| co2_rmk | text | نعم | — | ((COALESCE(length(general_remarks), 0) <= 2000) AND (COALESCE(length(p6_rmk), 0) <= 1000) AND (COALESCE(length(co2_rmk), 0) <= 1000) AND (COALESCE(length(fs_rmk), 0) <= 1000) AND (COALESCE(length(hc_rmk), 0) <= 1000) AND (COALESCE(length(al_rmk), 0) <= 1000) AND (COALESCE(length(fp_rmk), 0) <= 1000)) |
| fs_qty | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (((fs_good + fs_dmg) + fs_miss) = fs_qty) |
| fs_good | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (((fs_good + fs_dmg) + fs_miss) = fs_qty) |
| fs_dmg | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (((fs_good + fs_dmg) + fs_miss) = fs_qty) |
| fs_miss | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (((fs_good + fs_dmg) + fs_miss) = fs_qty) |
| fs_status | text | لا | 'na'::text | (fs_status = ANY (ARRAY['ok'::text, 'issue'::text, 'na'::text])) |
| fs_rmk | text | نعم | — | ((COALESCE(length(general_remarks), 0) <= 2000) AND (COALESCE(length(p6_rmk), 0) <= 1000) AND (COALESCE(length(co2_rmk), 0) <= 1000) AND (COALESCE(length(fs_rmk), 0) <= 1000) AND (COALESCE(length(hc_rmk), 0) <= 1000) AND (COALESCE(length(al_rmk), 0) <= 1000) AND (COALESCE(length(fp_rmk), 0) <= 1000)) |
| hc_total | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (hc_ok <= hc_total) |
| hc_ok | integer | لا | 0 | (LEAST(p6_qty, p6_good, p6_dmg, p6_miss, co2_qty, co2_good, co2_dmg, co2_miss, fs_qty, fs_good, fs_dmg, fs_miss, hc_total, hc_ok) >= 0) AND (hc_ok <= hc_total) |
| hc_hose | text | نعم | — | (hc_hose = ANY (ARRAY['good'::text, 'damaged'::text, 'missing'::text])) |
| hc_valve | text | نعم | — | (hc_valve = ANY (ARRAY['good'::text, 'stiff'::text, 'damaged'::text])) |
| hc_glass | text | نعم | — | (hc_glass = ANY (ARRAY['good'::text, 'broken'::text, 'missing'::text])) |
| hc_status | text | لا | 'na'::text | (hc_status = ANY (ARRAY['ok'::text, 'issue'::text, 'na'::text])) |
| hc_rmk | text | نعم | — | ((COALESCE(length(general_remarks), 0) <= 2000) AND (COALESCE(length(p6_rmk), 0) <= 1000) AND (COALESCE(length(co2_rmk), 0) <= 1000) AND (COALESCE(length(fs_rmk), 0) <= 1000) AND (COALESCE(length(hc_rmk), 0) <= 1000) AND (COALESCE(length(al_rmk), 0) <= 1000) AND (COALESCE(length(fp_rmk), 0) <= 1000)) |
| al_system | text | نعم | — | (al_system = ANY (ARRAY['ok'::text, 'fault'::text])) |
| al_battery | text | نعم | — | (al_battery = ANY (ARRAY['good'::text, 'low'::text, 'failed'::text])) |
| al_detectors | text | نعم | — | (al_detectors = ANY (ARRAY['good'::text, 'dirty'::text, 'missing'::text])) |
| al_mcp | text | نعم | — | (al_mcp = ANY (ARRAY['good'::text, 'damaged'::text, 'missing'::text])) |
| al_sounders | text | نعم | — | (al_sounders = ANY (ARRAY['working'::text, 'faulty'::text, 'missing'::text])) |
| al_status | text | لا | 'na'::text | (al_status = ANY (ARRAY['ok'::text, 'issue'::text, 'na'::text])) |
| al_rmk | text | نعم | — | ((COALESCE(length(general_remarks), 0) <= 2000) AND (COALESCE(length(p6_rmk), 0) <= 1000) AND (COALESCE(length(co2_rmk), 0) <= 1000) AND (COALESCE(length(fs_rmk), 0) <= 1000) AND (COALESCE(length(hc_rmk), 0) <= 1000) AND (COALESCE(length(al_rmk), 0) <= 1000) AND (COALESCE(length(fp_rmk), 0) <= 1000)) |
| fp_available | boolean | نعم | — | — |
| fp_running | text | نعم | — | (fp_running = ANY (ARRAY['running'::text, 'not_running'::text, 'na'::text])) |
| fp_tested | text | نعم | — | (fp_tested = ANY (ARRAY['tested'::text, 'not_tested'::text, 'na'::text])) |
| fp_status | text | لا | 'na'::text | (fp_status = ANY (ARRAY['ok'::text, 'issue'::text, 'na'::text])) |
| fp_rmk | text | نعم | — | ((COALESCE(length(general_remarks), 0) <= 2000) AND (COALESCE(length(p6_rmk), 0) <= 1000) AND (COALESCE(length(co2_rmk), 0) <= 1000) AND (COALESCE(length(fs_rmk), 0) <= 1000) AND (COALESCE(length(hc_rmk), 0) <= 1000) AND (COALESCE(length(al_rmk), 0) <= 1000) AND (COALESCE(length(fp_rmk), 0) <= 1000)) |
| overall_status | text | لا | — | (overall_status = ANY (ARRAY['ok'::text, 'warn'::text])) |
| general_remarks | text | نعم | — | ((COALESCE(length(general_remarks), 0) <= 2000) AND (COALESCE(length(p6_rmk), 0) <= 1000) AND (COALESCE(length(co2_rmk), 0) <= 1000) AND (COALESCE(length(fs_rmk), 0) <= 1000) AND (COALESCE(length(hc_rmk), 0) <= 1000) AND (COALESCE(length(al_rmk), 0) <= 1000) AND (COALESCE(length(fp_rmk), 0) <= 1000)) |
| duplicate_override | boolean | لا | false | ((NOT duplicate_override) OR (length(TRIM(BOTH FROM COALESCE(override_reason, ''::text))) > 0)) |
| override_reason | text | نعم | — | ((NOT duplicate_override) OR (length(TRIM(BOTH FROM COALESCE(override_reason, ''::text))) > 0)) |
| created_by | uuid | نعم | auth.uid() | — |
| al_battery_rmk | text | نعم | — | ((al_battery_rmk IS NULL) OR (length(al_battery_rmk) <= 1000)) |
| al_detectors_rmk | text | نعم | — | ((al_detectors_rmk IS NULL) OR (length(al_detectors_rmk) <= 1000)) |
| al_mcp_rmk | text | نعم | — | ((al_mcp_rmk IS NULL) OR (length(al_mcp_rmk) <= 1000)) |
| al_sounders_rmk | text | نعم | — | ((al_sounders_rmk IS NULL) OR (length(al_sounders_rmk) <= 1000)) |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| ins_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو الفني الذي عمل الفحص، أو من يرى الفرع في السلامة من الحريق. |

### DB-23 `issue_events`

سجل حركات ملاحظات الحريق. قراءته لمدير النظام فقط.

المصدر: `supabase/migrations/20261120000001_schema.sql:179`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | bigint | لا | nextval('issue_events_id_seq'::regclass) | — |
| issue_id | uuid | لا | — | — |
| from_status | issue_status | نعم | — | — |
| to_status | issue_status | لا | — | — |
| note | text | نعم | — | — |
| actor_id | uuid | نعم | — | — |
| at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| issev_read | SELECT | authenticated | مسموح لـ: مدير النظام. |

### DB-24 `issues`

ملاحظات ومشاكل السلامة من الحريق الناتجة عن الفحص الأسبوعي وحالتها.

المصدر: `supabase/migrations/20261120000001_schema.sql:158`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| issue_code | text | لا | — | — |
| inspection_id | uuid | نعم | — | — |
| store_code | text | لا | — | — |
| equipment | text | لا | — | — |
| description | text | لا | — | (length(description) <= 2000) |
| priority | issue_priority | لا | — | — |
| status | issue_status | لا | 'open'::issue_status | ((status <> ALL (ARRAY['resolved'::issue_status, 'closed'::issue_status])) OR ((resolved_at IS NOT NULL) AND (length(TRIM(BOTH FROM COALESCE(resolution_notes, ''::text))) > 0))) |
| assigned_to | uuid | نعم | — | — |
| created_at | timestamp with time zone | لا | now() | — |
| created_by | uuid | نعم | — | — |
| updated_at | timestamp with time zone | لا | now() | — |
| resolved_at | timestamp with time zone | نعم | — | ((status <> ALL (ARRAY['resolved'::issue_status, 'closed'::issue_status])) OR ((resolved_at IS NOT NULL) AND (length(TRIM(BOTH FROM COALESCE(resolution_notes, ''::text))) > 0))) |
| resolved_by | uuid | نعم | — | — |
| resolution_notes | text | نعم | — | ((resolution_notes IS NULL) OR (length(resolution_notes) <= 2000)) AND ((status <> ALL (ARRAY['resolved'::issue_status, 'closed'::issue_status])) OR ((resolved_at IS NOT NULL) AND (length(TRIM(BOTH FROM COALESCE(resolution_notes, ''::text))) > 0))) |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| iss_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو من يرى الفرع في السلامة من الحريق. |

### DB-25 `label_defaults`

القالب الافتراضي لملصقات كل قسم.

المصدر: `supabase/migrations/20261217000036_labels_qr.sql:162`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| department | text | لا | — | — |
| template_id | uuid | لا | — | — |
| updated_by | uuid | نعم | — | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| label_defaults_read | SELECT | authenticated | مسموح لـ: من عنده labels.print، أو من عنده labels.templates. |

### DB-26 `label_settings`

عنوان الموقع المطبوع داخل كود QR (صف واحد).

المصدر: `supabase/migrations/20261217000036_labels_qr.sql:24`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | boolean | لا | true | id |
| resolver_url | text | لا | — | ((length(resolver_url) <= 200) AND (resolver_url ~ '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{2,5})?$'::text)) |
| updated_by | uuid | نعم | — | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| label_settings_admin | UPDATE | authenticated | مسموح لـ: مدير النظام. |
| label_settings_read | SELECT | authenticated | كل من سجل الدخول بدون شرط (حتى لو حسابه موقوف وجلسته ما زالت تعمل). |

### DB-27 `label_templates`

قوالب تصميم ملصقات QR.

المصدر: `supabase/migrations/20261217000036_labels_qr.sql:49`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| name | text | لا | — | ((length(TRIM(BOTH FROM name)) >= 1) AND (length(TRIM(BOTH FROM name)) <= 80)) |
| spec | jsonb | لا | — | (_label_spec_problem(spec) IS NULL) |
| is_default | boolean | لا | false | — |
| active | boolean | لا | true | — |
| created_by | uuid | نعم | — | — |
| updated_by | uuid | نعم | — | — |
| created_at | timestamp with time zone | لا | now() | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| label_tpl_read | SELECT | authenticated | مسموح لـ: من عنده labels.print، أو من عنده labels.templates. |

### DB-28 `label_type_defaults`

القالب الافتراضي لملصقات كل نوع معدة أو تصنيف.

المصدر: `supabase/migrations/20261217000036_labels_qr.sql:180`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| type_code | text | لا | — | — |
| template_id | uuid | لا | — | — |
| updated_by | uuid | نعم | — | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| label_type_defaults_read | SELECT | authenticated | مسموح لـ: من عنده labels.print، أو من عنده labels.templates. |

### DB-29 `maintenance_plans`

خطة الصيانة لكل نوع معدة: كل كام يوم أو أسبوع أو شهر، ومن أي تاريخ يُحسب الموعد.

المصدر: `supabase/migrations/20261212000015_fridge_audit_ac_periodic_plans.sql:37`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| type_code | text | لا | — | (type_code ~ '^[A-Z]{2,10}$'::text) |
| interval_days | integer | لا | — | — |
| active | boolean | لا | true | — |
| updated_by | uuid | نعم | — | — |
| updated_at | timestamp with time zone | لا | now() | — |
| interval_value | integer | لا | — | (((interval_unit = 'day'::text) AND ((interval_value >= 1) AND (interval_value <= 730))) OR ((interval_unit = 'week'::text) AND ((interval_value >= 1) AND (interval_value <= 104))) OR ((interval_unit = 'month'::text) AND ((interval_value >= 1) AND (interval_value <= 36)))) |
| interval_unit | text | لا | 'day'::text | (interval_unit = ANY (ARRAY['day'::text, 'week'::text, 'month'::text])) AND (((interval_unit = 'day'::text) AND ((interval_value >= 1) AND (interval_value <= 730))) OR ((interval_unit = 'week'::text) AND ((interval_value >= 1) AND (interval_value <= 104))) OR ((interval_unit = 'month'::text) AND ((interval_value >= 1) AND (interval_value <= 36)))) |
| approved | boolean | لا | false | — |
| approved_by | uuid | نعم | — | — |
| approved_at | timestamp with time zone | نعم | — | — |
| due_basis | text | لا | 'last_service'::text | ((due_basis = ANY (ARRAY['last_service'::text, 'schedule'::text])) AND (change_effect = ANY (ARRAY['immediate'::text, 'next_cycle'::text]))) |
| change_effect | text | لا | 'immediate'::text | ((due_basis = ANY (ARRAY['last_service'::text, 'schedule'::text])) AND (change_effect = ANY (ARRAY['immediate'::text, 'next_cycle'::text]))) |
| anchor_date | date | نعم | — | — |
| prev_interval_value | integer | نعم | — | — |
| prev_interval_unit | text | نعم | — | — |
| changed_at | timestamp with time zone | نعم | — | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| mp_admin | ALL | authenticated | مسموح لـ: مدير النظام. |
| mp_read | SELECT | authenticated | مسموح لـ: أي مستخدم نشط. |

### DB-30 `manager_scopes`

نطاق مدير الصيانة: أقسام ومناطق وفروع وفنيون بسماح أو منع.

المصدر: `supabase/migrations/20261217000027_maintenance_policies.sql:293`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | bigint | لا | nextval('manager_scopes_id_seq'::regclass) | — |
| staff_id | uuid | لا | — | — |
| kind | text | لا | — | (kind = ANY (ARRAY['discipline'::text, 'zone'::text, 'store'::text, 'tech'::text])) |
| value | text | لا | — | ((length(value) >= 1) AND (length(value) <= 60)) |
| effect | text | لا | 'allow'::text | (effect = ANY (ARRAY['allow'::text, 'deny'::text])) |
| created_by | uuid | نعم | — | — |
| created_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| ms_admin | ALL | authenticated | مسموح لـ: مدير النظام. |
| ms_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو صاحب الصف نفسه. |

### DB-31 `notifications`

الإشعارات داخل التطبيق: صف لكل مستلم مع وقت القراءة.

المصدر: `supabase/migrations/20261212000014_refrigeration_faults_history.sql:84`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | bigint | لا | nextval('notifications_id_seq'::regclass) | — |
| recipient_id | uuid | لا | — | — |
| kind | text | لا | — | (kind = ANY (ARRAY['fault_new'::text, 'fault_status'::text, 'fault_close_request'::text, 'audit_review'::text, 'audit_returned'::text, 'audit_approved'::text, 'issue_new'::text, 'issue_status'::text, 'fault_assigned'::text])) |
| title | text | لا | — | — |
| body | text | لا | — | — |
| fault_id | uuid | نعم | — | — |
| asset_id | uuid | نعم | — | — |
| store_code | text | نعم | — | — |
| created_at | timestamp with time zone | لا | now() | — |
| read_at | timestamp with time zone | نعم | — | — |
| audit_id | uuid | نعم | — | — |
| issue_id | uuid | نعم | — | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| notif_admin_read | SELECT | authenticated | مسموح لـ: مدير النظام. |
| notif_read | SELECT | authenticated | مسموح لـ: مستلم الإشعار نفسه. |

### DB-32 `permissions`

قائمة الصلاحيات الثابتة (36 صلاحية) وخصائصها.

المصدر: `supabase/migrations/20261217000033_dynamic_access.sql:30`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| code | text | لا | — | (code ~ '^[a-z]+(\.[a-z_]+)+$'::text) |
| category | text | لا | — | (category ~ '^[a-z_]+$'::text) |
| name_ar | text | لا | — | — |
| name_en | text | لا | — | — |
| scoped | boolean | لا | true | — |
| grantable | boolean | لا | true | — |
| sensitive | boolean | لا | false | — |
| sort | integer | لا | 100 | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| perm_read | SELECT | authenticated | مسموح لـ: أي مستخدم نشط. |

### DB-33 `pin_attempts`

عداد محاولات PIN الخاطئة لحسابات غير موجودة أو بدون PIN. لا يقرؤه أي مستخدم.

المصدر: `supabase/migrations/20261121000009_security_hardening.sql:117`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| key | text | لا | — | — |
| failed | integer | لا | 0 | — |
| locked_until | timestamp with time zone | نعم | — | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| (لا توجد سياسة) | ALL | — | لا يقرؤه ولا يكتبه أي مستخدم؛ الوصول من دوال السيرفر فقط. |

### DB-34 `role_permissions`

صلاحيات كل دور مصنوع: سماح أو منع.

المصدر: `supabase/migrations/20261217000033_dynamic_access.sql:87`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| role_id | uuid | لا | — | — |
| permission | text | لا | — | — |
| effect | text | لا | 'allow'::text | (effect = ANY (ARRAY['allow'::text, 'deny'::text])) |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| rperm_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو صاحب الصف نفسه، أو من عنده هذا الدور. |

### DB-35 `role_scopes`

نطاق كل دور: أقسام، مناطق، فروع، أنواع، وحدات، طريقة شغل، فرق.

المصدر: `supabase/migrations/20261217000033_dynamic_access.sql:93`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | bigint | لا | nextval('role_scopes_id_seq'::regclass) | — |
| role_id | uuid | لا | — | — |
| kind | text | لا | — | (kind = ANY (ARRAY['dept'::text, 'type'::text, 'zone'::text, 'store'::text, 'asset'::text, 'mode'::text, 'team'::text])) |
| value | text | لا | — | ((length(value) >= 1) AND (length(value) <= 60)) |
| effect | text | لا | 'allow'::text | (effect = ANY (ARRAY['allow'::text, 'deny'::text])) |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| rscope_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو صاحب الصف نفسه، أو من عنده هذا الدور. |

### DB-36 `staff`

المستخدمون: الاسم والدور والموبايل والفرع أو المنطقة وحساب الدخول المرتبط.

المصدر: `supabase/migrations/20261120000001_schema.sql:36`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| legacy_code | text | نعم | — | — |
| full_name | text | لا | — | ((length(TRIM(BOTH FROM full_name)) >= 1) AND (length(TRIM(BOTH FROM full_name)) <= 80)) |
| username | text | نعم | — | (username ~ '^[a-z0-9._-]{3,32}$'::text) |
| role | app_role | لا | 'technician'::app_role | ((branch_code IS NULL) OR ((role)::text = 'branch_manager'::text)) |
| zone_id | uuid | نعم | — | — |
| phone | text | نعم | — | ((phone IS NULL) OR (length(phone) <= 30)) |
| auth_user_id | uuid | نعم | — | — |
| active | boolean | لا | true | — |
| created_at | timestamp with time zone | لا | now() | — |
| updated_at | timestamp with time zone | لا | now() | — |
| branch_code | text | نعم | — | ((branch_code IS NULL) OR ((role)::text = 'branch_manager'::text)) |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| staff_admin_upd | UPDATE | authenticated | مسموح لـ: مدير النظام. |
| staff_admin_ins | INSERT | authenticated | مسموح لـ: مدير النظام. |
| staff_self | SELECT | authenticated | مسموح لـ: مدير النظام، أو صاحب الصف نفسه. |

### DB-37 `staff_permissions`

استثناءات مستخدم بعينه: سماح أو منع لصلاحية.

المصدر: `supabase/migrations/20261217000033_dynamic_access.sql:109`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| staff_id | uuid | لا | — | — |
| permission | text | لا | — | — |
| effect | text | لا | — | (effect = ANY (ARRAY['allow'::text, 'deny'::text])) |
| note | text | نعم | — | ((note IS NULL) OR (length(note) <= 300)) |
| created_by | uuid | نعم | — | — |
| created_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| sperm_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو صاحب الصف نفسه. |

### DB-38 `staff_pins`

بصمة PIN (مشفرة) وعداد المحاولات الخاطئة لكل مستخدم. لا يقرؤها أي مستخدم.

المصدر: `supabase/migrations/20261121000007_pin_login.sql:10`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| staff_id | uuid | لا | — | — |
| pin_hash | text | لا | — | — |
| failed | integer | لا | 0 | — |
| locked_until | timestamp with time zone | نعم | — | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| (لا توجد سياسة) | ALL | — | لا يقرؤه ولا يكتبه أي مستخدم؛ الوصول من دوال السيرفر فقط. |

### DB-39 `staff_roles`

الأدوار المصنوعة المعطاة لكل مستخدم.

المصدر: `supabase/migrations/20261217000033_dynamic_access.sql:102`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| staff_id | uuid | لا | — | — |
| role_id | uuid | لا | — | — |
| created_by | uuid | نعم | — | — |
| created_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| sroles_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو صاحب الصف نفسه. |

### DB-40 `staff_scopes`

نطاق صلاحيات السماح لمستخدم، أو حدود عامة تضيّق كل صلاحياته (permission فارغة).

المصدر: `supabase/migrations/20261217000033_dynamic_access.sql:120`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | bigint | لا | nextval('staff_scopes_id_seq'::regclass) | — |
| staff_id | uuid | لا | — | — |
| permission | text | نعم | — | — |
| kind | text | لا | — | (kind = ANY (ARRAY['dept'::text, 'type'::text, 'zone'::text, 'store'::text, 'asset'::text, 'mode'::text, 'team'::text])) |
| value | text | لا | — | ((length(value) >= 1) AND (length(value) <= 60)) |
| effect | text | لا | 'allow'::text | (effect = ANY (ARRAY['allow'::text, 'deny'::text])) |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| sscope_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو صاحب الصف نفسه. |

### DB-41 `store_equipment`

الكميات الثابتة لمعدات الحريق الأساسية في كل فرع (طفايات، دواليب حريق…).

المصدر: `supabase/migrations/20261120000001_schema.sql:77`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| store_code | text | لا | — | — |
| p6_qty | integer | لا | 0 | ((p6_qty >= 0) AND (p6_qty <= 9999)) |
| co2_qty | integer | لا | 0 | ((co2_qty >= 0) AND (co2_qty <= 9999)) |
| fs_qty | integer | لا | 0 | ((fs_qty >= 0) AND (fs_qty <= 9999)) |
| hc_total | integer | لا | 0 | ((hc_total >= 0) AND (hc_total <= 9999)) |
| updated_by | uuid | نعم | — | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| se_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو من يرى الفرع في السلامة من الحريق. |
| se_admin | ALL | authenticated | مسموح لـ: مدير النظام. |

### DB-42 `store_items`

كميات الأنواع الإضافية من معدات الحريق في كل فرع.

المصدر: `supabase/migrations/20261121000008_admin_full_control.sql:18`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| store_code | text | لا | — | — |
| type_code | text | لا | — | — |
| qty | integer | لا | — | ((qty >= 0) AND (qty <= 9999)) |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| si_admin | ALL | authenticated | مسموح لـ: مدير النظام. |
| si_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو من يرى الفرع في السلامة من الحريق. |

### DB-43 `stores`

الفروع: الكود والاسم والمنطقة وفني السلامة المتعيّن وحالة التفعيل.

المصدر: `supabase/migrations/20261120000001_schema.sql:51`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| store_code | text | لا | — | (store_code ~ '^[A-Za-z0-9_-]{1,30}$'::text) |
| name | text | لا | — | ((length(TRIM(BOTH FROM name)) >= 1) AND (length(TRIM(BOTH FROM name)) <= 120)) |
| zone_id | uuid | نعم | — | — |
| assigned_tech_id | uuid | نعم | — | — |
| active | boolean | لا | true | — |
| flagged | boolean | لا | false | — |
| notes | text | نعم | — | ((notes IS NULL) OR (length(notes) <= 500)) |
| created_at | timestamp with time zone | لا | now() | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| stores_read | SELECT | authenticated | مسموح لـ: من يرى الفرع في السلامة من الحريق. |
| stores_read_maint | SELECT | authenticated | مسموح لـ: من يرى الفرع في الصيانة. |
| stores_admin_upd | UPDATE | authenticated | مسموح لـ: مدير النظام. |
| stores_admin_ins | INSERT | authenticated | مسموح لـ: مدير النظام. |

### DB-44 `team_members`

عضوية الفرق بتاريخ الدخول والخروج والسبب. الخارج يبقى في السجل.

المصدر: `supabase/migrations/20261217000035_team_scope.sql:37`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | bigint | لا | — | — |
| team_id | uuid | لا | — | — |
| staff_id | uuid | لا | — | — |
| role | text | لا | 'member'::text | (role = ANY (ARRAY['member'::text, 'lead'::text])) |
| joined_at | timestamp with time zone | لا | now() | ((left_at IS NULL) OR (left_at >= joined_at)) |
| left_at | timestamp with time zone | نعم | — | ((left_at IS NULL) OR (left_at >= joined_at)) |
| added_by | uuid | نعم | — | — |
| removed_by | uuid | نعم | — | — |
| reason | text | لا | — | ((length(TRIM(BOTH FROM reason)) >= 3) AND (length(TRIM(BOTH FROM reason)) <= 300)) |
| remove_reason | text | نعم | — | ((remove_reason IS NULL) OR ((length(TRIM(BOTH FROM remove_reason)) >= 3) AND (length(TRIM(BOTH FROM remove_reason)) <= 300))) |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| team_members_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو أعضاء الفريق نفسه، أو من عنده team.manage. |

### DB-45 `team_settings`

إعداد واحد: هل قادة الفرق يديرون أعضاء فرقهم.

المصدر: `supabase/migrations/20261217000035_team_scope.sql:69`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | boolean | لا | true | id |
| leads_manage_members | boolean | لا | false | — |
| updated_by | uuid | نعم | — | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| team_settings_admin | UPDATE | authenticated | مسموح لـ: مدير النظام. |
| team_settings_read | SELECT | authenticated | كل من سجل الدخول بدون شرط (حتى لو حسابه موقوف وجلسته ما زالت تعمل). |

### DB-46 `teams`

الفرق: كل فريق تابع لقسم واحد.

المصدر: `supabase/migrations/20261217000035_team_scope.sql:25`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| name | text | لا | — | ((length(TRIM(BOTH FROM name)) >= 1) AND (length(TRIM(BOTH FROM name)) <= 80)) |
| department | text | لا | — | — |
| active | boolean | لا | true | — |
| created_by | uuid | نعم | — | — |
| updated_by | uuid | نعم | — | — |
| created_at | timestamp with time zone | لا | now() | — |
| updated_at | timestamp with time zone | لا | now() | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| teams_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو أعضاء الفريق نفسه، أو من عنده team.manage. |

### DB-47 `weekly_snapshots`

أرشيف الإنجاز الأسبوعي لكل فني (السبت إلى الجمعة).

المصدر: `supabase/migrations/20261212000016_weekly_achievement.sql:15`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| week_start | date | لا | — | (EXTRACT(dow FROM week_start) = (6)::numeric) |
| staff_id | uuid | لا | — | — |
| discipline | text | لا | — | — |
| staff_name | text | لا | — | — |
| done | integer | لا | — | (done >= 0) |
| by_me | integer | لا | — | (by_me >= 0) |
| total | integer | لا | — | (total >= 0) |
| zones | _text | لا | '{}'::text[] | — |
| captured_at | timestamp with time zone | لا | now() | — |
| late | boolean | لا | false | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| ws_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو صاحب الصف نفسه. |

### DB-48 `zone_technicians`

تعيين الفنيين على المناطق لكل قسم. منه يعرف النظام من يستلم العطل.

المصدر: `supabase/migrations/20261212000013_maintenance_roles_zones_assets.sql:42`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| zone_id | uuid | لا | — | — |
| staff_id | uuid | لا | — | — |
| discipline | text | لا | — | — |
| assigned_at | timestamp with time zone | لا | now() | — |
| assigned_by | uuid | نعم | — | — |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| zt_admin | ALL | authenticated | مسموح لـ: مدير النظام. |
| zt_read | SELECT | authenticated | مسموح لـ: مدير النظام، أو صاحب الصف نفسه. |

### DB-49 `zones`

المناطق (الزونات) وحد فنيي التبريد لكل منطقة.

المصدر: `supabase/migrations/20261120000001_schema.sql:24`

| العمود | النوع | يقبل فاضي | الافتراضي | شرط |
|---|---|---|---|---|
| id | uuid | لا | gen_random_uuid() | — |
| code | text | لا | — | ((length(TRIM(BOTH FROM code)) >= 1) AND (length(TRIM(BOTH FROM code)) <= 40)) |
| name_ar | text | لا | — | ((length(TRIM(BOTH FROM name_ar)) >= 1) AND (length(TRIM(BOTH FROM name_ar)) <= 80)) |
| name_en | text | لا | — | ((length(TRIM(BOTH FROM name_en)) >= 1) AND (length(TRIM(BOTH FROM name_en)) <= 80)) |
| sort | integer | لا | 0 | — |
| active | boolean | لا | true | — |
| created_at | timestamp with time zone | لا | now() | — |
| updated_at | timestamp with time zone | لا | now() | — |
| max_refrigeration_techs | integer | نعم | — | ((max_refrigeration_techs IS NULL) OR ((max_refrigeration_techs >= 1) AND (max_refrigeration_techs <= 50))) |

| سياسة RLS | العملية | الأدوار | الشرط |
|---|---|---|---|
| zones_admin | ALL | authenticated | مسموح لـ: مدير النظام. |
| zones_read | SELECT | authenticated | مسموح لـ: أي مستخدم نشط. |

## الدوال (175)

| الكود | الدالة | المدخلات | وظيفتها | مين | SECURITY DEFINER | المصدر |
|---|---|---|---|---|---|---|
| API-001 | `_access_reason` | p jsonb | يتأكد أن تغيير الصلاحيات معه سبب مكتوب ويمرره لسجل التدقيق. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1364` |
| API-002 | `_add_interval` | d date, v integer, u text, k integer | يحسب التاريخ بعد فترة (يوم أو أسبوع أو شهر). | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | لا | `supabase/migrations/20261217000027_maintenance_policies.sql:166` |
| API-003 | `_apo_stamp` | — | يسجل من عدّل استثناء خطة الوحدة ومتى. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000027_maintenance_policies.sql:158` |
| API-004 | `_asset_gate` | p_asset uuid, p_perm text | يقرر هل للمستخدم الحالي صلاحية معينة على وحدة معينة. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:413` |
| API-005 | `_asset_perm_guard` | — | يمنع تعديل بيانات الوحدة بدون equipment.edit وتغيير التفعيل بدون equipment.activate. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:465` |
| API-006 | `_asset_store_guard` | — | يمنع تغيير فرع الوحدة مباشرة؛ النقل من «نقل لفرع تاني» فقط. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261218000037_asset_transfers.sql:102` |
| API-007 | `_asset_transfers_append_only` | — | يمنع تعديل أو حذف سجل النقل. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261218000037_asset_transfers.sql:36` |
| API-008 | `_attach_photos` | p_paths jsonb, p_asset assets, p_kind text, p_record uuid, p_slot text, p_by uuid | يربط الصور المرفوعة بالسجل بعد التأكد أنها للوحدة نفسها ومرفوعة فعلاً. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261212000014_refrigeration_faults_history.sql:179` |
| API-009 | `_atype_guard` | — | يحمي دليل المعدات: الكود ثابت، والنوع المستخدم لا يحذف ولا ينقل. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000031_equipment_catalog.sql:83` |
| API-010 | `_audit_event` | a checklist_audits, p_action text, p_from text, p_note text, me staff | يضيف حركة في سجل الفحص. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000024_flexible_audits_settings.sql:312` |
| API-011 | `_audit_pm_decide` | — | يقرر مرة واحدة هل الفحص يُحسب صيانة حسب إعدادات pm_count. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000027_maintenance_policies.sql:191` |
| API-012 | `_audit_visible` | p_store text, p_category text, p_type text, p_asset uuid | يقرر هل المستخدم يرى فحصاً من القوالب (audits.view). | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:448` |
| API-013 | `_bm_audit_fault_filter` | — | يلغي إشعار مدير الفرع بعطل اكتُشف في فحص لو الإعداد مغلق. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000027_maintenance_policies.sql:592` |
| API-014 | `_builtin_role` | p text | يرجع كود الدور الأساسي المقابل للقسم. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | لا | `supabase/migrations/20261217000034_department_behaviour.sql:70` |
| API-015 | `_cae_immutable` | — | يمنع تعديل أو حذف سجل حركات الفحص. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | لا | `supabase/migrations/20261217000024_flexible_audits_settings.sql:165` |
| API-016 | `_can_approve_close` | f asset_faults | هل المستخدم يعتمد إغلاق هذا العطل حسب السياسة. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:434` |
| API-017 | `_can_assign_fault` | f asset_faults, p_cat text | هل المستخدم يعيّن هذا العطل. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1302` |
| API-018 | `_can_audit_category` | p_role text, p_category text | هل الدور الأساسي يفحص هذا القسم. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:91` |
| API-019 | `_can_receive_fault` | p_staff uuid, f asset_faults, p_cat text | هل الموظف مؤهل لاستلام هذا العطل. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:486` |
| API-020 | `_can_work_fault` | f asset_faults | هل المستخدم يغيّر حالة العطل أو يضيف ملاحظة. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:429` |
| API-021 | `_check_access_entries` | p_perms jsonb, p_scopes jsonb, p_strict boolean | يتحقق من صحة الصلاحيات والنطاق قبل الحفظ. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1375` |
| API-022 | `_checked_in_week` | p_asset uuid, p_mode text, p_ws date, p_by uuid | هل الوحدة اتعملت هذا الأسبوع حسب سلوك القسم. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | لا | `supabase/migrations/20261217000034_department_behaviour.sql:74` |
| API-023 | `_close_approvers` | f asset_faults | قائمة من يصلهم طلب الإغلاق. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:439` |
| API-024 | `_denied` | p_staff uuid, p_perm text, p_store text, p_dept text, p_type text, p_asset uuid, p_task boolean, p_assignee uuid, p_rec_owner uuid | هل يوجد منع (على المستخدم أو دوره أو حدوده) لهذه الصلاحية. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000035_team_scope.sql:272` |
| API-025 | `_dept_guard` | — | يحمي الأقسام الأساسية والمستخدمة من الحذف والتغييرات الخطرة. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:96` |
| API-026 | `_dept_name` | p text | اسم القسم المستخدم في الإشعارات. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:87` |
| API-027 | `_dyn_allowed` | p_staff uuid, p_perm text, p_store text, p_dept text, p_type text, p_asset uuid, p_task boolean, p_assignee uuid, p_rec_owner uuid | هل يوجد سماح من دور مصنوع أو من استثناء المستخدم داخل النطاق. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:228` |
| API-028 | `_fault_close_check` | f asset_faults | يتأكد من صور الإصلاح المطلوبة قبل الإغلاق. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000027_maintenance_policies.sql:390` |
| API-029 | `_fault_prefix` | p text | بادئة كود العطل للقسم (مثل RF أو AC). | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:84` |
| API-030 | `_fire_store_techs` | p_store text | فنيو السلامة الذين يغطون الفرع. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000029_fire_safety_notifications.sql:21` |
| API-031 | `_fire_zone_sync` | — | ينسخ منطقة فني السلامة من staff.zone_id إلى fire_staff_zones. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000025_fire_zone_sync.sql:18` |
| API-032 | `_gate` | p_legacy boolean, p_perm text, p_store text, p_dept text, p_type text, p_asset uuid, p_task boolean, p_assignee uuid, p_rec_owner uuid | بوابة الصلاحيات المركزية: (قاعدة الدور الأساسي أو سماح مضاف) وبشرط عدم وجود منع. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:264` |
| API-033 | `_hash_pin` | p text | يشفّر PIN. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | لا | `supabase/migrations/20261121000007_pin_login.sql:29` |
| API-034 | `_interval_days` | v integer, u text | يحوّل الفترة إلى أيام. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | لا | `supabase/migrations/20261217000027_maintenance_policies.sql:111` |
| API-035 | `_is_unit_dept` | p text | هل القسم معداته مسجلة كوحدات. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000031_equipment_catalog.sql:22` |
| API-036 | `_issue_label` | i issues | نص مختصر لملاحظة الحريق في الإشعار. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000029_fire_safety_notifications.sql:39` |
| API-037 | `_label_settings_touch` | — | يسجل من غيّر عنوان QR ومتى. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000036_labels_qr.sql:41` |
| API-038 | `_label_spec_problem` | s jsonb | يكشف سبب عدم صلاحية تصميم الملصق. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | لا | `supabase/migrations/20261217000036_labels_qr.sql:68` |
| API-039 | `_legacy_can_access_assets` | p_store text, p_category text | قاعدة الأدوار الأساسية لرؤية وحدات فرع وقسم. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:322` |
| API-040 | `_legacy_can_approve_close` | f asset_faults | قاعدة الأدوار الأساسية لاعتماد الإغلاق. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:358` |
| API-041 | `_legacy_can_work_fault` | f asset_faults | قاعدة الأدوار الأساسية للعمل على العطل. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:343` |
| API-042 | `_legacy_close_approvers` | f asset_faults | المعتمدون من الأدوار الأساسية. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:371` |
| API-043 | `_legacy_perms` | p_role text | قائمة صلاحيات كل دور أساسي. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:305` |
| API-044 | `_mm_allows` | p_staff uuid, p_store text, p_category text | هل الفرع والقسم داخل نطاق مدير الصيانة. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:387` |
| API-045 | `_mm_tech_ok` | p_mgr uuid, p_tech uuid | هل الفني ضمن فريق مدير الصيانة. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000028_manager_tech_performance.sql:36` |
| API-046 | `_ms_guard` | — | يتحقق من صحة نطاق مدير الصيانة عند الحفظ. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:158` |
| API-047 | `_my_team_ids` | — | فرق المستخدم الحالي. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000035_team_scope.sql:140` |
| API-048 | `_next_slot` | p_anchor date, v integer, u text, p_after date | يحسب الموعد التالي من تاريخ أساس ثابت. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | لا | `supabase/migrations/20261217000027_maintenance_policies.sql:170` |
| API-049 | `_notify` | p_recipients uuid[], p_kind text, p_title text, p_body text, f asset_faults | ينشئ إشعارات خاصة بعطل. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261212000014_refrigeration_faults_history.sql:198` |
| API-050 | `_notify_audit` | p_recipients uuid[], p_kind text, p_title text, p_body text, a checklist_audits | ينشئ إشعارات خاصة بفحص. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000024_flexible_audits_settings.sql:318` |
| API-051 | `_notify_issue` | p_recipients uuid[], p_kind text, p_title text, p_body text, i issues | ينشئ إشعارات خاصة بملاحظة حريق. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000029_fire_safety_notifications.sql:31` |
| API-052 | `_notify_on_audit_event` | — | ينبّه مديري الصيانة عند إرسال فحص للمراجعة. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000027_maintenance_policies.sql:574` |
| API-053 | `_notify_on_fault_event` | — | ينبّه مديري الصيانة بالعطل الجديد في نطاقهم. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000027_maintenance_policies.sql:557` |
| API-054 | `_notify_on_issue_event` | — | ينبّه عند تغيير حالة ملاحظة حريق. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000029_fire_safety_notifications.sql:65` |
| API-055 | `_notify_on_issue_new` | — | ينبّه عند ملاحظة حريق جديدة. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000029_fire_safety_notifications.sql:46` |
| API-056 | `_perm_holders` | p_perm text, p_store text, p_dept text, p_type text, p_asset uuid | كل من عنده صلاحية معينة (بالأدوار المضافة) في مكان معين. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:295` |
| API-057 | `_photo_count` | p jsonb, lo integer, hi integer, err text | يتأكد من عدد الصور المطلوب. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | لا | `supabase/migrations/20261212000015_fridge_audit_ac_periodic_plans.sql:72` |
| API-058 | `_plan_stamp` | — | يختم خطة الصيانة بمن عدّلها ويحفظ الفترة السابقة. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000027_maintenance_policies.sql:117` |
| API-059 | `_scope_deny_hit` | p_kind text, p_value text, p_store text, p_dept text, p_type text, p_asset uuid | هل صف المنع ينطبق على هذه الحالة. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:188` |
| API-060 | `_scope_ok` | p_src text, p_owner uuid, p_perm text, p_strict boolean, p_store text, p_dept text, p_type text, p_asset uuid, p_task boolean, p_assignee uuid, p_rec_owner uuid, p_me uuid | هل النطاق يغطي هذه الحالة. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000035_team_scope.sql:242` |
| API-061 | `_scope_value_ok` | p_kind text, p_value text | هل قيمة النطاق موجودة فعلاً وقت الحفظ. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000035_team_scope.sql:226` |
| API-062 | `_settings_validate` | — | يتحقق من قيم الإعدادات وحدودها. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | لا | `supabase/migrations/20261217000027_maintenance_policies.sql:42` |
| API-063 | `_staff_zones` | p_staff uuid | كل مناطق الموظف. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | لا | `supabase/migrations/20261217000035_team_scope.sql:103` |
| API-064 | `_submit_inspection_impl` | p jsonb | التنفيذ الداخلي لحفظ الفحص الأسبوعي وفتح الملاحظات. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261212000011_fire_alarm_auto_status_saturday_week.sql:41` |
| API-065 | `_team_can` | p_team teams, p_person uuid, p_role text | هل المستخدم يدير هذا الفريق أو هذا العضو. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000035_team_scope.sql:112` |
| API-066 | `_team_hit` | p_value text, p_dept text, p_assignee uuid | هل المتعيّن على العطل عضو في الفريق. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | لا | `supabase/migrations/20261217000035_team_scope.sql:95` |
| API-067 | `_team_member_guard` | — | يمنع حذف العضوية أو تغيير تاريخها. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | لا | `supabase/migrations/20261217000035_team_scope.sql:54` |
| API-068 | `_team_reason` | p jsonb | يتأكد من كتابة سبب تغيير الفريق. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | لا | `supabase/migrations/20261217000035_team_scope.sql:164` |
| API-069 | `_team_settings_touch` | — | يسجل من غيّر إعداد قادة الفرق. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000035_team_scope.sql:76` |
| API-070 | `_tpl_guard` | — | يحمي قوالب الفحص من قيم غير صحيحة. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000031_equipment_catalog.sql:177` |
| API-071 | `_type_under` | p_type text, p_value text | هل النوع تحت هذا التصنيف. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:178` |
| API-072 | `_unit_check` | p text | طريقة احتساب إنجاز الوحدة في القسم. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | لا | `supabase/migrations/20261217000034_department_behaviour.sql:66` |
| API-073 | `_valid_layout` | p jsonb | يتحقق من شكل عرض لوحة المتابعة. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | لا | `supabase/migrations/20261212000018_dashboard_layouts.sql:27` |
| API-074 | `_week_rows` | p_week date | يحسب صفوف الإنجاز لأسبوع. | داخلية: لا يستطيع أي مستخدم استدعاءها، تستخدمها دوال أخرى. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:226` |
| API-075 | `access_check` | p_staff uuid, p_perm text, p_store text, p_dept text, p_type text | تجربة: هل مستخدم معين مسموح له بصلاحية في فرع أو قسم، ولماذا. | مدير النظام فقط. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1533` |
| API-076 | `access_history` | p_staff uuid, p_role uuid, p_limit integer | سجل كل تغييرات الأدوار والصلاحيات. | مدير النظام فقط. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1586` |
| API-077 | `access_preview` | p_staff uuid | الصلاحيات الفعلية لمستخدم وسبب كل واحدة. | مدير النظام فقط. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1501` |
| API-078 | `add_periodic_maintenance` | p jsonb | تسجيل صيانة دورية لوحدة بصورها. | مدير النظام وفني التكييف في مناطقه ومن عنده maintenance.perform. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:364` |
| API-079 | `add_repair` | p jsonb | تسجيل إصلاح لوحدة أو لعطل بالصور. | مدير النظام، فني القسم في مناطقه، ومن عنده faults.repair. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:392` |
| API-080 | `add_team_member` | p jsonb | إضافة عضو أو قائد لفريق. | مدير النظام، من عنده team.manage، وقائد الفريق لو الإعداد مفتوح. | نعم | `supabase/migrations/20261217000035_team_scope.sql:197` |
| API-081 | `admin_delete_asset` | p_id uuid | حذف وحدة لو ليس لها تاريخ. | مدير النظام فقط (الدالة تتحقق من is_admin). | نعم | `supabase/migrations/20261212000013_maintenance_roles_zones_assets.sql:166` |
| API-082 | `admin_delete_equipment_type` | p_code text | حذف نوع معدة حريق غير أساسي. | مدير النظام فقط (الدالة تتحقق من is_admin). | نعم | `supabase/migrations/20261121000008_admin_full_control.sql:285` |
| API-083 | `admin_delete_inspection` | p_id uuid | حذف فحص أسبوعي وملاحظاته نهائياً. | مدير النظام فقط (الدالة تتحقق من is_admin). | نعم | `supabase/migrations/20261121000008_admin_full_control.sql:271` |
| API-084 | `admin_delete_issue` | p_id uuid | حذف ملاحظة حريق نهائياً. | مدير النظام فقط (الدالة تتحقق من is_admin). | نعم | `supabase/migrations/20261121000008_admin_full_control.sql:264` |
| API-085 | `admin_delete_store` | p_code text, p_force boolean | حذف فرع (بعد تأكيد لو عليه فحوصات) بشرط عدم وجود وحدات. | مدير النظام فقط (الدالة تتحقق من is_admin). | نعم | `supabase/migrations/20261212000013_maintenance_roles_zones_assets.sql:179` |
| API-086 | `admin_delete_zone` | p_id uuid | حذف منطقة وفك ربط الفروع والمستخدمين بها. | مدير النظام فقط (الدالة تتحقق من is_admin). | نعم | `supabase/migrations/20261121000008_admin_full_control.sql:255` |
| API-087 | `admin_pin_list` | — | قائمة من عنده PIN. | مدير النظام فقط (الدالة تتحقق من is_admin). | نعم | `supabase/migrations/20261121000007_pin_login.sql:76` |
| API-088 | `admin_reset_settings` | p_keys text[] | إرجاع إعدادات مختارة للقيم الافتراضية. | مدير النظام فقط (الدالة تتحقق من is_admin). | نعم | `supabase/migrations/20261217000024_flexible_audits_settings.sql:227` |
| API-089 | `admin_set_pin` | p_staff uuid, p_pin text | تعيين أو إلغاء PIN لمستخدم. | مدير النظام فقط (الدالة تتحقق من is_admin). | نعم | `supabase/migrations/20261121000007_pin_login.sql:61` |
| API-090 | `admin_set_store_active` | p_store text, p_active boolean, p_reason text | تفعيل أو إيقاف فرع بسبب مكتوب. | مدير النظام فقط (الدالة تتحقق من is_admin). | نعم | `supabase/migrations/20261217000027_maintenance_policies.sql:684` |
| API-091 | `admin_staff_can_delete` | p_id uuid | فحص قديم: هل يمكن حذف الموظف. لا يستدعيه أي كود في التطبيق. | مدير النظام فقط (الدالة تتحقق من is_admin). | نعم | `supabase/migrations/20261121000008_admin_full_control.sql:280` |
| API-092 | `ar_value` | v text | يترجم قيم الفحص للعربي في نص الملاحظات. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | لا | `supabase/migrations/20261120000002_security_and_rpc.sql:162` |
| API-093 | `archive_label_template` | p jsonb | أرشفة قالب ملصقات. | مدير النظام ومن عنده labels.templates. | نعم | `supabase/migrations/20261217000036_labels_qr.sql:224` |
| API-094 | `asset_audits_of` | p_asset uuid | فحوصات وحدة للتاريخ القديم. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261212000015_fridge_audit_ac_periodic_plans.sql:186` |
| API-095 | `asset_defaults` | — | يملأ قسم الوحدة ورمزها ويتحقق من رقمها. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000031_equipment_catalog.sql:157` |
| API-096 | `asset_history` | p_asset uuid | تاريخ الوحدة (النسخة القديمة): أعطال وإصلاحات وصور. | من يملك equipment.history على الوحدة. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1036` |
| API-097 | `asset_history_full` | p_asset uuid | تاريخ الوحدة القديم مع الفحوصات والموعد المستحق. | من يملك equipment.history على الوحدة. | نعم | `supabase/migrations/20261212000015_fridge_audit_ac_periodic_plans.sql:199` |
| API-098 | `asset_overview` | p_asset uuid | ملخص الوحدة في صفحة تاريخ المعدة. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261218000038_equipment_search_history.sql:135` |
| API-099 | `asset_timeline` | p jsonb | السجل الزمني للوحدة صفحة بصفحة مع احترام كل صلاحية. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261218000038_equipment_search_history.sql:182` |
| API-100 | `assign_fault` | p_fault uuid, p_staff uuid, p_note text | تعيين العطل لفني أو إلغاء التعيين. | مدير النظام، مدير الصيانة في نطاقه، ومن عنده faults.assign. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1321` |
| API-101 | `audit_immutable` | — | يمنع تعديل أو حذف سجل التدقيق. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | لا | `supabase/migrations/20261121000009_security_hardening.sql:36` |
| API-102 | `audit_row` | — | يكتب كل تغيير في الجداول المهمة في سجل التدقيق. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1250` |
| API-103 | `bootstrap_admin` | p_email text, p_legacy_code text | إنشاء أول مدير نظام عند التركيب. | من يملك مفتاح السيرفر فقط، مرة واحدة عند التركيب. | نعم | `supabase/migrations/20261120000002_security_and_rpc.sql:406` |
| API-104 | `cairo_today` | — | تاريخ اليوم بتوقيت القاهرة. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | لا | `supabase/migrations/20261120000001_schema.sql:17` |
| API-105 | `can_access_asset_id` | p_asset uuid | هل المستخدم يرى الوحدة (equipment.view). | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:418` |
| API-106 | `can_access_asset_row` | p_store text, p_category text, p_type text, p_id uuid | نفس الفحص لصف الوحدة أثناء القراءة. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:408` |
| API-107 | `can_access_assets` | p_store text, p_category text | هل المستخدم يرى معدات قسم في فرع. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:403` |
| API-108 | `can_access_store` | p_store text | هل المستخدم يرى الفرع في جزء السلامة من الحريق. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261212212748_fire_safety_multi_zone_assignments.sql:34` |
| API-109 | `can_see_store_maint` | p_store text | هل المستخدم يرى الفرع في جزء الصيانة. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000031_equipment_catalog.sql:202` |
| API-110 | `can_upload_asset_photo` | p_name text | هل المستخدم يرفع صورة في مسار هذه الوحدة. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1225` |
| API-111 | `can_view_asset_photo` | p_name text, p_owner text | هل المستخدم يفتح هذه الصورة. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1240` |
| API-112 | `can_view_fault` | p_store text, p_asset uuid, p_type text, p_assigned uuid, p_reporter uuid | هل المستخدم يرى هذا العطل. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:423` |
| API-113 | `capture_weekly_snapshots` | p_week date | حفظ الأسابيع المنتهية في الأرشيف. | مدير النظام من صفحة الإنجاز الأسبوعي، أو الجدولة لو pg_cron موجود. | نعم | `supabase/migrations/20261212000016_weekly_achievement.sql:72` |
| API-114 | `clear_my_pin` | — | المستخدم يلغي PIN الخاص به. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261121000007_pin_login.sql:51` |
| API-115 | `current_staff_id` | — | رقم الموظف النشط المرتبط بحساب الدخول. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261120000002_security_and_rpc.sql:6` |
| API-116 | `dashboard_summary` | p_zone uuid | أرقام لوحة السلامة من الحريق. | مدير النظام فقط. | لا | `supabase/migrations/20261212000011_fire_alarm_auto_status_saturday_week.sql:273` |
| API-117 | `delete_audit_template` | p_id uuid | حذف قالب فحص. | مدير النظام ومن عنده audits.templates. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1023` |
| API-118 | `delete_dashboard_layout` | p_id uuid | حذف عرض محفوظ. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261212000018_dashboard_layouts.sql:77` |
| API-119 | `delete_maintenance_plan` | p_type text | حذف خطة صيانة نوع. | مدير النظام ومن عنده maintenance.plans في نطاقه. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:949` |
| API-120 | `eligible_assignees` | p_fault uuid | من يمكن تعيين العطل له. | من يحق له تعيين العطل نفسه. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1308` |
| API-121 | `fault_category` | p_asset uuid | قسم الوحدة. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261212000022_ac_faults_tech_performance.sql:16` |
| API-122 | `has_perm` | p_perm text, p_store text, p_dept text, p_type text, p_asset uuid | هل عند المستخدم الصلاحية من الأدوار المضافة (أو هو مدير النظام). | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:289` |
| API-123 | `inspection_alarm_guard` | — | يضبط حالة نظام الإنذار تلقائياً من بنوده. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | لا | `supabase/migrations/20261212000011_fire_alarm_auto_status_saturday_week.sql:29` |
| API-124 | `is_admin` | — | هل المستخدم مدير نظام نشط. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261120000002_security_and_rpc.sql:11` |
| API-125 | `is_manager` | — | هل المستخدم مدير صيانة نشط. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000027_maintenance_policies.sql:352` |
| API-126 | `label_data` | p_store text, p_asset_ids uuid[] | بيانات الوحدات لطباعة ملصقات QR. | مدير النظام ومن عنده labels.print لوحدات نطاقه. | نعم | `supabase/migrations/20261217000036_labels_qr.sql:269` |
| API-127 | `log_event` | p_action text, p_detail jsonb | تسجيل تصدير بيانات في سجل التدقيق. | مدير النظام فقط. | نعم | `supabase/migrations/20261121000009_security_hardening.sql:49` |
| API-128 | `login_email` | p_identifier text | تحويل رقم الموبايل إلى بريد الدخول قبل تسجيل الدخول. | أي شخص حتى قبل تسجيل الدخول. | نعم | `supabase/migrations/20261121000006_phone_login.sql:20` |
| API-129 | `maint_dashboard` | p_zone uuid, p_category text | أرقام لوحة الصيانة. | مدير النظام فقط. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:259` |
| API-130 | `maintenance_due` | p_category text | قائمة الصيانة المستحقة. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:174` |
| API-131 | `mark_notifications_read` | p_ids bigint[] | تعليم إشعارات المستخدم كمقروءة. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261212000014_refrigeration_faults_history.sql:325` |
| API-132 | `my_access` | — | صلاحيات المستخدم الحالي لإظهار الشاشات والأزرار. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1573` |
| API-133 | `my_pin_status` | — | هل عند المستخدم PIN وهل هو مقفول. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261121000007_pin_login.sql:45` |
| API-134 | `my_role` | — | دور المستخدم الحالي. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261212000013_maintenance_roles_zones_assets.sql:15` |
| API-135 | `my_team` | — | الفنيون الظاهرون للمستخدم. | مدير النظام، مدير الصيانة، ومن عنده team.view؛ غيرهم يرجع لهم فارغاً. | نعم | `supabase/migrations/20261217000035_team_scope.sql:295` |
| API-136 | `normalize_phone` | p text | توحيد شكل رقم الموبايل. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | لا | `supabase/migrations/20261121000006_phone_login.sql:6` |
| API-137 | `notification_overview` | p_days integer | لكل مستلم: كم إشعار وكم غير مقروء. | مدير النظام فقط. | نعم | `supabase/migrations/20261212000017_admin_notification_monitor.sql:8` |
| API-138 | `pin_check` | p_identifier text, p_pin text | التحقق من PIN عند الدخول السريع وعدّ المحاولات الخاطئة. | خدمة السيرفر (Edge Function) فقط. | نعم | `supabase/migrations/20261121000009_security_hardening.sql:127` |
| API-139 | `pin_is_weak` | p text | هل PIN ضعيف. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | لا | `supabase/migrations/20261121000007_pin_login.sql:21` |
| API-140 | `public_settings` | — | اسم التطبيق ورسالة الدخول ومدة الخمول قبل تسجيل الدخول. | أي شخص حتى قبل تسجيل الدخول. | نعم | `supabase/migrations/20261120000002_security_and_rpc.sql:109` |
| API-141 | `remove_team_member` | p jsonb | إخراج عضو من فريق. | مدير النظام، من عنده team.manage، وقائد الفريق لو الإعداد مفتوح. | نعم | `supabase/migrations/20261217000035_team_scope.sql:213` |
| API-142 | `report_fault` | p jsonb | الإبلاغ عن عطل بالوصف والصور. | مدير الفرع لفرعه، ومدير النظام، ومن عنده faults.report في النطاق. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:503` |
| API-143 | `request_source` | — | بيانات مصدر الطلب لسجل التدقيق. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | لا | `supabase/migrations/20261121000009_security_hardening.sql:22` |
| API-144 | `review_checklist_audit` | p_id uuid, p_decision text, p_note text | اعتماد أو إرجاع فحص. | مدير النظام، مدير الصيانة لو mm_can_review_audits مفعّل، ومن عنده audits.approve. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:839` |
| API-145 | `review_fault_close` | p_fault uuid, p_decision text, p_note text | اعتماد أو إرجاع طلب إغلاق عطل. | حسب سياسة الإغلاق: مدير النظام، ومدير الصيانة لو الإعداد يسمح، ومن عنده faults.close؛ وليس مقدم الطلب نفسه. | نعم | `supabase/migrations/20261217000027_maintenance_policies.sql:466` |
| API-146 | `revoke_user_sessions` | p_user uuid | إنهاء كل جلسات مستخدم. | خدمة السيرفر (Edge Function) فقط. | نعم | `supabase/migrations/20261121000009_security_hardening.sql:179` |
| API-147 | `save_access_role` | p jsonb | إنشاء أو تعديل دور بصلاحياته ونطاقه. | مدير النظام فقط. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1406` |
| API-148 | `save_audit_template` | p jsonb | حفظ قالب فحص وبنوده. | مدير النظام ومن عنده audits.templates. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:427` |
| API-149 | `save_checklist_audit` | p jsonb | حفظ مسودة فحص أو إرساله، وفتح عطل لو طُلب. | مدير النظام، فنيو التبريد والتكييف لأقسامهم، ومن عنده audits.perform. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:669` |
| API-150 | `save_dashboard_layout` | p_id uuid, p_name text, p_layout jsonb, p_make_default boolean | حفظ عرض للوحة المتابعة. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261212000018_dashboard_layouts.sql:40` |
| API-151 | `save_label_template` | p jsonb | حفظ قالب ملصقات. | مدير النظام ومن عنده labels.templates. | نعم | `supabase/migrations/20261217000036_labels_qr.sql:198` |
| API-152 | `save_maintenance_plan` | p jsonb | حفظ خطة صيانة نوع. | مدير النظام ومن عنده maintenance.plans في نطاقه. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:930` |
| API-153 | `save_team` | p jsonb | إنشاء أو تعديل فريق. | مدير النظام ومن عنده team.manage للقسم. | نعم | `supabase/migrations/20261217000035_team_scope.sql:172` |
| API-154 | `search_equipment` | p jsonb | البحث عن معدة بالكود أو الفرع أو الاسم. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261218000038_equipment_search_history.sql:40` |
| API-155 | `set_default_dashboard_layout` | p_id uuid | اختيار العرض الافتراضي. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261212000018_dashboard_layouts.sql:65` |
| API-156 | `set_label_default` | p jsonb | تحديد القالب الافتراضي (عام أو قسم أو نوع). | مدير النظام ومن عنده labels.templates. | نعم | `supabase/migrations/20261217000036_labels_qr.sql:241` |
| API-157 | `set_my_pin` | p_pin text | المستخدم يحفظ PIN الخاص به. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261121000007_pin_login.sql:33` |
| API-158 | `set_staff_access` | p jsonb | حفظ أدوار واستثناءات وحدود مستخدم. | مدير النظام فقط. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:1449` |
| API-159 | `setting` | k text, fallback jsonb | قراءة قيمة إعداد مع القيمة الافتراضية. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000024_flexible_audits_settings.sql:222` |
| API-160 | `setting` | p_key text | قراءة قيمة إعداد مع القيمة الافتراضية. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261217000024_flexible_audits_settings.sql:222` |
| API-161 | `setting_defaults` | — | القيم الافتراضية للإعدادات. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | لا | `supabase/migrations/20261217000027_maintenance_policies.sql:29` |
| API-162 | `staff_guard` | — | يحمي المستخدمين: آخر مدير، ربط حساب الدخول، والفرع مع الدور. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | لا | `supabase/migrations/20261120000002_security_and_rpc.sql:57` |
| API-163 | `staff_phone_guard` | — | يوحّد الموبايل ويمنع تكراره. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | لا | `supabase/migrations/20261121000006_phone_login.sql:34` |
| API-164 | `store_impact` | p_store text | ما الذي يتأثر بإيقاف فرع. | مدير النظام فقط. | نعم | `supabase/migrations/20261217000027_maintenance_policies.sql:669` |
| API-165 | `submit_asset_audit` | p jsonb | حفظ الفحص الأسبوعي لوحدة تبريد بالقراءات والصور. | مدير النظام وفني القسم في مناطقه ومن عنده audits.perform. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:316` |
| API-166 | `submit_inspection` | p jsonb | حفظ الفحص الأسبوعي للفرع (يعمل بعد رجوع الإنترنت أيضاً). | فني الكهرباء للفروع المتاحة له، ومدير النظام. | نعم | `supabase/migrations/20261121000009_security_hardening.sql:72` |
| API-167 | `tech_performance` | p_from date, p_to date, p_category text | أرقام أداء الفنيين في فترة. | مدير النظام، مدير الصيانة، ومن عنده reports.performance. | نعم | `supabase/migrations/20261217000035_team_scope.sql:309` |
| API-168 | `touch_updated_at` | — | يحدّث وقت آخر تعديل. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | لا | `supabase/migrations/20261120000001_schema.sql:14` |
| API-169 | `transfer_asset` | p jsonb | نقل وحدة لفرع آخر بسبب. | مدير النظام ومن عنده equipment.edit على الفرعين. | نعم | `supabase/migrations/20261218000037_asset_transfers.sql:61` |
| API-170 | `update_fault` | p_fault uuid, p_status text, p_note text | تغيير حالة العطل أو إضافة ملاحظة أو طلب الإغلاق. | مدير النظام، فني القسم في مناطقه، مدير الصيانة في نطاقه، ومن عنده faults.update. | نعم | `supabase/migrations/20261217000033_dynamic_access.sql:870` |
| API-171 | `update_issue` | p_issue uuid, p_status issue_status, p_assigned uuid, p_note text | مدير النظام فقط (الدالة تتحقق من is_admin). | مدير النظام فقط (الدالة تتحقق من is_admin). | نعم | `supabase/migrations/20261120000002_security_and_rpc.sql:319` |
| API-172 | `week_start_of` | d date | بداية الأسبوع (السبت). | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | لا | `supabase/migrations/20261212000011_fire_alarm_auto_status_saturday_week.sql:14` |
| API-173 | `weekly_achievement` | p_week date | الإنجاز الأسبوعي الحالي أو المؤرشف. | أي مستخدم مسجل دخول ونشط، والنتيجة حسب نطاقه. | نعم | `supabase/migrations/20261212000016_weekly_achievement.sql:94` |
| API-174 | `zone_limit_guard` | — | يمنع تقليل حد الفنيين عن العدد الحالي. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261212000020_zone_refrigeration_limit_setting.sql:43` |
| API-175 | `zone_tech_guard` | — | يتحقق من دور الفني والحد عند تعيينه على منطقة. | لا يستدعيها أحد مباشرة؛ تعمل تلقائياً عند الحفظ في الجدول. | نعم | `supabase/migrations/20261217000034_department_behaviour.sql:131` |

## الأنواع

| النوع | القيم |
|---|---|
| app_role | admin، technician، branch_manager، refrigeration_tech، ac_tech، maintenance_manager، custom |
| issue_priority | critical، high، medium، low |
| issue_status | open، assigned، in_progress، resolved، closed |
| asset_faults.status (check) | open، in_progress، pending_close، resolved |
| asset_fault_events.kind (check) | reported، status، note، assigned |
| checklist_audits.status (check) | draft، submitted، returned، approved، closed |
| checklist_audits.result (check) | ok، remarks، fault |
| asset_maintenance.kind (check) | corrective، periodic |
| departments.unit_check (check) | weekly_audit، periodic، both، none |
| scope kind | dept، type، zone، store، asset، mode، team |
| effect | allow، deny |

## التخزين

| المخزن | عام؟ | الحد | الأنواع | السياسات |
|---|---|---|---|---|
| maintenance | لا | 8388608 | image/jpeg، image/png، image/webp | maint_photo_delete: مسموح لـ: رافع الصورة نفسه، وبشرط أنها غير مربوطة بأي سجل.<br>maint_photo_select: مسموح لـ: من يحق له رؤية صور الوحدة أو رافع الصورة.<br>maint_photo_insert: مسموح لـ: من يحق له رفع صور للوحدة. |

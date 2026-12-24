# كتالوج القيم

> الإصدار الموثّق: 1.27.0 (`e804c77`) — تاريخ الإعداد: 2026-12-23 — المصدر: كود المستودع + تجربة على نسخة محلية ببيانات تجريبية. الإنتاج اتراجع بالقراءة فقط.
>
> **بعد المراجعة:** الملف بيوصف 1.27.0. اللي اتغيّر في 1.28.0 مكتوب في `../fixes-1.28.0/README.md`. ملفات الأدلة الكبيرة (العروض والـ PDF والصور) متسلّمة برّه المستودع، فأي إشارة ليها هنا مش رابط لملف موجود في GitHub.

## ملخص القيم

| الكود | الإعداد | الاسم التقني | النوع | الافتراضي | المسموح | أقل | أكبر | الخطر |
|---|---|---|---|---|---|---|---|---|
| SET-001 | اسم التطبيق (عربي) | `app_settings.app_name_ar` | text | إدارة الصيانة والسلامة | — | 1 | 200 | LOW |
| SET-002 | اسم التطبيق (إنجليزي) | `app_settings.app_name_en` | text | Maintenance & Safety | — | 1 | 200 | LOW |
| SET-003 | رسالة الدخول (عربي) | `app_settings.login_message_ar` | text | سجّل دخولك باسم المستخدم وكلمة المرور | — | 0 | 200 | LOW |
| SET-004 | رسالة الدخول (إنجليزي) | `app_settings.login_message_en` | text | Sign in with your username and password | — | 0 | 200 | LOW |
| SET-005 | يُعتبر الفرع متأخر بعد (يوم) | `app_settings.overdue_days` | number | 7 | — | 1 | 60 | MEDIUM |
| SET-006 | تسجيل خروج تلقائي بعد عدم نشاط (دقيقة) | `app_settings.session_idle_minutes` | number | 480 | — | 5 | 1440 | HIGH |
| SET-007 | إلزام الفني بكتابة ملاحظات لما يكون فيه مشكلة | `app_settings.require_remarks_on_issue` | boolean | لا | true (الملاحظات إلزامية للبند اللي فيه مشكلة.)، false (الملاحظات اختيارية.) | — | — | MEDIUM |
| SET-008 | آخر يوم في الأسبوع (غير مستخدم) | `app_settings.week_deadline_dow` | number | 6 | 0 (الأحد)، 1 (الاثنين)، 2 (الثلاثاء)، 3 (الأربعاء)، 4 (الخميس)، 5 (الجمعة)، 6 (السبت) | 0 | 6 | LOW |
| SET-009 | الفروع اللي بتظهر لفني الكهرباء | `app_settings.tech_store_scope` | select | assigned | assigned (الفروع المتعيّنة له بالاسم فقط.)، zone (كل فروع مناطقه النشطة زائد المتعيّنة له بالاسم.) | — | — | HIGH |
| SET-010 | مراجعة الفحوصات | `app_settings.audit_review_mode` | select | template | template (حسب خانة المراجعة في كل قالب؛ لو القالب اتمسح يستنى مراجعة.)، always (كل فحص يستنى اعتماد.)، never (يتقفل على طول.) | — | — | HIGH |
| SET-011 | السماح بحفظ الفحص كمسودة وتكملته بعدين | `app_settings.audit_allow_drafts` | boolean | نعم | true (زر المسودة ظاهر والحفظ مسموح.)، false (الزر مخفي، والسيرفر يرفض عمل مسودة جديدة؛ المنع في السيرفر عند إنشاء الفحص وليس عند تعديل مسودة موجودة.) | — | — | MEDIUM |
| SET-012 | السماح للمدير يعتمد فحص عمله بنفسه (مش مستحسن) | `app_settings.audit_self_review` | boolean | لا | true (نفس الشخص يقدر يعتمد فحصه.)، false (يظهر «مينفعش تعتمد فحص انت اللي عامله. لازم مدير تاني يراجعه.») | — | — | HIGH |
| SET-013 | أقصى عدد صور لكل بند | `app_settings.audit_max_photos` | number | 4 | — | 1 | 10 | LOW |
| SET-014 | سياسة إغلاق الأعطال | `app_settings.fault_close_policy` | select | manager | direct (الفني يقفل بنفسه بعد تسجيل الحل.)، manager (الفني يطلب، ومدير الصيانة في نطاقه أو صاحب صلاحية «اعتماد إغلاق الأعطال» أو الأدمن يعتمد.)، admin (الفني يطلب والأدمن فقط يعتمد.) | — | — | CRITICAL |
| SET-015 | لازم صورة للإصلاح (بعد) قبل الإغلاق | `app_settings.fault_close_require_photo` | boolean | لا | true (لازم إصلاح مسجل بصورة: «الإعدادات بتطلب صورة للإصلاح قبل الإغلاق…»)، false (الصورة اختيارية.) | — | — | MEDIUM |
| SET-016 | لازم صورة قبل الإصلاح كمان | `app_settings.fault_close_require_before_photo` | boolean | لا | true (لازم صورة قبل: «الإعدادات بتطلب صورة قبل الإصلاح…»)، false (اختيارية.) | — | — | MEDIUM |
| SET-017 | الفحص الدوري المخطط يتحسب صيانة | `app_settings.pm_count_scheduled_audits` | boolean | لا | true (الفحص يبقى آخر خدمة والموعد يتحسب منه.)، false (الموعد لا يتأثر.) | — | — | HIGH |
| SET-018 | الفحص المفاجئ يتحسب صيانة | `app_settings.pm_count_spot_audits` | boolean | لا | true (الفحص يبقى آخر خدمة والموعد يتحسب منه.)، false (الموعد لا يتأثر.) | — | — | HIGH |
| SET-019 | الفحص المرتبط ببلاغ عطل يتحسب صيانة | `app_settings.pm_count_fault_audits` | boolean | لا | true (الفحص يبقى آخر خدمة والموعد يتحسب منه.)، false (الموعد لا يتأثر.) | — | — | HIGH |
| SET-020 | يراجع ويعتمد الفحوصات | `app_settings.mm_can_review_audits` | boolean | نعم | true (يراجع ويوصله إشعار.)، false (لا يراجع إلا لو معاه صلاحية «اعتماد نتائج الفحوصات» من دور أو سماح. وإشعار «فحص محتاج مراجعة» يقف عن كل مديري الصيانة، حتى اللي معاه الصلاحية.) | — | — | HIGH |
| SET-021 | يعتمد طلبات إغلاق الأعطال (لو السياسة كده) | `app_settings.mm_can_approve_fault_close` | boolean | نعم | true (يعتمد لو السياسة «مدير الصيانة».)، false (لا يعتمد إلا بصلاحية «اعتماد إغلاق الأعطال».) | — | — | HIGH |
| SET-022 | يعيد فتح عطل مقفول | `app_settings.mm_can_reopen_faults` | boolean | لا | true (زر إعادة الفتح يظهر ويعمل.)، false (ممنوع إلا بصلاحية «إعادة فتح الأعطال».) | — | — | MEDIUM |
| SET-023 | مديرو الصيانة يوصلهم كل عطل جديد في نطاقهم | `app_settings.notify_managers_on_fault` | boolean | نعم | true (يوصلهم إشعار «عطل جديد».)، false (لا يوصلهم إشعار العطل الجديد.) | — | — | MEDIUM |
| SET-024 | مدير الفرع يوصله العطل اللي اتكشف في فحص | `app_settings.notify_branch_manager_on_audit_fault` | boolean | نعم | true (يوصله إشعار.)، false (إشعار العطل الجديد الناتج من فحص لا يتسجل لمدير الفرع.) | — | — | LOW |
| SET-025 | الاسم بالعربي | `equipment_types.name_ar` | text | اسم كل نوع | — | 0 | 80 | LOW |
| SET-026 | الاسم بالإنجليزي | `equipment_types.name_en` | text | اسم كل نوع | — | 0 | 80 | LOW |
| SET-027 | نشط | `equipment_types.active` | boolean | نعم | true (ظاهر في الفحص.)، false (لا يظهر في الفحص.) | — | — | HIGH |
| SET-028 | أولوية العطل | `equipment_types.issue_priority` | select | medium | critical (حرج)، high (عالي)، medium (متوسط)، low (منخفض) | — | — | MEDIUM |
| SET-029 | الأيقونة | `equipment_types.icon` | select | box في التعديل، light في الإضافة | light (شكل كشاف طوارئ)، exit (شكل لوحة مخرج)، aid (شكل شنطة إسعافات)، smoke (شكل كاشف دخان)، sprinkler (شكل رشاش مياه)، blanket (شكل بطانية حريق)، p6 (شكل طفاية بودرة)، co2 (شكل طفاية CO2)، al (شكل جرس إنذار)، hc (شكل خزانة خرطوم)، fp (شكل طرمبة حريق)، fs (شكل عدسة بحث بداخلها شعلة)، box (شكل صندوق (شكل عام)) | — | — | LOW |
| SET-030 | طريقة الفحص | `equipment_types.kind` | radio | count | count (عدّ سليم وتالف ومفقود.)، check (سليم أو فيه مشكلة.)، builtin (للأنواع الأصلية فقط.) | — | — | MEDIUM |
| SET-031 | كود (إنجليزي صغير وأرقام) | `equipment_types.code` | text | لا يوجد | — | 2 | 31 | LOW |
| SET-032 | نسخة احتياطية | `Settings.tsx backup()` | action | لا يوجد | — | — | — | HIGH |
| SET-033 | نشط | `departments.active` | boolean | نعم | true (ظاهر.)، false (مخفي من الفلاتر.) | — | — | HIGH |
| SET-034 | طريقة متابعة الوحدة | `departments.unit_check` | select | periodic للقسم الجديد؛ التبريد weekly_audit والتكييف periodic | weekly_audit (جرد أسبوعي.)، periodic (صيانة دورية.)، both (الاتنين.)، none (من غير متابعة؛ الوحدات تختفي من المستحق.) | — | — | HIGH |
| SET-035 | يدخل في الإنجاز الأسبوعي للفنيين | `departments.weekly_target` | boolean | false للقسم الجديد؛ true للتبريد والتكييف | true (يدخل.)، false (لا يدخل.) | — | — | MEDIUM |
| SET-036 | بادئة كود العطل | `departments.fault_prefix` | text | فاضي للقسم الجديد؛ RF للتبريد وAC للتكييف | — | 2 | 5 | LOW |
| SET-037 | اسم القسم في الإشعارات | `departments.notify_name_ar` | text | فاضي للقسم الجديد؛ «تبريد» و«تكييف» | — | 0 | 30 | LOW |
| SET-038 | فنيين مناطق للقسم ده | `departments.zone_techs` | boolean | false للقسم الجديد؛ true للتبريد والتكييف | true (التعيين مسموح.)، false (ممنوع: ZONE_TECHS_DISABLED.) | — | — | MEDIUM |
| SET-039 | أقصى عدد فنيين في المنطقة | `departments.zone_tech_limit` | number | فاضي | — | 1 | 50 | MEDIUM |
| SET-040 | الفترة | `maintenance_plans.interval_value` | number | لا يوجد للنوع الجديد | — | 1 | 730 | HIGH |
| SET-041 | وحدة الفترة (يوم / أسبوع / شهر) | `maintenance_plans.interval_unit` | select | day | day (يوم)، week (أسبوع)، month (شهر) | — | — | HIGH |
| SET-042 | الخطة شغالة | `maintenance_plans.active` | boolean | نعم | true (الخطة تتحسب.)، false (الوحدات حالتها «من غير خطة»، إلا لو لها فترة خاصة.) | — | — | HIGH |
| SET-043 | معتمدة | `maintenance_plans.approved` | boolean | لا | true (معتمدة ومواعيدها شغالة.)، false (محتاجة اعتماد ومن غير مواعيد.) | — | — | CRITICAL |
| SET-044 | حساب الموعد الجاي | `maintenance_plans.due_basis` | select | last_service | last_service (من آخر صيانة اتنفذت؛ وحدة من غير صيانة موعدها النهاردة.)، schedule (جدول ثابت من تاريخ بداية.) | — | — | HIGH |
| SET-045 | لو غيّرت الفترة | `maintenance_plans.change_effect` | select | immediate | immediate (على طول.)، next_cycle (الفترة القديمة تفضل لحد ما الوحدة تتخدم بعد التغيير.) | — | — | HIGH |
| SET-046 | تاريخ بداية الجدول | `maintenance_plans.anchor_date` | date | فاضي | — | — | — | HIGH |
| SET-047 | فترة خاصة لمعدة | `asset_plan_overrides.interval_value + interval_unit` | number + select | لا يوجد (الوحدة شهر) | — | 1 | 730 | MEDIUM |
| SET-048 | تشغيل / إيقاف | `asset_plan_overrides.active` | boolean | نعم | true (الفترة الخاصة شغالة.)، false (الوحدة على خطة نوعها.) | — | — | MEDIUM |
| SET-049 | السبب | `asset_plan_overrides.reason` | text | فاضي | — | 0 | 500 | LOW |
| SET-050 | نطاق مدير الصيانة: الأقسام | `manager_scopes (kind=discipline)` | سماح أو منع أو من غير تحديد | لا قاعدة | allow (سماح لـ: كود قسم معدات)، deny (منع لـ: كود قسم معدات)، — (حذف القاعدة) | — | — | HIGH |
| SET-051 | نطاق مدير الصيانة: المناطق | `manager_scopes (kind=zone)` | سماح أو منع أو من غير تحديد | لا قاعدة | allow (سماح لـ: * أو معرّف منطقة)، deny (منع لـ: * أو معرّف منطقة)، — (حذف القاعدة) | — | — | HIGH |
| SET-052 | نطاق مدير الصيانة: فروع بعينها | `manager_scopes (kind=store)` | سماح أو منع أو من غير تحديد | لا قاعدة | allow (سماح لـ: كود فرع)، deny (منع لـ: كود فرع)، — (حذف القاعدة) | — | — | HIGH |
| SET-053 | نطاق مدير الصيانة: فنيين بعينهم | `manager_scopes (kind=tech)` | سماح أو منع أو من غير تحديد | لا قاعدة | allow (سماح لـ: معرّف فني)، deny (منع لـ: معرّف فني)، — (حذف القاعدة) | — | — | HIGH |
| SET-054 | الفروع الموقوفة | `stores.active` | boolean | نعم | true (نشط.)، false (موقوف ولا تتحسب مواعيده.) | — | — | HIGH |
| SET-055 | قادة الفرق يقدروا يضيفوا ويشيلوا أعضاء فرقهم | `team_settings.leads_manage_members` | boolean | لا | true (القادة يديروا الأعضاء.)، false (الأدمن وأصحاب «إدارة الفرق» فقط.) | — | — | HIGH |
| SET-056 | عنوان الـ QR الدائم | `label_settings.resolver_url` | url | عنوان workers.dev المحفوظ من migration 36 (القيمة في label_settings) | — | — | 200 | CRITICAL |
| SET-057 | اللغة | `fs-lang` | select | ar | ar (عربي من اليمين)، en (إنجليزي من الشمال) | — | — | LOW |
| SET-058 | الوضع الليلي | `fs-theme` | boolean | فاضي = فاتح | light (فاتح)، dark (داكن) | — | — | LOW |
| SET-059 | طريقة الدخول المحفوظة | `fs-login-mode` | select | password | password (كلمة مرور)، pin (PIN) | — | — | LOW |
| SET-060 | اسم الدخول المحفوظ | `fs-login-id` | text | فاضي | — | — | — | LOW |
| SET-061 | تأجيل إعداد الـ PIN | `fs-pin-later` | boolean | فاضي = يظهر | — | — | — | LOW |
| SET-062 | وقت آخر نشاط | `fs-last-activity` | timestamp | وقت الدخول | — | — | — | LOW |
| SET-063 | عنوان خادم البيانات | `VITE_SUPABASE_URL` | text | لا يوجد: النسخة بلا قاعدة بيانات. الإنتاج من `main` أو `APP_ENV=production` فقط (من 1.29.0) | — | — | — | CRITICAL |
| SET-064 | المفتاح العام | `VITE_SUPABASE_ANON_KEY` | text | لا يوجد: النسخة بلا قاعدة بيانات. الإنتاج من `main` أو `APP_ENV=production` فقط (من 1.29.0) | — | — | — | CRITICAL |
| SET-065 | نطاق أسماء الدخول | `VITE_LOGIN_DOMAIN` | text | fs.local | — | — | — | CRITICAL |
| SET-066 | نطاق أسماء الدخول في السيرفر | `LOGIN_DOMAIN` | text | fs.local | — | — | — | CRITICAL |
| SET-067 | المواقع المسموح لها | `ALLOWED_ORIGINS` | text | * | — | — | — | HIGH |
| SET-068 | مهلة الطلب | `timedFetch 20_000` | number | 20 | — | — | — | LOW |
| SET-069 | مدة اعتبار البيانات حديثة | `staleTime 30_000` | number | 30 | — | — | — | LOW |
| SET-070 | مدة تخزين صلاحيات المستخدم | `my-access staleTime 60_000` | number | 60 | — | — | — | LOW |
| SET-071 | سطور صفحة سجل التدقيق | `range(page * 50)` | number | 50 | — | — | — | LOW |
| SET-072 | حد قائمة متابعة الإشعارات | `limit(300)` | number | 300 | — | — | — | LOW |
| SET-073 | عنوان خادم Supabase | `VITE_SUPABASE_URL` | url | لا يوجد: النسخة بلا قاعدة بيانات. الإنتاج من `main` أو `APP_ENV=production` فقط (من 1.29.0) | — | — | — | CRITICAL |
| SET-074 | المفتاح العام لـ Supabase | `VITE_SUPABASE_ANON_KEY` | text | لا يوجد: النسخة بلا قاعدة بيانات. الإنتاج من `main` أو `APP_ENV=production` فقط (من 1.29.0) | — | — | — | CRITICAL |
| SET-075 | نطاق حسابات الدخول | `VITE_LOGIN_DOMAIN` | text | fs.local | — | — | — | CRITICAL |
| SET-076 | رقم نسخة الكود المنشورة | `WORKERS_CI_COMMIT_SHA / CF_PAGES_COMMIT_SHA / GITHUB_SHA` | text | أول متغير موجود بالترتيب، ثم git rev-parse HEAD، ثم unknown | — | — | — | LOW |
| SET-077 | رقم إصدار التطبيق | `package.json version` | text | 1.27.0 | — | — | — | LOW |
| SET-078 | المسار النسبي للملفات | `base` | text | ./ | — | — | — | HIGH |
| SET-079 | ملف المكتبات المشتركة | `manualChunks` | text | vendor | — | — | — | LOW |
| SET-080 | تشغيل داخل نظام CI | `CI` | boolean | يضعه GitHub Actions | — | — | — | LOW |
| SET-081 | مسار متصفح الاختبار | `PW_CHROMIUM` | text | غير محدد (متصفح Playwright نفسه) | — | — | — | LOW |
| SET-082 | لغة ومنطقة وقت الاختبار | `locale / timezoneId` | text | ar-EG / Africa/Cairo | — | — | — | LOW |
| SET-083 | نطاق الحسابات في دالة المستخدمين | `LOGIN_DOMAIN (admin-users)` | text | fs.local | — | — | — | HIGH |
| SET-084 | المواقع المسموح لها باستدعاء الدوال | `ALLOWED_ORIGINS` | list | * (كل المواقع) | — | — | — | MEDIUM |
| SET-085 | عنوان المشروع داخل الدوال | `SUPABASE_URL` | url | يضعه Supabase تلقائيًا | — | — | — | HIGH |
| SET-086 | المفتاح السري للخادم | `SUPABASE_SERVICE_ROLE_KEY` | secret | يضعه Supabase تلقائيًا (سر) | — | — | — | CRITICAL |
| SET-087 | المفتاح العام داخل دالة الـ PIN | `SUPABASE_ANON_KEY (pin-login)` | text | يضعه Supabase تلقائيًا | — | — | — | HIGH |
| SET-088 | رقم المشروع في ملف الإعداد | `project_id` | text | مشروع الإنتاج (القيمة في الملف) | — | — | — | HIGH |
| SET-089 | فحص الجلسة عند بوابة admin-users | `functions.admin-users.verify_jwt` | boolean | false | — | — | — | HIGH |
| SET-090 | فحص الجلسة عند بوابة pin-login | `functions.pin-login.verify_jwt` | boolean | false | — | — | — | HIGH |
| SET-091 | عنوان التطبيق الذي تفتحه أكواد QR | `APP_URL` | url | فاضي (نفس عنوان الـ Worker) | — | — | — | CRITICAL |
| SET-092 | اسم الـ Worker | `name` | text | talabat-maintenan | — | — | — | CRITICAL |
| SET-093 | تاريخ توافق Cloudflare | `compatibility_date` | date | 2026-11-01 | — | — | — | MEDIUM |
| SET-094 | ملف كود الـ Worker | `main` | text | ./worker/index.js | — | — | — | HIGH |
| SET-095 | الاحتفاظ بمتغيرات لوحة Cloudflare | `keep_vars` | boolean | true | — | — | — | HIGH |
| SET-096 | نشر نسخ المعاينة | `previews` | json | {} (فاضي) | — | — | — | LOW |
| SET-097 | مجلد ملفات الموقع | `assets.directory / binding` | text | ./dist / ASSETS | — | — | — | HIGH |
| SET-098 | الصفحات غير الموجودة | `assets.not_found_handling` | text | single-page-application | — | — | — | HIGH |
| SET-099 | المسارات التي تمر على الـ Worker أولًا | `assets.run_worker_first` | list | /assets/*, /u/* | — | — | — | CRITICAL |
| SET-100 | شكل رقم الوحدة المقبول | `UUID (worker/index.js)` | regex | UUID كامل فقط | — | — | — | HIGH |
| SET-101 | سياسة مصادر المحتوى | `Content-Security-Policy` | text | السكربت من نفس الموقع فقط، والخطوط من Google Fonts، والباقي كما في السطر المذكور | — | — | — | HIGH |
| SET-102 | منع فتح التطبيق داخل موقع آخر | `X-Frame-Options` | text | DENY | — | — | — | MEDIUM |
| SET-103 | منع تخمين نوع الملف | `X-Content-Type-Options` | text | nosniff | — | — | — | MEDIUM |
| SET-104 | معلومات الصفحة السابقة | `Referrer-Policy` | text | strict-origin-when-cross-origin | — | — | — | MEDIUM |
| SET-105 | إيقاف خصائص الجهاز | `Permissions-Policy` | text | camera, microphone, geolocation, payment, usb كلها مقفولة | — | — | — | MEDIUM |
| SET-106 | إجبار الاتصال الآمن | `Strict-Transport-Security` | text | max-age=31536000; includeSubDomains | — | — | — | HIGH |
| SET-107 | عزل النافذة | `Cross-Origin-Opener-Policy` | text | same-origin | — | — | — | MEDIUM |
| SET-108 | حفظ ملفات التطبيق في المتصفح | `Cache-Control (/assets/*)` | text | public, max-age=31536000, immutable | — | — | — | MEDIUM |
| SET-109 | تحديث ملف العمل بدون إنترنت | `Cache-Control (/sw.js)` | text | no-cache | — | — | — | HIGH |
| SET-110 | طريقة تحديث التطبيق | `registerType` | text | prompt | prompt (يسأل المستخدم)، autoUpdate (يحدّث تلقائيًا (غير مستخدم)) | — | — | MEDIUM |
| SET-111 | اسم التطبيق المثبت | `manifest.name / short_name` | text | Talabat Mart — Maintenance & Safety / Maintenance | — | — | — | LOW |
| SET-112 | لغة واتجاه التطبيق المثبت | `manifest.lang / dir` | text | ar / rtl | — | — | — | LOW |
| SET-113 | بداية ونطاق التطبيق | `manifest.start_url / scope` | text | ./ / ./ | — | — | — | MEDIUM |
| SET-114 | شكل نافذة التطبيق | `manifest.display / orientation` | text | standalone / any | — | — | — | LOW |
| SET-115 | ألوان شاشة البداية | `manifest.background_color / theme_color` | color | #12302B / #12302B | — | — | — | LOW |
| SET-116 | أيقونات التطبيق | `manifest.icons` | list | 192، 512، 512 maskable | — | — | — | LOW |
| SET-117 | ملفات إضافية محفوظة | `includeAssets` | list | icons/*.png, brand/*.png | — | — | — | LOW |
| SET-118 | الملفات المحفوظة للعمل بدون إنترنت | `workbox.globPatterns` | list | js, css, html, svg, png, woff2 | — | — | — | MEDIUM |
| SET-119 | الصفحة البديلة للتنقل | `workbox.navigateFallback` | text | index.html | — | — | — | HIGH |
| SET-120 | عدم حفظ بيانات الخادم | `workbox.runtimeCaching` | json | *.supabase.co = NetworkOnly | — | — | — | HIGH |
| SET-121 | لون شريط المتصفح | `meta theme-color` | color | #FFFFFF | — | — | — | LOW |
| SET-122 | عنوان تبويب المتصفح | `title / apple-mobile-web-app-title` | text | الاسم المكتوب في index.html | — | — | — | LOW |
| SET-123 | خط التطبيق | `Google Fonts Readex Pro` | text | Readex Pro 300–700 | — | — | — | LOW |
| SET-124 | جلسة الدخول | `localStorage fs-auth` | json | غير موجود قبل الدخول | — | — | — | HIGH |
| SET-125 | المظهر | `localStorage fs-theme` | select | فاضي (المظهر الأساسي للتطبيق) | فاضي (المظهر الأساسي)، light (فاتح)، dark (ليلي) | — | — | LOW |
| SET-126 | لغة التطبيق | `localStorage fs-lang` | select | ar | ar (عربي من اليمين لليسار)، en (إنجليزي من اليسار لليمين) | — | — | LOW |
| SET-127 | وقت آخر استخدام | `localStorage fs-last-activity` | number | وقت الدخول | — | — | — | MEDIUM |
| SET-128 | آخر طريقة دخول | `localStorage fs-login-mode` | select | password | password (كلمة المرور)، pin (PIN) | — | — | LOW |
| SET-129 | آخر رقم موبايل أو اسم مستخدم | `localStorage fs-login-id` | text | فاضي | — | — | — | MEDIUM |
| SET-130 | تأجيل تفعيل الـ PIN | `localStorage fs-pin-later` | boolean | غير موجود | — | — | — | LOW |
| SET-131 | طريقة الدخول في الجلسة الحالية | `sessionStorage fs-login-method` | select | غير موجود | password (دخل بكلمة المرور)، pin (دخل بالـ PIN) | — | — | MEDIUM |
| SET-132 | منع إعادة التحميل المتكررة | `sessionStorage fs-chunk-reload` | number | غير موجود | — | — | — | LOW |
| SET-133 | مسودة الفحص | `IndexedDB draft:<owner>:<store>` | json | غير موجودة | — | — | — | HIGH |
| SET-134 | الفحوصات المنتظرة الإرسال | `IndexedDB outbox:<client_id>` | json | فاضية | — | — | — | HIGH |
| SET-135 | أقصى انتظار لأي طلب | `timedFetch 20_000` | number | 20 | — | — | — | MEDIUM |
| SET-136 | خيارات جلسة الدخول | `persistSession / autoRefreshToken / detectSessionInUrl` | boolean | true / true / false | — | — | — | HIGH |
| SET-137 | مدة اعتبار البيانات حديثة | `staleTime 30_000` | number | 30 | — | — | — | LOW |
| SET-138 | إعادة محاولة القراءة | `retry: 1` | number | 1 | — | — | — | LOW |
| SET-139 | تحديث عند الرجوع للنافذة | `refetchOnWindowFocus` | boolean | false (الإشعارات: true) | — | — | — | LOW |
| SET-140 | مدد حفظ خاصة لبعض القوائم | `staleTime (catalog, departments, public settings, dashboard, access, photos)` | text | الأقسام ودليل المعدات 5 دقائق؛ الإعدادات العامة ساعة؛ لوحة الصيانة دقيقة؛ صلاحياتي دقيقة؛ روابط الصور 50 دقيقة | — | — | — | MEDIUM |
| SET-141 | التحديث التلقائي | `refetchInterval 60_000` | number | 60 | — | — | — | LOW |
| SET-142 | عدد الصفوف في الصفحة | `PAGE` | number | 25 | — | — | — | LOW |
| SET-143 | صفوف «سجل التدقيق» | `audit log range` | number | 50 | — | — | — | LOW |
| SET-144 | قراءة كل الصفوف للتصدير | `pageSize / max` | number | 1000 / 200000 | — | — | — | MEDIUM |
| SET-145 | نافذة آخر فحص لكل فرع | `120 days / limit 2000` | number | 120 يوم / 2000 صف | — | — | — | MEDIUM |
| SET-146 | تجميع بنود الفحوصات | `150` | number | 150 | — | — | — | MEDIUM |
| SET-147 | أقصى عدد في القوائم غير المقسمة | `limit 500 / 200 / 300 / 300` | text | أعطال 500؛ إشعاراتي 200؛ متابعة الإشعارات 300؛ الفحوصات 300 | — | — | — | MEDIUM |
| SET-148 | نتائج «بحث المعدات» وسجل الوحدة | `SEARCH_PAGE / TIMELINE_PAGE` | text | 25 / 20 | — | — | — | LOW |
| SET-149 | سجل تغييرات خطة الصيانة | `limit(30)` | number | 30 | — | — | — | LOW |
| SET-150 | عدد الصور في المرة | `MAX_PHOTOS` | number | 4 | — | — | — | LOW |
| SET-151 | تصغير الصور قبل الرفع | `MAX_SIDE / QUALITY` | text | 1600 بكسل / 0.8 JPEG | — | — | — | MEDIUM |
| SET-152 | مدة رابط الصورة | `createSignedUrls 3600` | number | 3600 | — | — | — | MEDIUM |
| SET-153 | صور فحص الثلاجة الإلزامية | `temp / digital / cleaning photos` | text | درجة الحرارة 1؛ الشاشة الرقمية 1؛ التنظيف 2 | — | — | — | LOW |
| SET-154 | مدة عدم النشاط قبل وصول الإعداد | `idleMinutes = 480` | number | 480 | — | — | — | MEDIUM |
| SET-155 | فحص عدم النشاط | `setInterval 60_000 / bump 5_000` | text | كل 60 ثانية؛ تسجيل النشاط كل 5 ثوان | — | — | — | LOW |
| SET-156 | تجديد الجلسة قبل انتهائها | `< 60 s` | number | 60 | — | — | — | LOW |
| SET-157 | مدة ظهور رسالة النجاح أو الخطأ | `3200` | number | 3.2 | — | — | — | LOW |
| SET-158 | طول السبب في نافذة التأكيد | `maxLength 300` | number | 300 | — | — | — | LOW |
| SET-159 | انتظار البحث أثناء الكتابة | `setTimeout 300 / 350` | text | مربع البحث السريع 300؛ شاشة «بحث المعدات» 350 | — | — | — | LOW |
| SET-160 | قواعد كلمة المرور | `strong / strongPassword` | text | 10 حروف على الأقل وفيها حرف ورقم | — | 10 | 72 | HIGH |
| SET-161 | شكل اسم المستخدم | `username regex` | regex | 3–32: حروف إنجليزية صغيرة وأرقام و . _ - | — | 3 | 32 | LOW |
| SET-162 | قواعد الـ PIN | `pin_is_weak` | regex | 4–6 أرقام، غير متتالية ولا مكررة | — | 4 | 6 | HIGH |
| SET-163 | قفل الـ PIN بعد المحاولات الغلط | `pin_check` | text | كل 5 محاولات غلط: 15 دقيقة؛ عند 15 محاولة: قفل دائم | — | — | — | HIGH |
| SET-164 | مسح محاولات الحسابات غير الموجودة | `pin_attempts 30 days` | number | 30 | — | — | — | LOW |
| SET-165 | قوة تشفير الـ PIN | `_hash_pin bf 8` | number | 8 | — | — | — | HIGH |
| SET-166 | عمر جلسة الوصول بعد إنهاء الجلسات | `access token expiry (Supabase)` | text | ساعة واحدة كحد أقصى حسب تعليق الكود | — | — | — | HIGH |
| SET-167 | مدة إيقاف حساب المستخدم | `ban_duration` | text | 876000h (حوالي 100 سنة) | — | — | — | HIGH |
| SET-168 | عدد عروض اللوحة المحفوظة | `save_dashboard_layout 20` | number | 20 | — | — | 20 | LOW |
| SET-169 | عدد بنود قالب الفحص | `save_audit_template 60` | number | 60 | — | 1 | 60 | LOW |
| SET-170 | أقصى مدة لتقرير أداء الفنيين | `tech_performance 366` | number | 366 | — | — | 366 | LOW |
| SET-171 | مدة متابعة الإشعارات | `notification_overview p_days` | number | 30 | — | 1 | 366 | LOW |
| SET-172 | تعريف العطل المتكرر | `30 days` | number | 30 | — | — | — | LOW |
| SET-173 | بداية ونهاية أسبوع العمل | `week_start_of / weekStartOf` | text | السبت 00:00 إلى الجمعة 23:59 بتوقيت القاهرة | — | — | — | CRITICAL |
| SET-174 | مدة الاحتفاظ بسجل التدقيق | `audit_logs (no purge)` | text | بلا حد | — | — | — | MEDIUM |
| SET-175 | الأحداث التي يسجلها التطبيق بنفسه | `log_event` | list | export_csv, export_backup | export_csv (تنزيل ملف CSV)، export_backup (تنزيل النسخة الاحتياطية) | — | — | LOW |
| SET-176 | عنوان QR الافتراضي في الكود | `DEFAULT_RESOLVER` | url | عنوان الـ Worker الحالي (القيمة في الكود) | — | — | — | HIGH |
| SET-177 | مقاسات الورق | `PAGE_SIZES` | list | A4 210×297؛ A5 148×210؛ A6 105×148؛ Letter 215.9×279.4 | — | — | — | LOW |
| SET-178 | أكبر صفحة PDF | `PDF_MAX_MM` | number | 5080 | — | — | 5080 | LOW |
| SET-179 | أصغر مربع QR يُطبع | `QR_MIN_MODULE_MM` | number | 0.25 | — | — | — | HIGH |
| SET-180 | مربع QR المريح للقراءة | `QR_GOOD_MODULE_MM` | number | 0.4 | — | — | — | LOW |
| SET-181 | أصغر خط على الملصق | `FIT_MIN_PT` | number | 4 | — | — | — | LOW |
| SET-182 | تحمل QR للخدوش | `qrcode(0, "M")` | text | M | — | — | — | LOW |
| SET-183 | تنبيه حافة الطابعة | `printer_margin < 3` | number | 3 | — | — | — | LOW |
| SET-184 | القالب المعدني الأساسي | `PLATE_SPEC` | json | A4، عمودين × 3 صفوف، 92×69 مم | — | — | — | LOW |
| SET-185 | المقاسات الجاهزة للملصق | `presetSpec` | list | plate, a4_3x7, a5_2x4, thermal_50x30, thermal_100x70, thermal_100x150 | — | — | — | LOW |
| SET-186 | أقصى عدد وحدات في طلب بيانات ملصقات بقائمة محددة | `label_data 500` | number | 500 | — | — | 500 | LOW |
| SET-187 | كود القسم | `departments.code` | text | يكتبه المدير عند الإضافة | — | 2 | 30 | MEDIUM |
| SET-188 | اسم القسم | `departments.name_ar / name_en` | text | يكتبه المدير عند الإضافة | — | 1 | 60 | LOW |
| SET-189 | أيقونة وترتيب القسم | `departments.icon / sort` | text | wrench / 100 | — | — | — | LOW |
| SET-190 | نوع بيانات القسم | `departments.source` | select | none للقسم الجديد | fire («فحوصات وملاحظات الحريق»: نظام خاص بالسلامة)، assets («معدات وأعطال وصيانة»)، none («لسه مفيش بيانات») | — | — | MEDIUM |
| SET-191 | قسم أساسي | `departments.builtin` | boolean | false للأقسام المضافة | — | — | — | MEDIUM |
| SET-192 | القسم نشط | `departments.active` | boolean | true | — | — | — | HIGH |
| SET-193 | طريقة متابعة الوحدة | `departments.unit_check` | select | periodic (التبريد: weekly_audit) | weekly_audit («جرد أسبوعي»)، periodic («صيانة دورية»)، both («جرد أسبوعي + صيانة دورية»)، none («مفيش متابعة») | — | — | HIGH |
| SET-194 | يدخل في الإنجاز الأسبوعي للفنيين | `departments.weekly_target` | boolean | false (التبريد والتكييف: true) | — | — | — | MEDIUM |
| SET-195 | بادئة كود العطل | `departments.fault_prefix` | text | فاضي (التبريد RF، التكييف AC) | — | 2 | 5 | LOW |
| SET-196 | فنيين مناطق للقسم ده | `departments.zone_techs` | boolean | false (التبريد والتكييف: true) | — | — | — | MEDIUM |
| SET-197 | أقصى عدد فنيين في المنطقة | `departments.zone_tech_limit` | number | فاضي | — | 1 | 50 | MEDIUM |
| SET-198 | الدور الأساسي المرتبط | `departments.builtin_role` | select | فاضي | refrigeration_tech (فني التبريد)، ac_tech (فني التكييف) | — | — | MEDIUM |
| SET-199 | اسم القسم في الإشعارات | `departments.notify_name_ar` | text | فاضي (التبريد «تبريد»، التكييف «تكييف») | — | 1 | 30 | LOW |
| SET-200 | قادة الفرق يقدروا يضيفوا ويشيلوا أعضاء فرقهم | `team_settings.leads_manage_members` | boolean | false | — | — | — | HIGH |
| SET-201 | عنوان الـ QR الدائم | `label_settings.resolver_url` | url | عنوان الـ Worker الذي كتبته migration 36 | — | — | 200 | CRITICAL |
| SET-202 | قوالب الملصقات | `label_templates (name, spec, is_default, active)` | json | قالب معدني A4 واحد من migration 36 | — | — | — | MEDIUM |
| SET-203 | القالب الافتراضي لكل قسم | `label_defaults` | select | لا يوجد | — | — | — | MEDIUM |
| SET-204 | القالب الافتراضي حسب فئة / نوع المعدة | `label_type_defaults` | select | لا يوجد | — | — | — | MEDIUM |
| SET-205 | أقصى عدد فنيين تبريد | `zones.max_refrigeration_techs` | number | فاضي للمنطقة الجديدة (المناطق القديمة وقت التحديث: 2) | — | 1 | 50 | MEDIUM |
| SET-206 | بيانات المنطقة | `zones.code / name_ar / name_en / sort / active` | text | sort 0، active true | — | 1 | 80 | MEDIUM |
| SET-207 | الفترة | `maintenance_plans.interval_value / interval_unit` | number | لا توجد خطة للنوع الجديد؛ الوحدة day | day (يوم)، week (أسبوع)، month (شهر) | 1 | 730 | HIGH |
| SET-208 | الفترة بالأيام (محسوبة) | `maintenance_plans.interval_days` | number | تُحسب تلقائيًا | — | — | — | LOW |
| SET-209 | الخطة شغالة | `maintenance_plans.active` | boolean | true | — | — | — | HIGH |
| SET-210 | معتمدة | `maintenance_plans.approved / approved_by / approved_at` | boolean | false | — | — | — | CRITICAL |
| SET-211 | حساب الموعد الجاي | `maintenance_plans.due_basis` | select | last_service | last_service («من آخر صيانة اتنفذت»)، schedule («جدول ثابت (من تاريخ بداية)») | — | — | HIGH |
| SET-212 | لو غيّرت الفترة | `maintenance_plans.change_effect` | select | immediate | immediate («تسري فورًا»)، next_cycle («تسري من الدورة الجاية») | — | — | HIGH |
| SET-213 | تاريخ بداية الجدول | `maintenance_plans.anchor_date` | date | فاضي؛ ومع الجدول الثابت: اليوم | — | — | — | HIGH |
| SET-214 | فترة خاصة لمعدة | `asset_plan_overrides.interval_value / interval_unit` | number | لا توجد؛ الشاشة تبدأ بوحدة شهر | day (يوم)، week (أسبوع)، month (شهر) | 1 | 730 | MEDIUM |
| SET-215 | تشغيل / إيقاف الفترة الخاصة | `asset_plan_overrides.active` | boolean | true | — | — | — | MEDIUM |
| SET-216 | سبب الفترة الخاصة | `asset_plan_overrides.reason` | text | فاضي | — | — | 500 | LOW |
| SET-217 | كود النوع أو التصنيف | `asset_types.code` | text | يُكتب عند الإضافة | — | 2 | 10 | MEDIUM |
| SET-218 | القسم و«تابع لـ» | `asset_types.department / parent_code` | select | القسم مطلوب؛ parent فاضي | — | — | — | MEDIUM |
| SET-219 | تصنيف أو نوع معدة | `asset_types.kind` | select | type | group («تصنيف»)، type («نوع معدة») | — | — | MEDIUM |
| SET-220 | اسم النوع | `asset_types.name_ar / name_en` | text | يُكتب عند الإضافة | — | 1 | 80 | LOW |
| SET-221 | أقصى رقم للوحدة | `asset_types.max_number` | number | 99 (أنواع التبريد الأساسية 15) | — | 1 | 9999 | MEDIUM |
| SET-222 | نشط / أساسي / الترتيب | `asset_types.active / builtin / sort` | boolean | true / false / 100 | — | — | — | MEDIUM |
| SET-223 | كود واسم بند الفحص | `equipment_types.code / name_ar / name_en` | text | 6 بنود أساسية: p6, co2, fs, hc, al, fp | — | 2 | 31 | MEDIUM |
| SET-224 | طريقة الفحص | `equipment_types.kind / has_quantity` | select | builtin للأساسية؛ المضاف: count أو check | builtin (بند أساسي بشاشة خاصة)، count («عدّ (سليم / تالف / مفقود)»)، check («سليم أو فيه مشكلة») | — | — | MEDIUM |
| SET-225 | أولوية العطل | `equipment_types.issue_priority` | select | medium | critical (حرجة)، high (عالية)، medium (متوسطة)، low (منخفضة) | — | — | MEDIUM |
| SET-226 | نشط / الأيقونة / الترتيب | `equipment_types.active / icon / sort` | boolean | true / فاضي / 0 | — | — | — | MEDIUM |
| SET-227 | نوع وقيمة القاعدة | `manager_scopes.kind / value` | select | لا توجد قواعد | discipline («الأقسام»)، zone («المناطق»؛ النجمة = «كل المناطق»)، store («فروع بعينها»)، tech («فنيين بعينهم»: الفريق والتقارير فقط) | 1 | 60 | HIGH |
| SET-228 | سماح أو منع | `manager_scopes.effect` | select | allow | allow (سماح)، deny (منع) | — | — | HIGH |
| SET-229 | اسم العرض | `dashboard_layouts.name` | text | يكتبه المستخدم | — | 1 | 60 | LOW |
| SET-230 | العرض الافتراضي | `dashboard_layouts.is_default` | boolean | false؛ أول عرض يصبح افتراضيًا | — | — | — | LOW |
| SET-231 | البطاقة | `dashboard_layouts.layout[].w` | text | حسب ترتيب التطبيق الأساسي | — | — | 40 | LOW |
| SET-232 | حجم البطاقة | `dashboard_layouts.layout[].size` | select | حسب كل بطاقة | s («ص» صغير)، m («و» وسط)، l («ك» كبير) | — | — | LOW |
| SET-233 | إخفاء البطاقة | `dashboard_layouts.layout[].hidden` | boolean | false | — | — | — | LOW |
| SET-234 | خصوصية مخزن الصور | `storage.buckets.public` | boolean | false | — | — | — | CRITICAL |
| SET-235 | أكبر حجم للصورة | `storage.buckets.file_size_limit` | number | 8388608 (8 ميجابايت) | — | — | 8388608 | MEDIUM |
| SET-236 | أنواع الصور المسموحة | `storage.buckets.allowed_mime_types` | list | image/jpeg, image/png, image/webp | image/jpeg (JPEG)، image/png (PNG)، image/webp (WebP) | — | — | MEDIUM |
| SET-237 | معرّف التطبيق | `appId / applicationId` | text | com.talabatmart.firesafety | — | — | — | CRITICAL |
| SET-238 | اسم التطبيق على الهاتف | `appName / app_name` | text | Talabat Mart Facilities | — | — | — | LOW |
| SET-239 | ملفات الويب داخل التطبيق | `webDir` | text | dist | — | — | — | HIGH |
| SET-240 | منع المحتوى غير الآمن | `allowMixedContent` | boolean | false | — | — | — | HIGH |
| SET-241 | شاشة البداية | `SplashScreen` | json | 900 مللي ثانية، #12302B، بلا مؤشر تحميل | — | — | — | LOW |
| SET-242 | شريط الحالة | `StatusBar` | color | #FFFFFF فاتح؛ والليلي #0B1220 | — | — | — | LOW |
| SET-243 | أقدم إصدار أندرويد | `minSdkVersion` | number | 22 (Android 5.1) | — | — | — | MEDIUM |
| SET-244 | إصدار أندرويد المستهدف | `targetSdkVersion / compileSdkVersion` | number | 36 / 36 | — | — | — | MEDIUM |
| SET-245 | رقم البناء | `VERSION_CODE` | number | 1 عند البناء المحلي | — | — | 2100000000 | HIGH |
| SET-246 | اسم الإصدار | `VERSION_NAME` | text | 1.0.0 عند البناء المحلي | — | — | — | LOW |
| SET-247 | أذونات التطبيق | `android.permission.INTERNET` | list | الإنترنت فقط | — | — | — | MEDIUM |
| SET-248 | نسخ بيانات التطبيق على Google | `allowBackup` | boolean | false | — | — | — | MEDIUM |
| SET-249 | منع الاتصال غير المشفر | `usesCleartextTraffic` | boolean | false | — | — | — | HIGH |
| SET-250 | طريقة فتح التطبيق | `launchMode / supportsRtl` | text | singleTask / true | — | — | — | LOW |
| SET-251 | مشاركة ملفات الصور داخليًا | `FileProvider` | json | غير متاح للتطبيقات الأخرى مباشرة (exported=false) | — | — | — | MEDIUM |
| SET-252 | ضغط كود الأندرويد | `minifyEnabled` | boolean | false | — | — | — | LOW |
| SET-253 | أدوات البناء | `AGP / Gradle / Java` | text | 8.10.1 / 8.11.1 / 17 | — | — | — | MEDIUM |
| SET-254 | ذاكرة أداة البناء | `org.gradle.jvmargs` | text | -Xmx1536m | — | — | — | LOW |
| SET-255 | ملف التوقيع | `ANDROID_KEYSTORE_BASE64` | secret | لا يوجد؛ يُحفظ كـ Secret | — | — | — | CRITICAL |
| SET-256 | كلمة مرور ملف التوقيع | `ANDROID_KEYSTORE_PASSWORD` | secret | لا يوجد؛ يُحفظ كـ Secret | — | — | — | CRITICAL |
| SET-257 | اسم مفتاح التوقيع | `ANDROID_KEY_ALIAS` | secret | لا يوجد؛ يُحفظ كـ Secret | — | — | — | CRITICAL |
| SET-258 | كلمة مرور المفتاح | `ANDROID_KEY_PASSWORD` | secret | لا يوجد؛ يُحفظ كـ Secret | — | — | — | CRITICAL |
| SET-259 | مسار ملف التوقيع أثناء البناء | `ANDROID_KEYSTORE_PATH` | text | يكتبه الـ workflow | — | — | — | HIGH |
| SET-260 | مفتاح حساب Supabase | `SUPABASE_ACCESS_TOKEN` | secret | لا يوجد | — | — | — | CRITICAL |
| SET-261 | كلمة مرور قاعدة البيانات | `SUPABASE_DB_PASSWORD` | secret | لا يوجد | — | — | — | CRITICAL |
| SET-262 | عبارة تشفير النسخ الاحتياطية | `BACKUP_PASSPHRASE` | secret | لا يوجد | — | — | — | CRITICAL |
| SET-263 | مفتاح GitHub المؤقت | `GITHUB_TOKEN` | secret | يضعه GitHub تلقائيًا | — | — | — | MEDIUM |
| SET-264 | رقم مشروع Supabase | `SUPABASE_PROJECT_REF` | text | رقم مشروع الإنتاج المكتوب في الملف | — | — | — | CRITICAL |
| SET-265 | عنوان الموقع المنشور | `PRODUCTION_URL` | url | العنوان المكتوب في الملف | — | — | — | MEDIUM |
| SET-266 | تأكيد نشر قاعدة البيانات | `confirm` | text | فاضي | DEPLOY (ابدأ النشر) | — | — | CRITICAL |
| SET-267 | اسم أول مدير | `admin_username` | text | admin01 | — | 3 | 32 | MEDIUM |
| SET-268 | كلمة مرور أول مدير المؤقتة | `admin_password` | password | فاضي | — | 10 | 72 | HIGH |
| SET-269 | موعد النسخة الاحتياطية | `cron` | cron | 0 1 * * * (01:00 UTC) | — | — | — | HIGH |
| SET-270 | عدد النسخ المحفوظة | `14 daily + 12 monthly / 35 days` | text | 14 يومية و12 شهرية؛ الصور 35 يومًا | — | — | — | HIGH |
| SET-271 | تجربة الاسترجاع الشهرية | `cron` | cron | 0 3 1 * * (أول كل شهر 03:00 UTC) | — | — | — | HIGH |
| SET-272 | فحوصات الجودة قبل الدمج | `ci.yml` | text | gitleaks، lint، typecheck، اختبارات الوحدة، البناء، Playwright، واختبارات قاعدة البيانات | — | — | — | HIGH |
| SET-273 | انتظار ظهور النسخة الجديدة | `40 × 30 s` | text | 40 محاولة × 30 ثانية | — | — | — | MEDIUM |
| SET-274 | مدة حفظ نسخة الأندرويد التجريبية | `retention-days` | number | 14 | — | — | — | LOW |
| SET-275 | شروط الإصدار الرسمي للأندرويد | `android-release.yml` | text | tag بالشكل vX.Y.Z، وإصدار غير موجود، وبصمة شهادة مطابقة | — | — | — | CRITICAL |
| SET-276 | تحديث المكتبات التلقائي | `dependabot` | text | أسبوعي، بحد 10 طلبات لكل نوع | — | — | — | LOW |
| SET-277 | أزرار مدة متابعة الإشعارات | `DAYS` | enum | 30 | 7، 30، 90 | — | 366 | LOW |
| SET-278 | إعدادات الدخول اللي النشر بيفرضها | `disable_signup / external_email_enabled / mailer_autoconfirm` | boolean | true / true / false | — | — | 366 | CRITICAL |
| SET-279 | مدة حفظ قائمة الصلاحيات على الجهاز | `staleTime (permissions catalog)` | number | 300000 | — | — | 366 | LOW |
| SET-280 | مدة الاحتفاظ بتقرير الاختبارات | `retention-days` | number | 14 | — | — | 366 | LOW |

## قوائم الاختيار في الشاشات

| الخانة | الشاشة | القيم |
|---|---|---|
| FLD-0008 المنطقة | شريط الفلاتر المشترك | `` الكل |
| FLD-0009 الفرع | شريط الفلاتر المشترك | `` الكل |
| FLD-0012 المنطقة | لوحة المتابعة | `` كل المناطق |
| FLD-0015 إضافة عنصر | لوحة المتابعة | `fire_completion` نسبة الإنجاز<br>`fire_kpis` مؤشرات السلامة من الحريق<br>`cold_week` نسبة إنجاز الأسبوع<br>`faults_kpis` مؤشرات أعطال التبريد والتكييف<br>`maint_due` الصيانة الوقائية المستحقة<br>`fire_by_zone` الإنجاز حسب المنطقة<br>`fire_trend` الفحوصات آخر 12 أسبوع<br>`fire_by_tech` أداء الفنيين<br>`fire_by_equipment` الأعطال حسب المعدة<br>`faults_by_zone` الأعطال المفتوحة حسب المنطقة<br>`faults_by_type` الأعطال حسب نوع المعدة<br>`recent_faults` آخر الأعطال المفتوحة<br>`weekly_team` إنجاز الأسبوع<br>`notif_health` متابعة الإشعارات<br>`store_map` خريطة الفروع |
| FLD-0016 الحجم | لوحة المتابعة | `s` ص<br>`m` و<br>`l` ك |
| FLD-0017 مخفي | لوحة المتابعة | `true` مخفي<br>`false` إظهار |
| FLD-0019 المنطقة | الفروع | `` كل المناطق<br>`<zone id>` أسماء المناطق (من البيانات)<br>`none` بدون منطقة |
| FLD-0020 الحالة | الفروع | `` الكل<br>`ok` سليم<br>`issues` فيه مشاكل<br>`pending` لسه ما اتفحصش الأسبوع ده<br>`overdue` متأخر<br>`never` ما اتفحصش خالص |
| FLD-0026 المنطقة | الفروع | `` بدون منطقة<br>`<zone id>` المناطق النشطة (من البيانات) |
| FLD-0027 الفني المسؤول | الفروع | `` بدون فني<br>`<staff id>` أسماء فنيي الكهرباء النشطين (من البيانات) |
| FLD-0045 المنطقة | إعداد المعدات | `` كل المناطق<br>`<zone id>` أسماء المناطق (من البيانات)<br>`none` بدون منطقة |
| FLD-0047 النوع | إعداد المعدات | `` النوع…<br>`p6` طفايات بودرة 6 كجم<br>`co2` طفايات CO2<br>`fs` معدات Fire Search<br>`hc` خزائن خراطيم الحريق<br>`<type code>` أنواع مضافة من الإعدادات (من البيانات) |
| FLD-0056 الصلاحية | المستخدمين | `admin` مدير النظام<br>`maintenance_manager` مدير صيانة<br>`technician` فني كهرباء<br>`branch_manager` مدير فرع<br>`refrigeration_tech` فني تبريد<br>`ac_tech` فني تكييف<br>`custom` مخصّص (حسب الأدوار) |
| FLD-0057 الفرع | المستخدمين | `` —<br>`<store code>` اسم الفرع · الكود (من البيانات، ويشمل الموقوفة) |
| FLD-0058 المناطق | المستخدمين | `<zone id>` أسماء المناطق (من البيانات) |
| FLD-0059 المنطقة | المستخدمين | `` —<br>`<zone id>` أسماء المناطق (من البيانات) |
| FLD-0067 الأقسام | الفرق | `` —<br>`<department code>` أسماء أقسام المعدات النشطة (من البيانات، مثل التبريد والتجميد والتكييف) |
| FLD-0068 إضافة عضو | الفرق | `` إضافة عضو…<br>`<staff id>\|member` عضو<br>`<staff id>\|lead` قائد |
| FLD-0069 الأرشيف | إنجاز الأسبوع | `` الأرشيف…<br>`<YYYY-MM-DD>` تاريخ بداية كل أسبوع محفوظ (من البيانات) |
| FLD-0070 المنطقة | الأعطال | `` المنطقة: الكل |
| FLD-0071 الفرع | الأعطال | `` الفرع: الكل |
| FLD-0072 الحالة | الأعطال | `active` أعطال مفتوحة<br>`` الكل<br>`open` مفتوح<br>`assigned` متعيّن<br>`in_progress` جاري الإصلاح<br>`resolved` اتحل<br>`closed` مقفول |
| FLD-0073 الأولوية | الأعطال | `` الأولوية: الكل<br>`critical` حرج<br>`high` عالي<br>`medium` متوسط<br>`low` منخفض |
| FLD-0074 تعيين لـ | الأعطال | `` — |
| FLD-0078 الفني | سجل الفحوصات | `` الفني: الكل |
| FLD-0079 المنطقة | سجل الفحوصات | `` كل المناطق |
| FLD-0080 الحالة | سجل الفحوصات | `` الحالة: الكل<br>`ok` كله سليم<br>`warn` فيه مشاكل |
| FLD-0084 الحالة | فحوصاتي | `` الحالة: الكل<br>`ok` كله سليم<br>`warn` فيه مشاكل |
| FLD-0102 الخرطوم | تنفيذ فحص السلامة | `good` سليم<br>`damaged` تالف<br>`missing` مفقود |
| FLD-0103 الصمام | تنفيذ فحص السلامة | `good` سليم<br>`stiff` متصلب / عالق<br>`damaged` تالف |
| FLD-0104 الزجاج / الباب | تنفيذ فحص السلامة | `good` سليم<br>`broken` مكسور / متشقق<br>`missing` مفقود |
| FLD-0105 البطارية | تنفيذ فحص السلامة | `good` سليم<br>`low` منخفضة<br>`failed` معطلة |
| FLD-0106 الكواشف (Detectors) | تنفيذ فحص السلامة | `good` سليم<br>`dirty` تالفة / متسخة<br>`missing` مفقود |
| FLD-0107 نقاط النداء اليدوية (MCP) | تنفيذ فحص السلامة | `good` سليم<br>`damaged` تالف<br>`missing` مفقود |
| FLD-0108 أجهزة الإنذار الصوتي | تنفيذ فحص السلامة | `working` تعمل<br>`faulty` خلل<br>`missing` مفقود |
| FLD-0109 حالة التشغيل | تنفيذ فحص السلامة | `running` تعمل<br>`not_running` لا تعمل |
| FLD-0110 اتجربت؟ | تنفيذ فحص السلامة | `tested` تم التجربة<br>`not_tested` لم يتم التجربة |
| FLD-0118 فيه طرمبة حريق في الفرع؟ | تنفيذ فحص السلامة | `true` نعم<br>`false` لا |
| FLD-0122 يحدد حالة النوع | تنفيذ فحص السلامة | `true` سليم<br>`false` فيه مشكلة |
| FLD-0127 نوع المعدة | البحث السريع عن معدة | `` كل الأنواع<br>`<asset_types.code>` اسم النوع |
| FLD-0130 المنطقة | الأعطال | `` المنطقة: الكل<br>`<zone id>` اسم المنطقة (الكود) |
| FLD-0131 الفرع | الأعطال | `` الفرع: الكل<br>`<store_code>` اسم الفرع · الكود |
| FLD-0137 الفني | صفحة العطل | `` — من غير تعيين —<br>`<staff_id>` اسم الفني · دوره |
| FLD-0139 الحالة | تسجيل الصيانة / المراجعة | `ok` سليم<br>`problem` بها مشكلة |
| FLD-0149 الفرع الجديد | تاريخ المعدة | `` اختار الفرع<br>`<store_code>` اسم الفرع · الكود |
| FLD-0152 الفرع الجديد | تاريخ الوحدة — العرض البديل | `` اختار الفرع<br>`<store_code>` اسم الفرع · الكود |
| FLD-0157 القسم | بحث المعدات | `` الكل<br>`<departments.code>` اسم القسم |
| FLD-0158 نوع المعدة | بحث المعدات | `` الكل<br>`<asset_types.code>` اسم النوع (الكود) |
| FLD-0159 المنطقة | الصيانة الوقائية المستحقة | `` المنطقة: الكل<br>`<zone id>` اسم المنطقة (الكود) |
| FLD-0160 الفرع | الصيانة الوقائية المستحقة | `` الفرع: الكل<br>`<store_code>` اسم الفرع · الكود |
| FLD-0161 المنطقة | أداء الفنيين | `` المنطقة: الكل<br>`<zone id>` اسم المنطقة (الكود) |
| FLD-0164 الفريق | أداء الفنيين | `` كل الفرق<br>`<teams.id>` اسم الفريق |
| FLD-0166 المنطقة | الفحوصات | `` الكل<br>`<zone id>` اسم الزون (الكود) |
| FLD-0167 الفرع | الفحوصات | `` الكل<br>`<store_code>` اسم الفرع · الكود |
| FLD-0169 سليم / فيه مشكلة | تعبئة الفحص | `pass` سليم<br>`fail` فيه مشكلة<br>`na` مش منطبق |
| FLD-0172 اختيار من قائمة | تعبئة الفحص | `<choice>` نص الاختيار |
| FLD-0181 نوع القالب | قوالب الفحص | `general` عام<br>`type` خاص بنوع معدة<br>`discipline` خاص بقسم<br>`checklist` قائمة فحص<br>`custom` مخصص<br>`fault_linked` مرتبط ببلاغ عطل<br>`scheduled` دوري<br>`spot` مفاجئ / عند الحاجة |
| FLD-0182 القسم | قوالب الفحص | `` أي قسم<br>`<code>` اسم القسم |
| FLD-0187 نوع الإجابة | قوالب الفحص | `pass_fail` سليم / فيه مشكلة<br>`number` قراءة (رقم)<br>`text` نص<br>`choice` اختيار من قائمة |
| FLD-0188 الصور | قوالب الفحص | `none` بدون صور<br>`optional` اختياري<br>`required` مطلوبة دايمًا<br>`on_fail` مطلوبة لو فيه مشكلة |
| FLD-0198 طريقة متابعة الوحدة | إعدادات الصيانة والمرافق | `weekly_audit` جرد أسبوعي<br>`periodic` صيانة دورية<br>`both` جرد أسبوعي + صيانة دورية<br>`none` مفيش متابعة |
| FLD-0205 وحدة الدورة | إعدادات الصيانة والمرافق | `day` يوم<br>`week` أسبوع<br>`month` شهر |
| FLD-0206 حساب الموعد الجاي | إعدادات الصيانة والمرافق | `last_service` من آخر صيانة اتنفذت<br>`schedule` جدول ثابت (من تاريخ بداية) |
| FLD-0207 لو غيّرت الفترة | إعدادات الصيانة والمرافق | `immediate` تسري فورًا<br>`next_cycle` تسري من الدورة الجاية |
| FLD-0209 يوم بداية الدورة | إعدادات الصيانة والمرافق | `` —<br>`6` السبت<br>`0` الأحد<br>`1` الاثنين<br>`2` الثلاثاء<br>`3` الأربعاء<br>`4` الخميس<br>`5` الجمعة |
| FLD-0212 الفرع | إعدادات الصيانة والمرافق | `<store_code>` اسم الفرع (الكود) |
| FLD-0213 اختار المعدة | إعدادات الصيانة والمرافق | `<asset id>` اسم المعدة |
| FLD-0215 وحدة الفترة | إعدادات الصيانة والمرافق | `day` يوم<br>`week` أسبوع<br>`month` شهر |
| FLD-0228 اختار مدير الصيانة | إعدادات الصيانة والمرافق | `<staff id>` اسم المدير |
| FLD-0229 إضافة فرع | إعدادات الصيانة والمرافق | `<store_code>` اسم الفرع (الكود) |
| FLD-0234 وحدة الدورة | فترات الصيانة الوقائية | `day` يوم<br>`week` أسبوع<br>`month` شهر |
| FLD-0235 حساب الموعد الجاي | فترات الصيانة الوقائية | `last_service` من آخر صيانة اتنفذت<br>`schedule` جدول ثابت (من تاريخ بداية) |
| FLD-0236 لو غيّرت الفترة | فترات الصيانة الوقائية | `immediate` تسري فورًا<br>`next_cycle` تسري من الدورة الجاية |
| FLD-0238 يوم بداية الدورة | فترات الصيانة الوقائية | `` —<br>`6` السبت<br>`0` الأحد<br>`1` الاثنين<br>`2` الثلاثاء<br>`3` الأربعاء<br>`4` الخميس<br>`5` الجمعة |
| FLD-0241 المنطقة | معدات التبريد والتكييف | `` الكل<br>`<zone id>` المناطق من قاعدة البيانات |
| FLD-0250 نقل لفرع تاني | معدات التبريد والتكييف | `<store_code>` كل الفروع |
| FLD-0253 إضافة فني | فنيين المناطق | `` إضافة فني…<br>`<staff id>` أسماء الفنيين |
| FLD-0257 تابع لـ | دليل المعدات | `` — أعلى مستوى —<br>`<code>` تصنيفات القسم |
| FLD-0264 طريقة متابعة الوحدة | إعدادات الأقسام | `weekly_audit` جرد أسبوعي<br>`periodic` صيانة دورية<br>`both` جرد أسبوعي + صيانة دورية<br>`none` مفيش متابعة |
| FLD-0270 اختار الفرع | لوحات المعدات (QR) | `` اختار الفرع<br>`<store_code>` الفروع النشطة |
| FLD-0271 قالب الملصق | لوحات المعدات (QR) | `auto` تلقائي — القالب الافتراضي لكل قسم<br>`<template id>` القوالب المحفوظة |
| FLD-0274 القالب الافتراضي لكل قسم ونوع معدة | لوحات المعدات (QR) | `` — القالب الافتراضي العام —<br>`<template id>` القوالب المحفوظة |
| FLD-0275 حسب فئة / نوع المعدة | لوحات المعدات (QR) | `` — زي اللي فوقه —<br>`<template id>` القوالب المحفوظة |
| FLD-0278 الورقة | مصمم الملصقات | `A4` A4<br>`A5` A5<br>`A6` A6<br>`Letter` Letter<br>`custom` مقاس مخصّص (حراري أو أي مقاس) |
| FLD-0279 الاتجاه | مصمم الملصقات | `portrait` طولي<br>`landscape` عرضي |
| FLD-0296 الشكل | مصمم الملصقات | `plate` لوحة معدنية<br>`plain` ملصق أبيض |
| FLD-0297 اللغة والاتجاه | مصمم الملصقات | `en-ltr` English (LTR)<br>`ar-rtl` العربي (RTL) |
| FLD-0315 المحاذاة الأفقية | مصمم الملصقات | `start` البداية<br>`center` الوسط<br>`end` النهاية |
| FLD-0316 المحاذاة الرأسية | مصمم الملصقات | `top` فوق<br>`middle` النص<br>`bottom` تحت |
| FLD-0318 مثال للمعاينة | مصمم الملصقات | `short` اسم قصير<br>`long_ar` اسم عربي طويل<br>`long_en` اسم إنجليزي طويل |
| FLD-0322 الفرع الجديد | نقل الوحدة | `` اختار الفرع<br>`<store_code>` الفروع النشطة |
| FLD-0331 الفروع اللي بتظهر لفني الكهرباء | الإعدادات | `assigned` الفروع المتعيّنة له بالاسم بس<br>`zone` كل فروع منطقته + المتعيّنة له |
| FLD-0333 مراجعة الفحوصات | الإعدادات | `template` حسب كل قالب<br>`always` كل فحص محتاج مراجعة<br>`never` من غير مراجعة (بيتقفل على طول) |
| FLD-0339 أولوية العطل | الإعدادات | `critical` حرج<br>`high` عالي<br>`medium` متوسط<br>`low` منخفض |
| FLD-0340 الأيقونة | الإعدادات | `light` light<br>`exit` exit<br>`aid` aid<br>`smoke` smoke<br>`sprinkler` sprinkler<br>`blanket` blanket<br>`p6` p6<br>`co2` co2<br>`al` al<br>`hc` hc<br>`fp` fp<br>`fs` fs<br>`box` box |
| FLD-0345 أولوية العطل | الإعدادات | `critical` حرج<br>`high` عالي<br>`medium` متوسط<br>`low` منخفض |
| FLD-0352 عرض المعدات | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0353 عرض تاريخ المعدة | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0354 تسجيل معدات | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0355 تعديل بيانات المعدات | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0356 تفعيل وإيقاف المعدات | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0357 إدارة دليل المعدات (الأنواع) | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0358 طباعة ملصقات QR للمعدات | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0359 إدارة قوالب الملصقات | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0360 عرض الأعطال | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0361 الإبلاغ عن عطل | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0362 استلام الأعطال (إشعار + قابل للتعيين) | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0363 تعيين وإعادة تعيين الأعطال | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0364 قبول وتحديث حالة العطل | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0365 تسجيل التشخيص والإصلاح | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0366 اعتماد إغلاق الأعطال | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0367 إعادة فتح الأعطال | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0368 عرض مواعيد الصيانة المستحقة | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0369 تنفيذ وتسجيل الصيانة الدورية | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0370 إنشاء وتعديل خطط الصيانة | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0371 عرض الفحوصات وتاريخها | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0372 تنفيذ الفحوصات | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0373 اعتماد نتائج الفحوصات | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0374 إعداد قوالب وأسئلة الفحص | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0375 عرض الصور والمرفقات | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0376 رفع الصور (قبل/بعد الإصلاح) | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0377 أداء الفنيين | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0378 تصدير ما يظهر له (CSV) | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0379 لوحة الصيانة الشاملة | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0380 عرض الفنيين وفرقهم | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0381 إدارة الفرق والأعضاء | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0382 إدارة الأدوار والصلاحيات | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0383 إدارة المستخدمين | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0384 إدارة الأقسام | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0385 إدارة الفروع والمناطق | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0386 إدارة الإعدادات العامة | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0387 عرض سجل التدقيق | محرر الصلاحيات والنطاقات | `` —<br>`allow` سماح<br>`deny` منع |
| FLD-0388 الفروع | محرر الصلاحيات والنطاقات | `` + فرع<br>`الكود\|allow` إضافة<br>`الكود\|deny` استثناء |
| FLD-0389 وحدات بعينها | محرر الصلاحيات والنطاقات | `` + وحدة<br>`المعرّف\|allow` إضافة<br>`المعرّف\|deny` استثناء |
| FLD-0391 اختار مستخدم | صلاحيات المستخدمين | `` — |
| FLD-0394 الصلاحية | صلاحيات المستخدمين | `equipment.view` عرض المعدات<br>`equipment.history` عرض تاريخ المعدة<br>`equipment.register` تسجيل معدات<br>`equipment.edit` تعديل بيانات المعدات<br>`equipment.activate` تفعيل وإيقاف المعدات<br>`equipment.catalog` إدارة دليل المعدات (الأنواع)<br>`labels.print` طباعة ملصقات QR للمعدات<br>`labels.templates` إدارة قوالب الملصقات<br>`faults.view` عرض الأعطال<br>`faults.report` الإبلاغ عن عطل<br>`faults.receive` استلام الأعطال (إشعار + قابل للتعيين)<br>`faults.assign` تعيين وإعادة تعيين الأعطال<br>`faults.update` قبول وتحديث حالة العطل<br>`faults.repair` تسجيل التشخيص والإصلاح<br>`faults.close` اعتماد إغلاق الأعطال<br>`faults.reopen` إعادة فتح الأعطال<br>`maintenance.view` عرض مواعيد الصيانة المستحقة<br>`maintenance.perform` تنفيذ وتسجيل الصيانة الدورية<br>`maintenance.plans` إنشاء وتعديل خطط الصيانة<br>`audits.view` عرض الفحوصات وتاريخها<br>`audits.perform` تنفيذ الفحوصات<br>`audits.approve` اعتماد نتائج الفحوصات<br>`audits.templates` إعداد قوالب وأسئلة الفحص<br>`photos.view` عرض الصور والمرفقات<br>`photos.upload` رفع الصور (قبل/بعد الإصلاح)<br>`reports.performance` أداء الفنيين<br>`reports.export` تصدير ما يظهر له (CSV)<br>`reports.dashboard` لوحة الصيانة الشاملة<br>`team.view` عرض الفنيين وفرقهم<br>`team.manage` إدارة الفرق والأعضاء<br>`admin.roles` إدارة الأدوار والصلاحيات<br>`admin.users` إدارة المستخدمين<br>`admin.departments` إدارة الأقسام<br>`admin.places` إدارة الفروع والمناطق<br>`admin.settings` إدارة الإعدادات العامة<br>`admin.audit` عرض سجل التدقيق |
| FLD-0395 أي فرع | صلاحيات المستخدمين | `` أي فرع |
| FLD-0396 الأقسام | صلاحيات المستخدمين | `` كل الأقسام |
| FLD-0397 الجدول | سجل التدقيق | `` الجدول: الكل<br>`stores` stores<br>`store_equipment` store_equipment<br>`staff` staff<br>`zones` zones<br>`inspections` inspections<br>`issues` issues<br>`app_settings` app_settings<br>`equipment_types` equipment_types<br>`auth` auth<br>`assets` assets<br>`zone_technicians` zone_technicians<br>`asset_faults` asset_faults<br>`asset_maintenance` asset_maintenance<br>`asset_audits` asset_audits<br>`maintenance_plans` maintenance_plans |
| FLD-0398 بواسطة | سجل التدقيق | `` بواسطة: الكل |

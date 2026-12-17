# خطة النشر النهائية — 17 ديسمبر 2026

> **تحديث:** Migration 28 ودمج DS_CITYSTARS2 في DS72 **اتنفذوا** على الإنتاج. الجديد المتبقي: **Migration 29** (إشعارات قسم الحريق) — إضافة بس (عمود اختياري `notifications.issue_id` + قيد أنواع أوسع + 2 triggers)، مبيغيّرش أي صف. الرجوع: `drop trigger trg_notify_issue_new on issues; drop trigger trg_notify_issue_event on issue_events;`. التحقق:
> ```sql
> select exists (select 1 from supabase_migrations.schema_migrations where version = '20261217000029') as m29,
>        (select count(*) from pg_trigger where tgname in ('trg_notify_issue_new', 'trg_notify_issue_event')) = 2 as triggers_ok;
> ```


> مفيش أي حاجة من دي اتنفذت على الإنتاج. كل خطوة فيها تغيير محتاجة **موافقتك النهائية**.
> الحالة الحالية للإنتاج: الواجهة = PR #37 (اتدمج واتنشر). قاعدة البيانات = لحد Migration 27.

## 1. الـ Migrations اللي لسه متطبقتش على الإنتاج
| Migration | بيعمل إيه | بيغيّر بيانات؟ | الأثر على اللي شغال | الرجوع |
|---|---|---|---|---|
| **28** `20261217000028_manager_tech_performance.sql` | (أ) مدير الصيانة يشوف تقرير أداء الفنيين **لفريقه بس** وبأرقام شغل المعدات اللي في نطاقه بس. (ب) نوع نطاق رابع: **فنيين بعينهم** (سماح/منع). | **لا** — بيوسّع قيد check واحد في `manager_scopes` (مفيش صف بيتأثر) وبيستبدل 4 دوال (`_ms_guard`، `_mm_tech_ok` جديدة، `my_team`، `tech_performance`). | الأدمن: نفس التقرير بالظبط. الفنيين ومديرين الفروع: مرفوض زي ما هو. مدير الصيانة: يقدر يفتح التقرير (حاليًا بيطلعله "مش مسموح"). مفيش مديرين صيانة في الإنتاج دلوقتي. | إعادة تشغيل تعريفات الدوال من Migration 27 (موجودة في الريبو). القيد الأوسع ممكن يفضل؛ لو لازم يرجع لازم الأول تمسح صفوف `kind = 'tech'` (لو اتعمل منها). |

**ترتيب آمن:** طبّق 28 **قبل** دمج الـ PR الجديد. الواجهة الحالية شغالة عادي مع 28، لكن الواجهة الجديدة لو اتنشرت من غير 28 هتطلع خطأ لما الأدمن يضيف "فني بعينه" لنطاق مدير.

## 2. تغيير بيانات واحد: دمج DS_CITYSTARS2 في DS72
- قرارك: الاتنين نفس الفرع، الاسم النهائي **City Stars 2 Rabwa Mall (DS72)**.
- السكربت: `supabase/ops/29_merge_citystars2_into_ds72.sql` — **مش Migration** (مش بيتشغل مع DEPLOY)، بيتشغل مرة واحدة من SQL Editor.
- بينقل الـ 14 وحدة (بنفس الـ ids، فالصور والتاريخ والأعطال والخطط الخاصة بتفضل مربوطة) + أي سجلات صيانة/أعطال/فحوصات/إشعارات + مديري الفروع + نطاقات مديري الصيانة → DS72. بعدين **يوقف** DS_CITYSTARS2 (من غير حذف) ويكتب ملاحظة.
- **كله أو ولا حاجة** (DO block واحد). بيقف من غير ما يغيّر حاجة لو: فرع مش موجود، DS72 موقوف، الفرعين في زونين مختلفين، نفس رقم الوحدة في الاتنين، أو DS_CITYSTARS2 عليه بيانات حريق (تفتيشات/ملاحظات/كميات).
- لو اتشغل تاني: "already merged" ومش بيغيّر حاجة.
- بيسجّل صف `store_merged` في audit_logs فيه العدد وقائمة الـ ids (للرجوع لو احتجت) + كل تعديل صف بيتسجل من الـ triggers.
- اتجرب محليًا: 11 فحص (tests/sql/99g).

## 3. التسلسل النهائي (بالترتيب)
1. **قراءة بس — قبل أي حاجة:** شغّل `supabase/ops/29_merge_citystars2_preflight.sql` وابعتلي النتيجة. لازم: units في DS_CITYSTARS2 = 14، "same type+number" = 0، صفوف FIRE لـ DS_CITYSTARS2 = 0.
2. **قراءة بس:** تأكيد إن 28 لسه مش متطبقة:
   ```sql
   select exists (select 1 from supabase_migrations.schema_migrations where version = '20261217000028') as m28_applied;
   ```
3. **Migration 28** (بموافقتك): GitHub ← Actions ← **Supabase** ← Run workflow ← اكتب `DEPLOY`.
4. **تحقق من 28 (قراءة بس):**
   ```sql
   select (select exists (select 1 from supabase_migrations.schema_migrations where version = '20261217000028')) as m28_history,
          (select pg_get_constraintdef(oid) like '%tech%' from pg_constraint where conname = 'manager_scopes_kind_check') as tech_scope_ok,
          (select count(*) from pg_proc where proname = '_mm_tech_ok') = 1 as fn_ok;
   ```
   الثلاثة لازم `true`.
5. **دمج الـ PR الجديد** (بموافقتك) → الواجهة بتتنشر تلقائي على Cloudflare (مفيش Migration بيتشغل لوحده).
6. **دمج الفرعين** (بموافقتك): افتح SQL Editor والصق **كل** محتوى `supabase/ops/29_merge_citystars2_into_ds72.sql` وشغّله. آخره بيطلع جدول التحقق: DS72 = 14 وحدة، DS_CITYSTARS2 = موقوف و0 وحدات.
7. **في التطبيق (أدمن):**
   - الإعدادات ← إعدادات الصيانة والمرافق ← **سياسة إغلاق الأعطال**: الحالي "مدير الصيانة يعتمد". لو مفيش مدير صيانة لسه، خليها "الأدمن يعتمد" أو "مباشر".
   - **خطط الصيانة**: ادخل الفترات اللي هتعتمدها (راجع docs/MAINTENANCE_INTERVALS_RECOMMENDATIONS_AR.md) وعلّم "معتمدة". لحد ما تعمل كده الستة مش بيطلعوا مواعيد.
   - لو هتعمل مدير صيانة: المستخدمين ← إضافة (دور مدير صيانة) ← بعدين حدد نطاقه (أقسام / مناطق / فروع / فنيين).
8. **تحقق نهائي (قراءة بس):**
   ```sql
   select s.store_code, s.active, (select count(*) from assets a where a.store_code = s.store_code) as units
     from stores s where s.store_code in ('DS_CITYSTARS2', 'DS72') order by 1;
   select type_code, interval_value, interval_unit, approved from maintenance_plans order by type_code;
   select key, value from app_settings where key = 'fault_close_policy';
   ```

## 4. مفيش حاجة تانية متعلقة
- مفيش SQL تاني لازم يتشغل غير اللي فوق.
- الـ PRs المفتوحة (#15–#35) كلها من Dependabot (تحديث مكتبات)؛ مش جزء من النشر ده.

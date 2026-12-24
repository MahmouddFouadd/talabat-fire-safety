# النسخ الاحتياطي والاستعادة — الدليل العربي

## إيه اللي بيتعمل له نسخة
| الحاجة | بتتحفظ فين | مدة الاحتفاظ |
|---|---|---|
| **هيكل قاعدة البيانات** (الجداول، الدوال، الصلاحيات) | فرع `backups` → `schema.sql.gz` | آخر 14 يوم + أول نسخة من كل شهر لمدة 12 شهر |
| **كل البيانات** (الفروع، المعدات، الأعطال، الفحوصات، السجلات، الإعدادات…) ما عدا أرقام PIN المشفّرة | فرع `backups` → `data.sql.gz` | نفس الكلام |
| **حسابات الدخول** (auth) | `auth.sql.gz` — **بس لو التشفير مفعّل** | نفس الكلام |
| **الصور والمرفقات** (كل ملفات Storage) | Artifact في GitHub Actions باسم `storage-<رقم التشغيل>` + قائمة الملفات بالحجم والبصمة `storage-MANIFEST.tsv` في الفرع | 35 يوم |
| **عدد الصفوف لكل جدول** وآخر Migration | `counts.json` و `migration.txt` | مع كل نسخة |
| **بصمات SHA-256** لكل ملف | `SHA256SUMS.txt` | مع كل نسخة |

**الميعاد:** كل يوم الساعة 3 الفجر بتوقيت القاهرة (Workflow: *Daily backup (database + files) with restore test*).

## إزاي بنتأكد إن النسخة سليمة
1. **اختبار استعادة مع كل نسخة**: قبل ما النسخة تتحفظ، بتترجع في قاعدة بيانات مؤقتة (مش الإنتاج) مبنية من الـ Migrations، ويتقارن عدد الصفوف في **كل جدول** بالعدد الحقيقي وقت النسخ. لو أي رقم مختلف، النسخة **مبتتحفظش** والتشغيل بيفشل.
2. **الصور**: كل ملف بيتراجع على حجمه وبصمته SHA-256.
3. **تمرين استعادة شهري** (*Restore drill*): أول كل شهر بياخد آخر نسخة **محفوظة فعلًا** في الفرع، يتأكد من البصمات، يفك التشفير، ويرجّعها في قاعدة مؤقتة.
4. **السجل**: كل نسخة ناجحة بتضيف سطر في `LOG.md` على فرع `backups` (التاريخ، عدد الصفوف، عدد الملفات، آخر Migration، التشفير، رابط التشغيل).
5. **التنبيه**: لو النسخ أو اختبار الاستعادة فشل، بيتفتح Issue في GitHub بعلامة **backup-failed** (وبيوصلك إيميل من GitHub لو الإشعارات مفعّلة). لو اتكرر الفشل بيتضاف تعليق على نفس الـ Issue. اقفله لما نسخة تنجح.

> اللي حصل قبل كده: النسخ فشل 4 ليالي ورا بعض (13–16 ديسمبر) من غير ما حد ياخد باله، بسبب حد طلبات GitHub API لما الـ Workflow كان بيطلب "أحدث" Supabase CLI. اتصلح بتثبيت الإصدار، واتضاف التنبيه.

## الإعداد (مرة واحدة)
- السرّين `SUPABASE_ACCESS_TOKEN` و `SUPABASE_DB_PASSWORD` موجودين بالفعل.
- **مهم جدًا:** ضيف سر **`BACKUP_PASSPHRASE`** (GitHub → Settings → Secrets → Actions) بكلمة سر طويلة **واحتفظ بيها برّه GitHub**. من غيره:
  - الملفات بتتحفظ من غير تشفير (فيها أسماء وتليفونات) في الريبو الخاص.
  - حسابات الدخول مبتتنسخش.
- لو الريبو مفيهوش نشاط 60 يوم، GitHub بيوقف الجدولة؛ أي Push أو تشغيل يدوي بيرجّعها.

## الاستعادة — خطوة بخطوة
> ⚠️ الاستعادة على **مشروع Supabase جديد/فاضي** أو بعد كارثة. **متستعدش فوق قاعدة شغالة فيها بيانات.**

### 1) هات النسخة
```bash
git clone --branch backups --depth 1 https://github.com/MahmouddFouadd/talabat-fire-safety.git bk
cd bk/daily/<التاريخ>      # أو monthly/<الشهر>
sha256sum -c SHA256SUMS.txt      # لازم كله OK
```
### 2) فك التشفير (لو متشفرة)
```bash
for f in *.gpg; do gpg -o "${f%.gpg}" -d "$f"; done     # هيطلب BACKUP_PASSPHRASE
gunzip *.sql.gz
```
### 3) جرّبها الأول محليًا (من غير ما تلمس الإنتاج)
```bash
# Postgres محلي فاضي، من جذر الريبو:
PGHOST=localhost PGUSER=postgres scripts/backup/restore_check.sh bk/daily/<التاريخ>/data.sql bk/daily/<التاريخ>/counts.json
```
لازم يطلع: `restore check: OK — every table restored with the expected row count`.

### 4) الاستعادة الفعلية على مشروع Supabase جديد
1. أنشئ مشروع جديد واعمل `supabase link` عليه، وطبّق الـ Migrations: `supabase db push` (أو Workflow *Deploy database* بعد تغيير `SUPABASE_PROJECT_REF`).
2. البيانات (من Supabase → Connect → connection string):
   ```bash
   psql "<connection string>" -c "set session_replication_role = replica" -f data.sql
   psql "<connection string>" -c "set session_replication_role = replica" -f auth.sql   # لو موجود
   ```
3. الصور: نزّل الـ Artifact `storage-<run>` من تشغيل النسخة (رابطه في `LOG.md`)، فك `storage.tar.gz`، وتأكد: `scripts/backup/storage_verify.sh <المجلد>`، وبعدين ارفع `files/<bucket>/…` لنفس المسارات في Storage (لوحة Supabase أو `supabase storage cp -r`).
4. وصّل الموقع بالمشروع الجديد من الكود: غيّر `PROD_REF` والمفتاح العام (`key`) في `src/lib/buildTarget.ts` وادمج على `main`، وابني نسخة أندرويد جديدة. متغيّرات `VITE_SUPABASE_*` في Cloudflare **مش بتأثر على `main`** (من 1.29.0)، هي للتجارب بس. والنشر والنسخ الاحتياطي بياخدوا رقم المشروع من متغيّر `SUPABASE_PROJECT_REF` (خطوة 1)، وغيّر الرقم القديم كمان في `ci.yml` و`supabase/config.toml`.
5. لو `auth.sql` مش موجود: سجّل الدخول للأدمن بـ Workflow *Deploy database* (بيعمل أول أدمن) وأعد إنشاء الحسابات من صفحة المستخدمين.

## نتيجة اختبار الاستعادة (17 ديسمبر 2026)
- محليًا على نسخة من قاعدة الاختبار (مش الإنتاج): **32 جدول، 883 صف — كلها اترجعت بنفس العدد ✅**.
- اختبار سلبي: لما عدد صفوف جدول اتغيّر، الاختبار **فشل كما المتوقع** ❌ → يعني مبيدّيش "نجاح" مزيف.
- اختبار بصمات الصور: ملف اتعدّل → اتكشف ❌ كما المتوقع.
- على الإنتاج: أول تشغيل للـ Workflow الجديد هو اللي بيعمل الاختبار على النسخة الحقيقية — نتيجته في `LOG.md` وملخص التشغيل.

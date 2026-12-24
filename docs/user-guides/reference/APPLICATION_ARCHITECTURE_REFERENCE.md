# مرجع المعمارية

> الإصدار الموثّق: 1.27.0 (`e804c77`) — تاريخ الإعداد: 2026-12-23 — المصدر: كود المستودع + تجربة على نسخة محلية ببيانات تجريبية. الإنتاج اتراجع بالقراءة فقط.
>
> **بعد المراجعة:** الملف بيوصف 1.27.0. اللي اتغيّر في 1.28.0 مكتوب في `../fixes-1.28.0/README.md`. ملفات الأدلة الكبيرة (العروض والـ PDF والصور) متسلّمة برّه المستودع، فأي إشارة ليها هنا مش رابط لملف موجود في GitHub.

## نظرة عامة

التطبيق واجهة واحدة مكتوبة بـ React تعمل من المتصفح، وكنسخة مثبتة (PWA)، وداخل تطبيق أندرويد (Capacitor). الواجهة تتصل مباشرة بـ Supabase: الدخول من Auth، والبيانات من قاعدة Postgres، والصور من Storage. القواعد والصلاحيات تُطبق داخل قاعدة البيانات نفسها (RLS ودوال RPC)، لذلك إخفاء زر في الشاشة ليس هو الحماية. الموقع مستضاف على Cloudflare Worker الذي يخدم أيضًا روابط QR المطبوعة. إدارة الحسابات والدخول بالـ PIN يتمان عبر دالتين في Supabase. فحص السلامة فقط له مسودات وانتظار إرسال بدون إنترنت؛ باقي الشاشات تحتاج اتصالًا للحفظ. الإشعارات تظهر داخل التطبيق ولا توجد رسائل Push في هذا الكود.

| الطبقة | التقنية | المسؤولية | الدليل |
|---|---|---|---|
| Web app | React 18 + TypeScript + Vite + TanStack Query | الشاشات والنماذج والتنقل باللغتين، وتحديث البيانات المعروضة. | `src/main.tsx:40`, `src/App.tsx:138` |
| PWA | vite-plugin-pwa / Workbox | حفظ ملفات التطبيق على الجهاز، وشريط «فيه تحديث جديد». لا يحفظ بيانات الخادم. | `vite.config.ts:22`, `src/main.tsx:35` |
| Offline store | IndexedDB (idb-keyval) | مسودات فحص السلامة والفحوصات المنتظرة الإرسال على جهاز الفني. | `src/lib/offline.ts:25`, `src/lib/offline.ts:26` |
| Android app | Capacitor 6 | يفتح نفس ملفات الويب داخل تطبيق، ويضبط شريط الحالة وزر الرجوع وتجديد الجلسة. | `capacitor.config.ts:3`, `src/lib/native.ts:13` |
| Edge hosting | Cloudflare Worker + static assets | يخدم الموقع ورؤوس الأمان، ويحوّل /u/<رقم الوحدة> لصفحة الوحدة. | `wrangler.jsonc:8`, `worker/index.js:37`, `public/_headers:2` |
| Auth | Supabase Auth | الدخول بكلمة المرور وحفظ الجلسة وتجديدها. | `src/lib/supabase.ts:14`, `src/lib/auth.tsx:134` |
| Edge Functions | Deno: admin-users, pin-login | إدارة حسابات الدخول، والتحقق من الـ PIN وإنشاء الجلسة. فيهما فقط يُستخدم المفتاح السري وقت التشغيل. | `supabase/functions/admin-users/index.ts:34`, `supabase/functions/pin-login/index.ts:31` |
| Database | Supabase Postgres: tables, RLS, triggers, RPC | مصدر البيانات والقواعد: من يرى ماذا، والتحقق من الحفظ، والمواعيد، والإشعارات، وسجل التدقيق. 38 migration. | `supabase/migrations/20261120000002_security_and_rpc.sql:81`, `supabase/migrations/20261217000033_dynamic_access.sql:289`, `supabase/migrations/20261121000009_security_hardening.sql:42` |
| Storage | Supabase Storage bucket maintenance | صور الأعطال والصيانة، خاصة وتُفتح برابط مدته ساعة. | `supabase/migrations/20261212000014_refrigeration_faults_history.sql:162`, `src/lib/photos.ts:63` |
| CI/CD | GitHub Actions + Cloudflare Workers Builds | الاختبارات، وبناء الأندرويد، ونشر قاعدة البيانات يدويًا، والنسخ الاحتياطي، والتحقق من الإنتاج. نشر الموقع نفسه من Cloudflare بعد الدمج. | `.github/workflows/ci.yml:2`, `.github/workflows/verify-production.yml:2` |

## المسارات

### الدخول بكلمة المرور

1. الموظف يكتب رقم الموبايل أو اسم المستخدم وكلمة المرور.
2. التطبيق يحوّل الاسم إلى بريد داخلي.
3. Supabase Auth يتحقق ويرجع جلسة تُحفظ في fs-auth.
4. التطبيق يقرأ سجل الموظف؛ لو غير نشط أو غير موجود يخرج.
5. لو عليه تغيير كلمة المرور تظهر شاشته، وإلا تفتح الشاشة الرئيسية حسب الدور: /admin أو /tech أو /m.

الدليل: `src/lib/auth.tsx:134`, `src/App.tsx:50`

### الدخول بالـ PIN

1. الموظف يختار «PIN» ويكتب رقمه والـ PIN.
2. التطبيق يرسلهما لدالة pin-login.
3. قاعدة البيانات تفحص الـ PIN وتعد المحاولات الغلط.
4. عند النجاح تنشئ الدالة رابط دخول لمرة واحدة وتحوله إلى جلسة.
5. التطبيق يحفظ الجلسة ويفتح الشاشة الرئيسية.

الدليل: `src/lib/auth.tsx:145`, `supabase/functions/pin-login/index.ts:37`

### قراءة وحفظ البيانات

1. الشاشة تطلب البيانات من Supabase مباشرة بجلسة الموظف.
2. RLS يرجع الصفوف المسموحة فقط.
3. الحفظ يتم بكتابة محمية أو دالة RPC تتحقق من الصلاحية والقيم.
4. الـ triggers تكتب سجل التدقيق.
5. التطبيق يحدّث القوائم المرتبطة ويعرض رسالة النجاح أو الخطأ.

الدليل: `src/lib/api.ts:116`, `supabase/migrations/20261120000002_security_and_rpc.sql:22`

### فحص السلامة بدون إنترنت

1. الفني يفتح فرعه ويبدأ الفحص.
2. كل تغيير يُحفظ كمسودة على الجهاز.
3. لو لا يوجد اتصال عند الإرسال ينتقل الفحص إلى قائمة الانتظار.
4. عند رجوع الاتصال وفتح شاشة الفروع، أو بزر «إرسال دلوقتي»، يُرسل.
5. رقم client_id يمنع تسجيل نفس الفحص مرتين.

الدليل: `src/lib/offline.ts:26`, `src/pages/tech/MyStores.tsx:59`

### فتح وحدة من QR

1. مسح الكود يفتح <عنوان الـ QR>/u/<رقم الوحدة>.
2. الـ Worker يتأكد أن الرقم UUID.
3. يحوّل إلى <APP_URL أو نفس العنوان>/#/asset/<رقم الوحدة>.
4. التطبيق يطلب الدخول لو لازم ثم يعرض الوحدة حسب الصلاحية.
5. استثناء معروف: متصفح سبق أن فتح التطبيق قد لا يصل للـ Worker (CFG-01).

الدليل: `worker/index.js:38`, `vite.config.ts:37`

### رفع صورة

1. الموظف يختار أو يلتقط الصورة.
2. التطبيق يصغّرها إلى 1600 بكسل JPEG.
3. تُرفع إلى المخزن الخاص داخل مجلد الفرع والوحدة.
4. مسار الصورة يُحفظ مع العطل أو الصيانة.
5. العرض يتم برابط مؤقت مدته ساعة.

الدليل: `src/lib/photos.ts:13`, `src/lib/photos.ts:63`

### نشر تحديث الموقع

1. دمج الكود في main بعد مراجعته.
2. Cloudflare Workers Builds يبني وينشر الموقع (الإعداد خارج المستودع: غير متحقق).
3. workflow «Verify production deploy» ينتظر ظهور نفس الـ commit في version.json ثم يفحص الموقع.
4. المستخدم يرى «فيه تحديث جديد» ويضغط «حدّث دلوقتي».
5. الأندرويد يحتاج APK جديدًا؛ نشر الموقع لا يحدّثه.

الدليل: `.github/workflows/verify-production.yml:3`, `capacitor.config.ts:5`

### نشر تحديث قاعدة البيانات

1. المسؤول يشغّل «Deploy database & functions (manual)» ويكتب DEPLOY.
2. تُطبق ملفات migration الجديدة ثم تُنشر الدالتان.
3. يُقفل التسجيل العام للحسابات.
4. يُنشأ أول مدير لو لا يوجد مدير.
5. تُفحص RLS وعدد الـ migrations والصلاحيات.

الدليل: `.github/workflows/supabase.yml:42`, `.github/workflows/supabase.yml:44`, `.github/workflows/supabase.yml:50`

### النسخ الاحتياطي

1. كل ليلة تُصدّر قاعدة البيانات وملفات الصور.
2. تُجرب الاستعادة في قاعدة مؤقتة.
3. تُشفّر الملفات لو العبارة السرية موجودة.
4. تُحفظ 14 نسخة يومية و12 شهرية، والصور 35 يومًا.
5. عند الفشل يُفتح تنبيه في GitHub باسم backup-failed.

الدليل: `.github/workflows/backup.yml:13`, `.github/workflows/backup.yml:75`, `.github/workflows/backup.yml:131`

## التشغيل التلقائي

| الاسم | الملف | بيشتغل إمتى | وظيفته | أسماء الأسرار (من غير قيم) |
|---|---|---|---|---|
| CI | `.github/workflows/ci.yml` | push إلى main، وكل pull request | فحص الأسرار والكود والاختبارات والبناء وتشغيل الشاشات، وتطبيق migrations مرتين مع اختبارات الصلاحيات وتجارب الرجوع 34–38. | GITHUB_TOKEN |
| Android PR validation | `.github/workflows/android-pr.yml` | pull request يغيّر ملفات مؤثرة، أو يدوي | يبني APK تجريبيًا ويشغّله على محاكي، ويجرب مسار التوقيع بمفتاح اختبار مؤقت. | — |
| Android main testing build | `.github/workflows/android-main.yml` | push إلى main يغيّر ملفات مؤثرة، أو يدوي | يبني APK تجريبيًا (debug) يُحفظ 14 يومًا. | — |
| Android official release | `.github/workflows/android-release.yml` | رفع tag يبدأ بـ v، والمقبول vX.Y.Z فقط | يبني APK و AAB موقّعين، ويتأكد من بصمة الشهادة، وينشئ GitHub Release. | ANDROID_KEYSTORE_BASE64، ANDROID_KEYSTORE_PASSWORD، ANDROID_KEY_ALIAS، ANDROID_KEY_PASSWORD |
| Deploy database & functions (manual) | `.github/workflows/supabase.yml` | يدوي فقط؛ المدخلات confirm و admin_username و admin_password | نشر migrations والدالتين، وقفل التسجيل العام، وإنشاء أول مدير، ثم التحقق. | SUPABASE_ACCESS_TOKEN، SUPABASE_DB_PASSWORD |
| Daily backup (database + files) with restore test | `.github/workflows/backup.yml` | كل يوم 01:00 UTC، أو يدوي | نسخة احتياطية لقاعدة البيانات والملفات مع تجربة استرجاع. | SUPABASE_ACCESS_TOKEN، SUPABASE_DB_PASSWORD، BACKUP_PASSPHRASE، GITHUB_TOKEN |
| Restore drill (latest saved backup → throw-away database) | `.github/workflows/restore-drill.yml` | أول كل شهر 03:00 UTC، أو يدوي | يجرب استرجاع آخر نسخة محفوظة في قاعدة مؤقتة. | BACKUP_PASSPHRASE، GITHUB_TOKEN |
| Verify production deploy | `.github/workflows/verify-production.yml` | push إلى main، أو يدوي | يتأكد أن الموقع يعرض نفس الـ commit ثم يفحصه. | — |

## أسماء متغيرات البيئة

| المجموعة | الأسماء |
|---|---|
| web_build | VITE_SUPABASE_URL، VITE_SUPABASE_ANON_KEY، VITE_LOGIN_DOMAIN، WORKERS_CI_COMMIT_SHA، CF_PAGES_COMMIT_SHA، GITHUB_SHA |
| edge_functions | SUPABASE_URL، SUPABASE_SERVICE_ROLE_KEY، SUPABASE_ANON_KEY، LOGIN_DOMAIN، ALLOWED_ORIGINS |
| worker | APP_URL |
| android | VERSION_CODE، VERSION_NAME، ANDROID_KEYSTORE_PATH، ANDROID_KEYSTORE_BASE64، ANDROID_KEYSTORE_PASSWORD، ANDROID_KEY_ALIAS، ANDROID_KEY_PASSWORD، ANDROID_HOME، ANDROID_SDK_ROOT، BUNDLETOOL_PATH، BUNDLETOOL_SHA256 |
| ci | SUPABASE_ACCESS_TOKEN، SUPABASE_DB_PASSWORD، SUPABASE_PROJECT_REF، PROJECT_REF، PRODUCTION_URL، BACKUP_PASSPHRASE، GITHUB_TOKEN، GH_TOKEN، SERVICE_KEY، RESTORE_DB، PGHOST، PGUSER، PGPASSWORD، PGDATABASE |
| tests | CI، PW_CHROMIUM |

## تطبيق الأندرويد

| البند | القيمة |
|---|---|
| app_id | com.talabatmart.firesafety |
| app_name | Talabat Mart Facilities |
| framework | Capacitor 6 |
| web_dir | dist |
| min_sdk | 22 |
| target_sdk | 36 |
| compile_sdk | 36 |
| agp | 8.10.1 |
| gradle | 8.11.1 |
| java | 17 |
| permissions | android.permission.INTERNET |
| allow_backup | لا |
| cleartext_traffic | لا |
| launch_mode | singleTask |
| minify | لا |
| version_code_ar | طلبات الدمج 100,000,000 + عدد الـ commits؛ main 300,000,000 + العدد؛ الإصدار الرسمي 1,000,000,000 + major×1,000,000 + minor×1,000 + patch؛ الحد الأقصى 2,100,000,000. |
| signing_env_names | ANDROID_KEYSTORE_PATH، ANDROID_KEYSTORE_BASE64، ANDROID_KEYSTORE_PASSWORD، ANDROID_KEY_ALIAS، ANDROID_KEY_PASSWORD |
| limits_ar | روابط QR لا تفتح التطبيق مباشرة لأن الـ Manifest ليس فيه ربط روابط؛ تفتح في المتصفح.، التحديث يحتاج تثبيت APK جديد بنفس التوقيع ورقم أعلى.، التوزيع عبر متجر Google Play: غير متحقق، لا يوجد نشر للمتجر في الـ workflows. |
| evidence | capacitor.config.ts:3، android/variables.gradle:2، android/app/build.gradle:10، android/app/src/main/AndroidManifest.xml:41، scripts/android/version-code.sh:8 |

# سجل الأدلة

> الإصدار الموثّق: 1.27.0 (`e804c77`) — تاريخ الإعداد: 2026-12-23 — المصدر: كود المستودع + تجربة على نسخة محلية ببيانات تجريبية. الإنتاج اتراجع بالقراءة فقط.
>
> **بعد المراجعة:** الملف بيوصف 1.27.0. اللي اتغيّر في 1.28.0 مكتوب في `../fixes-1.28.0/README.md`. ملفات الأدلة الكبيرة (العروض والـ PDF والصور) متسلّمة برّه المستودع، فأي إشارة ليها هنا مش رابط لملف موجود في GitHub.

كل التجارب اليدوية اتعملت على نسخة محلية ببيانات تجريبية، بمتصفح حقيقي متحكم فيه بسكريبت. الإنتاج: قراءة فقط.

## الفحوصات الآلية

| الفحص | النسخة الأصلية (`e804c77`) | بعد الإصلاحات المقترحة |
|---|---|---|
| ESLint وTypeScript | نجح | نجح |
| Unit tests | 56/56 | 59/59 |
| Playwright E2E على كل المقاسات | 1187 نجح، 216 متخطي حسب إعداد المشروع، 0 فشل | 1187 نجح، 216 متخطي، 0 فشل |
| Migrations من الصفر مرتين + اختبارات SQL/RLS (31 ملف) | 1093 تحقق ناجح | قاعدة البيانات ما اتغيّرتش |
| فتح 42 مسار × 8 حسابات × مقاسين | 672 زيارة من غير خروج عن الشاشة | 672 زيارة من غير خروج عن الشاشة |
| خروج عن الشاشة عند 360 و390 و768 و1024 و1440 (15 شاشة) | 0 | 0 |
| تباين الألوان (15 شاشة، فاتح وداكن) | 15 حالة أقل من 4.5 | 9 حالات، كلها أبيض على برتقالي البراند أو أحمر العداد في الداكن |
| ظهور مكان الكيبورد (أول 20 عنصر في شاشتين) | ظاهر | ظاهر |

أول تشغيل للـ E2E بعد الإصلاحات طلّع 10 فشل: 5 بسبب تغيير شكل تاريخ ورجّعته زي ما كان، و5 لأن الاختبار كان مثبّت الرابط الغلط لكارت «اتحلت آخر 30 يوم». الرابط اتصلّح وتوقّع الاختبار اتعدّل معاه (`tests/e2e/app.spec.ts`).

## تجارب الشاشات على النسخة الأصلية (107 حالة: 101 نجحت، 6 طلّعت عيب)

| الكود | الدور | الحالة المختبرة | النتيجة | ملاحظة |
|---|---|---|---|---|
| F01 | branch_manager | Home shows report-fault button and branch faults | نجحت | — |
| F02 | branch_manager | Send without data is refused with messages | نجحت | — |
| F03 | branch_manager | Unit chosen, description + photo still required | نجحت | — |
| F04 | branch_manager | Report fault with photo (double click = one record) | نجحت | — |
| F05 | branch_manager | Refresh keeps the record; photo visible | نجحت | — |
| F06 | system | Notifications go to zone technician, manager-in-scope and admin only | نجحت | — |
| F07 | refrigeration_tech | Notification opens the fault | نجحت | — |
| F08 | refrigeration_tech | Start work → in progress | نجحت | — |
| F09 | refrigeration_tech | Record repair with before/after photos | نجحت | — |
| F10 | refrigeration_tech | Request close (policy manager) → pending_close | نجحت | — |
| F11 | maintenance_manager | Without a scope: what the home says | نجحت | — |
| F12 | admin | Give the maintenance manager zone 1 scope in Maintenance settings | نجحت | — |
| F13 | maintenance_manager | With zone scope: returns the closing request with a reason | نجحت | — |
| F14 | refrigeration_tech | Requests close again after the return | نجحت | — |
| F15 | maintenance_manager | Approves → resolved, approver recorded | عيب | الاعتماد نفسه نجح، لكن زر «إعادة فتح» ظاهر للمدير والإعداد مقفول |
| F16 | admin | Reopens with a reason | نجحت | — |
| F17 | admin | Assigns the fault to a technician; technician is notified | نجحت | — |
| F18 | unit | Unit history contains fault + repair | نجحت | — |
| L01 | anonymous | Empty login shows required messages | نجحت | — |
| L02 | anonymous | Wrong password → clear message | نجحت | — |
| L03 | anonymous | Protected route without login → login page | نجحت | — |
| L04 | newuser | First login forces a new password | نجحت | — |
| L05 | newuser | Valid new password opens the app; old one stops working | نجحت | — |
| L06 | newuser | Sign out from account sheet → login; Back does not reopen | نجحت | — |
| L07 | refrigeration_tech | Set own PIN: weak refused, mismatch refused, good saved | نجحت | — |
| L08 | ac_tech | Sign in with PIN (also Arabic-Indic digits) | نجحت | — |
| L09 | ac_tech | Repeated wrong PIN → lock message | نجحت | — |
| L10 | anonymous | Network failure during login: message shown | عيب | النت مقطوع والرسالة بتقول «كلمة المرور غير صحيحة» |
| L11 | branch_manager | Language and dark mode persist after reload | نجحت | — |
| I01 | technician | Home lists only own branches | نجحت | — |
| I02 | technician | Quantities that do not add up are refused | نجحت | — |
| I03 | technician | Fix tally, draft survives refresh | نجحت | — |
| I04 | technician | Alarm item problem requires a comment; overall status automatic | نجحت | — |
| I05 | technician | Review and submit → code and issues opened once | نجحت | — |
| I06 | technician | Second inspection the same week is blocked | نجحت | — |
| I07 | technician | Offline: queued, then sent once when back online | نجحت | — |
| I07b | technician | Address changed directly from one branch to another: own quantities kept | عيب | العدّادات فضلت بتاعة الفرع القديم لما الرابط اتغيّر من فرع لفرع مباشرة |
| I08 | technician | Cannot open admin / maintenance pages | نجحت | — |
| I09 | technician | History page lists the new inspection with details | نجحت | — |
| I10 | admin | Fire issue: assign → start → resolve → close | نجحت | — |
| I11 | technician | Technician sees the assigned issue notification? | نجحت | — |
| S01 | refrigeration_tech | Weekly unit check: empty save refused with each missing item | نجحت | — |
| S02 | refrigeration_tech | Weekly unit check saved with 4 photos | نجحت | — |
| S03 | ac_tech | AC periodic maintenance: photo required, then saved; due date moves | نجحت | — |
| S04 | ac_tech | AC tech cannot service a refrigeration unit | نجحت | — |
| A01 | refrigeration_tech | New audit: pick template; submit empty refused | نجحت | — |
| A02 | refrigeration_tech | Save draft, reopen it, answers kept | نجحت | — |
| A03 | refrigeration_tech | Failed item requires note + photo; submit and open a fault | نجحت | — |
| A04 | admin | Return without a reason refused; with reason → returned | نجحت | — |
| A05 | refrigeration_tech | Sees the reason, resubmits; no second fault | نجحت | — |
| A06 | admin | Approve (with confirmation) → approved, read-only | نجحت | — |
| A07 | ac_tech | Out-of-scope audit link: what the user sees | نجحت | — |
| M01 | admin | Add branch: empty refused, then saved with base quantities | نجحت | — |
| M02 | admin | Duplicate branch code: message | نجحت | — |
| M03 | admin | Create branch-manager user + login, sign in as them (forced password change) | نجحت | — |
| M04 | admin | Register a unit for the new branch, edit data, duplicate prevented | نجحت | — |
| M05 | admin | Unit move to another branch with reason; history kept | نجحت | — |
| M06 | admin | Search by code, by number, by both | نجحت | — |
| M07 | admin | Weekly/overdue setting invalid value refused; valid saved & logged | نجحت | — |
| M08 | admin | Setting effect: drafts off removes the draft button for technicians | نجحت | — |
| M09 | admin | CSV exports download, readable Arabic | نجحت | — |
| M10 | admin | Deactivate branch: impact shown, reason required, then reactivate | نجحت | — |
| M11 | admin | Team: create, reason required | نجحت | — |
| M12 | admin | Custom role: activate electrical technician role; user then sees screens | نجحت | — |
| M13 | electrical (custom) | Electrical technician home after activation | نجحت | — |
| M14 | admin | Activity log records these actions | نجحت | — |
| P01 | anonymous | No table returns rows without a login | نجحت | — |
| P02-fire1 | fire1 | Direct inserts into 8 admin tables refused | نجحت | — |
| P03-fire1 | fire1 | Cannot make themselves admin | نجحت | — |
| P02-rf1 | rf1 | Direct inserts into 8 admin tables refused | نجحت | — |
| P03-rf1 | rf1 | Cannot make themselves admin | نجحت | — |
| P02-ac1 | ac1 | Direct inserts into 8 admin tables refused | نجحت | — |
| P03-ac1 | ac1 | Cannot make themselves admin | نجحت | — |
| P02-bm1 | bm1 | Direct inserts into 8 admin tables refused | نجحت | — |
| P03-bm1 | bm1 | Cannot make themselves admin | نجحت | — |
| P02-mm1 | mm1 | Direct inserts into 8 admin tables refused | نجحت | — |
| P03-mm1 | mm1 | Cannot make themselves admin | نجحت | — |
| P02-viewer1 | viewer1 | Direct inserts into 8 admin tables refused | نجحت | — |
| P03-viewer1 | viewer1 | Cannot make themselves admin | نجحت | — |
| P04 | bm1 | Sees units of own branch only | نجحت | — |
| P05 | bm1 | Sees faults of own branch only | نجحت | — |
| P06 | rf1 | Refrigeration units only | نجحت | — |
| P07 | ac1 | AC units only | نجحت | — |
| P08 | bm1 | Staff list visible to a branch manager (rows) | نجحت | — |
| P09 | rf1 | PIN hashes unreadable | نجحت | — |
| P10 | bm1 | Cannot change fault status by API | نجحت | — |
| P11 | bm1 | Cannot report for another branch by API | نجحت | — |
| P12-bm1 | bm1 | admin-users function refused | نجحت | — |
| P12-rf1 | rf1 | admin-users function refused | نجحت | — |
| P12-mm1 | mm1 | admin-users function refused | نجحت | — |
| P12-fire1 | fire1 | admin-users function refused | نجحت | — |
| P13 | mm1 | Cannot delete a fault | نجحت | — |
| P14 | mm1 | Activity log is admin only | نجحت | — |
| P15 | bm1 | Photo of another branch cannot be opened | نجحت | — |
| P16 | anonymous | Photos are not public | نجحت | — |
| F11b | maintenance_manager | Without scope: teams page | نجحت | — |
| F19 | maintenance_manager | Reopen button vs setting mm_can_reopen_faults=false | عيب | زر إعادة الفتح ظاهر والإعداد مقفول، والسيرفر بيرفض |
| F20 | maintenance_manager | Approve button vs setting mm_can_approve_fault_close=false | عيب | زر الاعتماد ظاهر والإعداد مقفول، والسيرفر بيرفض |
| F21 | maintenance_manager | Audit review box vs setting mm_can_review_audits=false | عيب | مراجعة الفحص ظاهرة والإعداد مقفول، والسيرفر بيرفض |
| M15 | admin | Catalog: add an electrical unit type | نجحت | — |
| M16 | admin | Register an electrical unit in a branch | نجحت | — |
| M17 | branch_manager | Report an electrical fault | نجحت | — |
| M18 | admin | Assign it to the electrical technician | نجحت | — |
| Q01 | admin | Labels: preview for a branch, A4 PDF, QR text in the app | نجحت | — |
| Q02 | admin | Resolver address refuses a bad URL | نجحت | — |
| R01 | admin | Performance report: periods and custom range | نجحت | — |
| R02 | admin | Dashboard: numbers match the database | نجحت | — |

## العيوب اللي اتكررت قبل الإصلاح وبعده

| الكود | العيب | قبل | بعد الإصلاح المقترح |
|---|---|---|---|
| H1 | تسجيل الخروج من غير نت | الحساب بيفتح تاني من غير كلمة مرور | الجلسة اتمسحت |
| H2 | بيانات المستخدم السابق بعد الخروج | فروع المستخدم القديم ظهرت للجديد لحظيًا | مفيش بيانات |
| H3 | فتح التطبيق من غير نت | بيرجّع لشاشة الدخول | رسالة واضحة وزر «حاول تاني» |
| H4 | الضغط على عنوان خانة | بيغيّر أول زر في المجموعة | مفيش تأثير |
| H5 | الحد الأدنى والأقصى | ‎-18 بتبقى 18 و2.5 بتبقى 25 | بتتكتب صح |
| H6 | رقم عربي في العدد | ٥ بتبقى 0 | ٥ بتبقى 5 |
| H7 | «المدير يعتمد فحص عمله بنفسه» | الزر ما بيظهرش والإعداد شغّال | بيظهر |
| H8 | الإصلاح المسجّل | مش ظاهر في صفحة العطل | ظاهر بصوره |
| H9 | سحب طلب الإغلاق | الفني مش لاقي زر | «اسحب طلب الإغلاق» ظاهر وشغّال |
| H10 | إضافة مستخدم وفشل خطوة المنطقة ثم حفظ تاني | اتعمل مستخدمين | مستخدم واحد |
| H11 | أزرار الصيانة للفني المخصّص | مش ظاهرة ومعاه الصلاحية | ظاهرة |
| F19، F20، F21 | أزرار المدير والإعداد مقفول | الأزرار ظاهرة والسيرفر بيرفض | مخفية |
| H12 | النسخة الاحتياطية من التطبيق | ناقصة 11 جدول | كاملة ومطابقة للقاعدة |
| H13 | تبويب «مستني الاعتماد» | مفيش تبويب متعلّم | ظاهر |
| H14 | إعادة الإرسال بعد انقطاع | بلاغين لنفس العطل | بلاغ واحد |
| H15 | فتح شاشة جديدة والنت مقطوع | صفحة بيضا | رسالة وزر «حاول تاني» |
| QR | مسح الملصق على متصفح فتح التطبيق قبل كده | صفحة بيضا | بيفتح صفحة الوحدة |

## اللي ما اتجرّبش

- ملصق QR مطبوع وكاميرا موبايل حقيقية.
- تطبيق الأندرويد على جهاز حقيقي: لا بناء APK ولا تثبيت ولا تحديث.
- أي تسجيل دخول أو كتابة على الإنتاج. الحسابات المتاحة محلية فقط.
- iPhone وSafari. الاختبار كان على Chromium بمقاسات موبايل.
- قارئ شاشة فعلي. اتفحص التنقل بالكيبورد والتباين وأسماء العناصر آليًا.
- تشغيل النشر والنسخ الاحتياطي على GitHub Actions. خطوة النسخ اتجرّبت محليًا بس.
- الأداء تحت ضغط عدد كبير من المستخدمين.
- كل زر باليد واحد واحد: الشاشات كلها اتفتحت والوظائف الأساسية اتنفّذت، والباقي متراجع من الكود.

## مصدر كل عنصر موثّق

كل زر وخانة وإعداد له ملف ورقم سطر في `SCREEN_AND_BUTTON_INDEX.md` و`COMPLETE_SETTINGS_REFERENCE_AR.md`. بعد الكتابة اتراجعوا مرة تانية قصاد الكود بمراجعة مستقلة.

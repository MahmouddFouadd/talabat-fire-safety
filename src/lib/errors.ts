import type { Lang } from "./i18n";

const MSG: Record<string, [string, string]> = {
  NOT_AUTHORIZED: ["مش مسموح لك تعمل العملية دي.", "You are not allowed to do this."],
  STORE_NOT_FOUND: ["الفرع مش موجود أو موقوف.", "Store not found or inactive."],
  STORE_NOT_ASSIGNED: ["الفرع ده مش متعيّن لك.", "This store is not assigned to you."],
  NO_BASE_QUANTITIES: ["الكميات الأساسية للفرع مش متسجلة. كلّم الإدارة.", "Base quantities for this store are not set. Contact admin."],
  DUPLICATE_WEEK: ["الفرع ده اتفحص الأسبوع ده بالفعل.", "This store was already inspected this week."],
  OVERRIDE_ADMIN_ONLY: ["تكرار الفحص للمدير بس.", "Only an admin can repeat an inspection."],
  OVERRIDE_REASON_REQUIRED: ["اكتب سبب تكرار الفحص.", "Enter a reason for repeating the inspection."],
  COUNT_MISMATCH: ["مجموع السليم والتالف والمفقود لازم يساوي الكمية المثبتة.", "Good + damaged + missing must equal the installed quantity."],
  INVALID_COUNT: ["فيه رقم غير صحيح.", "One of the counts is invalid."],
  MISSING_FIELD: ["فيه اختيار ناقص في الفحص.", "A required choice is missing."],
  ITEM_COMMENT_REQUIRED: ["اكتب تعليق لكل بند فيه عطل.", "Write a comment for every item that has a fault."],
  AL_STATUS_MISMATCH: ["الحالة العامة لنظام الإنذار لازم تطابق البنود. حدّث التطبيق وحاول تاني.", "The alarm's overall status must match its items. Update the app and try again."],
  ZONE_TECH_LIMIT: ["الزون وصلت للحد الأقصى لفنيين التبريد. غيّر الحد من إعدادات الزون أو شيل فني الأول.", "This zone reached its refrigeration technician limit. Raise the limit in the zone settings or remove one first."],
  ZONE_LIMIT_BELOW_CURRENT: ["الحد مينفعش يبقى أقل من عدد فنيين التبريد المتعيّنين في الزون دلوقتي. شيل فني الأول.", "The limit cannot be lower than the refrigeration technicians assigned to the zone now. Remove one first."],
  ROLE_MISMATCH: ["دور الموظف مش مناسب للتعيين ده.", "This person's role does not match this assignment."],
  HAS_ASSETS: ["الفرع عليه معدات تبريد/تكييف مسجّلة وليها تاريخ. اوقف الفرع بدل ما تمسحه.", "This branch has registered refrigeration/AC equipment. Deactivate the branch instead of deleting it."],
  ASSET_NOT_FOUND: ["المعدة مش موجودة.", "Equipment not found."],
  CONDITION_REQUIRED: ["اختار الحالة (سليم / بها مشكلة).", "Choose the condition (OK / problem)."],
  TEMP_REQUIRED: ["اكتب درجة حرارة الثلاجة.", "Enter the refrigerator temperature."],
  DIGITAL_REQUIRED: ["اكتب درجة الديجيتال.", "Enter the digital reading."],
  CLEANING_REQUIRED: ["اكتب الصيانة الدورية والنظافة.", "Describe the periodic maintenance and cleaning."],
  PROBLEM_NOTES_REQUIRED: ["اكتب المشكلة.", "Describe the problem."],
  NAME_TAKEN: ["عندك عرض بنفس الاسم. اختار اسم تاني.", "You already have a view with this name."],
  NAME_REQUIRED: ["اكتب اسم للعرض.", "Enter a name for the view."],
  INVALID_LAYOUT: ["شكل اللوحة مش صالح.", "The layout is not valid."],
  TOO_MANY_VIEWS: ["وصلت لأقصى عدد عروض (20). احذف عرض الأول.", "You reached the maximum of 20 views. Delete one first."],
  TEMP_PHOTO_REQUIRED: ["صورة درجة الحرارة مطلوبة.", "The temperature photo is required."],
  DIGITAL_PHOTO_REQUIRED: ["صورة الديجيتال مطلوبة.", "The digital reading photo is required."],
  CLEANING_PHOTOS_REQUIRED: ["مطلوب صورتين للصيانة والنظافة.", "Two maintenance/cleaning photos are required."],
  PHOTO_REQUIRED: ["لازم صورة واحدة على الأقل.", "At least one photo is required."],
  TOO_MANY_PHOTOS: ["أقصى عدد 4 صور.", "At most 4 photos."],
  DESCRIPTION_REQUIRED: ["اكتب المشكلة.", "Describe the problem."],
  DESCRIPTION_TOO_LONG: ["الكلام طويل أوي (أقصى 2000 حرف).", "Text too long (max 2000 characters)."],
  NOTE_REQUIRED: ["اكتب الملاحظة.", "Enter a note."],
  FAULT_NOT_FOUND: ["البلاغ مش موجود أو مش من صلاحياتك.", "Fault not found or not in your scope."],
  INVALID_PHOTO: ["الصورة مش تابعة للمعدة دي.", "The photo does not belong to this unit."],
  PHOTO_NOT_UPLOADED: ["الصورة مترفعتش. حاول تاني.", "A photo did not upload. Try again."],
  CLIENT_ID_REQUIRED: ["حصلت مشكلة في الطلب. حاول تاني.", "Request error. Try again."],
  REMARKS_REQUIRED: ["الملاحظات مطلوبة لكل معدة فيها مشكلة.", "Remarks are required for every item with an issue."],
  RESOLUTION_NOTES_REQUIRED: ["اكتب تفاصيل الحل.", "Enter the resolution details."],
  ASSIGNEE_REQUIRED: ["اختار حد تعيّن له العطل.", "Choose who to assign the issue to."],
  INVALID_TRANSITION: ["مينفعش تغيّر الحالة بالشكل ده.", "That status change is not allowed."],
  LAST_ADMIN: ["لازم يفضل مدير واحد نشط على الأقل.", "At least one active admin must remain."],
  AUTH_LINK_LOCKED: ["ربط حساب الدخول بيتم من زرار (إنشاء حساب دخول) بس.", "Logins are linked only through “Create login”."],
  HAS_HISTORY: ["فيه سجل (فحوصات أو أعطال أو صيانة) مرتبط بيه. اعمله إيقاف بدل الحذف عشان التاريخ يفضل سليم.", "It has history (inspections, faults or maintenance). Deactivate it instead so history stays intact."],
  BUILTIN_TYPE: ["النوع ده أساسي في الفحص. تقدر توقفه بس، مش تمسحه.", "This is a built-in type. You can switch it off, not delete it."],
  CANNOT_DELETE_SELF: ["مينفعش تمسح حسابك انت.", "You can't delete yourself."],
  WEAK_PIN: ["الـ PIN ضعيف: 4 لـ 6 أرقام، مش متتالية ولا متكررة.", "Weak PIN: 4–6 digits, not a sequence or repeats."],
  PHONE_TAKEN: ["رقم الموبايل ده مسجّل لمستخدم تاني.", "This mobile number belongs to another user."],
  USERNAME_TAKEN: ["اسم المستخدم ده مستخدم قبل كده.", "That username is taken."],
  INVALID_USERNAME: ["اسم المستخدم: حروف إنجليزي صغيرة وأرقام و . _ - من 3 لـ 32.", "Username: 3–32 lowercase letters, digits, . _ -"],
  WEAK_PASSWORD: ["كلمة المرور ضعيفة: 10 حروف على الأقل وفيها حرف ورقم.", "Weak password: at least 10 characters with a letter and a number."],
  LOGIN_EXISTS: ["المستخدم ده عنده حساب دخول بالفعل.", "This user already has a login."],
  CANNOT_DISABLE_SELF: ["مينفعش توقف حسابك انت.", "You can't deactivate yourself."],
  PGRST202: ["الجزء ده محتاج تحديث قاعدة البيانات (آخر migration: 27). كلّم مدير النظام.", "This part needs a database update (latest migration: 27). Contact the administrator."],
  PGRST205: ["الجزء ده محتاج تحديث قاعدة البيانات (آخر migration: 27). كلّم مدير النظام.", "This part needs a database update (latest migration: 27). Contact the administrator."],
  "42P01": ["الجزء ده محتاج تحديث قاعدة البيانات (آخر migration: 27). كلّم مدير النظام.", "This part needs a database update (latest migration: 27). Contact the administrator."],
  INVALID_RANGE: ["الفترة مش صحيحة: البداية لازم قبل النهاية، وأقصى مدة سنة.", "Invalid period: the start must be before the end, at most one year."],
  INVALID_CATEGORY: ["القسم مش صحيح.", "Invalid section."],
  AUDIT_NOT_FOUND: ["الفحص مش موجود أو مش من صلاحياتك.", "Audit not found or not in your scope."],
  AUDIT_LOCKED: ["الفحص اتبعت بالفعل ومينفعش يتعدّل. لو محتاج تعديل، المراجع يرجّعه لك.", "This audit was already sent and cannot be edited. The reviewer can return it to you."],
  TEMPLATE_NOT_FOUND: ["قالب الفحص مش موجود أو موقوف.", "Audit template not found or switched off."],
  TEMPLATE_NOT_APPLICABLE: ["قالب الفحص ده مش لنوع المعدة دي. اختار قالب تاني.", "This template is not for this kind of unit. Choose another one."],
  TEMPLATE_ITEMS_REQUIRED: ["القالب لازم يكون فيه بند واحد على الأقل.", "A template needs at least one item."],
  TEMPLATE_TYPE_MISMATCH: ["أنواع المعدات المختارة مش من نفس القسم.", "The chosen unit types are not of the template's section."],
  TOO_MANY_ITEMS: ["أقصى عدد 60 بند في القالب.", "At most 60 items per template."],
  ITEM_LABEL_REQUIRED: ["اكتب اسم كل بند بالعربي والإنجليزي.", "Enter every item's name in Arabic and English."],
  ANSWER_REQUIRED: ["فيه بند مطلوب لسه متجاوبش.", "A required item is not answered yet."],
  FAIL_NOTE_REQUIRED: ["اكتب ملاحظة لكل بند فيه مشكلة.", "Write a note for every item with a problem."],
  ITEM_PHOTO_REQUIRED: ["فيه بند محتاج صورة.", "An item needs a photo."],
  INVALID_NUMBER: ["القراءة لازم تكون رقم.", "The reading must be a number."],
  INVALID_ANSWER: ["فيه إجابة مش من الاختيارات المسموحة. حدّث الصفحة وحاول تاني.", "An answer is not one of the allowed choices. Refresh and try again."],
  NO_FAILED_ITEMS: ["مفيش بنود فيها مشكلة عشان نفتح بلاغ عطل.", "No item has a problem, so there is nothing to report."],
  DRAFTS_DISABLED: ["حفظ المسودات مقفول من الإعدادات. كمّل الفحص وابعته مرة واحدة.", "Drafts are switched off in Settings. Complete the audit and send it."],
  SELF_REVIEW: ["مينفعش تعتمد فحص انت اللي عامله. لازم مدير تاني يراجعه.", "You cannot approve your own audit. Another admin must review it."],
  RETURN_REASON_REQUIRED: ["اكتب سبب الإرجاع عشان الفني يعرف يعدّل إيه.", "Enter why it is returned so the technician knows what to fix."],
  INVALID_SETTING: ["قيمة الإعداد مش صحيحة. راجع الحدود المكتوبة جنبه.", "Invalid setting value. Check the allowed range next to it."],
  AUDIT_LOG_IMMUTABLE: ["السجل ده مينفعش يتعدّل أو يتمسح.", "This record cannot be changed or deleted."],
  REPAIR_PHOTO_REQUIRED: ["الإعدادات بتطلب صورة للإصلاح قبل الإغلاق. سجّل إصلاح بصورة الأول.", "Settings require a repair photo before closing. Record a repair with a photo first."],
  BEFORE_PHOTO_REQUIRED: ["الإعدادات بتطلب صورة قبل الإصلاح. سجّل إصلاح بصورة (قبل).", "Settings require a photo before the repair. Record a repair with a “before” photo."],
  CLOSE_PENDING: ["فيه طلب إغلاق مستني اعتماد بالفعل.", "A closing request is already waiting for approval."],
  REASON_REQUIRED: ["اكتب السبب.", "Enter the reason."],
  "23505": ["القيمة دي موجودة قبل كده.", "That value already exists."],
  "23514": ["فيه قيمة خارج الحدود المسموحة.", "A value is outside the allowed range."],
  "42501": ["مش مسموح لك تعمل العملية دي.", "You are not allowed to do this."],
  NETWORK: ["مفيش اتصال بالإنترنت.", "No internet connection."],
  SESSION_EXPIRED: ["انتهت الجلسة. سجّل الدخول مرة أخرى.", "Your session has ended. Please sign in again."],
  NOT_AUTHENTICATED: ["انتهت الجلسة. سجّل الدخول مرة أخرى.", "Your session has ended. Please sign in again."],
  EMAIL_EXISTS: ["اسم المستخدم ده عليه حساب دخول قديم. اختار اسم مستخدم تاني.", "That username already has an (old) login. Choose another username."],
  CREATE_FAILED: ["مقدرناش ننشئ حساب الدخول.", "Could not create the login."],
  LINK_FAILED: ["اتعمل الحساب بس مقدرناش نربطه بالموظف. حاول تاني.", "The login could not be linked to the staff member. Try again."],
  RESET_FAILED: ["مقدرناش نغيّر كلمة المرور.", "Could not reset the password."],
  NO_LOGIN: ["المستخدم ده معندوش حساب دخول.", "This user has no login."],
  STAFF_NOT_FOUND: ["الموظف مش موجود.", "Staff member not found."],
  INVALID_STAFF_ID: ["الموظف مش موجود.", "Staff member not found."],
  UPDATE_FAILED: ["مقدرناش نحفظ التغيير.", "Could not save the change."],
  DELETE_FAILED: ["مقدرناش نمسح.", "Could not delete."],
  SERVER_ERROR: ["حصل خطأ في السيرفر. حاول تاني.", "Server error. Try again."],
};

export function errorCode(e: unknown): string {
  const anyE = e as { message?: string; code?: string; context?: { error?: string } } | null;
  const msg = anyE?.message ?? "";
  if (/Failed to fetch|NetworkError|Load failed|aborted|AbortError|timed? ?out/i.test(msg) || (e as { name?: string } | null)?.name === "AbortError") return "NETWORK";
  const key = Object.keys(MSG).find((k) => msg.startsWith(k));
  if (key) return key;
  if (anyE?.code && MSG[anyE.code]) return anyE.code;
  return msg || "UNKNOWN";
}

export function errorText(e: unknown, lang: Lang): string {
  const code = errorCode(e);
  const m = MSG[code];
  const detail = (e as { detail?: string } | null)?.detail;
  if (m) return m[lang === "ar" ? 0 : 1] + (detail && /_FAILED$/.test(code) ? ` (${detail})` : "");
  // show the code so an unexpected failure can be reported instead of guessed at
  const ref = code && code !== "UNKNOWN" ? ` (${code.slice(0, 60)})` : "";
  return (lang === "ar" ? "حصل خطأ. حاول تاني." : "Something went wrong. Try again.") + ref;
}

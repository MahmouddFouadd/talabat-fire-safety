/* Texts of the department behaviour settings (migration 34). Merged into the main dictionaries in i18n.tsx. */
export const arDepts = {
  dept_settings: "إعدادات القسم", dept_settingsHint: "سلوك القسم في التطبيق كله. التبريد والتكييف متضبطين على نفس الشغل القديم — أي تغيير هنا بيتطبق على السيرفر فورًا.",
  dept_unitCheck: "طريقة متابعة الوحدة", uc_weekly_audit: "جرد أسبوعي", uc_periodic: "صيانة دورية", uc_both: "جرد أسبوعي + صيانة دورية", uc_none: "مفيش متابعة",
  dept_unitCheckHint: "بتحدد إيه اللي بيتحسب «اتعمل» للوحدة: في قائمة المستحق والإنجاز الأسبوعي وشاشة الخدمة.",
  dept_weeklyTarget: "يدخل في الإنجاز الأسبوعي للفنيين", dept_faultPrefix: "بادئة كود العطل", dept_faultPrefixHint: "2–5 حروف إنجليزية كبيرة (مثال: EL). فاضي = أول 3 حروف من الكود. الأكواد القديمة مش بتتغير.",
  dept_zoneTechs: "فنيين مناطق للقسم ده", dept_zoneTechsHint: "تعيين فنيين لكل منطقة (من إعدادات الزونات). للأقسام اللي فيها معدات بس.",
  dept_zoneLimit: "أقصى عدد فنيين في المنطقة", dept_zoneLimitHint: "فاضي = من غير حد. التبريد: حد الزون نفسه (من إعدادات الزون) بيتقدّم لو متحدد.",
  dept_notifyName: "اسم القسم في الإشعارات", dept_notifyNameHint: "فاضي = الاسم بالعربي.", dept_builtinRole: "الدور الأساسي المرتبط", dept_noBuiltinRole: "مفيش — فنيين القسم بأدوار مخصّصة (من المستخدمين والصلاحيات)",
  dept_needsMigration: "إعدادات السلوك محتاجة تحديث قاعدة البيانات (migration 34).", dept_open: "الإعدادات", dept_close: "قفل",
  zoneTechsOf: "فنيين", noZoneTechDepts: "مفيش أقسام مفعّل فيها فنيين المناطق.",
};
export const enDepts: Record<keyof typeof arDepts, string> = {
  dept_settings: "Department settings", dept_settingsHint: "How the department behaves across the app. Refrigeration and AC are set to the previous behaviour — changes apply on the server at once.",
  dept_unitCheck: "Unit check", uc_weekly_audit: "Weekly audit", uc_periodic: "Periodic maintenance", uc_both: "Weekly audit + periodic maintenance", uc_none: "No check",
  dept_unitCheckHint: "What counts as “done” for a unit: in the due list, the weekly achievement and the service screen.",
  dept_weeklyTarget: "Counts in the technicians' weekly achievement", dept_faultPrefix: "Fault code prefix", dept_faultPrefixHint: "2–5 capital letters (e.g. EL). Empty = first 3 letters of the code. Old codes do not change.",
  dept_zoneTechs: "Zone technicians for this department", dept_zoneTechsHint: "Assign technicians per zone (zone settings). Equipment departments only.",
  dept_zoneLimit: "Maximum technicians per zone", dept_zoneLimitHint: "Empty = no limit. Refrigeration: the zone's own limit (zone settings) wins when set.",
  dept_notifyName: "Name in notifications", dept_notifyNameHint: "Empty = the Arabic name.", dept_builtinRole: "Linked built-in role", dept_noBuiltinRole: "None — technicians use admin-defined roles (Users & access)",
  dept_needsMigration: "Behaviour settings need a database update (migration 34).", dept_open: "Settings", dept_close: "Close",
  zoneTechsOf: "Technicians:", noZoneTechDepts: "No department uses zone technicians.",
};

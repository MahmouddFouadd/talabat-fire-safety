/* Texts of the QR labels screen (migration 36). Merged into the main dictionaries in i18n.tsx. */
export const arLabels = {
  lb_template: "قالب الملصق", lb_edit: "تعديل القالب", lb_new: "قالب جديد", lb_archive: "أرشفة القالب", lb_designer: "مصمم الملصقات",
  lb_tplName: "اسم القالب", lb_page: "الورق", lb_custom: "مقاس مخصّص (حراري)", lb_pageW: "عرض الورقة (مم)", lb_pageH: "طول الورقة (مم)",
  lb_labelW: "عرض الملصق (مم)", lb_labelH: "طول الملصق (مم)", lb_qr: "حجم الـ QR (مم، أقل حاجة 12)", lb_cols: "أعمدة", lb_rows: "صفوف",
  lb_gap: "المسافة بين الملصقات (مم)", lb_margin: "هامش الورقة (مم)", lb_titlePt: "حجم السطر الأول (نقطة)", lb_subPt: "حجم باقي السطور (نقطة)",
  lb_style: "الشكل", lb_stylePlate: "لوحة معدنية", lb_stylePlain: "ملصق أبيض", lb_dir: "اللغة والاتجاه", lb_lines: "السطور على الملصق (لحد 4)",
  lb_line_store_code: "كود الفرع", lb_line_store_name: "اسم الفرع", lb_line_name: "اسم المعدة", lb_line_type: "النوع (من دليل المعدات)", lb_line_number: "الرقم", lb_line_label: "الكود (RE-1)",
  lb_logo: "الشعار", lb_border: "إطار", lb_default: "القالب الافتراضي", lb_perPage: "ملصقات في الصفحة", lb_reason: "سبب التعديل (بيتسجل في السجل)",
  lb_bad_fit_w: "الملصقات مش هتكفي في عرض الورقة — قلّل الأعمدة أو العرض أو المسافة أو الهامش.", lb_bad_fit_h: "الملصقات مش هتكفي في طول الورقة — قلّل الصفوف أو الطول أو المسافة أو الهامش.",
  lb_bad_qr: "الـ QR لازم يكون 12 مم على الأقل (عشان يتقري) ومش أكبر من الملصق.", lb_bad_page: "مقاس الورقة لازم يطابق A4 أو A5 (أو اختار مقاس مخصّص).",
  lb_bad_range: "فيه رقم برّه المسموح.", lb_bad_lines: "اختار من سطر لـ 4 سطور.", lb_labels: "ملصق", lb_pages: "صفحة",
  lb_resolver: "عنوان الـ QR الدائم", lb_resolverHint: "كل QR بيتطبع عليه «العنوان ده/u/رقم-المعدة». الملصقات المطبوعة بتفضل على عنوانها، فغيّره بس لو ربطت دومين بتملكه بنفس الـ Worker. نقل التطبيق لعنوان تاني بيتعمل من إعداد APP_URL في الـ Worker من غير إعادة طباعة.",
};
export const enLabels: Record<keyof typeof arLabels, string> = {
  lb_template: "Label template", lb_edit: "Edit template", lb_new: "New template", lb_archive: "Archive template", lb_designer: "Label designer",
  lb_tplName: "Template name", lb_page: "Paper", lb_custom: "Custom size (thermal)", lb_pageW: "Paper width (mm)", lb_pageH: "Paper height (mm)",
  lb_labelW: "Label width (mm)", lb_labelH: "Label height (mm)", lb_qr: "QR size (mm, at least 12)", lb_cols: "Columns", lb_rows: "Rows",
  lb_gap: "Gap between labels (mm)", lb_margin: "Page margin (mm)", lb_titlePt: "First line size (pt)", lb_subPt: "Other lines size (pt)",
  lb_style: "Style", lb_stylePlate: "Steel plate", lb_stylePlain: "White label", lb_dir: "Language & direction", lb_lines: "Lines on the label (up to 4)",
  lb_line_store_code: "Branch code", lb_line_store_name: "Branch name", lb_line_name: "Unit name", lb_line_type: "Type (from the catalog)", lb_line_number: "Number", lb_line_label: "Code (RE-1)",
  lb_logo: "Logo", lb_border: "Border", lb_default: "Default template", lb_perPage: "Labels per page", lb_reason: "Reason for the change (kept in the log)",
  lb_bad_fit_w: "The labels do not fit the paper width — fewer columns, narrower labels, smaller gap or margin.", lb_bad_fit_h: "The labels do not fit the paper height — fewer rows, shorter labels, smaller gap or margin.",
  lb_bad_qr: "The QR must be at least 12 mm (to scan) and not larger than the label.", lb_bad_page: "The paper size must match A4 or A5 (or choose a custom size).",
  lb_bad_range: "A value is out of range.", lb_bad_lines: "Choose 1 to 4 lines.", lb_labels: "labels", lb_pages: "pages",
  lb_resolver: "Permanent QR address", lb_resolverHint: "Every QR prints “this address/u/unit-id”. Printed labels keep their address, so change it only after connecting a domain you own to the same Worker. Moving the app elsewhere is done with the Worker's APP_URL setting, without reprinting.",
};

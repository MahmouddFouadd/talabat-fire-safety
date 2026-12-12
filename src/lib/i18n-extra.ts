/* Texts for the features added after the pilot (fire-alarm auto status, weekly period,
   refrigeration / AC maintenance). Merged into the main dictionaries in i18n.tsx. */
export const arExtra = {
  // fire alarm
  alOverallAuto: "الحالة العامة للنظام (بتتحسب تلقائي)", alOverallAutoHint: "لو كل البنود سليمة = يعمل بشكل طبيعي. لو بند واحد فيه عطل = يوجد عطل.",
  itemComment: "تعليق على العطل", itemCommentReq: "اكتب تعليق للبند ده لأنه فيه عطل.",
  // week
  weekRange: "الأسبوع", weekFrom: "من السبت", weekTo: "للجمعة",
};
export const enExtra: typeof arExtra = {
  alOverallAuto: "Overall system status (calculated)", alOverallAutoHint: "All items healthy = working normally. Any faulty item = fault exists.",
  itemComment: "Fault comment", itemCommentReq: "Write a comment for this item because it has a fault.",
  weekRange: "Week", weekFrom: "Sat", weekTo: "Fri",
};

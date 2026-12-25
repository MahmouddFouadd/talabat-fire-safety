/* Texts of work kept on the device until it is sent. Merged into the main dictionaries in i18n.tsx. */
export const arWork = {
  wk_kept: "اتحفظ على الجهاز. هيتبعت لوحده أول ما النت يشتغل.", wk_sent: "الشغل المحفوظ اتبعت",
  wk_waitingCount: "شغل مستني الإرسال", wk_waitingHint: "هيتبعت لوحده أول ما النت يرجع.", wk_waitingRefused: "فيه شغل السيرفر رفضه. افتح القايمة وشوف السبب.",
  wk_fault: "بلاغ عطل", wk_repair: "إصلاح", wk_audit: "فحص أسبوعي", wk_periodic: "صيانة دورية", wk_checklist: "فحص بقالب", wk_faultnote: "تحديث عطل", wk_issue: "ملاحظة حريق", wk_fire: "بلاغ حريق", wk_inspection: "فحص حريق",
  wk_photos: "صور", wk_first: "مستني اللي قبله يتبعت", wk_open: "افتح وعدّل", wk_delete: "حذف",
  wk_deleteAsk: "الشغل ده لسه ما اتبعتش، ولو اتحذف هو وصوره مش هيرجع. متأكد؟",
  wk_deleteStuck: "الشغل ده اتبعت كذا مرة من غير رد واضح، وممكن يكون اتسجّل على السيرفر. راجع سجل المعدة الأول. تحذفه من الجهاز؟",
  wk_openFirst: "فيه نموذج تاني مفتوح لنفس الحاجة ولسه ما اتبعتش. خلّصه أو امسحه الأول.",
  wk_here: "فيه شغل محفوظ هنا مستني الإرسال",
  wk_restored: "رجّعنا اللي كتبته هنا قبل كده ولسه ما اتبعتش.", wk_discard: "امسحه", wk_discardAsk: "هيتمسح اللي كتبته والصور اللي لسه ما اتبعتتش. تكمل؟",
  wk_old: "مفيش اتصال. دي بيانات محفوظة من:",
};
export const enWork: Record<keyof typeof arWork, string> = {
  wk_kept: "Saved on this device. It is sent by itself when the internet works.", wk_sent: "Saved work was sent",
  wk_waitingCount: "Work waiting to be sent", wk_waitingHint: "Sent by itself when the internet is back.", wk_waitingRefused: "The server refused some work. Open the list to see why.",
  wk_fault: "Fault report", wk_repair: "Repair", wk_audit: "Weekly check", wk_periodic: "Periodic maintenance", wk_checklist: "Checklist", wk_faultnote: "Fault update", wk_issue: "Fire issue", wk_fire: "Fire report", wk_inspection: "Fire inspection",
  wk_photos: "photos", wk_first: "Waiting for the one before it", wk_open: "Open and correct", wk_delete: "Delete",
  wk_deleteAsk: "This work was not sent yet. If deleted, it and its photos cannot be brought back. Are you sure?",
  wk_deleteStuck: "This work was sent several times without a clear answer and may be saved on the server. Check the unit's history first. Delete it from this device?",
  wk_openFirst: "Another unsent form is open for the same thing. Finish or discard it first.",
  wk_here: "Work saved here is waiting to be sent",
  wk_restored: "What you wrote here before and did not send was restored.", wk_discard: "Discard it", wk_discardAsk: "What you wrote and the photos that were not sent yet will be deleted. Continue?",
  wk_old: "No connection. Saved data from:",
};

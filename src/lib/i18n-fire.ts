/* Texts of "My fire issues" and of inspections sent later (migration 39). Merged into the main dictionaries in i18n.tsx. */
export const arFire = {
  fi_myIssues: "ملاحظاتي", fi_title: "ملاحظات الحريق المتعيّنة لك", fi_none: "مفيش ملاحظات حريق متعيّنة لك.",
  fi_hint: "الملاحظات اللي مسؤول النظام عيّنها لك. ابدأ الإصلاح، واكتب تعليق لو محتاج، ولما تخلّص اكتب عملت إيه. الإغلاق النهائي عند مسؤول النظام.",
  fi_comment: "إضافة تعليق", fi_commentText: "التعليق", fi_waitClose: "اتحلت — مستنية مسؤول النظام يقفلها",
  fi_notReady: "الشاشة دي محتاجة تحديث قاعدة البيانات رقم 39. بلّغ مسؤول النظام.",
  fi_doneAt: "اتعمل بدون إنترنت", fi_sentAt: "اتبعت",
};
export const enFire: Record<keyof typeof arFire, string> = {
  fi_myIssues: "My issues", fi_title: "Fire issues assigned to you", fi_none: "No fire issues are assigned to you.",
  fi_hint: "Issues the admin assigned to you. Start the repair, add a comment if needed, and write what you did when you finish. The admin closes the issue.",
  fi_comment: "Add a comment", fi_commentText: "Comment", fi_waitClose: "Resolved — waiting for the admin to close it",
  fi_notReady: "This screen needs database update 39. Tell the admin.",
  fi_doneAt: "Done offline", fi_sentAt: "Sent",
};

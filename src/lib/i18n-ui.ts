/* Texts of the shared app shell (account menu, bottom bar, row action menus). Merged into the main dictionaries in i18n.tsx. */
export const arUi = {
  ui_account: "الحساب والإعدادات", ui_darkMode: "الوضع الليلي", ui_lightMode: "الوضع النهاري", ui_version: "الإصدار",
  ui_moreActions: "إجراءات أكتر", ui_menu: "القائمة", ui_close: "إغلاق",
  ui_fireIssues: "الحريق", ui_home: "الرئيسية", ui_due: "المستحق", ui_perf: "الأداء",
};
export const enUi: Record<keyof typeof arUi, string> = {
  ui_account: "Account & settings", ui_darkMode: "Dark mode", ui_lightMode: "Light mode", ui_version: "Version",
  ui_moreActions: "More actions", ui_menu: "Menu", ui_close: "Close",
  ui_fireIssues: "Fire", ui_home: "Home", ui_due: "Due", ui_perf: "Performance",
};

/* Texts for the features added after the pilot (fire-alarm auto status, weekly period,
   refrigeration / AC maintenance). Merged into the main dictionaries in i18n.tsx. */
export const arExtra = {
  // fire alarm
  alOverallAuto: "الحالة العامة للنظام (بتتحسب تلقائي)", alOverallAutoHint: "لو كل البنود سليمة = يعمل بشكل طبيعي. لو بند واحد فيه عطل = يوجد عطل.",
  itemComment: "تعليق على العطل", itemCommentReq: "اكتب تعليق للبند ده لأنه فيه عطل.",
  // week
  // roles
  role_admin: "مدير النظام", role_technician: "فني سلامة من الحريق", role_branch_manager: "مدير فرع", role_refrigeration_tech: "فني تبريد", role_ac_tech: "فني تكييف",
  branch: "الفرع", branchHint: "مدير الفرع بيبلّغ عن أعطال معدات الفرع ده بس.", branchRequired: "اختار الفرع لمدير الفرع.",
  // equipment registry
  maintEquipment: "معدات التبريد والتكييف", fridgeEquipment: "معدات التبريد", acEquipment: "التكييفات", zoneTechs: "فنيين المناطق",
  t_RE: "تلاجة تبريد", t_FR: "تلاجة تجميد", t_WC: "غرفة تبريد", t_WF: "غرفة تجميد", t_FRESH: "غرفة فريش", t_AC: "تكييف",
  chooseBranch: "اختار الفرع", regHint: "دوس على الرقم عشان تسجّله للفرع. الرقم المسجّل لونه غامق — دوس عليه للتفاصيل. أقصى رقم 15 لكل نوع.",
  addAc: "إضافة تكييف", registered: "مسجّل", notRegistered: "مش مسجّل", unitsCount: "عدد المعدات", moveToBranch: "نقل لفرع تاني",
  assetHistoryKept: "تاريخ المعدة بيفضل محفوظ لو اتنقلت أو اتوقفت. المعدة اللي ليها تاريخ مينفعش تتمسح — اوقفها بدل كده.",
  refrigerationTechs: "فنيين التبريد", acTechs: "فنيين التكييف", maxTwo: "أقصى عدد فنيين اتنين في الزون.", addTech: "إضافة فني", removeTech: "إزالة",
  noTechs: "مفيش فني متعيّن", assignedZones: "المناطق المتعيّنة لك", noAssignment: "لسه مفيش منطقة متعيّنة لك. كلّم مدير النظام.", noBranch: "حسابك مش مربوط بفرع. كلّم مدير النظام.",
  myBranch: "فرعي", myZone: "منطقتي", equipmentOf: "معدات", noEquipment: "مفيش معدات مسجّلة للفرع ده لسه.",
  weekRange: "الأسبوع", weekFrom: "من السبت", weekTo: "للجمعة",
};
export const enExtra: typeof arExtra = {
  alOverallAuto: "Overall system status (calculated)", alOverallAutoHint: "All items healthy = working normally. Any faulty item = fault exists.",
  itemComment: "Fault comment", itemCommentReq: "Write a comment for this item because it has a fault.",
  role_admin: "Administrator", role_technician: "Fire safety technician", role_branch_manager: "Branch manager", role_refrigeration_tech: "Refrigeration technician", role_ac_tech: "AC technician",
  branch: "Branch", branchHint: "A branch manager reports faults for this branch only.", branchRequired: "Choose the branch for a branch manager.",
  maintEquipment: "Refrigeration & AC equipment", fridgeEquipment: "Refrigeration", acEquipment: "Air conditioners", zoneTechs: "Zone technicians",
  t_RE: "Refrigerator", t_FR: "Freezer", t_WC: "Walk-in chiller", t_WF: "Walk-in freezer", t_FRESH: "Fresh room", t_AC: "Air conditioner",
  chooseBranch: "Choose a branch", regHint: "Tap a number to register it for the branch. Registered numbers are dark — tap for details. Max number 15 per type.",
  addAc: "Add AC", registered: "Registered", notRegistered: "Not registered", unitsCount: "Units", moveToBranch: "Move to another branch",
  assetHistoryKept: "The unit's history stays when it is moved or switched off. A unit with history cannot be deleted — switch it off instead.",
  refrigerationTechs: "Refrigeration technicians", acTechs: "AC technicians", maxTwo: "At most two technicians per zone.", addTech: "Add technician", removeTech: "Remove",
  noTechs: "No technician assigned", assignedZones: "Your zones", noAssignment: "No zone is assigned to you yet. Contact the administrator.", noBranch: "Your account is not linked to a branch. Contact the administrator.",
  myBranch: "My branch", myZone: "My zone", equipmentOf: "Equipment of", noEquipment: "No equipment registered for this branch yet.",
  weekRange: "Week", weekFrom: "Sat", weekTo: "Fri",
};

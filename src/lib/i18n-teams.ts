/* Texts of the teams screen (migration 35). Merged into the main dictionaries in i18n.tsx. */
export const arTeams = {
  tm_teams: "الفرق", tm_team: "الفريق", tm_allTeams: "كل الفرق", tm_anyTeam: "أي فريق", tm_scopeHint: "الأعطال المتعيّنة لأعضاء الفريق بس (في قسم الفريق). الفريق نفسه مبيديش صلاحية.",
  tm_hint: "الفريق = موظفين في قسم واحد. العضوية مش صلاحية: الدور اللي نطاقه «فريق» بيشوف أعطال أعضاء الفريق بس. أي تغيير محتاج سبب وبيتسجّل، واللي يخرج بيفضل في التاريخ.",
  tm_leadsSetting: "قادة الفرق يقدروا يضيفوا ويشيلوا أعضاء فرقهم", tm_leadsHint: "مقفول افتراضيًا. لو اتفتح: القائد يدير أعضاء فريقه العاديين بس، ومن مناطقه بس — ميقدرش يعيّن قائد، ولا يضيف نفسه، ولا يغيّر أدوار أو صلاحيات.",
  tm_reason: "سبب التغيير", tm_reasonHint: "مطلوب لأي تغيير في الفرق (بيتسجّل في السجل)", tm_name: "اسم الفريق", tm_create: "فريق جديد", tm_none: "مفيش فرق ظاهرة لك.",
  tm_noMembers: "مفيش أعضاء", tm_lead: "قائد", tm_member: "عضو", tm_add: "إضافة عضو", tm_remove: "إخراج", tm_history: "اللي خرجوا", tm_activate: "تفعيل", tm_deactivate: "إيقاف",
  tm_nobody: "مفيش حد تقدر تضيفه دلوقتي: لازم الموظف يكون شغّال ومناطقه كلها ضمن مناطقك.",
};
export const enTeams: Record<keyof typeof arTeams, string> = {
  tm_teams: "Teams", tm_team: "Team", tm_allTeams: "All teams", tm_anyTeam: "Any team", tm_scopeHint: "Only faults assigned to the team's members (in the team's department). A team gives no permission by itself.",
  tm_hint: "A team = people of one department. Membership is not a permission: a role scoped to a team sees only that team's members' faults. Every change needs a reason and is kept; people who leave stay in the history.",
  tm_leadsSetting: "Team leads can add and remove members of their team", tm_leadsHint: "Off by default. When on: a lead manages plain members of their own team, from their own zones only — never names leads, never adds themselves, never changes roles or permissions.",
  tm_reason: "Reason for the change", tm_reasonHint: "Required for any team change (kept in the log)", tm_name: "Team name", tm_create: "New team", tm_none: "No teams visible to you.",
  tm_noMembers: "No members", tm_lead: "Lead", tm_member: "Member", tm_add: "Add member", tm_remove: "Remove", tm_history: "Past members", tm_activate: "Activate", tm_deactivate: "Switch off",
  tm_nobody: "Nobody you can add right now: the person must be active and all their zones must be within yours.",
};

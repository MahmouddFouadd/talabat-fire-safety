/* Texts the database writes in Arabic (notifications, fire issues made by an inspection, notes in a fault's history) shown in
   English when the app is in English. Only the fixed words are translated: names, codes, numbers and what people typed stay as
   they are, and a text this file does not know is shown unchanged. The words come from the database functions. */
import type { Lang } from "./i18n";

const VALUE: Record<string, string> = {
  "سليم": "good", "تالف": "damaged", "مفقود": "missing", "متصلب / عالق": "stiff / stuck", "مكسور / متشقق": "broken / cracked", "منخفضة": "low", "معطلة": "failed",
  "تالفة / متسخة": "damaged / dirty", "تعمل": "working", "خلل": "faulty", "يعمل": "working", "يوجد عطل": "has a fault", "لا تعمل": "not working",
  "تم التجربة": "tested", "لم يتم التجربة": "not tested",
};
const PART: Record<string, string> = {
  "الخرطوم": "Hose", "الصمام": "Valve", "الزجاج": "Glass", "البطارية": "Battery", "الكواشف": "Detectors", "الإنذار الصوتي": "Sounder", "التشغيل": "Pump", "التجربة": "Test",
  "MCP": "MCP",
};

/** The description of a fire issue: "1 تالفة · من إجمالي 5 · what the technician typed" */
export function issueText(text: string, lang: Lang): string {
  if (lang === "ar" || !text) return text;
  const again = /^لسه موجودة في الفحص (\S+): (.*)$/s.exec(text);   // the same defect in a later inspection
  if (again) return `Still there in inspection ${again[1]}: ${issueText(again[2], lang)}`;
  return text.split(" · ").map((s) => {
    let m;
    if ((m = /^(\d+) تالفة$/.exec(s))) return `${m[1]} damaged`;
    if ((m = /^(\d+) مفقودة$/.exec(s))) return `${m[1]} missing`;
    if ((m = /^من إجمالي (\d+)$/.exec(s))) return `of ${m[1]} in total`;
    if ((m = /^سليمة تماماً (\d+) من (\d+)$/.exec(s))) return `${m[1]} of ${m[2]} fully good`;
    if (s === "يوجد مشكلة") return "There is a problem";
    // "part: value (remark)" — the value is always one of the known words
    if ((m = /^([^:]+): (.+?)( \(.*\))?$/s.exec(s)) && PART[m[1]] && VALUE[m[2]]) return `${PART[m[1]]}: ${VALUE[m[2]]}${m[3] ?? ""}`;
    return s;
  }).join(" · ");
}

const ASSIGN = "تعيين: ", UNASSIGN = "إلغاء التعيين";
/** "تعيين: <name>" from an assignment event, without the prefix and without the typed note */
export const assigneeOf = (note: string | null | undefined) => (note?.startsWith(ASSIGN) ? note.slice(ASSIGN.length).split(" — ")[0] : note?.split(" — ")[0]) || null;
/** The note of one event in a fault's history, or its description */
export function eventNote(note: string, lang: Lang): string {
  if (lang === "ar") return note;
  const audit = /^من الفحص (AU-[\w-]+): /.exec(note);   // a fault reported from an audit
  if (audit) return `From audit ${audit[1]}: ${note.slice(audit[0].length)}`;
  if (note.startsWith(ASSIGN)) return `Assigned to: ${note.slice(ASSIGN.length)}`;
  if (note === UNASSIGN || note.startsWith(`${UNASSIGN} — `)) return `Assignment removed${note.slice(UNASSIGN.length)}`;
  return note === "اعتماد الإغلاق" ? "Closing approved" : note;
}

const TITLE: [RegExp, (m: RegExpExecArray, name: (ar: string) => string) => string][] = [
  [/^عطل جديد — (.*)$/s, (m) => `New fault — ${m[1]}`],
  [/^عطل (.+?) جديد — (.*)$/s, (m, n) => `New fault (${n(m[1])}) — ${m[2]}`],
  [/^عطل (.+?) من فحص — (.*)$/s, (m, n) => `Fault from an audit (${n(m[1])}) — ${m[2]}`],
  [/^عطل متعيّن لك — (.*)$/s, (m) => `Fault assigned to you — ${m[1]}`],
  [/^العطل اتشال من عندك — (.*)$/s, (m) => `Fault taken from you — ${m[1]}`],
  [/^تحديث عطل (.*)$/s, (m) => `Fault update: ${m[1]}`],
  [/^طلب إغلاق عطل — (.*)$/s, (m) => `Request to close a fault — ${m[1]}`],
  [/^اتعتمد إغلاق العطل — (.*)$/s, (m) => `Fault closing approved — ${m[1]}`],
  [/^طلب الإغلاق اترجّع — (.*)$/s, (m) => `Closing request returned — ${m[1]}`],
  [/^فحص محتاج مراجعة — (.*)$/s, (m) => `Audit waiting for review — ${m[1]}`],
  [/^تم اعتماد الفحص — (.*)$/s, (m) => `Audit approved — ${m[1]}`],
  [/^الفحص راجع لك للتعديل — (.*)$/s, (m) => `Audit returned to you — ${m[1]}`],
  [/^تحديث ملاحظة (.*)$/s, (m) => `Fire issue update: ${m[1]}`],
  // "branch · equipment · priority"
  [/^ملاحظة حريق جديدة — (.*) · (.*) · (حرجة|عالية|متوسطة|منخفضة)$/s,
    (m, n) => `New fire issue — ${m[1]} · ${n(m[2])} · ${{ "حرجة": "Critical", "عالية": "High", "متوسطة": "Medium", "منخفضة": "Low" }[m[3]]}`],
];
/** `names`: Arabic → English for equipment and department names inside a title */
export function noteTitle(title: string, lang: Lang, names: Record<string, string> = {}): string {
  if (lang === "ar") return title;
  for (const [re, f] of TITLE) { const m = re.exec(title); if (m) return f(m, (ar) => names[ar] ?? ar); }
  return title;
}

const LINE: Record<string, string> = {
  "الكود": "Code", "الفرع": "Branch", "الزون": "Zone", "المعدة": "Unit", "المشكلة": "Problem", "المُبلّغ": "Reported by", "الوقت": "Time", "من": "From", "الفني": "Technician",
  "الفحص": "Audit", "النتيجة": "Result", "المراجع": "Reviewer", "الملاحظة": "Note", "الحالة": "Status", "بواسطة": "By", "المسؤول": "Assigned to", "اللي اتعمل": "Work done",
};
const STATUS: Record<string, string> = {
  "مفتوح": "Open", "جاري الإصلاح": "In progress", "اتحل": "Resolved", "مفتوحة": "Open", "متعيّنة": "Assigned", "جاري التنفيذ": "In progress", "اتحلت": "Resolved", "اتقفلت": "Closed",
  "سليم": "OK", "بها ملاحظات": "Has remarks", "بها عطل": "Has a fault",
};
const SENTENCE: Record<string, string> = { "مش متعيّن لحد دلوقتي.": "Not assigned to anyone yet.", "بقى متعيّن لحد تاني.": "Now assigned to someone else." };
export function noteBody(body: string, lang: Lang): string {
  if (lang === "ar") return body;
  return body.split("\n").map((line) => {
    const i = line.indexOf(": "); const k = i > 0 ? LINE[line.slice(0, i)] : undefined;
    if (!k) return SENTENCE[line] ?? line;
    const v = line.slice(i + 2);
    return `${k}: ${k === "Status" || k === "Result" ? STATUS[v] ?? v : k === "Note" ? issueText(v, lang) : k === "Problem" ? eventNote(v, lang) : v}`;
  }).join("\n");
}

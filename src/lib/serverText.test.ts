import { describe, expect, it } from "vitest";
import { assigneeOf, eventNote, issueText, noteBody, noteTitle } from "./serverText";

const AR = /[\u0600-\u06FF]/;

describe("fire issue descriptions", () => {
  it("translates what an inspection writes and keeps what the technician typed", () => {
    expect(issueText("1 تالفة · 2 مفقودة · من إجمالي 5 · محتاجة شحن", "en")).toBe("1 damaged · 2 missing · of 5 in total · محتاجة شحن");
    expect(issueText("سليمة تماماً 1 من 2 · الخرطوم: تالف · الصمام: متصلب / عالق · الزجاج: مكسور / متشقق", "en"))
      .toBe("1 of 2 fully good · Hose: damaged · Valve: stiff / stuck · Glass: broken / cracked");
    expect(issueText("البطارية: معطلة (swollen: change it) · MCP: مفقود · الإنذار الصوتي: خلل", "en")).toBe("Battery: failed (swollen: change it) · MCP: missing · Sounder: faulty");
    expect(issueText("التشغيل: لا تعمل · التجربة: لم يتم التجربة", "en")).toBe("Pump: not working · Test: not tested");
    expect(issueText("يوجد مشكلة · leak", "en")).toBe("There is a problem · leak");
  });
  it("leaves unknown text, and everything in Arabic, unchanged", () => {
    for (const s of ["", "siren silent", "الباب مكسور", "ملحوظة: سليم", "البطارية: شكلها غريب"]) expect(issueText(s, "en")).toBe(s);
    expect(issueText("1 تالفة · من إجمالي 5", "ar")).toBe("1 تالفة · من إجمالي 5");
  });
});

describe("notifications", () => {
  const names = { "تبريد": "Refrigeration", "نظام إنذار الحريق": "Fire alarm system" };
  it("every title the database writes", () => {
    for (const [ar, en] of [
      ["عطل جديد — Maadi · RE-1", "New fault — Maadi · RE-1"], ["عطل تبريد جديد — Maadi · RE-1", "New fault (Refrigeration) — Maadi · RE-1"],
      ["عطل تبريد من فحص — Maadi · RE-1", "Fault from an audit (Refrigeration) — Maadi · RE-1"], ["عطل متعيّن لك — Maadi · RE-1", "Fault assigned to you — Maadi · RE-1"],
      ["تحديث عطل RE-1 — Maadi", "Fault update: RE-1 — Maadi"], ["طلب إغلاق عطل — RE-1 · Maadi", "Request to close a fault — RE-1 · Maadi"],
      ["اتعتمد إغلاق العطل — RE-1 · Maadi", "Fault closing approved — RE-1 · Maadi"], ["طلب الإغلاق اترجّع — RE-1 · Maadi", "Closing request returned — RE-1 · Maadi"],
      ["فحص محتاج مراجعة — Maadi · RE-2", "Audit waiting for review — Maadi · RE-2"], ["تم اعتماد الفحص — RE-2 · RA1", "Audit approved — RE-2 · RA1"],
      ["الفحص راجع لك للتعديل — RE-2 · RA1", "Audit returned to you — RE-2 · RA1"], ["تحديث ملاحظة INS-1 — Maadi", "Fire issue update: INS-1 — Maadi"],
      ["ملاحظة حريق جديدة — Maadi · نظام إنذار الحريق · حرجة", "New fire issue — Maadi · Fire alarm system · Critical"],
    ]) { expect(noteTitle(ar, "en", names)).toBe(en); expect(noteTitle(ar, "ar", names)).toBe(ar); }
    expect(noteTitle("رسالة تانية", "en")).toBe("رسالة تانية");
  });
  it("body lines: labels and states, not the typed text", () => {
    expect(noteBody("الحالة: جاري الإصلاح\nبواسطة: Ali\nجاري الكشف", "en")).toBe("Status: In progress\nBy: Ali\nجاري الكشف");
    expect(noteBody("الكود: X\nالفرع: Maadi (DS1)\nالملاحظة: 1 تالفة · من إجمالي 5\nمن: Ayman\nالوقت: 2026-12-24 11:48", "en"))
      .toBe("Code: X\nBranch: Maadi (DS1)\nNote: 1 damaged · of 5 in total\nFrom: Ayman\nTime: 2026-12-24 11:48");
    expect(noteBody("المعدة: RE-1\nالنتيجة: بها عطل\nالمراجع: M\nالمُبلّغ: B\nالمسؤول: A\nاللي اتعمل: ok\nالزون: Z\nالفني: T\nالفحص: AU-1\nالمشكلة: noise", "en")).not.toMatch(AR);
  });
});

describe("fault history", () => {
  it("assignment notes", () => {
    expect(eventNote("تعيين: Ali — بسرعة", "en")).toBe("Assigned to: Ali — بسرعة");
    expect(eventNote("إلغاء التعيين — sick", "en")).toBe("Assignment removed — sick");
    expect(eventNote("إلغاء التعيين", "en")).toBe("Assignment removed");
    expect(eventNote("اعتماد الإغلاق", "en")).toBe("Closing approved");
    expect(eventNote("من الفحص AU-261224-8F921: الباب", "en")).toBe("From audit AU-261224-8F921: الباب");
    expect(eventNote("غيرت المروحة", "en")).toBe("غيرت المروحة");
    expect(eventNote("تعيين: Ali", "ar")).toBe("تعيين: Ali");
  });
  it("the assignee's name", () => {
    expect(assigneeOf("تعيين: Ali — بسرعة")).toBe("Ali");
    expect(assigneeOf(null)).toBeNull();
  });
});

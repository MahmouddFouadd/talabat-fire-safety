import { describe, expect, it } from "vitest";
import { auditSearch, isFail, photoRuleFor, readingText, templateFits, validateAnswers, type AuditTemplate, type SnapItem } from "./auditRules";

const item = (p: Partial<SnapItem>): SnapItem => ({ id: "i1", label_ar: "x", label_en: "x", answer: "pass_fail", choices: null, unit: null, min: null, max: null,
  required: true, photo: "optional", note_on_fail: true, ...p });
const tpl = (p: Partial<AuditTemplate>): AuditTemplate => ({ id: "t", code: null, name_ar: "x", name_en: "x", description: null, kind: "checklist", discipline: null,
  type_codes: null, requires_review: true, active: true, sort: 0, updated_at: "", ...p });

describe("audit rules (mirror save_checklist_audit)", () => {
  it("a failed pass/fail item and a reading outside the limits are problems", () => {
    expect(isFail(item({}), "fail")).toBe(true);
    expect(isFail(item({}), "pass")).toBe(false);
    expect(isFail(item({}), "na")).toBe(false);
    expect(isFail(item({ answer: "number", min: -2, max: 8 }), "12")).toBe(true);
    expect(isFail(item({ answer: "number", min: -2, max: 8 }), "-3")).toBe(true);
    expect(isFail(item({ answer: "number", min: -2, max: 8 }), "4")).toBe(false);
    expect(isFail(item({ answer: "number" }), "40")).toBe(false);   // no limits = never a problem by itself
  });
  it("submission checks: required, note on a problem, photo rules", () => {
    const one = (it: SnapItem, value: string, note = "", photoCount = 0) => validateAnswers([it], { i1: { value, note, photoCount } }).i1;
    expect(one(item({}), "")).toBe("answerReq");
    expect(one(item({ required: false }), "")).toBeUndefined();
    expect(one(item({}), "fail")).toBe("itemNoteReq");
    expect(one(item({ note_on_fail: false, photo: "on_fail" }), "fail")).toBe("photoNeeded");
    expect(one(item({ photo: "on_fail" }), "fail", "cut seal", 1)).toBeUndefined();
    expect(one(item({ photo: "required" }), "pass")).toBe("photoNeeded");
    expect(one(item({ answer: "number" }), "abc")).toBe("INVALID_NUMBER");
  });
  it("a template fits a unit by section and type", () => {
    expect(templateFits(tpl({ discipline: "refrigeration" }), "refrigeration", "RE")).toBe(true);
    expect(templateFits(tpl({ discipline: "ac" }), "refrigeration", "RE")).toBe(false);
    expect(templateFits(tpl({ type_codes: ["WC", "WF"] }), "refrigeration", "RE")).toBe(false);
    expect(templateFits(tpl({ type_codes: [] }), "ac", "AC")).toBe(true);
    expect(templateFits(tpl({ active: false }), "ac", "AC")).toBe(false);
  });
  it("a reading typed with Arabic digits is the same number", () => {
    expect(["٢٥", "۲۵", "٢٥٫٥", "-٣,٥", "6.5", "١٬٠٠٠"].map(readingText)).toEqual(["25", "25", "25.5", "-3.5", "6.5", "1000"]);
    expect(readingText("abc")).toBe("abc");   // still refused by validateAnswers
  });
  it("a photo 'on a problem' is optional where an answer cannot be a problem", () => {
    expect([photoRuleFor("choice", "on_fail"), photoRuleFor("text", "on_fail"), photoRuleFor("number", "on_fail"), photoRuleFor("choice", "required")])
      .toEqual(["optional", "optional", "on_fail", "required"]);
  });
  it("the search text cannot break out of the filter", () => {
    expect(auditSearch("  ")).toBeNull();
    expect(auditSearch('RE-2,status.eq.draft")')).toContain('audit_code.ilike."*RE-2,status.eq.draft )*"');
  });
});

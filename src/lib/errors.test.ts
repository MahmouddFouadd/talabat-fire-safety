import { describe, expect, it } from "vitest";
import { errorText } from "./errors";

describe("errorText", () => {
  it("a record outside the user's scope is explained, not shown as a database message", () => {
    const e = { code: "PGRST116", message: "Cannot coerce the result to a single JSON object" };
    expect(errorText(e, "ar")).toBe("السجل ده مش موجود أو مش من صلاحياتك.");
    expect(errorText(e, "en")).not.toMatch(/JSON/);
  });
  it("a missing table does not name an outdated migration", () => {
    expect(errorText({ code: "PGRST205", message: "x" }, "en")).not.toMatch(/\d/);
  });
});

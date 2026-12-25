import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BACKUP_TABLES, NOT_IN_BACKUP } from "./backupTables";

const dir = "supabase/migrations";
const sql = readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => readFileSync(`${dir}/${f}`, "utf8")).join("\n");
const created = new Set([...sql.matchAll(/^create table (?:if not exists )?(?:public\.)?([a-z_]+)/gim)].map((m) => m[1]));

describe("the backup file from Settings", () => {
  it("has every table of the database, or the reason it is left out", () => {
    const listed = [...BACKUP_TABLES.map(([t]) => t), ...Object.keys(NOT_IN_BACKUP)];
    expect([...created].filter((t) => !listed.includes(t))).toEqual([]);
    expect(listed.filter((t) => !created.has(t))).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
  });
});

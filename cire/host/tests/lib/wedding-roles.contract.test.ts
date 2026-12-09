import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ASSIGNABLE_ROLES, ROLE_COPY, type WeddingRole } from "../../src/lib/wedding-roles";

describe("the role vocabulary matches wedding_hosts.role", () => {
  const schemaPath = fileURLToPath(new URL("../../../db/src/schema.ts", import.meta.url));
  const schema = readFileSync(schemaPath, "utf8");

  const stored = (): string[] => {
    const declaration = schema.match(/role: text\("role", \{ enum: \[([^\]]+)\] \}\)/)?.[1];
    expect(declaration, "could not read the role enum from cire/db/src/schema.ts").toBeTruthy();
    return [...(declaration ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
  };

  const NOT_SENT_TO_THE_PORTAL = new Set(["host"]);

  it("offers every role a seat can be given, owner included", () => {
    const expected = stored()
      .filter((role) => !NOT_SENT_TO_THE_PORTAL.has(role))
      .toSorted();
    expect(ASSIGNABLE_ROLES.toSorted()).toEqual(expected);
  });

  it("knows every role the API can put on a wedding — the seat roles, and nothing more", () => {
    const expected = stored()
      .filter((role) => !NOT_SENT_TO_THE_PORTAL.has(role))
      .toSorted();
    expect((Object.keys(ROLE_COPY) as WeddingRole[]).toSorted()).toEqual(expected);
  });

  it("finds the owner among the column's values", () => {
    expect(stored()).toContain("owner");
  });
});

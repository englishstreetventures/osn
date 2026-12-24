import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

const SOURCE = "../../../api/src/";
const api = (path: string) =>
  readFileSync(fileURLToPath(new URL(SOURCE + path, import.meta.url)), "utf8");

it("the code a household row carries and the one a reply carries are the same column", () => {
  const claim = api("services/claim.ts");
  const start = claim.indexOf("  getAllHouseholds(");
  const householdRows = claim.slice(start, claim.indexOf('"cire.claim.getAllHouseholds"', start));
  expect(householdRows).toMatch(/^ {12}publicId: families\.publicId,$/m);
  expect(householdRows).toMatch(/^ {8}publicId: row\.publicId,$/m);

  const replies = api("services/rsvp-export.ts");
  const view = replies.slice(replies.indexOf("  buildView("), replies.indexOf("  build("));
  const codes = [...view.matchAll(/familyCode: ([^,\n]+),/g)].map((code) => code[1]);
  expect(codes.length).toBeGreaterThan(3);
  expect(new Set(codes)).toEqual(new Set(["families.publicId", "row.familyCode"]));
});

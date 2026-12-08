import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { DEFAULTS, FAQ_CAPS } from "../../../src/components/invite/model";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

function numberIn(source: string, key: string, file: string): number {
  const value = source.match(new RegExp(`\\b${key}: (\\d+)`))?.[1];
  expect(value, `could not read ${key} from ${file}`).toBeTruthy();
  return Number(value);
}

function stringIn(source: string, name: string, file: string): string {
  const value = source.match(new RegExp(`export const ${name} = "([^"]*)"`))?.[1];
  expect(value, `could not read ${name} from ${file}`).toBeTruthy();
  return value ?? "";
}

describe("the FAQ bounds match the API's FAQ_LIMITS", () => {
  const file = "cire/api/src/schemas/invite-faq.ts";
  const api = read("../../../../api/src/schemas/invite-faq.ts");

  it("caps entries, questions and answers at the API's numbers", () => {
    expect(FAQ_CAPS.maxEntries).toBe(numberIn(api, "maxEntries", file));
    expect(FAQ_CAPS.question).toBe(numberIn(api, "questionMax", file));
    expect(FAQ_CAPS.answer).toBe(numberIn(api, "answerMax", file));
  });
});

describe("the preview's FAQ header matches the guest page's", () => {
  const file = "cire/invites/src/components/InviteFaq.tsx";
  const guest = read("../../../../invites/src/components/InviteFaq.tsx");

  it("uses the same eyebrow and heading", () => {
    expect(DEFAULTS.faqEyebrow).toBe(stringIn(guest, "FAQ_EYEBROW", file));
    expect(DEFAULTS.faqHeading).toBe(stringIn(guest, "FAQ_HEADING", file));
  });
});

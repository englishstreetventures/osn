import { readFileSync } from "node:fs";
import { join } from "node:path";

import guestNotice from "@cire/ui/guest-privacy-notice.astro?raw";
import { IDENTITY_FIELD_NAMES, LEGAL_ENTITY } from "@shared/legal";
import { describe, expect, it } from "vitest";

const pages = {
  "privacy.astro": `${readPage("privacy.astro")}\n${guestNotice}`,
  "terms.astro": readPage("terms.astro"),
} as const;

const MAILBOX = {
  "privacy.astro": { names: "privacyEmail", not: "supportEmail" },
  "terms.astro": { names: "supportEmail", not: "privacyEmail" },
} as const;

function readPage(page: string): string {
  return readFileSync(join(import.meta.dirname, "../../src/pages", page), "utf8");
}

const LITERAL_EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;

function template(source: string): string {
  const end = source.indexOf("---", 3);
  return end === -1 ? source : source.slice(end + 3);
}

const IDENTITY = IDENTITY_FIELD_NAMES;

function gateFields(source: string): string[] {
  const call = source.match(/draftPending\(([\s\S]*?)\)/);
  return call ? [...call[1]!.matchAll(/LEGAL_ENTITY\.(\w+)/g)].map((m) => m[1]!) : [];
}

function renderedFields(source: string): string[] {
  const body = source.replace(/draftPending\(([\s\S]*?)\)/, "");
  return [...new Set([...body.matchAll(/LEGAL_ENTITY\.(\w+)/g)].map((m) => m[1]!))];
}

describe.each(Object.entries(pages))("%s", (page, served) => {
  const source = readPage(page);

  it("hardcodes no email address", () => {
    expect(template(source)).not.toMatch(LITERAL_EMAIL);
  });

  it("takes the operator's identity from the shared legal module", () => {
    expect(served).toContain("@shared/legal");
    expect(served).toContain(`LEGAL_ENTITY.${MAILBOX[page as keyof typeof MAILBOX].names}`);
    expect(served).not.toContain(`LEGAL_ENTITY.${MAILBOX[page as keyof typeof MAILBOX].not}`);
  });

  it("is prerendered, so it stays indexable", () => {
    expect(source).toMatch(/^export const prerender = true$/m);
  });

  it("shows its draft banner only while the operator's details are unfilled", () => {
    expect(source).toContain("draftPending(");
    expect(source).toContain("{draft && (");
  });

  it("gates its banner on every field it publishes", () => {
    const covered = new Set<string>([...IDENTITY, ...gateFields(source)]);
    expect(renderedFields(served).filter((field) => !covered.has(field))).toEqual([]);
    for (const field of renderedFields(served)) {
      expect(LEGAL_ENTITY).toHaveProperty(field);
    }
  });
});

describe("terms.astro", () => {
  it("names the courts of the governing state", () => {
    expect(readPage("terms.astro").replace(/\s+/g, " ")).toMatch(
      /the courts of that state have non-exclusive jurisdiction/,
    );
  });
});

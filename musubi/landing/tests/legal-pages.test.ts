import { readFileSync } from "node:fs";
import { join } from "node:path";

import { LEGAL_ENTITY } from "@shared/legal";
import { describe, expect, it } from "vitest";

const dir = join(import.meta.dirname, "..", "src", "pages");
const read = (page: string) => readFileSync(join(dir, page), "utf8").replace(/\s+/g, " ");
const privacy = read("privacy.astro");
const terms = read("terms.astro");

describe("Musubi site legal pages", () => {
  it("send privacy requests and terms questions to their own mailboxes", () => {
    expect(privacy).toContain("LEGAL_ENTITY.privacyEmail");
    expect(privacy).not.toContain("LEGAL_ENTITY.supportEmail");
    expect(terms).toContain("LEGAL_ENTITY.supportEmail");
    expect(terms).not.toContain("LEGAL_ENTITY.privacyEmail");
  });

  it("name each mailbox as a link", () => {
    for (const page of [privacy, terms]) {
      expect(page).not.toMatch(
        /(?<!mailto:\$\{LEGAL_ENTITY\.\w+\}`\}>)<span class=\{ph\(LEGAL_ENTITY\.(privacy|support)Email\)\}>/,
      );
    }
  });

  it("name only the operator details the shared record holds", () => {
    for (const page of [privacy, terms]) {
      const fields = [...page.matchAll(/LEGAL_ENTITY\.(\w+)/g)].map((m) => m[1]!);
      expect(fields).toContain("name");
      for (const field of fields) expect(LEGAL_ENTITY).toHaveProperty(field);
    }
  });

  it("does not say the site loads fonts from Google", () => {
    expect(privacy).not.toMatch(/Google Fonts|from Google/i);
  });

  it("names the courts of the governing state", () => {
    expect(terms).toMatch(/the courts of that state have non-exclusive jurisdiction/);
  });

  it("points at the account terms without claiming when they were accepted", () => {
    expect(terms).not.toMatch(/entered into when you sign up/);
    expect(terms).toContain("${APP_URL}/terms");
  });
});

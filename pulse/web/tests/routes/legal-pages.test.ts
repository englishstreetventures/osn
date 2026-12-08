import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const routes = {
  "privacy.tsx": { names: "privacyEmail", not: "supportEmail" },
  "terms.tsx": { names: "supportEmail", not: "privacyEmail" },
} as const;
const dir = join(import.meta.dirname, "..", "..", "src", "routes");

const LITERAL_EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;

function body(source: string): string {
  return source.slice(source.indexOf("export default")).replace(/\s+/g, " ");
}

describe.each(Object.entries(routes))("%s", (route, mailbox) => {
  const source = readFileSync(join(dir, route), "utf8");

  it("takes the operator's identity from the shared legal module", () => {
    expect(source).toContain("@shared/legal");
    expect(source).toContain(`LEGAL_ENTITY.${mailbox.names}`);
    expect(source).not.toContain(`LEGAL_ENTITY.${mailbox.not}`);
  });

  it("hardcodes no email address", () => {
    expect(source.replaceAll(`\${LEGAL_ENTITY.${mailbox.names}}`, "")).not.toMatch(LITERAL_EMAIL);
  });

  it("publishes no repo path to the reader", () => {
    expect(source).not.toContain("shared/legal/src/index.ts");
  });

  it("does not call the reader's account an OSN account", () => {
    expect(body(source)).not.toMatch(/\bOSN\b/);
  });

  it("states the minimum age", () => {
    expect(body(source)).toMatch(/13 or older/);
  });
});

describe("terms.tsx", () => {
  const text = body(readFileSync(join(dir, "terms.tsx"), "utf8"));

  it("states the cap and the courts, and claims no acceptance at sign-up", () => {
    expect(text).toMatch(/limited to AUD 100/);
    expect(text).toMatch(/the courts of that state have non-exclusive jurisdiction/);
    expect(text).not.toMatch(/re-suppl/);
    expect(text).not.toMatch(/accepted when you created/);
  });

  it("says its date changes and a change that matters is emailed", () => {
    const changes = text.slice(
      text.indexOf("<h2>Changes</h2>"),
      text.indexOf("<h2>Governing law</h2>"),
    );
    expect(changes).toMatch(/The date at the top changes when we do/);
    expect(changes).toMatch(/If you use Pulse with a Musubi account/);
    expect(changes).toMatch(/a change matters/);
    expect(changes).toMatch(/email that account's address/);
    expect(changes).toMatch(/before it takes effect/);
  });
});

describe("privacy.tsx", () => {
  const source = readFileSync(join(dir, "privacy.tsx"), "utf8");

  it("names the third parties the browser contacts directly", () => {
    expect(source).toContain("OpenStreetMap");
    expect(source).toContain("Komoot");
  });

  it("does not claim a consent ask that pulse has not built", () => {
    expect(source).not.toMatch(/ask before recording it/i);
  });

  it("says what deleting the Musubi account does to Pulse data", () => {
    const text = source.replace(/\s+/g, " ");
    expect(text).toMatch(/If you delete your Musubi account/);
    expect(text).toMatch(/when the account goes, 7 days after you ask/);
    expect(text).toMatch(/your RSVPs, close friends, the messages you sent and your Pulse profile/);
    expect(text).toMatch(
      /cancelled and kept 14 days for its guests, or, if you chose that when you asked, deleted then/,
    );
  });
});

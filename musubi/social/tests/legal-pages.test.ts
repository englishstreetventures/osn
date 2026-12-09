import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const pages = {
  "PrivacyPage.tsx": { names: "privacyEmail", not: "supportEmail" },
  "TermsPage.tsx": { names: "supportEmail", not: "privacyEmail" },
} as const;
const dir = join(import.meta.dirname, "..", "src", "pages");

const LITERAL_EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;

function flat(source: string): string {
  return source.replace(/\s+/g, " ");
}

function section(source: string, heading: string, level: "h2" | "h3" = "h2"): string {
  const text = flat(source);
  const open = `<${level}>${heading}</${level}>`;
  const start = text.indexOf(open);
  expect(start).toBeGreaterThan(-1);
  const ends = [...new Set(["<h2>", `<${level}>`])]
    .map((tag) => text.indexOf(tag, start + open.length))
    .filter((at) => at !== -1);
  return text.slice(start, ends.length === 0 ? undefined : Math.min(...ends));
}

describe.each([
  ["PrivacyPage.tsx", "Changes", /If this changes, the date at the top changes with it\./],
  ["TermsPage.tsx", "Changes to these terms", /The date at the top changes when we do/],
] as const)("%s, on its own changes", (page, heading, date) => {
  const read = () => section(readFileSync(join(dir, page), "utf8"), heading);

  it("says the date at the top changes", () => {
    expect(read()).toMatch(date);
  });

  it("says a change that matters is emailed to the account's address before it takes effect", () => {
    const changes = read();
    expect(changes).toMatch(/a change matters/);
    expect(changes).toMatch(/email the address on your account/);
    expect(changes).toMatch(/before it takes effect/);
    expect(changes).toMatch(/what changes/);
  });

  it("promises no notice in the app", () => {
    expect(read()).not.toMatch(/flagged|in the app/i);
  });
});

describe.each(Object.entries(pages))("%s", (page, mailbox) => {
  const source = readFileSync(join(dir, page), "utf8");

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
});

describe("PrivacyPage.tsx", () => {
  const source = readFileSync(join(dir, "PrivacyPage.tsx"), "utf8");

  it("does not claim a withdrawn OIDC grant is deleted", () => {
    expect(source).not.toMatch(/deletes the grant/i);
  });

  it("says when a deleted account goes and what holds its handles", () => {
    const text = flat(source);
    expect(text).toMatch(/we keep it for 7 days in case you change your mind/);
    expect(text).toMatch(/usually within a day of the date we show you/);
    expect(text).toMatch(/no one can take your handles for 30 days/);
    expect(text).toMatch(/not the handle itself/);
    expect(text).toMatch(/erased once any payment or gift for it has settled/);
    expect(text).not.toMatch(/tombstone/i);
  });

  it("says how long deleted data stays in the restore copies", () => {
    expect(flat(source)).toMatch(
      /Deleted data can stay in our database provider&rsquo;s restore copies for up to 30 days\./,
    );
  });

  it("puts the IP hash on the security records, not the sessions", () => {
    expect(section(source, "Your sessions", "h3")).not.toMatch(/hash|IP address/i);
    const records = section(source, "Security records", "h3");
    expect(records).toMatch(/<em>hash<\/em> of the IP address/);
    expect(records).toMatch(/coarse label for the device/);
    expect(records).toMatch(/cannot be turned back into an address/);
    expect(section(source, "The legal bases")).toMatch(
      /The IP hash and device label on each security record/,
    );
  });

  it("rests nothing on a device list Settings does not show", () => {
    expect(source).not.toMatch(/device list/i);
  });

  it("states the minimum age and what the sign-up check does with a date of birth", () => {
    const text = flat(source);
    expect(text).toMatch(/13 or older/);
    expect(text).toMatch(/date of birth/);
    expect(text).toMatch(/do not store it/);
    expect(text).not.toMatch(/we (will )?delete (it|the account|their account)/i);
  });

  it("names the email-verification lookup and what it sends", () => {
    const text = flat(source);
    expect(text).toMatch(/Cloudflare&rsquo;s public DNS resolver|Cloudflare's public DNS resolver/);
    expect(text).toMatch(/the part after the @/);
  });

  it("says the browser, not Musubi, asks the email provider", () => {
    const text = flat(source);
    expect(text).toMatch(/your browser asks your email provider/);
    expect(text).toMatch(/We send neither/);
    expect(text).not.toMatch(/Neither the resolver nor the provider is sent/);
  });
});

describe("TermsPage.tsx", () => {
  const source = readFileSync(join(dir, "TermsPage.tsx"), "utf8");

  it("says a deletion waits 7 days and can be undone until then", () => {
    const text = flat(source);
    expect(text).toMatch(/We delete it once 7 days have passed/);
    expect(text).toMatch(/until then you can keep it: sign in and choose Keep my account/);
  });

  it("states the cap, the minimum age and the courts", () => {
    const text = flat(source);
    expect(text).toMatch(/limited to AUD 100/);
    expect(text).toMatch(/13 or older/);
    expect(text).toMatch(/the courts of that state have non-exclusive jurisdiction/);
    expect(text).not.toMatch(/re-suppl/);
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { CONSENT_VENDORS, vendorById } from "@cire/ui/consent-vendors";
import { describe, expect, it } from "vitest";

import { VISITS_OFF_MAX_AGE_SECONDS } from "../../../src/lib/consent/cookie";
import { API_ORIGIN, CSP_DIRECTIVES, CSP_REPORT_ENDPOINT } from "../../../src/lib/security-headers";

function gateVendorIds(): string[] {
  const srcDir = join(import.meta.dirname, "../../../src");
  const ids: string[] = [];
  for (const file of readdirSync(srcDir, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".tsx")) continue;
    const source = readFileSync(join(srcDir, file), "utf8");
    for (const tag of source.matchAll(/<ConsentGate\b[^>]*>/g)) {
      const id = /\bvendor="([^"]+)"/.exec(tag[0])?.[1];
      if (id) ids.push(id);
    }
  }
  return ids;
}

const originOf = (source: string) =>
  /^https?:\/\//.test(source) ? new URL(source).origin : source;

const cspOrigins = new Set<string>(Object.values(CSP_DIRECTIVES).flat().map(originOf));

it("tells guests how long the off marker lasts, as it is set", () => {
  const days = VISITS_OFF_MAX_AGE_SECONDS / 86_400;
  expect(vendorById("consent-record")!.purpose).toContain(`for up to ${days} days.`);
});

describe("vendor registry ↔ CSP consistency", () => {
  it.each(CONSENT_VENDORS.filter((vendor) => vendor.origins.length > 0))(
    "declares $name's origins in the CSP",
    (vendor) => {
      for (const origin of vendor.origins) {
        expect(cspOrigins.has(origin), `${vendor.name}: ${origin} missing from CSP`).toBe(true);
      }
    },
  );

  it("claims every third-party origin the CSP permits", () => {
    const FIRST_PARTY = new Set<string>([API_ORIGIN, originOf(CSP_REPORT_ENDPOINT)]);

    const declared = new Set(CONSENT_VENDORS.flatMap((vendor) => vendor.origins));
    const undeclared = [...cspOrigins]
      .filter((source) => /^https?:\/\//.test(source))
      .filter((origin) => !FIRST_PARTY.has(origin) && !declared.has(origin));

    expect(undeclared, `CSP permits origins no vendor claims: ${undeclared.join(", ")}`).toEqual(
      [],
    );
  });

  it("keeps the gated vendors' script/frame origins in the CSP too", () => {
    expect(CSP_DIRECTIVES["script-src"]).toContain("https://assets.pinterest.com");
    expect(CSP_DIRECTIVES["frame-src"]).toContain("https://www.google.com");
  });

  it("marks every gated vendor whose origin may run script in the page as runsInPage", () => {
    const scriptOrigins = new Set<string>(CSP_DIRECTIVES["script-src"].map(originOf));
    const loadsScript = CONSENT_VENDORS.filter(
      (vendor) =>
        vendor.enforcement === "gated" &&
        vendor.origins.some((origin) => scriptOrigins.has(origin)),
    );
    expect(loadsScript.map((vendor) => vendor.id)).toEqual([
      "pinterest",
      "cloudflare-web-analytics",
    ]);
    expect(
      loadsScript.filter((vendor) => vendor.enforcement === "gated" && !vendor.runsInPage),
    ).toEqual([]);
  });
});

describe("vendor ids in the source", () => {
  it("resolves every vendor id a `<ConsentGate>` in the source names to a gated vendor", () => {
    const ids = gateVendorIds();
    expect(ids).toEqual(
      expect.arrayContaining(["cloudflare-web-analytics", "google-maps", "pinterest"]),
    );
    expect(ids.filter((id) => vendorById(id)?.enforcement !== "gated")).toEqual([]);
    expect(vendorById("nope")).toBeUndefined();
  });
});

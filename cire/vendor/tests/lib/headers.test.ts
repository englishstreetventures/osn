// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { PRODUCTION_API_ORIGIN, retargetHeaders } from "@cire/build-tools/tier-headers";
import { describe, expect, it } from "vitest";

/** Every value of `name` set in `contents`, one per header line. */
function headerValues(contents: string, name: string): string[] {
  return [...contents.matchAll(new RegExp(`^\\s+${name}:\\s*(.+)$`, "gm"))].map((m) =>
    m[1]!.trim(),
  );
}

/** Each rule of a `_headers` file, in order: its path and its header lines, comments left out. */
function rules(contents: string): { path: string; lines: string[] }[] {
  const found: { path: string; lines: string[] }[] = [];
  for (const line of contents.split("\n")) {
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    if (/^\s/.test(line)) found.at(-1)?.lines.push(line.trim());
    else found.push({ path: line.trim(), lines: [] });
  }
  return found;
}

/** Each directive of `policy`, in order, as its name followed by its sources. */
function directives(policy: string): string[][] {
  return policy.split(";").map((part) => part.trim().split(/\s+/));
}

describe("_headers", () => {
  const path = fileURLToPath(new URL("../../public/_headers", import.meta.url));
  const contents = readFileSync(path, "utf8");
  // Split on rule blocks so we can test the wildcard rule independently.
  const wildcardBlock = contents.split(/\n\/claim\*/)[0]!;
  const enforced = headerValues(wildcardBlock, "Content-Security-Policy");
  const csp = enforced[0] ?? "";

  it("/* block sets the platform security baseline headers", () => {
    expect(wildcardBlock).toMatch(/Referrer-Policy:\s*strict-origin-when-cross-origin/);
    expect(wildcardBlock).toMatch(/X-Content-Type-Options:\s*nosniff/);
    expect(wildcardBlock).toMatch(/Permissions-Policy:\s*camera=\(\)/);
  });

  it("enforces exactly this policy on every path", () => {
    // Pinned whole: a source added beside `'none'` (which the browser then
    // ignores), a new directive or a dropped one all loosen what the browser
    // blocks, and only a full comparison fails on every such edit.
    expect(wildcardBlock.split("\n")[0]).toBe("/*");
    expect(directives(csp)).toEqual([
      ["default-src", "'self'"],
      ["script-src", "'self'", "'unsafe-inline'"],
      ["style-src", "'self'", "'unsafe-inline'"],
      ["style-src-attr", "'unsafe-inline'"],
      ["font-src", "'self'"],
      ["img-src", "'self'", "data:", "https://api.cireweddings.com"],
      ["connect-src", "'self'", "https://api.cireweddings.com"],
      ["frame-src", "'none'"],
      ["worker-src", "'none'"],
      ["frame-ancestors", "'none'"],
      ["object-src", "'none'"],
      ["base-uri", "'self'"],
      ["form-action", "'self'"],
      ["report-uri", "https://api.cireweddings.com/api/csp-report"],
      ["report-to", "csp-endpoint"],
    ]);
  });

  it("enforces one full policy and ships no report-only one", () => {
    // One enforced header: a second `Content-Security-Policy` would be enforced
    // as well, and the stricter of the two would win for every directive.
    expect(enforced).toHaveLength(1);
    expect(headerValues(contents, "Content-Security-Policy")).toHaveLength(1);
    expect(headerValues(contents, "Content-Security-Policy-Report-Only")).toEqual([]);
  });

  it("reports every block to the cire-api collector", () => {
    expect(wildcardBlock).toMatch(
      /Reporting-Endpoints:\s*csp-endpoint="https:\/\/api\.cireweddings\.com\/api\/csp-report"/,
    );
    expect(csp).toContain("report-uri https://api.cireweddings.com/api/csp-report");
    expect(csp).toContain("report-to csp-endpoint");
  });

  it("is the production policy: no other tier's API, no loopback", () => {
    // The build rewrites the production origin for each tier
    // (`src/lib/tier-headers.ts`), so a dev or local origin written here would
    // survive into production.
    expect(contents).not.toMatch(/localhost|api\.dev\./);
  });

  it("names cire-api only in forms the build can point at another tier", () => {
    // Retarget the file that ships, not a fixture: an origin spelled some way
    // the rewrite skips (a port, a trailing dot) would carry the production API
    // into the dev tier's policy.
    expect(retargetHeaders(contents, PRODUCTION_API_ORIGIN)).toBe(contents);
    const headerLines = retargetHeaders(contents, "https://api.dev.cireweddings.com")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("#"));
    expect(headerLines.filter((line) => line.includes("api.cireweddings.com"))).toEqual([]);
    const dev = retargetHeaders(contents, "https://api.dev.cireweddings.com");
    expect(headerValues(dev, "Content-Security-Policy")[0]).toContain(
      "report-uri https://api.dev.cireweddings.com/api/csp-report;",
    );
  });

  it("is wired into the build", () => {
    // Without the integration every tier ships this production file unchanged.
    // A text pin: importing the config pulls Astro's build toolchain into the
    // test runner, which cannot load it.
    const config = readFileSync(
      fileURLToPath(new URL("../../astro.config.mjs", import.meta.url)),
      "utf8",
    );
    expect(config).toMatch(/^import tierHeaders from "\.\/src\/lib\/tier-headers";$/m);
    expect(config).toMatch(/^\s*integrations: \[[^\]]*\btierHeaders\(\)[^\]]*\],$/m);
  });

  it("names no private tracker issue or finding tag", () => {
    // This file ships to every visitor as well as sitting in a public repo.
    expect(contents).not.toMatch(/osn-tracker|\b[A-Z]{1,3}-[SPC]-[CHML]\d|\b[SPC]-[CHMLWI]\d/);
  });

  it("/claim* rule overrides Referrer-Policy to no-referrer", () => {
    // Find the /claim* section.
    const claimMatch = contents.match(/\/claim\*[\s\S]+?(?:\n\n|$)/);
    expect(claimMatch).not.toBeNull();
    expect(claimMatch![0]).toMatch(/Referrer-Policy:\s*no-referrer/);
  });
  it("keeps every page out of the browser's caches, at any path the single-page fallback answers", () => {
    // Back after sign-out must not show the account's data again. The fallback
    // serves the dashboard at any path no file answers, and a rule matches the
    // path asked, so `no-store` sits on `/*`. A second rule's value is joined
    // to the first's, and `no-store` would win, so the bundles drop it before
    // their year-long cache.
    const cacheLines = rules(contents).flatMap((rule) =>
      rule.lines
        .filter((line) => /^!?\s*Cache-Control\b/i.test(line))
        .map((line) => [rule.path, line]),
    );
    expect(cacheLines).toEqual([
      ["/*", "Cache-Control: no-store"],
      ["/_astro/*", "! Cache-Control"],
      ["/_astro/*", "Cache-Control: public, max-age=31536000, immutable"],
    ]);
  });
});

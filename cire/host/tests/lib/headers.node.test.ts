import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { decodeOriginTrialToken, ORIGIN_TRIAL_TOKENS } from "@cire/build-tools/origin-trial";
import { PRODUCTION_API_ORIGIN, retargetHeaders } from "@cire/build-tools/tier-headers";
import { describe, expect, it } from "vitest";

function headerValues(contents: string, name: string): string[] {
  return [...contents.matchAll(new RegExp(`^\\s+${name}:\\s*(.+)$`, "gm"))].map((m) =>
    m[1]!.trim(),
  );
}

function rules(contents: string): { path: string; lines: string[] }[] {
  const found: { path: string; lines: string[] }[] = [];
  for (const line of contents.split("\n")) {
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    if (/^\s/.test(line)) found.at(-1)?.lines.push(line.trim());
    else found.push({ path: line.trim(), lines: [] });
  }
  return found;
}

function directives(policy: string): string[][] {
  return policy.split(";").map((part) => part.trim().split(/\s+/));
}

function sources(policy: string, directive: string): string[] | undefined {
  return directives(policy)
    .find(([name]) => name === directive)
    ?.slice(1);
}

describe("_headers", () => {
  const path = fileURLToPath(new URL("../../public/_headers", import.meta.url));
  const contents = readFileSync(path, "utf8");
  const wildcardBlock = contents.split("\n\n")[0]!;
  const enforced = headerValues(contents, "Content-Security-Policy");
  const csp = enforced[0] ?? "";

  it("sets the platform security baseline headers", () => {
    expect(contents).toMatch(/X-Frame-Options:\s*DENY/);
    expect(contents).toMatch(/X-Content-Type-Options:\s*nosniff/);
    expect(contents).toMatch(/Referrer-Policy:\s*strict-origin-when-cross-origin/);
    expect(contents).toMatch(/Permissions-Policy:\s*camera=\(\)/);
  });

  it("enforces exactly this policy on every path", () => {
    expect(wildcardBlock.split("\n")[0]).toBe("/*");
    expect(headerValues(wildcardBlock, "Content-Security-Policy")).toEqual(enforced);
    expect(directives(csp)).toEqual([
      ["default-src", "'self'"],
      ["script-src", "'self'", "'unsafe-inline'"],
      ["style-src", "'self'", "'unsafe-inline'"],
      ["style-src-attr", "'unsafe-inline'"],
      ["font-src", "'self'"],
      ["img-src", "'self'", "data:", "blob:", "https://api.cireweddings.com"],
      ["connect-src", "'self'", "https://api.cireweddings.com", "wss://api.cireweddings.com"],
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

  it("enforces one full policy, reporting to the cire-api collector", () => {
    expect(enforced).toHaveLength(1);
    expect(contents).toMatch(
      /Reporting-Endpoints:\s*csp-endpoint="https:\/\/api\.cireweddings\.com\/api\/csp-report"/,
    );
    expect(csp).toContain("report-uri https://api.cireweddings.com/api/csp-report");
    expect(csp).toContain("report-to csp-endpoint");
  });

  it("sends the WebMCP origin-trial tokens on every path, and no other", () => {
    const webmcp = [ORIGIN_TRIAL_TOKENS.webmcp, ORIGIN_TRIAL_TOKENS.webmcpDev];
    expect(headerValues(wildcardBlock, "Origin-Trial")).toEqual(webmcp);
    expect(headerValues(contents, "Origin-Trial")).toEqual(webmcp);
    for (const token of webmcp) expect(decodeOriginTrialToken(token).feature).toBe("WebMCP");
  });

  it("leaves the origin-trial tokens alone when the build points the file at another tier", () => {
    const dev = retargetHeaders(contents, "https://api.dev.cireweddings.com");
    expect(headerValues(dev, "Origin-Trial")).toEqual([
      ORIGIN_TRIAL_TOKENS.webmcp,
      ORIGIN_TRIAL_TOKENS.webmcpDev,
    ]);
  });

  it("keeps the inline theme-boot script and critical CSS running", () => {
    expect(csp).toContain("script-src 'self' 'unsafe-inline';");
    expect(csp).toContain("style-src 'self' 'unsafe-inline';");
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it("allowlists cire-api, over https and wss, and nothing else for fetches", () => {
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain(
      "connect-src 'self' https://api.cireweddings.com wss://api.cireweddings.com;",
    );
    expect(csp).not.toContain("musubi.social");
  });

  it("keeps the fonts self-hosted — no Google Fonts origins", () => {
    expect(csp).toContain("font-src 'self'");
    expect(csp).not.toContain("fonts.googleapis.com");
    expect(csp).not.toContain("fonts.gstatic.com");
  });

  it("admits no https image origin but cire-api's", () => {
    expect(sources(csp, "img-src")).toEqual([
      "'self'",
      "data:",
      "blob:",
      "https://api.cireweddings.com",
    ]);
    expect(sources(csp, "img-src")).not.toContain("https:");
  });

  it("sends no report-only policy", () => {
    expect(contents).not.toMatch(/^\s*Content-Security-Policy-Report-Only:/im);
  });

  it("is the production policy: no other tier's API, no loopback", () => {
    expect(contents).not.toMatch(/localhost|api\.dev\./);
  });

  it("names cire-api only in forms the build can point at another tier", () => {
    expect(retargetHeaders(contents, PRODUCTION_API_ORIGIN)).toBe(contents);
    const headerLines = retargetHeaders(contents, "https://api.dev.cireweddings.com")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("#"));
    expect(headerLines.filter((line) => line.includes("api.cireweddings.com"))).toEqual([]);
    const dev = retargetHeaders(contents, "https://api.dev.cireweddings.com");
    const policies = headerValues(dev, "Content-Security-Policy");
    expect(policies).toHaveLength(1);
    for (const policy of policies) {
      expect(policy).toContain("report-uri https://api.dev.cireweddings.com/api/csp-report;");
    }
  });

  it("is wired into the build", () => {
    const config = readFileSync(
      fileURLToPath(new URL("../../astro.config.mjs", import.meta.url)),
      "utf8",
    );
    expect(config).toMatch(/^import tierHeaders from "\.\/src\/lib\/tier-headers";$/m);
    expect(config).toMatch(/^\s*integrations: \[[^\]]*\btierHeaders\(\)[^\]]*\],$/m);
  });

  it("names no private tracker issue or finding tag", () => {
    expect(contents).not.toMatch(/osn-tracker|\b[A-Z]{1,3}-[SPC]-[CHML]\d|\b[SPC]-[CHMLWI]\d/);
  });

  it("denies framing, embedding and workers", () => {
    for (const directive of [
      "frame-ancestors 'none'",
      "object-src 'none'",
      "frame-src 'none'",
      "worker-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ]) {
      expect(csp).toContain(directive);
    }
  });
  it("keeps every page out of the browser's caches, at any path the single-page fallback answers", () => {
    const cacheLines = rules(contents).flatMap((rule) =>
      rule.lines
        .filter((line) => /^!?\s*Cache-Control\b/i.test(line))
        .map((line) => [rule.path, line]),
    );
    expect(cacheLines).toEqual([
      ["/*", "Cache-Control: no-store"],
      ["/_astro/*", "! Cache-Control"],
      ["/_astro/*", "Cache-Control: public, max-age=31536000, immutable"],
      ["/favicon.svg", "! Cache-Control"],
      ["/favicon.svg", "Cache-Control: public, max-age=86400"],
    ]);
  });
});

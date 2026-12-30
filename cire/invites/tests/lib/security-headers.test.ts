import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  decodeOriginTrialToken,
  ORIGIN_TRIAL_TOKENS,
  originTrialHeader,
} from "@cire/build-tools/origin-trial";
import { PRODUCTION_API_ORIGIN, retargetHeaders } from "@cire/build-tools/tier-headers";
import { describe, expect, it } from "vitest";

import {
  API_ORIGIN,
  applySecurityHeaders,
  buildCsp,
  CSP_DIRECTIVES,
  cspDirectives,
  cspHeaderName,
  cspReportEndpoint,
  reportingEndpointsHeader,
  securityHeaders,
} from "../../src/lib/security-headers";

const DEV_API_ORIGIN = "https://api.dev.cireweddings.com";

describe("buildCsp", () => {
  const csp = buildCsp();

  it("emits the locked-down framing + object directives", () => {
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("form-action 'self'");
  });

  it("allowlists the Pinterest moodboard widget origins", () => {
    expect(csp).toMatch(/script-src[^;]*https:\/\/assets\.pinterest\.com/);
    expect(csp).toMatch(/connect-src[^;]*https:\/\/widgets\.pinterest\.com/);
    expect(csp).toMatch(/img-src[^;]*https:\/\/i\.pinimg\.com/);
    expect(csp).toMatch(/frame-src[^;]*https:\/\/assets\.pinterest\.com/);
  });

  it("allowlists the Google Maps embed iframe + tiles", () => {
    expect(csp).toMatch(/frame-src[^;]*https:\/\/www\.google\.com/);
    expect(csp).toMatch(/img-src[^;]*https:\/\/maps\.gstatic\.com/);
    expect(csp).toMatch(/img-src[^;]*https:\/\/maps\.googleapis\.com/);
  });

  it("does NOT allowlist Google Fonts — the two families are self-hosted", () => {
    expect(csp).not.toMatch(/fonts\.googleapis\.com/);
    expect(csp).not.toMatch(/fonts\.gstatic\.com/);
  });

  it("allowlists Cloudflare Turnstile (script + challenge frame)", () => {
    expect(csp).toMatch(/script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
    expect(csp).toMatch(/frame-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  });

  it("allows Cloudflare Web Analytics its one script and its one address, by full path", () => {
    const named = Object.entries(CSP_DIRECTIVES).flatMap(([directive, sources]) =>
      sources
        .filter((source) => source.includes("cloudflareinsights"))
        .map((source) => `${directive} ${source}`),
    );
    expect(named).toEqual([
      "script-src https://static.cloudflareinsights.com/beacon.min.js",
      "connect-src https://cloudflareinsights.com/cdn-cgi/rum",
    ]);
  });

  it("allowlists the first-party cire-api origin for JSON + image bytes", () => {
    const production = buildCsp(cspDirectives(PRODUCTION_API_ORIGIN));
    expect(production).toMatch(/img-src[^;]*https:\/\/api\.cireweddings\.com/);
    expect(production).toMatch(/connect-src[^;]*https:\/\/api\.cireweddings\.com/);
  });

  it("allows blob: images, which the envelope card draws the hero from", () => {
    expect(CSP_DIRECTIVES["img-src"]).toContain("blob:");
  });

  it("names the tier's own API in place of production's, and reports to it", () => {
    const dev = buildCsp(cspDirectives(DEV_API_ORIGIN));
    expect(dev).not.toContain(PRODUCTION_API_ORIGIN);
    expect(dev).toMatch(/img-src[^;]*https:\/\/api\.dev\.cireweddings\.com/);
    expect(dev).toMatch(/connect-src[^;]*https:\/\/api\.dev\.cireweddings\.com/);
    expect(dev).toContain(`report-uri ${DEV_API_ORIGIN}/api/csp-report`);
    expect(securityHeaders(DEV_API_ORIGIN)["Reporting-Endpoints"]).toBe(
      `csp-endpoint="${DEV_API_ORIGIN}/api/csp-report"`,
    );
  });

  it("names this build's API and no loopback beyond it", () => {
    expect(buildCsp(cspDirectives(PRODUCTION_API_ORIGIN))).not.toMatch(/localhost/);
    expect(CSP_DIRECTIVES["connect-src"]).toContain(API_ORIGIN);
  });

  it("does NOT allowlist the OSN issuer — sign-in is a top-level redirect", () => {
    expect(csp).not.toMatch(/musubi\.social/);
  });

  it("keeps script-src host-restricted (no wildcard, no bare scheme source)", () => {
    const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";
    const sources = scriptSrc.trim().split(/\s+/).slice(1);
    expect(scriptSrc).not.toContain("*");
    expect(sources).not.toContain("https:");
    expect(sources).not.toContain("http:");
    for (const src of sources) {
      const isKeyword = src.startsWith("'") && src.endsWith("'");
      const isHttpsHost = src.startsWith("https://");
      expect(isKeyword || isHttpsHost).toBe(true);
    }
    expect(sources).toContain("'self'");
    expect(sources).toContain("'unsafe-inline'");
  });

  it("allows inline element style attributes via style-src-attr", () => {
    expect(csp).toMatch(/style-src-attr 'unsafe-inline'/);
  });

  it("wires the first-party CSP report collector via report-uri + report-to", () => {
    expect(csp).toContain(`report-uri ${cspReportEndpoint()}`);
    expect(cspReportEndpoint(PRODUCTION_API_ORIGIN)).toBe(
      "https://api.cireweddings.com/api/csp-report",
    );
    expect(csp).toContain("report-to csp-endpoint");
  });

  it("serialises directives as `name a b; name c` joined by '; '", () => {
    const built = buildCsp({
      "default-src": ["'self'"],
      "frame-ancestors": ["'none'"],
    });
    expect(built).toBe("default-src 'self'; frame-ancestors 'none'");
  });

  it("emits a bare directive name when its source list is empty", () => {
    expect(buildCsp({ "upgrade-insecure-requests": [] })).toBe("upgrade-insecure-requests");
  });

  it("covers every CSP_DIRECTIVES entry in the serialised string", () => {
    for (const name of Object.keys(CSP_DIRECTIVES)) {
      expect(csp).toContain(name);
    }
  });
});

describe("securityHeaders", () => {
  const headers = securityHeaders();

  it("includes the CSP plus the classic hardening headers", () => {
    expect(headers[cspHeaderName()]).toBe(buildCsp());
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Permissions-Policy"]).toBe("camera=(), microphone=(), geolocation=()");
  });

  it("keeps the SSR pages out of search indexes", () => {
    expect(headers["X-Robots-Tag"]).toBe("noindex, nofollow");
  });

  it("emits Reporting-Endpoints resolving the report-to group to the collector", () => {
    expect(securityHeaders(PRODUCTION_API_ORIGIN)["Reporting-Endpoints"]).toBe(
      'csp-endpoint="https://api.cireweddings.com/api/csp-report"',
    );
    expect(headers["Reporting-Endpoints"]).toBe(reportingEndpointsHeader());
  });
});

describe("Origin-Trial", () => {
  const sent = () => (securityHeaders()["Origin-Trial"] ?? "").split(", ");

  it("sends the HTMLInCanvas tokens alone, which the invite uses", () => {
    expect(sent()).toEqual([ORIGIN_TRIAL_TOKENS.htmlInCanvas, ORIGIN_TRIAL_TOKENS.htmlInCanvasDev]);
    expect(securityHeaders()["Origin-Trial"]).toBe(
      originTrialHeader(ORIGIN_TRIAL_TOKENS.htmlInCanvas, ORIGIN_TRIAL_TOKENS.htmlInCanvasDev),
    );
  });

  it("never sends a WebMCP token, which only the organiser portal uses", () => {
    expect(sent()).not.toContain(ORIGIN_TRIAL_TOKENS.webmcp);
    expect(sent()).not.toContain(ORIGIN_TRIAL_TOKENS.webmcpDev);
    expect(sent().map((token) => decodeOriginTrialToken(token).feature)).not.toContain("WebMCP");
  });

  it("sends the same tokens whichever tier's API the build calls", () => {
    expect(securityHeaders(DEV_API_ORIGIN)["Origin-Trial"]).toBe(
      securityHeaders(PRODUCTION_API_ORIGIN)["Origin-Trial"],
    );
  });
});

describe("applySecurityHeaders", () => {
  it("attaches every security header to a Headers instance", () => {
    const h = new Headers();
    applySecurityHeaders(h);
    expect(h.get(cspHeaderName())).toContain("frame-ancestors 'none'");
    expect(h.get(cspHeaderName())).toContain("report-to csp-endpoint");
    expect(h.get("Reporting-Endpoints")).toBe(reportingEndpointsHeader());
    expect(h.get("X-Content-Type-Options")).toBe("nosniff");
    expect(h.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(h.get("X-Frame-Options")).toBe("DENY");
    expect(h.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");
    expect(h.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("does not clobber a header a route already set", () => {
    const h = new Headers({ "X-Frame-Options": "SAMEORIGIN" });
    applySecurityHeaders(h);
    expect(h.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(h.get(cspHeaderName())).toBeTruthy();
  });
});

function headerRules(source: string): { path: string; name: string; value: string }[] {
  const rules: { path: string; name: string; value: string }[] = [];
  let path = "";
  for (const line of source.split("\n")) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      path = line.trim();
      continue;
    }
    const colon = line.indexOf(":");
    rules.push({ path, name: line.slice(0, colon).trim(), value: line.slice(colon + 1).trim() });
  }
  return rules;
}

describe("public/_headers", () => {
  const source = readFileSync(join(import.meta.dirname, "../../public/_headers"), "utf8");
  const rules = headerRules(source);

  const allPaths = (fileRules: ReturnType<typeof headerRules>) =>
    Object.fromEntries(
      fileRules.filter((rule) => rule.path === "/*").map((rule) => [rule.name, rule.value]),
    );

  const mirrored = (apiOrigin: string) =>
    Object.fromEntries(
      Object.entries(securityHeaders(apiOrigin)).filter(
        ([name]) => name !== "X-Robots-Tag" && name !== "Origin-Trial",
      ),
    );

  it("is the production SSR policy, except X-Robots-Tag and Origin-Trial", () => {
    expect(allPaths(rules)).toEqual(mirrored(PRODUCTION_API_ORIGIN));
  });

  it("matches the middleware on every tier once the build points it at that tier's API", () => {
    for (const origin of [DEV_API_ORIGIN, API_ORIGIN]) {
      expect(allPaths(headerRules(retargetHeaders(source, origin)))).toEqual(mirrored(origin));
    }
  });

  it.each(["/favicon.ico", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"])(
    "caches %s for one day, since a redrawn icon keeps its name",
    (path) => {
      expect(rules.filter((rule) => rule.path === path)).toEqual([
        { path, name: "Cache-Control", value: "public, max-age=86400" },
      ]);
    },
  );

  it("never sends X-Robots-Tag, so the legal pages stay indexable", () => {
    expect(rules.filter((rule) => rule.name.toLowerCase() === "x-robots-tag")).toEqual([]);
  });

  it("never sends Origin-Trial, so the legal pages enable no feature they do not use", () => {
    expect(rules.filter((rule) => rule.name.toLowerCase() === "origin-trial")).toEqual([]);
  });
});

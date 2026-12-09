import { ORIGIN_TRIAL_TOKENS } from "@cire/build-tools/origin-trial";
import type { APIContext, MiddlewareNext } from "astro";
import { describe, expect, it } from "vitest";

import {
  cspHeaderName,
  cspReportEndpoint,
  reportingEndpointsHeader,
} from "../src/lib/security-headers";
import { onRequest } from "../src/middleware";

const fakeContext = {} as APIContext;

async function run(next: MiddlewareNext): Promise<Response> {
  const res = await onRequest(fakeContext, next);
  expect(res).toBeInstanceOf(Response);
  return res as Response;
}

describe("onRequest middleware", () => {
  it("attaches the security headers to the downstream SSR response", async () => {
    const downstream = new Response("<html>invite</html>", {
      headers: { "Content-Type": "text/html" },
    });
    const next = (() => Promise.resolve(downstream)) as unknown as MiddlewareNext;

    const res = await run(next);

    expect(res.headers.get(cspHeaderName())).toContain("frame-ancestors 'none'");
    expect(res.headers.get(cspHeaderName())).toContain(
      "script-src 'self' 'unsafe-inline' https://assets.pinterest.com https://challenges.cloudflare.com",
    );
    expect(res.headers.get(cspHeaderName())).toContain(`report-uri ${cspReportEndpoint()}`);
    expect(res.headers.get(cspHeaderName())).toContain("report-to csp-endpoint");
    expect(res.headers.get("Reporting-Endpoints")).toBe(reportingEndpointsHeader());
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("Origin-Trial")?.split(", ")).toEqual([
      ORIGIN_TRIAL_TOKENS.htmlInCanvas,
      ORIGIN_TRIAL_TOKENS.htmlInCanvasDev,
    ]);
    expect(res.headers.get("Origin-Trial")).not.toContain(ORIGIN_TRIAL_TOKENS.webmcp);
    expect(res.headers.get("Origin-Trial")).not.toContain(ORIGIN_TRIAL_TOKENS.webmcpDev);
    expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
  });

  it("hardens a redirect response too (the bare-domain 302)", async () => {
    const redirect = new Response(null, {
      status: 302,
      headers: { Location: "https://cireweddings.com" },
    });
    const next = (() => Promise.resolve(redirect)) as unknown as MiddlewareNext;

    const res = await run(next);

    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://cireweddings.com");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get(cspHeaderName())).toContain("frame-ancestors 'none'");
  });

  it("leaves a charset the route already declared alone", async () => {
    const downstream = new Response("<html>invite</html>", {
      headers: { "Content-Type": "text/html; charset=iso-8859-1" },
    });
    const next = (() => Promise.resolve(downstream)) as unknown as MiddlewareNext;
    const res = await run(next);
    expect(res.headers.get("Content-Type")).toBe("text/html; charset=iso-8859-1");
  });
});

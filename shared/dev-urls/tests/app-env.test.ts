import { describe, expect, it } from "vitest";

import { buildDevEnv, resolveSelfId } from "../src/app-env";
import { DEV_APPS, type DevAppId } from "../src/index";

const urlFor = (app: DevAppId) => ({
  PORTLESS_URL: `https://${DEV_APPS[app].name}.localhost`,
});

describe("buildDevEnv", () => {
  it("gives @osn/api its issuer, RP ID, both origin lists and the S2S URLs", () => {
    expect(buildDevEnv("@osn/api", urlFor("@osn/api"))).toEqual({
      OSN_ISSUER_URL: "https://id.musubi.localhost",
      OSN_RP_ID: "musubi.localhost",
      OSN_ORIGIN:
        "https://musubi.localhost,https://pulse.localhost,https://invite.cire.localhost,https://host.cire.localhost,https://vendor.cire.localhost",
      OSN_CORS_ORIGIN:
        "https://musubi.localhost,https://pulse.localhost,https://invite.cire.localhost,https://host.cire.localhost,https://vendor.cire.localhost",
      DEV_LOGIN_RETURN_ORIGINS:
        "https://musubi.localhost,https://host.cire.localhost,https://vendor.cire.localhost,https://invite.cire.localhost",
      PULSE_API_URL: "https://api.pulse.localhost",
      ZAP_API_URL: "https://zap.cire.localhost",
      CIRE_API_URL: "https://api.cire.localhost",
      BILLING_HTTP_URL: "https://billing.cire.localhost",
      AI_HTTP_URL: "https://ai.musubi.localhost",
      SUPPORT_HTTP_URL: "https://support.musubi.localhost",
    });
    expect(buildDevEnv("@osn/api", urlFor("@osn/api"))).not.toHaveProperty(
      "WEDDING_UPGRADES_ENABLED",
    );
  });

  it("gives @cire/api the three guest/organiser origins, the marketing site's and the JWKS path", () => {
    expect(buildDevEnv("@cire/api", urlFor("@cire/api"))).toEqual({
      WEB_ORIGIN:
        "https://invite.cire.localhost,https://host.cire.localhost,https://vendor.cire.localhost",
      MARKETING_ORIGIN: "https://cire.localhost",
      OSN_ISSUER_URL: "https://id.musubi.localhost",
      OSN_JWKS_URL: "https://id.musubi.localhost/.well-known/jwks.json",
      CIRE_API_ORIGIN: "https://api.cire.localhost",
      ZAP_API_URL: "https://zap.cire.localhost",
      BILLING_HTTP_URL: "https://billing.cire.localhost",
      AI_HTTP_URL: "https://ai.musubi.localhost",
      SUPPORT_HTTP_URL: "https://support.musubi.localhost",
      SUPPORT_OPEN: "true",
      WEDDING_UPGRADES_ENABLED: "true",
    });
  });

  it("gives the local billing Worker the origins its checkouts may return to, and cire-api for its purchase changes", () => {
    expect(buildDevEnv("@tools/local-billing", urlFor("@tools/local-billing"))).toEqual({
      BILLING_RETURN_ORIGINS: "https://vendor.cire.localhost",
      BILLING_PURCHASE_RETURN_ORIGINS: "https://host.cire.localhost",
      BILLING_EVENTS_URL: "https://api.cire.localhost",
    });
  });

  it("names the local Musubi AI Worker to the two APIs that call it, and to no list of browser origins", () => {
    const host = new URL(`https://${DEV_APPS["@tools/local-ai"].name}.localhost`).host;
    const named = (Object.keys(DEV_APPS) as DevAppId[]).flatMap((id) =>
      Object.entries(buildDevEnv(id, urlFor(id)))
        .filter(([, value]) => value.includes(host))
        .map(([key]) => `${id} ${key}`),
    );
    expect(named.toSorted()).toEqual(["@cire/api AI_HTTP_URL", "@osn/api AI_HTTP_URL"]);
    expect(buildDevEnv("@tools/local-ai", urlFor("@tools/local-ai"))).toEqual({});
  });

  it("names the local Musubi support Worker to both APIs alone, and to no list of browser origins", () => {
    const host = new URL(`https://${DEV_APPS["@tools/local-support"].name}.localhost`).host;
    const named = (Object.keys(DEV_APPS) as DevAppId[]).flatMap((id) =>
      Object.entries(buildDevEnv(id, urlFor(id)))
        .filter(([, value]) => value.includes(host))
        .map(([key]) => `${id} ${key}`),
    );
    expect(named.toSorted()).toEqual(["@cire/api SUPPORT_HTTP_URL", "@osn/api SUPPORT_HTTP_URL"]);
    expect(buildDevEnv("@tools/local-support", urlFor("@tools/local-support"))).toEqual({});
  });

  it("names no local Worker under another TLD, where both APIs would refuse it and not start", () => {
    for (const id of ["@osn/api", "@cire/api"] as const) {
      const env = buildDevEnv(id, { PORTLESS_URL: `https://${DEV_APPS[id].name}.local.test` });
      expect(env.OSN_ISSUER_URL).toBe("https://id.musubi.local.test");
      expect(env).not.toHaveProperty("BILLING_HTTP_URL");
      expect(env).not.toHaveProperty("AI_HTTP_URL");
      expect(env).not.toHaveProperty("SUPPORT_HTTP_URL");
      expect(env).not.toHaveProperty("SUPPORT_OPEN");
      expect(env).not.toHaveProperty("WEDDING_UPGRADES_ENABLED");
    }
    const billing = buildDevEnv("@tools/local-billing", {
      PORTLESS_URL: "https://billing.cire.local.test",
    });
    expect(billing).not.toHaveProperty("BILLING_EVENTS_URL");
  });

  it("names no local Worker over plain http, which both APIs would refuse too", () => {
    for (const id of ["@osn/api", "@cire/api"] as const) {
      const env = buildDevEnv(id, { PORTLESS_URL: `http://${DEV_APPS[id].name}.localhost` });
      expect(env.OSN_ISSUER_URL).toBe("http://id.musubi.localhost");
      expect(env).not.toHaveProperty("BILLING_HTTP_URL");
      expect(env).not.toHaveProperty("AI_HTTP_URL");
      expect(env).not.toHaveProperty("SUPPORT_HTTP_URL");
      expect(env).not.toHaveProperty("SUPPORT_OPEN");
      expect(env).not.toHaveProperty("WEDDING_UPGRADES_ENABLED");
    }
    const billing = buildDevEnv("@tools/local-billing", {
      PORTLESS_URL: "http://billing.cire.localhost",
    });
    expect(billing).not.toHaveProperty("BILLING_EVENTS_URL");
  });

  it("gives @pulse/api the S2S URL as well as the issuer", () => {
    expect(buildDevEnv("@pulse/api", urlFor("@pulse/api"))).toEqual({
      OSN_ISSUER_URL: "https://id.musubi.localhost",
      OSN_JWKS_URL: "https://id.musubi.localhost/.well-known/jwks.json",
      OSN_API_URL: "https://id.musubi.localhost",
      PULSE_API_ORIGIN: "https://api.pulse.localhost",
      PULSE_CORS_ORIGIN: "https://pulse.localhost",
      PULSE_LOGIN_URL: "https://pulse.localhost/",
    });
  });

  it("gives @zap/api its CORS allowlist, S2S URL and token verification", () => {
    expect(buildDevEnv("@zap/api", urlFor("@zap/api"))).toEqual({
      OSN_API_URL: "https://id.musubi.localhost",
      OSN_ISSUER_URL: "https://id.musubi.localhost",
      OSN_JWKS_URL: "https://id.musubi.localhost/.well-known/jwks.json",
      ZAP_CORS_ORIGIN: "https://pulse.localhost,https://musubi.localhost",
    });
  });

  it("gives each frontend the siblings it fetches", () => {
    expect(buildDevEnv("@cire/host", urlFor("@cire/host"))).toEqual({
      PUBLIC_API_URL: "https://api.cire.localhost",
      PUBLIC_CIRE_API_URL: "https://api.cire.localhost",
      PUBLIC_CIRE_WEB_URL: "https://invite.cire.localhost",
      PUBLIC_MARKETING_URL: "https://cire.localhost",
      PUBLIC_OSN_ACCOUNT_URL: "https://musubi.localhost",
    });
    expect(buildDevEnv("@pulse/web", urlFor("@pulse/web"))).toEqual({
      VITE_API_URL: "https://api.pulse.localhost",
      VITE_OSN_ISSUER_URL: "https://id.musubi.localhost",
    });
  });

  it("derives only absolute http(s) origins", () => {
    for (const id of Object.keys(DEV_APPS) as DevAppId[]) {
      for (const [key, value] of Object.entries(buildDevEnv(id, urlFor(id)))) {
        if (["OSN_RP_ID", "SUPPORT_OPEN", "WEDDING_UPGRADES_ENABLED"].includes(key)) continue;
        for (const origin of value.split(",")) {
          expect(origin).toMatch(/^https?:\/\/[^,\s]+$/);
        }
      }
    }
  });

  it("gives @cire/api a WEB_ORIGIN its Workers entry will accept", () => {
    const origins = buildDevEnv("@cire/api", urlFor("@cire/api")).WEB_ORIGIN!.split(",");
    for (const origin of origins) {
      const url = new URL(origin);
      expect(url.origin).toBe(origin);
      expect(url.protocol === "https:" || url.hostname === "localhost").toBe(true);
    }
  });
});

describe("resolveSelfId", () => {
  it("accepts every workspace package it knows", () => {
    for (const id of Object.keys(DEV_APPS)) {
      expect(resolveSelfId(id)).toBe(id);
    }
  });

  it("throws with a message naming where to add an unknown package", () => {
    expect(() => resolveSelfId("@osn/nope")).toThrow(/not in DEV_APPS/);
    expect(() => resolveSelfId(undefined)).toThrow(/not in DEV_APPS/);
  });
});

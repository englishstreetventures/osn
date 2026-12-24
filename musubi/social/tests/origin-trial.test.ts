import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { epochMilliseconds } from "@shared/temporal/now";
import { describe, expect, it } from "vitest";

import { withBuildDirectives } from "../vite.config";

const ROOT = resolve(import.meta.dirname, "..");
const HEADERS = readFileSync(resolve(ROOT, "public", "_headers"), "utf8");

const EXPECTED_ORIGINS: Readonly<Record<string, boolean>> = {
  "https://musubi.social:443": false,
  "https://musubi.esv.tools:443": true,
};

const RENEWAL_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

const CHROME_KEY = createPublicKey({
  key: Buffer.concat([
    Buffer.from("302a300506032b6570032100", "hex"),
    Buffer.from("7cc4b89a93ba6ee2d0fd031dfb3266c73b72fd543a07511466aa02534e33a115", "hex"),
  ]),
  format: "der",
  type: "spki",
});

function ruleHeaders(headers: string, name: string): string[] {
  const lines = headers.split("\n");
  const rule = lines.findIndex((line) => line.trim() === "/*");
  if (rule === -1) return [];
  const values: string[] = [];
  for (let i = rule + 1; /^\s+\S/.test(lines[i] ?? ""); i++) {
    const match = /^\s+([^:]+):\s*(.*)$/.exec(lines[i] ?? "");
    if (match?.[1]?.toLowerCase() === name.toLowerCase()) values.push(match[2]?.trim() ?? "");
  }
  return values;
}

interface Payload {
  readonly origin?: unknown;
  readonly feature?: unknown;
  readonly expiry?: unknown;
  readonly isSubdomain?: unknown;
  readonly isThirdParty?: unknown;
}

function decode(token: string): { payload: Payload; signed: boolean } {
  const bytes = Buffer.from(token, "base64");
  const length = bytes.readUInt32BE(1 + 64);
  if (bytes.length !== 1 + 64 + 4 + length) {
    throw new Error(`token holds ${bytes.length} bytes; its length field implies ${69 + length}`);
  }
  const payload = JSON.parse(bytes.subarray(69).toString("utf8")) as Payload;
  const signed = verify(
    null,
    Buffer.concat([bytes.subarray(0, 1), bytes.subarray(65)]),
    CHROME_KEY,
    bytes.subarray(1, 65),
  );
  return { payload, signed };
}

describe("the Email Verification Protocol origin trial", () => {
  const tokens = ruleHeaders(HEADERS, "Origin-Trial");

  it("names the origin production osn-api verifies tokens against", () => {
    const wrangler = readFileSync(resolve(ROOT, "..", "..", "osn", "api", "wrangler.toml"), "utf8");
    const production = wrangler.slice(wrangler.indexOf("[env.production.vars]"));
    const url = /^OSN_AUTHORIZE_UI_URL\s*=\s*"([^"]+)"/m.exec(production)?.[1];
    expect(url).toBeDefined();
    const origin = `${new URL(url ?? "").origin}:443`;
    expect(tokens.map((token) => decode(token).payload.origin)).toContain(origin);
  });

  it("serves one token for each expected origin on every page", () => {
    const origins = tokens.map((token) => decode(token).payload.origin);
    expect(origins.toSorted()).toEqual(Object.keys(EXPECTED_ORIGINS).toSorted());
  });

  it("serves only tokens Chrome signed, for this feature", () => {
    for (const token of tokens) {
      const { payload, signed } = decode(token);
      expect({ origin: payload.origin, signed }).toEqual({ origin: payload.origin, signed: true });
      expect(payload.feature).toBe("EmailVerificationProtocol");
    }
  });

  it("matches subdomains only on the dev host, and is never third-party", () => {
    for (const token of tokens) {
      const { payload } = decode(token);
      const origin = String(payload.origin);
      expect({ origin, isSubdomain: payload.isSubdomain === true }).toEqual({
        origin,
        isSubdomain: EXPECTED_ORIGINS[origin],
      });
      expect(payload).not.toHaveProperty("isThirdParty");
    }
  });

  it("has more than 14 days left on every token", () => {
    for (const token of tokens) {
      const { payload } = decode(token);
      expect(typeof payload.expiry).toBe("number");
      expect(
        Number(payload.expiry) * 1000 - epochMilliseconds(),
        `the ${String(payload.origin)} token lapses within 14 days: register the origin again on the Chrome origin-trials site and replace its line in public/_headers`,
      ).toBeGreaterThan(RENEWAL_WINDOW_MS);
    }
  });

  it("survives the build, which rewrites only the policy line", () => {
    const built = withBuildDirectives(HEADERS, "script-src 'self'; connect-src 'self'");
    expect(ruleHeaders(built, "Origin-Trial")).toEqual(tokens);
  });
});

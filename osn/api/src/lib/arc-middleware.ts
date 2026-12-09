import type { Db } from "@osn/db/service";
import {
  metricArcTokenVerification,
  resolvePublicKey,
  verifyArcToken,
  type ArcTokenPayload,
} from "@shared/crypto";
import type { ArcVerifyResult } from "@shared/observability/metrics";
import type { Effect } from "effect";

/**
 * Verified ARC caller claims attached to the request context after
 * successful middleware validation.
 */
interface ArcCaller {
  /** Issuer service ID (e.g. "pulse-api") */
  readonly iss: string;
  /** Audience (this service, e.g. "osn-api") */
  readonly aud: string;
  /** Comma-separated scopes the token was issued with */
  readonly scope: string;
}

function extractArcToken(authorization: string | undefined): string | null {
  if (!authorization) return null;
  const match = authorization.match(/^ARC\s+(.+)$/i);
  return match ? match[1] : null;
}

interface PeekedArcHeader {
  readonly kid: string;
}

interface PeekedArcPayload {
  readonly iss: string;
  readonly scope: string | null;
}

function decodeJwtSegment(segment: string): string {
  const padded =
    segment.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (segment.length % 4)) % 4);
  return atob(padded);
}

function parseArcHeader(segment: string): PeekedArcHeader | null {
  const value: unknown = JSON.parse(decodeJwtSegment(segment));
  if (typeof value !== "object" || value === null) return null;
  if (!("kid" in value) || typeof value.kid !== "string") return null;
  return { kid: value.kid };
}

function parseArcPayload(segment: string): PeekedArcPayload | null {
  const value: unknown = JSON.parse(decodeJwtSegment(segment));
  if (typeof value !== "object" || value === null) return null;
  if (!("iss" in value) || typeof value.iss !== "string") return null;
  const scope = "scope" in value && typeof value.scope === "string" ? value.scope : null;
  return { iss: value.iss, scope };
}

function peekClaims(token: string): { kid: string; iss: string; scopes: string[] } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const header = parseArcHeader(parts[0]);
    if (!header) return null;
    const payload = parseArcPayload(parts[1]);
    if (!payload) return null;
    const scopes =
      payload.scope === null
        ? []
        : payload.scope
            .split(",")
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
    return { kid: header.kid, iss: payload.iss, scopes };
  } catch {
    return null;
  }
}

function classifyResolveFailure(
  err: unknown,
): { result: ArcVerifyResult; issuerConfirmed: boolean } | null {
  const text = `${String(err)} ${err instanceof Error ? err.message : ""}`.toLowerCase();
  if (text.includes("not authorised for scope")) {
    return { result: "scope_denied", issuerConfirmed: true };
  }
  if (text.includes("unknown or invalid key")) {
    return { result: "unknown_issuer", issuerConfirmed: false };
  }
  if (text.includes("invalid public key")) {
    return { result: "unknown_issuer", issuerConfirmed: true };
  }
  if (text.includes("failed to query")) return null;
  return { result: "unknown_issuer", issuerConfirmed: false };
}

/**
 * ARC token verification guard for Elysia route handlers.
 *
 * Validates the `Authorization: ARC <token>` header against the
 * `service_accounts` table:
 * 1. Extracts the raw token
 * 2. Peeks the `iss` claim to resolve the public key
 * 3. Verifies signature, audience, expiry, and required scope
 *
 * On success, returns the verified {@link ArcCaller} claims.
 * On failure, sets `set.status = 401` and returns `null`.
 *
 * @param authorization - The raw Authorization header value
 * @param set - Elysia's response status setter
 * @param run - Effect runner bound to the request's Db layer
 * @param expectedAudience - The service ID this token must be addressed to (e.g. "osn-api")
 * @param requiredScope - The scope the token must include (e.g. "graph:read")
 */
export async function requireArc(
  authorization: string | undefined,
  set: { status?: number | string },
  run: <A>(eff: Effect.Effect<A, unknown, Db>) => Promise<A>,
  expectedAudience: string,
  requiredScope: string,
): Promise<ArcCaller | null> {
  const raw = extractArcToken(authorization);
  if (!raw) {
    metricArcTokenVerification("unknown", "malformed");
    set.status = 401;
    return null;
  }

  const peeked = peekClaims(raw);
  if (!peeked) {
    metricArcTokenVerification("unknown", "malformed");
    set.status = 401;
    return null;
  }

  try {
    let publicKey: CryptoKey;
    try {
      publicKey = await run(resolvePublicKey(peeked.kid, peeked.iss, peeked.scopes));
    } catch (err) {
      const classified = classifyResolveFailure(err);
      if (classified) {
        metricArcTokenVerification(
          classified.issuerConfirmed ? peeked.iss : "unknown",
          classified.result,
        );
      }
      throw err;
    }

    const payload: ArcTokenPayload = await verifyArcToken(
      raw,
      publicKey,
      expectedAudience,
      requiredScope,
      peeked.iss,
    );

    return {
      iss: payload.iss,
      aud: payload.aud,
      scope: payload.scope,
    };
  } catch {
    set.status = 401;
    return null;
  }
}

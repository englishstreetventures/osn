import { checkArcKid, type ArcKidSecrets } from "@shared/crypto/arc-kid";
import { classifyArcVerifyError, metricArcTokenVerification } from "@shared/crypto/arc-metrics";
import {
  DEFAULT_ALLOWED_ALGORITHMS,
  normaliseAllowedAlgorithms,
  normaliseScopes,
  type SigningAlgorithm,
} from "@shared/crypto/jwk";
import { Temporal } from "@shared/temporal";
import { decodeJwt, decodeProtectedHeader, errors, jwtVerify } from "jose";

import { resolvePublicKeyForKid } from "./jwks-cache";

/** The `iss` osn-api signs its ARC tokens with. */
export const OSN_ARC_ISSUER = "osn-api";

/** Where osn-api publishes its outbound ARC public keys, below its issuer origin. */
export const OSN_ARC_JWKS_PATH = "/.well-known/arc-jwks.json";

/**
 * How long an app keeps an osn-api ARC key before asking again. osn-api holds
 * a key it has read for a minute, so a key whose row is deleted stops being
 * accepted within five minutes.
 */
export const OSN_ARC_KEY_TTL_MS = 4 * 60 * 1000;

/**
 * Where to find osn-api's keys, and the secret that gates fetching them: the
 * kid MAC check is skipped when the app does not hold it, or holds one
 * shorter than 32 characters (`@shared/crypto/arc-kid`).
 */
export interface OsnArcVerification extends ArcKidSecrets {
  /** osn-api's origin: the issuer the app pins for access tokens. */
  readonly osnIssuer: string;
  /** Allowed JWS algorithms. Defaults to `["ES256"]`. */
  readonly algorithms?: readonly SigningAlgorithm[];
}

/** What one route admits. */
export interface OsnArcExpectation {
  /** This app's ARC audience, e.g. `zap-api`. */
  readonly audience: string;
  /** The scope the route needs. */
  readonly scope: string;
  /** Every scope this app lets osn-api use. */
  readonly allowedScopes: ReadonlySet<string>;
}

/** The verdict: admitted, or refused for a reason the metric records. */
export type OsnArcVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: ArcVerifyResult };

/** The bounded results the `arc.token.verification` counter records. */
type ArcVerifyResult = Parameters<typeof metricArcTokenVerification>[1];

const CLAIM_SCOPE = "scope";

function tokenOf(authorization: string | undefined): string | null {
  if (!authorization) return null;
  const match = /^ARC\s+(\S+)$/i.exec(authorization);
  return match?.[1] ?? null;
}

/**
 * The issuer an ARC token claims, unverified, or null when the header holds
 * no readable ARC token. For choosing how to verify it, never for trusting it.
 */
export function peekArcIssuer(authorization: string | undefined): string | null {
  const token = tokenOf(authorization);
  if (!token) return null;
  try {
    const { iss } = decodeJwt(token);
    return typeof iss === "string" ? iss : null;
  } catch {
    return null;
  }
}

function refuse(reason: ArcVerifyResult, issuer = "unknown"): OsnArcVerdict {
  metricArcTokenVerification(issuer, reason);
  return { ok: false, reason };
}

function classify(error: unknown): ArcVerifyResult {
  if (error instanceof errors.JWTExpired) return "expired";
  if (error instanceof errors.JWTClaimValidationFailed) {
    return error.claim === "aud" ? "audience_mismatch" : "malformed";
  }
  if (error instanceof errors.JWSSignatureVerificationFailed) return "bad_signature";
  return classifyArcVerifyError(error);
}

/** Verifies `authorization` as an ARC token osn-api signed for `expected`. */
export async function verifyOsnArcToken(
  authorization: string | undefined,
  verification: OsnArcVerification,
  expected: OsnArcExpectation,
): Promise<OsnArcVerdict> {
  const token = tokenOf(authorization);
  if (!token) return refuse("malformed");

  const allowed = normaliseAllowedAlgorithms(verification.algorithms ?? DEFAULT_ALLOWED_ALGORITHMS);
  if (!allowed) return refuse("malformed");

  let kid: string;
  let issuer: unknown;
  try {
    const header = decodeProtectedHeader(token);
    if (
      typeof header.alg !== "string" ||
      !(allowed as readonly string[]).includes(header.alg) ||
      typeof header.kid !== "string" ||
      header.kid === ""
    ) {
      return refuse("malformed");
    }
    kid = header.kid;
    issuer = decodeJwt(token).iss;
  } catch {
    return refuse("malformed");
  }
  if (issuer !== OSN_ARC_ISSUER) return refuse("unknown_issuer");

  const scope = expected.scope.trim().toLowerCase();
  if (!expected.allowedScopes.has(scope)) return refuse("scope_denied", OSN_ARC_ISSUER);

  const lookup = await checkArcKid(
    kid,
    verification,
    Math.floor(Temporal.Now.instant().epochMilliseconds / 1000),
  );
  if (!lookup) return refuse("unknown_issuer", OSN_ARC_ISSUER);

  const jwksUrl = `${verification.osnIssuer}${OSN_ARC_JWKS_PATH}`;
  let from: string;
  try {
    from = `${jwksUrl}?kid=${encodeURIComponent(lookup.ask)}`;
  } catch {
    return refuse("unknown_issuer", OSN_ARC_ISSUER);
  }
  const key = await resolvePublicKeyForKid(lookup.id, jwksUrl, {
    names: lookup.names,
    from,
    ttlMs: OSN_ARC_KEY_TTL_MS,
  });
  if (!key) return refuse("unknown_issuer", OSN_ARC_ISSUER);

  let granted: unknown;
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: [...allowed],
      issuer: OSN_ARC_ISSUER,
      audience: expected.audience,
      requiredClaims: ["exp", "iat", "iss", "aud"],
    });
    granted = payload[CLAIM_SCOPE];
  } catch (error) {
    return refuse(classify(error), OSN_ARC_ISSUER);
  }
  if (typeof granted !== "string" || !normaliseScopes(granted).includes(scope)) {
    return refuse("scope_denied", OSN_ARC_ISSUER);
  }
  metricArcTokenVerification(OSN_ARC_ISSUER, "ok");
  return { ok: true };
}

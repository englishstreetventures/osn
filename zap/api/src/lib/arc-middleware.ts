import {
  importPublicKeyFromJwk,
  metricArcTokenVerification,
  verifyArcToken,
  type ArcTokenPayload,
} from "@shared/crypto";
import {
  OSN_ARC_ISSUER,
  peekArcIssuer,
  verifyOsnArcToken,
  type OsnArcVerification,
} from "@shared/osn-auth-client/arc";

interface RegisteredKey {
  readonly issuer: string;
  readonly publicKey: CryptoKey;
  readonly allowedScopes: ReadonlySet<string>;
  readonly expiresAt: number | null;
  revokedAt: number | null;
}

const keyRegistry = new Map<string, RegisteredKey>();

interface RegisterServiceKeyInput {
  readonly serviceId: string;
  readonly keyId: string;
  readonly publicKeyJwk: string;
  readonly allowedScopes: string;
  readonly expiresAt?: number;
}

export class ServiceKeyMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServiceKeyMismatchError";
  }
}

/** The registry refuses keys for osn-api, whose keys it publishes itself. */
export class ReservedServiceIdError extends Error {
  constructor() {
    super("osn-api publishes its own ARC keys; none is registered here");
    this.name = "ReservedServiceIdError";
  }
}

export async function registerServiceKey(input: RegisterServiceKeyInput): Promise<void> {
  if (input.serviceId === OSN_ARC_ISSUER) throw new ReservedServiceIdError();
  const existing = keyRegistry.get(input.keyId);
  if (existing && existing.issuer !== input.serviceId) {
    throw new ServiceKeyMismatchError(
      `kid ${input.keyId} is already bound to service ${existing.issuer}`,
    );
  }
  const publicKey = await importPublicKeyFromJwk(input.publicKeyJwk);
  const scopes = new Set(
    input.allowedScopes
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  keyRegistry.set(input.keyId, {
    issuer: input.serviceId,
    publicKey,
    allowedScopes: scopes,
    expiresAt: input.expiresAt ?? null,
    revokedAt: null,
  });
}

export function revokeServiceKey(keyId: string): void {
  const existing = keyRegistry.get(keyId);
  if (existing) existing.revokedAt = Math.floor(Date.now() / 1_000);
}

export function _resetServiceKeysForTests(): void {
  keyRegistry.clear();
}

interface ArcCaller {
  readonly iss: string;
  readonly aud: string;
  readonly scope: string;
}

function extractToken(authorization: string | undefined): string | null {
  if (!authorization) return null;
  const m = authorization.match(/^ARC\s+(.+)$/i);
  return m ? m[1] : null;
}

interface PeekedArcHeader {
  readonly kid: string;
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

function peekKid(token: string): string | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    return parseArcHeader(parts[0])?.kid ?? null;
  } catch {
    return null;
  }
}

/** Every scope Zap lets osn-api use: the account export and the account deletion. */
export const PERMITTED_OSN_SCOPES: ReadonlySet<string> = new Set([
  "account:export",
  "account:erase",
  "account:deletion-preview",
]);

/**
 * ARC token verification guard for Zap Elysia routes. Mirrors the API
 * shape of osn-api's `requireArc` so route bodies look the same:
 *
 *   const caller = await requireArc(headers.authorization, set, AUDIENCE, SCOPE, osnArc);
 *   if (!caller) return { error: "Unauthorized" };
 */
export async function requireArc(
  authorization: string | undefined,
  set: { status?: number | string },
  expectedAudience: string,
  requiredScope: string,
  osnArc: OsnArcVerification,
): Promise<ArcCaller | null> {
  if (peekArcIssuer(authorization) === OSN_ARC_ISSUER) {
    const verdict = await verifyOsnArcToken(authorization, osnArc, {
      audience: expectedAudience,
      scope: requiredScope,
      allowedScopes: PERMITTED_OSN_SCOPES,
    });
    if (!verdict.ok) {
      set.status = 401;
      return null;
    }
    return { iss: OSN_ARC_ISSUER, aud: expectedAudience, scope: requiredScope };
  }
  const raw = extractToken(authorization);
  if (!raw) {
    metricArcTokenVerification("unknown", "malformed");
    set.status = 401;
    return null;
  }
  const kid = peekKid(raw);
  if (!kid) {
    metricArcTokenVerification("unknown", "malformed");
    set.status = 401;
    return null;
  }
  const registered = keyRegistry.get(kid);
  if (!registered) {
    metricArcTokenVerification("unknown", "unknown_issuer");
    set.status = 401;
    return null;
  }
  if (registered.revokedAt !== null) {
    metricArcTokenVerification(registered.issuer, "revoked_key");
    set.status = 401;
    return null;
  }
  const nowSec = Math.floor(Date.now() / 1_000);
  if (registered.expiresAt !== null && registered.expiresAt <= nowSec) {
    metricArcTokenVerification(registered.issuer, "revoked_key");
    set.status = 401;
    return null;
  }
  if (!registered.allowedScopes.has(requiredScope.toLowerCase())) {
    metricArcTokenVerification(registered.issuer, "scope_denied");
    set.status = 401;
    return null;
  }
  try {
    const payload: ArcTokenPayload = await verifyArcToken(
      raw,
      registered.publicKey,
      expectedAudience,
      requiredScope,
      registered.issuer,
    );
    if (payload.iss !== registered.issuer) {
      set.status = 401;
      return null;
    }
    return { iss: payload.iss, aud: payload.aud, scope: payload.scope };
  } catch {
    set.status = 401;
    return null;
  }
}

/**
 * Scopes a registered key may hold: `chat:c2b` lets a trusted service
 * (cire-api) provision consumer-to-business chats and CRUD their
 * server-visible messages via `/internal/chats*`. osn-api's scopes are
 * {@link PERMITTED_OSN_SCOPES}, through its published keys.
 */
export const PERMITTED_INBOUND_SCOPES = new Set(["chat:c2b"]);

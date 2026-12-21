import { createHash } from "node:crypto";

import { isMldsaAlgorithm } from "@shared/crypto/jwk";
import type { EmailVerificationTokenOutcome } from "@shared/observability/metrics";
import type { Temporal } from "@shared/temporal";
import { Effect } from "effect";
import { compactVerify, importJWK, type JWK } from "jose";

import { duration, now as clockNow } from "../../lib/clock";
import { metricEmailVerificationToken } from "../../metrics";
import type { AuthContext } from "./context";
import {
  IssuerLookupError,
  isJsonObject,
  isLookupHost,
  parseJson,
  untilAborted,
  type IssuerNetwork,
  type JsonObject,
  type JsonValue,
} from "./email-verification-network";
import { frontendOrigin } from "./helpers";
import type { ServerMac } from "./server-mac";
import { storeCall } from "./store-call";

/** The longest token read. Accommodates ML-DSA-65/87 `<EVT>~<KB-JWT>` pairs (~12–17 KiB). */
export const EMAIL_VERIFICATION_TOKEN_MAX = 20480;
/** Default JWS algorithms admitted for Email Verification API tokens until PQ rollout. */
export const DEFAULT_EMAIL_VERIFICATION_ALGORITHMS = ["Ed25519", "EdDSA", "ES256"] as const;
/** A nonce's life, and how old an `iat` may be. */
export const EMAIL_VERIFICATION_WINDOW = duration({ minutes: 10 });
/** How far ahead of this clock an `iat` may be, and how far past an `exp`. */
export const EMAIL_VERIFICATION_SKEW = duration({ minutes: 1 });
/** The whole verification's time limit, lookups included. */
export const EMAIL_VERIFICATION_BUDGET = duration({ seconds: 5 });
const MAX_KEYS_TRIED = 10;
const SKEW_MS = EMAIL_VERIFICATION_SKEW.total("milliseconds");
const WINDOW_MS = EMAIL_VERIFICATION_WINDOW.total("milliseconds");

/**
 * What the sign-up tab sends with its begin. Both keys are on the log
 * redaction deny-list, so either object is safe to pass to a logger whole.
 */
export interface EmailVerificationInput {
  /** The hidden field's value: `<EVT>~<KB-JWT>`. */
  readonly emailVerificationToken: string;
  /** What the nonce route gave the tab; the form's nonce is its hash. */
  readonly nonceSecret: string;
}

/** A nonce for the sign-up form, and the secret the tab keeps. */
export interface EmailVerificationNonce {
  readonly nonce: string;
  readonly nonceSecret: string;
}

/** What one check found; `claim` is what the caller claims, once, for a verified token. */
export interface CheckedToken {
  readonly outcome: EmailVerificationTokenOutcome;
  readonly claim?: { readonly key: string; readonly ttl: Temporal.Duration };
}

const refused = (outcome: EmailVerificationTokenOutcome): CheckedToken => ({ outcome });

const b64urlSha256 = (value: string): string =>
  createHash("sha256").update(value).digest("base64url");

/** The form's nonce for a nonce secret: its SHA-256, base64url. */
export const nonceOf = (nonceSecret: string): string => b64urlSha256(nonceSecret);

const ASCII_EMAIL_RE = /^[\x21-\x3f\x41-\x7e]+@[a-z0-9.-]+$/i;

function algorithmsFor(jwk: JsonObject): readonly string[] {
  if (jwk.kty === "OKP" && jwk.crv === "Ed25519") return ["Ed25519", "EdDSA"];
  if (jwk.kty === "EC" && jwk.crv === "P-256") return ["ES256"];
  if (jwk.kty === "AKP" && isMldsaAlgorithm(jwk.alg)) return [jwk.alg];
  return [];
}

const stringOf = (value: JsonValue | undefined): string | undefined =>
  typeof value === "string" ? value : undefined;

async function verifiesUnder(
  jws: string,
  jwk: JsonObject,
  alg: string,
  allowed: readonly string[],
): Promise<boolean> {
  if (!allowed.includes(alg)) return false;
  const suits = algorithmsFor(jwk);
  if (!suits.includes(alg)) return false;
  const keyAlg = stringOf(jwk.alg);
  if (keyAlg !== undefined && !suits.includes(keyAlg)) return false;
  let publicKey: JWK;
  if (jwk.kty === "AKP") {
    if (jwk.priv !== undefined) return false;
    const pub = stringOf(jwk.pub);
    if (!pub) return false;
    publicKey = { kty: "AKP", alg, pub } as JWK;
  } else {
    if (jwk.d !== undefined) return false;
    publicKey = { kty: stringOf(jwk.kty), crv: stringOf(jwk.crv), x: stringOf(jwk.x) };
    const y = stringOf(jwk.y);
    if (y !== undefined) publicKey.y = y;
  }
  try {
    const key = await importJWK(publicKey, alg);
    await compactVerify(jws, key, { algorithms: [alg] });
    return true;
  } catch {
    return false;
  }
}

const iatInRange = (iat: JsonValue | undefined, nowMs: number): boolean =>
  typeof iat === "number" &&
  Number.isFinite(iat) &&
  iat * 1000 <= nowMs + SKEW_MS &&
  iat * 1000 >= nowMs - WINDOW_MS;

const segment = (part: string | undefined): JsonObject | null => {
  if (!part) return null;
  try {
    const value = parseJson(Buffer.from(part, "base64url").toString("utf8"));
    return isJsonObject(value) ? value : null;
  } catch {
    return null;
  }
};

const decode = (jwt: string): { header: JsonObject; payload: JsonObject } | null => {
  const parts = jwt.split(".");
  if (parts.length !== 3) return null;
  const header = segment(parts[0]);
  const payload = segment(parts[1]);
  return header && payload ? { header, payload } : null;
};

export interface CheckArgs extends EmailVerificationInput {
  /** The sign-up address, lowercased. */
  readonly email: string;
  /** The origin the browser bound the token to: the sign-up page's. */
  readonly audience: string;
  readonly network: IssuerNetwork;
  readonly serverMac: ServerMac;
  readonly now: Temporal.Instant;
  readonly signal: AbortSignal;
  /** Allowed JWS algorithms for both the EVT and KB-JWT. Defaults to classical set. */
  readonly allowedAlgorithms?: readonly string[];
}

async function issuerKeys(
  domain: string,
  iss: string,
  network: IssuerNetwork,
  signal: AbortSignal,
): Promise<JsonObject[]> {
  const records = (await network.txt(`_email-verification.${domain}`, signal)).filter((r) =>
    r.startsWith("iss="),
  );
  if (records.length !== 1) throw new IssuerLookupError("issuer", "not one issuer record");
  const host = records[0]!.slice("iss=".length).trim().toLowerCase();
  if (!isLookupHost(host)) throw new IssuerLookupError("issuer", "record names no host");
  const issuer = `https://${host}`;
  if (iss !== issuer && iss !== host) throw new IssuerLookupError("issuer", "token names another");
  const metadata = await network.json(`${issuer}/.well-known/email-verification`, signal);
  if (metadata.issuer !== issuer) throw new IssuerLookupError("issuer", "metadata names another");
  if (typeof metadata.jwks_uri !== "string") throw new IssuerLookupError("issuer", "no jwks_uri");
  const jwks = await network.json(metadata.jwks_uri, signal);
  if (!Array.isArray(jwks.keys)) throw new IssuerLookupError("issuer", "no key set");
  return jwks.keys.filter(isJsonObject);
}

/**
 * Checks a token. Local checks run first, so a token that fails one costs no
 * lookup. The lookups end when `signal` aborts, whether or not the network
 * answers. Every refusal is an outcome; nothing here throws.
 */
export async function checkEmailVerificationToken(args: CheckArgs): Promise<CheckedToken> {
  const { emailVerificationToken: token, nonceSecret, email, audience, network } = args;
  const { serverMac, now, signal } = args;

  if (token.length === 0 || token.length > EMAIL_VERIFICATION_TOKEN_MAX) {
    return refused("malformed");
  }
  const parts = token.split("~");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return refused("malformed");
  const [evtJwt = "", kbJwt = ""] = parts;
  const evt = decode(evtJwt);
  const kb = decode(kbJwt);
  if (!evt || !kb) return refused("malformed");

  const allowed = args.allowedAlgorithms ?? DEFAULT_EMAIL_VERIFICATION_ALGORITHMS;
  if (allowed.length === 0) return refused("malformed");

  const evtAlg = evt.header.alg;
  if (typeof evtAlg !== "string" || !allowed.includes(evtAlg)) {
    return refused("malformed");
  }
  if (evt.header.typ !== "evt+jwt" && evt.header.typ !== "evp-sd-jwt") return refused("malformed");
  const kbAlg = kb.header.alg;
  if (kb.header.typ !== "kb+jwt" || typeof kbAlg !== "string" || !allowed.includes(kbAlg)) {
    return refused("malformed");
  }
  const claims = evt.payload;
  const cnf = isJsonObject(claims.cnf) && isJsonObject(claims.cnf.jwk) ? claims.cnf.jwk : null;
  if (
    typeof claims.iss !== "string" ||
    typeof claims.email !== "string" ||
    claims.email_verified !== true ||
    cnf === null
  ) {
    return refused("malformed");
  }

  if (!ASCII_EMAIL_RE.test(email) || !ASCII_EMAIL_RE.test(claims.email)) return refused("email");
  if (claims.email.toLowerCase() !== email) return refused("email");

  const opened = serverMac.openEmailVerificationNonce(nonceSecret, now);
  if (!opened.ok) return refused(opened.reason === "expired" ? "expired" : "binding");
  const binding = kb.payload;
  if (binding.aud !== audience) return refused("binding");
  if (binding.nonce !== nonceOf(nonceSecret)) return refused("binding");
  if (binding.sd_hash !== b64urlSha256(`${evtJwt}~`)) return refused("binding");

  const nowMs = now.epochMilliseconds;
  if (!iatInRange(claims.iat, nowMs) || !iatInRange(binding.iat, nowMs)) return refused("expired");
  if (claims.exp !== undefined) {
    if (typeof claims.exp !== "number" || claims.exp * 1000 <= nowMs - SKEW_MS) {
      return refused("expired");
    }
  }

  if (!(await verifiesUnder(kbJwt, cnf, kbAlg, allowed))) return refused("binding");

  const domain = email.slice(email.lastIndexOf("@") + 1);
  let keys: JsonObject[];
  try {
    keys = await untilAborted(issuerKeys(domain, claims.iss, network, signal), signal);
  } catch (e) {
    return refused(e instanceof IssuerLookupError ? e.outcome : "unavailable");
  }

  const kid = evt.header.kid;
  const candidates = (typeof kid === "string" ? keys.filter((k) => k.kid === kid) : keys).slice(
    0,
    MAX_KEYS_TRIED,
  );
  let signed = false;
  for (const key of candidates) {
    // oxlint-disable-next-line no-await-in-loop -- stops at the first key that verifies
    if (await verifiesUnder(evtJwt, key, evtAlg, allowed)) {
      signed = true;
      break;
    }
  }
  if (!signed) return refused("signature");

  return {
    outcome: "verified",
    claim: {
      key: opened.nonce,
      ttl: duration({
        milliseconds: Math.max(1, opened.expiresAt.epochMilliseconds - nowMs),
      }).add(EMAIL_VERIFICATION_SKEW),
    },
  };
}

export function createEmailVerificationModule(ctx: AuthContext) {
  const { config, serverMac, nonceClaims } = ctx;

  const mintNonce = (): EmailVerificationNonce | null => {
    if (!config.emailVerification) return null;
    const nonceSecret = serverMac.mintEmailVerificationNonce(
      clockNow().add(EMAIL_VERIFICATION_WINDOW),
    );
    return { nonce: nonceOf(nonceSecret), nonceSecret };
  };

  // DEFER: the outcome counter reaches no exporter until englishstreetventures/osn#501 lands.
  const verify = (email: string, input: EmailVerificationInput): Effect.Effect<boolean> =>
    Effect.gen(function* () {
      const settings = config.emailVerification;
      if (!settings) return false;
      const budget = AbortSignal.timeout(EMAIL_VERIFICATION_BUDGET.total("milliseconds"));
      const checked = yield* Effect.promise(() =>
        untilAborted(
          checkEmailVerificationToken({
            emailVerificationToken: input.emailVerificationToken,
            nonceSecret: input.nonceSecret,
            email,
            audience: frontendOrigin(config),
            network: settings.network,
            serverMac,
            now: clockNow(),
            signal: budget,
          }),
          budget,
        ).catch((): CheckedToken => refused("unavailable")),
      );
      let outcome = checked.outcome;
      if (outcome === "verified" && checked.claim) {
        const { key, ttl } = checked.claim;
        const won = yield* storeCall(nonceClaims, "claim", () => nonceClaims.claim(key, ttl)).pipe(
          Effect.catch(() => Effect.succeed(null)),
        );
        outcome = won === true ? "verified" : won === false ? "replayed" : "unavailable";
      }
      metricEmailVerificationToken(outcome);
      yield* Effect.annotateCurrentSpan({ outcome });
      return outcome === "verified";
    }).pipe(Effect.withSpan("auth.email_verification.verify"));

  return { mintNonce, verify };
}

export type EmailVerificationModule = ReturnType<typeof createEmailVerificationModule>;

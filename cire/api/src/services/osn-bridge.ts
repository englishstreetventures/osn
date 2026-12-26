import { importKeyFromJwk, signArcToken } from "@shared/crypto/jwk";
import { Temporal } from "@shared/temporal";

const ARC_ISSUER = "cire-api";
const ARC_AUDIENCE = "osn-api";
const ARC_SCOPE = "graph:read";
const ARC_RESOLVE_ACCOUNT_SCOPE = "graph:resolve-account";
const ARC_ORG_READ_SCOPE = "org:read";
const ARC_ACCOUNT_EMAIL_SCOPE = "account:email-read";
const ARC_STEP_UP_SCOPE = "step-up:verify";
/**
 * How long a call waits for osn-api before giving up: a co-host add's handle
 * lookup and block check, the autocomplete's two searches, and the two
 * organisation lookups. Giving up refuses the add (the organiser is asked to
 * try again), leaves that source out of the suggestions, or answers no role and
 * no organisations, so the bound sits far above a normal answer; it exists so a
 * hung osn-api cannot hold the request open.
 */
export const OSN_LOOKUP_TIMEOUT_MS = 5_000;

const MAX_EMAIL_IDS_PER_CALL = 100;

const MAX_EMAIL_CALLS_IN_FLIGHT = 4;

/** Outcome of resolving an OSN profile id to its owning account id. */
export type OsnAccountResolution =
  | { readonly ok: true; readonly accountId: string }
  | { readonly ok: false; readonly reason: "profile_not_found" };

/**
 * Resolves the OSN access-token `sub` (a profile id, `usr_*`) to the OSN
 * account id (`acc_*`) that owns it. Returns `{ ok: false }` when osn-api
 * reports the profile does not exist; throws on any transport/infra failure
 * so the caller can distinguish "not found" from "osn unavailable".
 */
export type OsnAccountResolver = (
  profileId: string,
  options?: { signal?: AbortSignal },
) => Promise<OsnAccountResolution>;

export interface ArcResolverConfig {
  /** Base URL of osn-api (no trailing slash), e.g. `https://api.osn.example`. */
  osnApiUrl: string;
  /** cire-api's ARC signing key, already imported from its JWK. */
  arcPrivateKey: CryptoKey;
  /** The `kid` matching the public key registered with osn-api. */
  arcKeyId: string;
}

/**
 * Builds an {@link OsnAccountResolver} backed by a real ARC-authenticated call
 * to `GET /graph/internal/profile-account`. account id is account-level
 * (not profile-level) so any of a user's OSN profiles can later surface the
 * linked invitation in Pulse.
 */
export function createArcAccountResolver(config: ArcResolverConfig): OsnAccountResolver {
  const base = config.osnApiUrl.replace(/\/+$/, "");

  return async (profileId, options) => {
    const token = await signArcToken(config.arcPrivateKey, {
      iss: ARC_ISSUER,
      aud: ARC_AUDIENCE,
      scope: ARC_RESOLVE_ACCOUNT_SCOPE,
      kid: config.arcKeyId,
    });

    const res = await fetch(
      `${base}/graph/internal/profile-account?profileId=${encodeURIComponent(profileId)}`,
      { headers: { authorization: `ARC ${token}` }, signal: options?.signal },
    );

    if (res.status === 404) {
      return { ok: false, reason: "profile_not_found" };
    }
    if (!res.ok) {
      throw new Error(`osn-api GET /graph/internal/profile-account returned ${res.status}`);
    }

    const data = (await res.json()) as { accountId?: unknown };
    if (typeof data.accountId !== "string" || data.accountId.length === 0) {
      throw new Error("osn-api profile-account response missing accountId");
    }
    return { ok: true, accountId: data.accountId };
  };
}

export interface AccountResolverCacheOptions {
  /** How long a resolved account is reused. Default five minutes. */
  ttlMs?: number;
  /** Most profiles held at once; the oldest entry goes first. Default 1000. */
  maxEntries?: number;
  /** Clock, for tests. */
  now?: () => number;
}

/**
 * Fronts `resolve` with a cache of resolved accounts, keyed by profile id. A
 * profile's owning account does not change, so a repeat lookup — every
 * restore of a household whose member is linked from another profile — is
 * answered without signing a token or calling osn-api. Only `ok` results are
 * kept: a profile osn-api does not know, or a failed call, is asked again next
 * time. Calls in flight are not shared, so one caller's abort never cancels
 * another's lookup. The cache lives as long as the returned function — one
 * Worker isolate when built with the app.
 */
export function cacheAccountResolver(
  resolve: OsnAccountResolver,
  options: AccountResolverCacheOptions = {},
): OsnAccountResolver {
  const ttlMs = options.ttlMs ?? 5 * 60_000;
  const maxEntries = options.maxEntries ?? 1000;
  const now = options.now ?? (() => Temporal.Now.instant().epochMilliseconds);
  const entries = new Map<string, { accountId: string; expiresAt: number }>();

  return async (profileId, callOptions) => {
    const hit = entries.get(profileId);
    if (hit) {
      if (hit.expiresAt > now()) return { ok: true, accountId: hit.accountId };
      entries.delete(profileId);
    }
    const resolution = await resolve(profileId, callOptions);
    if (resolution.ok) {
      if (entries.size >= maxEntries) {
        const oldest = entries.keys().next();
        if (!oldest.done) entries.delete(oldest.value);
      }
      entries.set(profileId, { accountId: resolution.accountId, expiresAt: now() + ttlMs });
    }
    return resolution;
  };
}

/**
 * Builds the resolver from raw env material (JWK string + kid + base URL),
 * importing the ES256 private key. Returns `null` when any piece is absent so
 * a deployment without the ARC secret simply has account-linking disabled
 * (the POST endpoint then answers 503) rather than failing to boot — linking
 * is an additive, opt-in surface.
 */
export async function createAccountResolverFromEnv(env: {
  osnApiUrl?: string;
  arcPrivateKeyJwk?: string;
  arcKeyId?: string;
}): Promise<OsnAccountResolver | null> {
  if (!env.osnApiUrl || !env.arcPrivateKeyJwk || !env.arcKeyId) {
    return null;
  }
  const arcPrivateKey = await importKeyFromJwk(env.arcPrivateKeyJwk).catch(() => null);
  if (!arcPrivateKey) return null;
  return createArcAccountResolver({
    osnApiUrl: env.osnApiUrl,
    arcPrivateKey,
    arcKeyId: env.arcKeyId,
  });
}

/** Outcome of resolving an OSN handle (e.g. `@alice`) to a profile id. */
export type OsnHandleResolution =
  | { readonly ok: true; readonly profileId: string; readonly handle: string }
  | { readonly ok: false; readonly reason: "profile_not_found" };

/**
 * Resolves an OSN handle (`@alice` / `alice`) to its profile id (`usr_*`).
 * Returns `{ ok: false }` when osn-api reports no such handle, or one of a
 * profile that is not its account's main one, which cannot open Cire; throws on any
 * transport/infra failure so the caller can distinguish "not found" from "osn
 * unavailable". osn-api owns handle normalisation (strips `@`, lowercases) —
 * cire passes the raw handle through.
 */
export type OsnHandleResolver = (handle: string) => Promise<OsnHandleResolution>;

/** How long one co-host call to osn-api may take; see {@link OSN_LOOKUP_TIMEOUT_MS}. */
export interface LookupTimeoutConfig {
  /** Milliseconds before the call is aborted and throws. Default {@link OSN_LOOKUP_TIMEOUT_MS}. */
  timeoutMs?: number;
}

/**
 * Builds an {@link OsnHandleResolver} backed by a real ARC-authenticated call
 * to `GET /graph/internal/profile-by-handle`, signed with `graph:read`. Each
 * call is aborted, and throws, once `timeoutMs` passes. An answer that does not
 * say whether the profile is the main one is taken for one that is: osn-api may
 * be older than this Worker for a few minutes of a release.
 */
export function createArcHandleResolver(
  config: ArcResolverConfig & LookupTimeoutConfig,
): OsnHandleResolver {
  const base = config.osnApiUrl.replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? OSN_LOOKUP_TIMEOUT_MS;

  return async (handle) => {
    const token = await signArcToken(config.arcPrivateKey, {
      iss: ARC_ISSUER,
      aud: ARC_AUDIENCE,
      scope: ARC_SCOPE,
      kid: config.arcKeyId,
    });

    const res = await fetch(
      `${base}/graph/internal/profile-by-handle?handle=${encodeURIComponent(handle)}`,
      { headers: { authorization: `ARC ${token}` }, signal: AbortSignal.timeout(timeoutMs) },
    );

    if (res.status === 404) {
      return { ok: false, reason: "profile_not_found" };
    }
    if (!res.ok) {
      throw new Error(`osn-api GET /graph/internal/profile-by-handle returned ${res.status}`);
    }

    const data = (await res.json()) as {
      profileId?: unknown;
      handle?: unknown;
      isMain?: unknown;
    };
    if (typeof data.profileId !== "string" || data.profileId.length === 0) {
      throw new Error("osn-api profile-by-handle response missing profileId");
    }
    if (data.isMain === false) return { ok: false, reason: "profile_not_found" };
    return {
      ok: true,
      profileId: data.profileId,
      handle: typeof data.handle === "string" ? data.handle : handle,
    };
  };
}

/**
 * Builds the handle resolver from raw env material — the sibling of
 * {@link createAccountResolverFromEnv}. Returns `null` when any piece is absent
 * so a deployment without the ARC key simply has co-host-by-handle disabled
 * (the add-host POST then answers 503), never failing to boot.
 */
export async function createHandleResolverFromEnv(env: {
  osnApiUrl?: string;
  arcPrivateKeyJwk?: string;
  arcKeyId?: string;
}): Promise<OsnHandleResolver | null> {
  if (!env.osnApiUrl || !env.arcPrivateKeyJwk || !env.arcKeyId) {
    return null;
  }
  const arcPrivateKey = await importKeyFromJwk(env.arcPrivateKeyJwk).catch(() => null);
  if (!arcPrivateKey) return null;
  return createArcHandleResolver({
    osnApiUrl: env.osnApiUrl,
    arcPrivateKey,
    arcKeyId: env.arcKeyId,
  });
}

/**
 * Whether either of two OSN profiles has blocked the other — the question the
 * co-host add asks before seating anyone. Throws on a transport failure, a
 * timeout, any error status, and an answer that is not a plain `true` or
 * `false`, so a caller that must refuse on a block can refuse when it cannot
 * tell: an unreadable answer never reads as "no block".
 */
export type OsnBlockCheck = (profileA: string, profileB: string) => Promise<boolean>;

/**
 * Builds an {@link OsnBlockCheck} backed by a real ARC-authenticated call to
 * `GET /graph/internal/either-blocked`, signed with `graph:read`. Each call is
 * aborted, and throws, once `timeoutMs` passes.
 */
export function createArcBlockCheck(
  config: ArcResolverConfig & LookupTimeoutConfig,
): OsnBlockCheck {
  const base = config.osnApiUrl.replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? OSN_LOOKUP_TIMEOUT_MS;

  return async (profileA, profileB) => {
    const token = await signArcToken(config.arcPrivateKey, {
      iss: ARC_ISSUER,
      aud: ARC_AUDIENCE,
      scope: ARC_SCOPE,
      kid: config.arcKeyId,
    });

    const res = await fetch(
      `${base}/graph/internal/either-blocked?profileA=${encodeURIComponent(profileA)}&profileB=${encodeURIComponent(profileB)}`,
      { headers: { authorization: `ARC ${token}` }, signal: AbortSignal.timeout(timeoutMs) },
    );
    if (!res.ok) {
      throw new Error(`osn-api GET /graph/internal/either-blocked returned ${res.status}`);
    }

    const data = (await res.json()) as { blocked?: unknown } | null;
    if (typeof data?.blocked !== "boolean") {
      throw new Error("osn-api either-blocked response missing blocked");
    }
    return data.blocked;
  };
}

/**
 * Builds the block check from raw env material — the sibling of
 * {@link createHandleResolverFromEnv}, from the same three values. Returns
 * `null` when any piece is absent or the key does not import; the add-host
 * POST then answers 503, so no seat is ever granted unchecked.
 */
export async function createBlockCheckFromEnv(env: {
  osnApiUrl?: string;
  arcPrivateKeyJwk?: string;
  arcKeyId?: string;
}): Promise<OsnBlockCheck | null> {
  if (!env.osnApiUrl || !env.arcPrivateKeyJwk || !env.arcKeyId) return null;
  const arcPrivateKey = await importKeyFromJwk(env.arcPrivateKeyJwk).catch(() => null);
  if (!arcPrivateKey) return null;
  return createArcBlockCheck({
    osnApiUrl: env.osnApiUrl,
    arcPrivateKey,
    arcKeyId: env.arcKeyId,
  });
}

/** Display metadata for a single OSN profile, surfaced to the organiser portal. */
export interface OsnProfileDisplay {
  readonly handle: string;
  readonly displayName: string | null;
  /** The profile's photo, only ever an https URL on one of musubi's own hosts:
   *  every member's browser loads it as an image. `null` when the profile has
   *  none, or osn-api sent anything else. */
  readonly avatarUrl: string | null;
}

const PLACEHOLDER_HANDLE = "deleted_";

/**
 * The handle to show for a person, or `null` where osn-api answers a
 * placeholder it reserves (`DELETED_HANDLE_PREFIX`): that is nobody's name, and
 * is built from an id no reader is given.
 */
export function shownHandle(display: OsnProfileDisplay): string | null {
  return display.handle.startsWith(PLACEHOLDER_HANDLE) ? null : display.handle;
}

/** What to call a person in a line of text: their display name, else their
 *  `@handle`, else `null` where there is nothing to show ({@link shownHandle}). */
export function shownName(display: OsnProfileDisplay): string | null {
  if (display.displayName) return display.displayName;
  const handle = shownHandle(display);
  return handle ? `@${handle}` : null;
}

const AVATAR_URL_MAX = 2048;

function allowedAvatarUrl(value: unknown, origins: readonly string[]): string | null {
  if (typeof value !== "string" || value.length > AVATAR_URL_MAX) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const allowed =
    url.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    origins.includes(url.origin);
  return allowed ? value : null;
}

function originsOf(url: string | undefined): string[] {
  try {
    return [new URL(url ?? "").origin];
  } catch {
    return [];
  }
}

/**
 * Batch-resolves a set of OSN profile ids (`usr_*`) to their display metadata
 * (handle, display name and photo). Returns a `Map<profileId, display>` keyed by the id
 * osn-api echoed back; ids osn-api doesn't recognise are simply absent from the
 * map. FAIL-SOFT: any transport/infra failure (osn-api down / 5xx / malformed
 * body) resolves to an EMPTY map, never a throw — the host list then degrades
 * to showing the raw profile id rather than 500ing. This is the deliberate
 * difference from the handle/account resolvers (which throw so the add-host
 * flow can distinguish "not found" from "osn unavailable"): listing hosts must
 * never fail just because the display lookup is unavailable. `unanswered` is
 * called when that is why an id is absent, which the map alone does not say.
 */
export type OsnProfileDisplayResolver = (
  profileIds: readonly string[],
  options?: { signal?: AbortSignal; unanswered?: () => void },
) => Promise<Map<string, OsnProfileDisplay>>;

/**
 * Builds an {@link OsnProfileDisplayResolver} backed by a real ARC-authenticated
 * call to `POST /graph/internal/profile-displays`. Same key + `graph:read` scope
 * as the handle/account resolvers, so a deployment that has the ARC key
 * registered automatically gets host-handle display too. The call is aborted
 * by the caller's `signal`, or once `OSN_LOOKUP_TIMEOUT_MS` passes without one.
 */
export function createArcProfileDisplayResolver(
  config: ArcResolverConfig & {
    /** The origins a photo URL may name; one on any other host is dropped. */
    avatarOrigins: readonly string[];
  },
): OsnProfileDisplayResolver {
  const base = config.osnApiUrl.replace(/\/+$/, "");

  return async (profileIds, options) => {
    if (profileIds.length === 0) return new Map();
    const unanswered = () => {
      options?.unanswered?.();
      return new Map<string, OsnProfileDisplay>();
    };

    try {
      const token = await signArcToken(config.arcPrivateKey, {
        iss: ARC_ISSUER,
        aud: ARC_AUDIENCE,
        scope: ARC_SCOPE,
        kid: config.arcKeyId,
      });

      const res = await fetch(`${base}/graph/internal/profile-displays`, {
        method: "POST",
        headers: { authorization: `ARC ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ profileIds: [...profileIds] }),
        signal: options?.signal ?? AbortSignal.timeout(OSN_LOOKUP_TIMEOUT_MS),
      });

      if (!res.ok) return unanswered();

      const data = (await res.json()) as {
        profiles?: { id?: unknown; handle?: unknown; displayName?: unknown; avatarUrl?: unknown }[];
      };
      if (!Array.isArray(data.profiles)) return unanswered();

      const map = new Map<string, OsnProfileDisplay>();
      for (const p of data.profiles) {
        if (typeof p.id !== "string" || typeof p.handle !== "string") continue;
        map.set(p.id, {
          handle: p.handle,
          displayName: typeof p.displayName === "string" ? p.displayName : null,
          avatarUrl: allowedAvatarUrl(p.avatarUrl, config.avatarOrigins),
        });
      }
      return map;
    } catch {
      return unanswered();
    }
  };
}

export interface ProfileDisplayCacheOptions {
  /** How long an answer about a profile is reused. Default five minutes. */
  ttlMs?: number;
  /** Most profiles held at once; the oldest entry goes first. Default 500. */
  maxEntries?: number;
  /** Clock, for tests. */
  now?: () => number;
}

/**
 * Fronts `resolve` with a cache of resolved names and photos, keyed by profile
 * id: only the ids it does not hold, or holds past `ttlMs`, are sent to
 * osn-api, and the answer merges both. A name rarely changes, and a rename
 * publishes nothing, so no open view refreshes one at once anyway; a cached
 * one is at most `ttlMs` old.
 *
 * It holds what osn-api says a profile looks like and nothing else — no seat,
 * role, scope or wedding — and a caller asks it only for the people it has
 * already decided to show, so nothing it holds decides who sees what. That
 * osn-api knows no such profile is kept as a name is; a call that failed, or
 * that says it was `unanswered`, is made again next time, and both still reach
 * the caller. The caller's `signal` goes to `resolve`. The cache lives as long
 * as the returned function — one Worker isolate when built with the app.
 */
export function cacheProfileDisplayResolver(
  resolve: OsnProfileDisplayResolver,
  options: ProfileDisplayCacheOptions = {},
): OsnProfileDisplayResolver {
  const ttlMs = options.ttlMs ?? 5 * 60_000;
  const maxEntries = options.maxEntries ?? 500;
  const now = options.now ?? (() => Temporal.Now.instant().epochMilliseconds);
  const entries = new Map<string, { display: OsnProfileDisplay | null; expiresAt: number }>();

  return async (profileIds, lookup) => {
    const answer = new Map<string, OsnProfileDisplay>();
    const missing: string[] = [];
    for (const id of profileIds) {
      const hit = entries.get(id);
      if (!hit || hit.expiresAt <= now()) missing.push(id);
      else if (hit.display) answer.set(id, hit.display);
    }
    if (missing.length === 0) return answer;
    let answered = true;
    const resolved = await resolve(missing, {
      ...lookup,
      unanswered: () => {
        answered = false;
        lookup?.unanswered?.();
      },
    });
    const told = answered ? missing : missing.filter((id) => resolved.has(id));
    for (const id of told) {
      const display = resolved.get(id) ?? null;
      entries.delete(id);
      if (entries.size >= maxEntries) {
        const oldest = entries.keys().next();
        if (!oldest.done) entries.delete(oldest.value);
      }
      entries.set(id, { display, expiresAt: now() + ttlMs });
      if (display) answer.set(id, display);
    }
    return answer;
  };
}

/**
 * Builds the profile-display resolver from raw env material — the sibling of
 * {@link createHandleResolverFromEnv}. Returns `null` when any piece is absent
 * so a deployment without the ARC key simply shows profile ids in the host list
 * (the fallback), never failing to boot. A present-but-invalid key degrades the
 * same way (disabled, ids shown) instead of throwing.
 */
export async function createProfileDisplayResolverFromEnv(env: {
  osnApiUrl?: string;
  /** musubi serves profile photos from its identity host, the OIDC issuer: its
   *  origin is the one a photo may load from. Absent, no photo is passed on. */
  osnIssuerUrl?: string;
  arcPrivateKeyJwk?: string;
  arcKeyId?: string;
}): Promise<OsnProfileDisplayResolver | null> {
  if (!env.osnApiUrl || !env.arcPrivateKeyJwk || !env.arcKeyId) {
    return null;
  }
  const arcPrivateKey = await importKeyFromJwk(env.arcPrivateKeyJwk).catch(() => null);
  if (!arcPrivateKey) return null;
  return createArcProfileDisplayResolver({
    osnApiUrl: env.osnApiUrl,
    arcPrivateKey,
    arcKeyId: env.arcKeyId,
    avatarOrigins: originsOf(env.osnIssuerUrl),
  });
}

/** A single autocomplete suggestion surfaced to the organiser portal. */
export interface OsnHandleSuggestion {
  readonly profileId: string;
  readonly handle: string;
  readonly displayName: string | null;
}

/**
 * Suggests OSN profiles whose handle starts with `prefix`, for the add-co-host
 * autocomplete in the organiser portal. Returns the (already capped, ordered)
 * list osn-api produced. FAIL-SOFT: any short/empty prefix or transport/infra
 * failure (osn-api down / 5xx / malformed body / missing ARC key) resolves to an
 * EMPTY list, never a throw — an unavailable autocomplete simply suggests
 * nothing while the manual type-and-submit add path keeps working. This mirrors
 * the profile-display resolver (fail-soft) rather than the handle/account
 * resolvers (which throw to distinguish "not found" from "unavailable").
 *
 * `requesterId` is the signed-in organiser asking — the profile id `osnAuth()`
 * derived, never a value from the request. osn-api leaves out everyone with a
 * block against that profile, either way round, since the add would refuse
 * them.
 */
export type OsnHandleSearchResolver = (
  prefix: string,
  requesterId: string,
) => Promise<OsnHandleSuggestion[]>;

/**
 * Builds an {@link OsnHandleSearchResolver} backed by a real ARC-authenticated
 * call to `GET /graph/internal/profile-search`. Same key + `graph:read` scope as
 * the sibling resolvers, so a deployment that has the ARC key registered gets
 * handle autocomplete too. osn-api owns prefix normalisation, the min-length
 * floor, ordering, the result cap and the block filter — this forwards the raw
 * query and the requester.
 */
export function createArcHandleSearchResolver(
  config: ArcResolverConfig & LookupTimeoutConfig,
): OsnHandleSearchResolver {
  const base = config.osnApiUrl.replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? OSN_LOOKUP_TIMEOUT_MS;

  return async (prefix, requesterId) => {
    const empty: OsnHandleSuggestion[] = [];
    if (prefix.trim().length === 0) return empty;

    try {
      const token = await signArcToken(config.arcPrivateKey, {
        iss: ARC_ISSUER,
        aud: ARC_AUDIENCE,
        scope: ARC_SCOPE,
        kid: config.arcKeyId,
      });

      const res = await fetch(
        `${base}/graph/internal/profile-search?prefix=${encodeURIComponent(prefix)}&requesterId=${encodeURIComponent(requesterId)}`,
        { headers: { authorization: `ARC ${token}` }, signal: AbortSignal.timeout(timeoutMs) },
      );

      if (!res.ok) return empty;

      const data = (await res.json()) as {
        profiles?: { id?: unknown; handle?: unknown; displayName?: unknown }[];
      };
      if (!Array.isArray(data.profiles)) return empty;

      const out: OsnHandleSuggestion[] = [];
      for (const p of data.profiles) {
        if (typeof p.id !== "string" || typeof p.handle !== "string") continue;
        out.push({
          profileId: p.id,
          handle: p.handle,
          displayName: typeof p.displayName === "string" ? p.displayName : null,
        });
      }
      return out;
    } catch {
      return empty;
    }
  };
}

/**
 * Builds the handle-search resolver from raw env material — the sibling of
 * {@link createProfileDisplayResolverFromEnv}. Returns `null` when any piece is
 * absent so a deployment without the ARC key simply has co-host autocomplete
 * disabled (the search route then returns an empty list), never failing to boot.
 * A present-but-invalid key degrades the same way.
 */
export async function createHandleSearchResolverFromEnv(env: {
  osnApiUrl?: string;
  arcPrivateKeyJwk?: string;
  arcKeyId?: string;
}): Promise<OsnHandleSearchResolver | null> {
  if (!env.osnApiUrl || !env.arcPrivateKeyJwk || !env.arcKeyId) {
    return null;
  }
  const arcPrivateKey = await importKeyFromJwk(env.arcPrivateKeyJwk).catch(() => null);
  if (!arcPrivateKey) return null;
  return createArcHandleSearchResolver({
    osnApiUrl: env.osnApiUrl,
    arcPrivateKey,
    arcKeyId: env.arcKeyId,
  });
}

/**
 * What an organiser address lookup got back. `answered` is false when any call
 * to osn-api failed — a transport error, a non-2xx, a malformed body — so a
 * caller can tell "osn-api is down" from "osn-api has no address for these".
 * `emails` holds whatever the calls that did answer returned, keyed by profile
 * id, with an entry ONLY for the ids osn-api answered for.
 *
 * A missing entry from an answered call means "no mail", and nothing more: the
 * profile may not exist, its account may be mid-erasure, or it may have no
 * usable address, and the route deliberately does not say which.
 */
export interface OrganiserEmailAnswer {
  readonly answered: boolean;
  readonly emails: ReadonlyMap<string, string>;
}

/**
 * Resolves OSN profile ids (`usr_*`) to the email address osn-api holds for the
 * account that owns each. Never rejects: any transport or infra failure is
 * `answered: false`, so the callers — the RSVP digest, the owner notices and
 * the retention sweep's parting summary — never fail on an unreachable osn-api.
 */
export type OsnOrganiserEmailLookup = (
  profileIds: readonly string[],
) => Promise<OrganiserEmailAnswer>;

/**
 * Builds an {@link OsnOrganiserEmailLookup} backed by a real ARC-authenticated
 * call to `POST /internal/accounts/emails`, using the dedicated
 * `account:email-read` scope.
 */
export function createArcOrganiserEmailLookup(config: ArcResolverConfig): OsnOrganiserEmailLookup {
  const base = config.osnApiUrl.replace(/\/+$/, "");

  return async (profileIds) => {
    const ids = [...new Set(profileIds)];
    if (ids.length === 0) return { answered: true, emails: new Map() };

    let failed = false;
    try {
      const token = await signArcToken(config.arcPrivateKey, {
        iss: ARC_ISSUER,
        aud: ARC_AUDIENCE,
        scope: ARC_ACCOUNT_EMAIL_SCOPE,
        kid: config.arcKeyId,
      });

      const fetchChunk = async (chunk: string[]): Promise<[string, string][]> => {
        try {
          const res = await fetch(`${base}/internal/accounts/emails`, {
            method: "POST",
            headers: { authorization: `ARC ${token}`, "content-type": "application/json" },
            body: JSON.stringify({ profile_ids: chunk }),
          });
          if (!res.ok) {
            failed = true;
            return [];
          }
          const data = (await res.json()) as {
            emails?: { profile_id?: unknown; email?: unknown }[];
          };
          if (!Array.isArray(data.emails)) {
            failed = true;
            return [];
          }
          const pairs: [string, string][] = [];
          for (const row of data.emails) {
            if (typeof row.profile_id !== "string" || typeof row.email !== "string") continue;
            pairs.push([row.profile_id, row.email]);
          }
          return pairs;
        } catch {
          failed = true;
          return [];
        }
      };

      const chunks: string[][] = [];
      for (let i = 0; i < ids.length; i += MAX_EMAIL_IDS_PER_CALL) {
        chunks.push(ids.slice(i, i + MAX_EMAIL_IDS_PER_CALL));
      }
      const windows: string[][][] = [];
      for (let i = 0; i < chunks.length; i += MAX_EMAIL_CALLS_IN_FLIGHT) {
        windows.push(chunks.slice(i, i + MAX_EMAIL_CALLS_IN_FLIGHT));
      }
      const settled = await windows.reduce<Promise<[string, string][]>>(
        (chain, window) =>
          chain.then(async (pairs) => [
            ...pairs,
            ...(await Promise.all(window.map((chunk) => fetchChunk(chunk)))).flat(),
          ]),
        Promise.resolve<[string, string][]>([]),
      );
      return { answered: !failed, emails: new Map(settled) };
    } catch {
      return { answered: false, emails: new Map() };
    }
  };
}

/**
 * The organiser address lookup from raw env material, for the RSVP digest, the
 * owner notices and the retention sweep's parting summary — the sibling of
 * {@link createHandleSearchResolverFromEnv}. `null` when any piece is absent or
 * the key does not import, which means no digest, no owner notices and no
 * summary email from that app; it never fails to boot and never blocks a sweep.
 */
export async function createOrganiserEmailLookupFromEnv(env: {
  osnApiUrl?: string;
  arcPrivateKeyJwk?: string;
  arcKeyId?: string;
}): Promise<OsnOrganiserEmailLookup | null> {
  if (!env.osnApiUrl || !env.arcPrivateKeyJwk || !env.arcKeyId) return null;
  const arcPrivateKey = await importKeyFromJwk(env.arcPrivateKeyJwk).catch(() => null);
  if (!arcPrivateKey) return null;
  return createArcOrganiserEmailLookup({
    osnApiUrl: env.osnApiUrl,
    arcPrivateKey,
    arcKeyId: env.arcKeyId,
  });
}

/**
 * Suggests profiles from ONE organiser's own OSN connections, for the
 * add-co-host autocomplete. `prefix` is the raw typed fragment and may be
 * EMPTY — an empty query is meaningful here and returns the first page of the
 * organiser's connections, which is what lets the portal open its dropdown on
 * focus. Matching (handle prefix OR display-name substring), ordering and the
 * result cap all live in osn-api.
 *
 * FAIL-SOFT, exactly like {@link OsnHandleSearchResolver}: any transport/infra
 * failure resolves to an EMPTY list, never a throw. A wedding organiser with no
 * OSN connections and one whose osn-api is unreachable see the same thing — no
 * suggestions — and both can still type a handle by hand.
 */
export type OsnConnectionSearchResolver = (
  profileId: string,
  prefix: string,
) => Promise<OsnHandleSuggestion[]>;

/**
 * Builds an {@link OsnConnectionSearchResolver} backed by a real
 * ARC-authenticated call to `GET /graph/internal/connection-search`. Same key +
 * `graph:read` scope as the sibling resolvers, so a deployment that already has
 * the ARC key registered gets connection-aware autocomplete with no new grant.
 *
 * Note the deliberate absence of the "empty query ⇒ skip the call" shortcut that
 * {@link createArcHandleSearchResolver} has: there, an empty prefix has nothing
 * to match against the global namespace; here it is the on-focus case.
 */
export function createArcConnectionSearchResolver(
  config: ArcResolverConfig & LookupTimeoutConfig,
): OsnConnectionSearchResolver {
  const base = config.osnApiUrl.replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? OSN_LOOKUP_TIMEOUT_MS;

  return async (profileId, prefix) => {
    const empty: OsnHandleSuggestion[] = [];
    if (profileId.trim().length === 0) return empty;

    try {
      const token = await signArcToken(config.arcPrivateKey, {
        iss: ARC_ISSUER,
        aud: ARC_AUDIENCE,
        scope: ARC_SCOPE,
        kid: config.arcKeyId,
      });

      const res = await fetch(
        `${base}/graph/internal/connection-search?profileId=${encodeURIComponent(profileId)}&q=${encodeURIComponent(prefix)}`,
        { headers: { authorization: `ARC ${token}` }, signal: AbortSignal.timeout(timeoutMs) },
      );

      if (!res.ok) return empty;

      const data = (await res.json()) as {
        profiles?: { id?: unknown; handle?: unknown; displayName?: unknown }[];
      };
      if (!Array.isArray(data.profiles)) return empty;

      const out: OsnHandleSuggestion[] = [];
      for (const p of data.profiles) {
        if (typeof p.id !== "string" || typeof p.handle !== "string") continue;
        out.push({
          profileId: p.id,
          handle: p.handle,
          displayName: typeof p.displayName === "string" ? p.displayName : null,
        });
      }
      return out;
    } catch {
      return empty;
    }
  };
}

/**
 * Builds the connection-search resolver from raw env material — the sibling of
 * {@link createHandleSearchResolverFromEnv}. Returns `null` when any piece is
 * absent so a deployment without the ARC key simply falls back to the global
 * handle search (and, without that either, to manual typing), never failing to
 * boot. A present-but-invalid key degrades the same way.
 */
export async function createConnectionSearchResolverFromEnv(env: {
  osnApiUrl?: string;
  arcPrivateKeyJwk?: string;
  arcKeyId?: string;
}): Promise<OsnConnectionSearchResolver | null> {
  if (!env.osnApiUrl || !env.arcPrivateKeyJwk || !env.arcKeyId) {
    return null;
  }
  const arcPrivateKey = await importKeyFromJwk(env.arcPrivateKeyJwk).catch(() => null);
  if (!arcPrivateKey) return null;
  return createArcConnectionSearchResolver({
    osnApiUrl: env.osnApiUrl,
    arcPrivateKey,
    arcKeyId: env.arcKeyId,
  });
}

/** One organisation as osn-api's internal profile-orgs route reports it. */
export interface OsnOrgSummary {
  id: string;
  handle: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Lists the organisations a profile belongs to.
 * FAIL-SOFT: any transport/infra failure, or no answer within
 * {@link OSN_LOOKUP_TIMEOUT_MS}, resolves to an EMPTY array — the caller treats
 * an absent org list as "no org memberships" rather than propagating an error.
 * Mirrors {@link createArcProfileDisplayResolver}.
 *
 * Returns whole summaries, not bare ids: the vendor portal renders the org name
 * in its picker, and the portal can no longer read osn-api itself (it holds a
 * cire session cookie, not an OSN token), so this ARC call is the only source.
 * Callers that only need scoping ids map over the result.
 */
export type OsnProfileOrgsResolver = (profileId: string) => Promise<OsnOrgSummary[]>;

interface OsnOrgWire {
  id?: unknown;
  handle?: unknown;
  name?: unknown;
  description?: unknown;
  avatarUrl?: unknown;
  ownerId?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

function isOsnOrgWire(value: unknown): value is OsnOrgWire {
  return typeof value === "object" && value !== null;
}

function toOrgSummary(value: unknown): OsnOrgSummary | null {
  if (!isOsnOrgWire(value)) return null;
  if (
    typeof value.id !== "string" ||
    typeof value.handle !== "string" ||
    typeof value.name !== "string"
  ) {
    return null;
  }
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    id: value.id,
    handle: value.handle,
    name: value.name,
    description: str(value.description),
    avatarUrl: str(value.avatarUrl),
    ownerId: str(value.ownerId) ?? "",
    createdAt: str(value.createdAt) ?? "",
    updatedAt: str(value.updatedAt) ?? "",
  };
}

/**
 * Builds an {@link OsnProfileOrgsResolver} backed by a real ARC-authenticated
 * call to `GET /organisations/internal/profile-orgs`. Uses the `org:read`
 * scope (distinct from `graph:read`) — cire-api's registration must include
 * `org:read` in `allowedScopes` for this call to succeed.
 */
export function createArcProfileOrgsResolver(config: ArcResolverConfig): OsnProfileOrgsResolver {
  const base = config.osnApiUrl.replace(/\/+$/, "");

  return async (profileId) => {
    try {
      const token = await signArcToken(config.arcPrivateKey, {
        iss: ARC_ISSUER,
        aud: ARC_AUDIENCE,
        scope: ARC_ORG_READ_SCOPE,
        kid: config.arcKeyId,
      });

      const res = await fetch(
        `${base}/organisations/internal/profile-orgs?profileId=${encodeURIComponent(profileId)}`,
        {
          headers: { authorization: `ARC ${token}` },
          signal: AbortSignal.timeout(OSN_LOOKUP_TIMEOUT_MS),
        },
      );

      if (!res.ok) return [];

      const data = (await res.json()) as { organisations?: unknown };
      if (!Array.isArray(data.organisations)) return [];

      return (data.organisations as unknown[])
        .map(toOrgSummary)
        .filter((o): o is OsnOrgSummary => o !== null);
    } catch {
      return [];
    }
  };
}

/**
 * Builds the profile-orgs resolver from raw env material — the sibling of
 * {@link createOrgMembershipResolverFromEnv}. Returns the fail-soft default
 * (`() => Promise.resolve([])`) when any ARC piece is absent so a deployment
 * without the ARC key resolves every caller to "no orgs" — the vendor enquiry
 * list is then empty (fail-closed; never an unscoped cross-tenant scan) rather
 * than a 503 boot failure. A present-but-invalid key degrades the same way.
 */
export async function createProfileOrgsResolverFromEnv(env: {
  osnApiUrl?: string;
  arcPrivateKeyJwk?: string;
  arcKeyId?: string;
}): Promise<OsnProfileOrgsResolver> {
  const failSoft: OsnProfileOrgsResolver = () => Promise.resolve([]);
  if (!env.osnApiUrl || !env.arcPrivateKeyJwk || !env.arcKeyId) {
    return failSoft;
  }
  const arcPrivateKey = await importKeyFromJwk(env.arcPrivateKeyJwk).catch(() => null);
  if (!arcPrivateKey) return failSoft;
  return createArcProfileOrgsResolver({
    osnApiUrl: env.osnApiUrl,
    arcPrivateKey,
    arcKeyId: env.arcKeyId,
  });
}

/**
 * Resolves the role a profile holds in an organisation, or `null` when they
 * are not a member. FAIL-SOFT: any transport/infra failure, or no answer within
 * {@link OSN_LOOKUP_TIMEOUT_MS}, returns `null` — the caller treats a missing
 * role as "not a member / access denied" rather than propagating an error.
 */
export type OsnOrgMembershipResolver = (
  orgId: string,
  profileId: string,
) => Promise<"admin" | "member" | null>;

/**
 * Builds an {@link OsnOrgMembershipResolver} backed by a real ARC-authenticated
 * call to `GET /organisations/internal/membership`. Same `org:read` scope as
 * {@link createArcProfileOrgsResolver}.
 */
export function createArcOrgMembershipResolver(
  config: ArcResolverConfig,
): OsnOrgMembershipResolver {
  const base = config.osnApiUrl.replace(/\/+$/, "");

  return async (orgId, profileId) => {
    try {
      const token = await signArcToken(config.arcPrivateKey, {
        iss: ARC_ISSUER,
        aud: ARC_AUDIENCE,
        scope: ARC_ORG_READ_SCOPE,
        kid: config.arcKeyId,
      });

      const res = await fetch(
        `${base}/organisations/internal/membership?orgId=${encodeURIComponent(orgId)}&profileId=${encodeURIComponent(profileId)}`,
        {
          headers: { authorization: `ARC ${token}` },
          signal: AbortSignal.timeout(OSN_LOOKUP_TIMEOUT_MS),
        },
      );

      if (!res.ok) return null;

      const data = (await res.json()) as { role?: unknown };
      if (data.role === "admin" || data.role === "member") return data.role;
      return null;
    } catch {
      return null;
    }
  };
}

/**
 * Builds the org-membership resolver from raw env material — the sibling of
 * {@link createHandleSearchResolverFromEnv}. Returns the fail-soft default
 * (`() => Promise.resolve(null)`) when any ARC piece is absent so a deployment
 * without the ARC key simply denies all org-gated requests (fail-closed in
 * practice, since `null` from the resolver means "not a member"), never
 * failing to boot. A present-but-invalid key degrades the same way.
 *
 * Unlike the account/handle resolvers (which return `null` to signal "feature
 * disabled → 503"), this returns the null-resolver directly because 403
 * (not-a-member) is already the safe failure mode for org-gated routes — a
 * missing ARC key means no vendor portal access, not a 503 boot failure.
 */
export async function createOrgMembershipResolverFromEnv(env: {
  osnApiUrl?: string;
  arcPrivateKeyJwk?: string;
  arcKeyId?: string;
}): Promise<OsnOrgMembershipResolver> {
  const failSoft: OsnOrgMembershipResolver = () => Promise.resolve(null);
  if (!env.osnApiUrl || !env.arcPrivateKeyJwk || !env.arcKeyId) {
    return failSoft;
  }
  const arcPrivateKey = await importKeyFromJwk(env.arcPrivateKeyJwk).catch(() => null);
  if (!arcPrivateKey) return failSoft;
  return createArcOrgMembershipResolver({
    osnApiUrl: env.osnApiUrl,
    arcPrivateKey,
    arcKeyId: env.arcKeyId,
  });
}

/** What osn-api answered a begin: the request's id, or why it began none. */
export type OsnStepUpBegun =
  | { readonly ok: true; readonly requestId: string }
  | { readonly ok: false; readonly reason: "not_found" }
  | { readonly ok: false; readonly reason: "refused" };

/** What osn-api answered a verify: the account and every profile of it, or a refusal. */
export type OsnStepUpVerified =
  | { readonly ok: true; readonly accountId: string; readonly profileIds: string[] }
  | { readonly ok: false };

/**
 * The calls a host's removal of their Cire data makes to osn-api over ARC.
 * Each throws on a transport failure, a timeout or a 5xx, so the route can
 * tell "osn-api is unavailable" from a refusal.
 */
export interface OsnRemovalBridge {
  /** Begins an app step-up request for `profileId` (`POST /internal/step-up/requests`). */
  begin(input: {
    readonly profileId: string;
    /** Hex SHA-256 of the secret the asking browser's cookie holds. */
    readonly binding: string;
    /** Where Musubi sends the person back: the removal screen of the portal. */
    readonly returnTo: string;
  }): Promise<OsnStepUpBegun>;
  /** Verifies a confirmed request (`POST /internal/step-up/verify`); spends nothing. */
  verify(input: {
    readonly profileId: string;
    readonly requestId: string;
    readonly binding: string;
    readonly code: string;
  }): Promise<OsnStepUpVerified>;
  /** The account behind `profileId`: the cross-check of what verify answers. */
  readonly resolveAccount: OsnAccountResolver;
}

const REMOVAL_PURPOSE = "cire_app_delete";

export function createArcRemovalBridge(config: ArcResolverConfig): OsnRemovalBridge {
  const base = config.osnApiUrl.replace(/\/+$/, "");
  const post = async (path: string, body: unknown): Promise<Response> => {
    const token = await signArcToken(config.arcPrivateKey, {
      iss: ARC_ISSUER,
      aud: ARC_AUDIENCE,
      scope: ARC_STEP_UP_SCOPE,
      kid: config.arcKeyId,
    });
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { authorization: `ARC ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(OSN_LOOKUP_TIMEOUT_MS),
    });
    if (res.status >= 500) throw new Error(`osn-api POST ${path} returned ${res.status}`);
    return res;
  };

  return {
    async begin(input) {
      const res = await post("/internal/step-up/requests", {
        purpose: REMOVAL_PURPOSE,
        profile_id: input.profileId,
        binding: input.binding,
        return_to: input.returnTo,
      });
      if (res.status === 404) return { ok: false, reason: "not_found" };
      if (!res.ok) return { ok: false, reason: "refused" };
      const data = (await res.json()) as { request_id?: unknown };
      if (typeof data.request_id !== "string" || data.request_id.length === 0) {
        throw new Error("osn-api step-up request answer has no request_id");
      }
      return { ok: true, requestId: data.request_id };
    },
    async verify(input) {
      const res = await post("/internal/step-up/verify", {
        purpose: REMOVAL_PURPOSE,
        profile_id: input.profileId,
        request: { id: input.requestId, binding: input.binding, code: input.code },
      });
      if (!res.ok) return { ok: false };
      const data = (await res.json()) as {
        ok?: unknown;
        account_id?: unknown;
        profile_ids?: unknown;
      };
      if (data.ok !== true) return { ok: false };
      if (
        typeof data.account_id !== "string" ||
        !Array.isArray(data.profile_ids) ||
        !data.profile_ids.every((id): id is string => typeof id === "string")
      ) {
        throw new Error("osn-api step-up verify answer is outside its shape");
      }
      return { ok: true, accountId: data.account_id, profileIds: data.profile_ids };
    },
    resolveAccount: (() => {
      const resolve = createArcAccountResolver(config);
      return (profileId: string, options?: { signal?: AbortSignal }) =>
        resolve(profileId, {
          signal: options?.signal ?? AbortSignal.timeout(OSN_LOOKUP_TIMEOUT_MS),
        });
    })(),
  };
}

/**
 * The removal bridge from raw env material, the sibling of
 * {@link createOrganiserEmailLookupFromEnv}. `null` when any piece is absent or
 * the key does not import: the removal routes then answer 503, and nothing
 * else changes.
 */
export async function createRemovalBridgeFromEnv(env: {
  osnApiUrl?: string;
  arcPrivateKeyJwk?: string;
  arcKeyId?: string;
}): Promise<OsnRemovalBridge | null> {
  if (!env.osnApiUrl || !env.arcPrivateKeyJwk || !env.arcKeyId) return null;
  const arcPrivateKey = await importKeyFromJwk(env.arcPrivateKeyJwk).catch(() => null);
  if (!arcPrivateKey) return null;
  return createArcRemovalBridge({
    osnApiUrl: env.osnApiUrl,
    arcPrivateKey,
    arcKeyId: env.arcKeyId,
  });
}

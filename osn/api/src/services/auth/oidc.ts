import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import {
  accounts,
  oauthAuthorizationCodes,
  oauthClients,
  profileApps,
  users,
} from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { driverErrorText, rowsChanged } from "@shared/db-utils";
import type { Temporal } from "@shared/temporal";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  lte,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { Effect } from "effect";

import { commitNamedBatch } from "../../lib/batch";
import { now, toEpochSeconds } from "../../lib/clock";
import { metricOidcManageDataLinkRefused } from "../../metrics";
import { isClientUrlScheme, manageDataLink } from "./client-links";
import {
  AUTHORIZATION_CODE_TTL,
  AUTHORIZE_REQUEST_TTL,
  FIRST_PARTY_APPS,
  ID_TOKEN_TTL,
  isReservedOidcClientId,
  MAIN_PROFILE_APPS,
  MAX_OIDC_CLIENT_ROWS_PER_ACCOUNT,
  MAX_OIDC_CLIENTS_PER_ACCOUNT,
  OIDC_CLIENT_MAX_REDIRECT_URIS,
  OIDC_CLIENT_NAME_MAX_LENGTH,
  OIDC_CLIENT_URI_MAX_LENGTH,
  OIDC_MAX_AGE_CEILING,
  OIDC_PARAM_MAX_LENGTH,
  RESERVED_OIDC_CLIENT_NAMES,
} from "./constants";
import type { AuthContext } from "./context";
import { type CoordinationError, DatabaseError, OidcError, type OidcErrorCode } from "./errors";
import { genId, signJwt } from "./helpers";
import type { IdTokenClaims } from "./helpers";
import type { ProfilesModule } from "./profiles";
import { storeCall } from "./store-call";
import type { PendingAuthorizeRequest } from "./stores";

/** A relying party as the rest of the service sees it. */
export interface OidcClient {
  id: string;
  clientId: string;
  name: string;
  logoUrl: string | null;
  redirectUris: string[];
  clientSecretHash: string | null;
  sectorIdentifier: string;
  allowedScopes: string;
  isFirstParty: boolean;
  /**
   * What `profile_apps.app` holds for this client: the first-party app it
   * signs people in to, or its own client id when it names none.
   */
  appKey: string;
}

/**
 * The raw `/authorize` query, already pulled out of the URL. Every field is
 * exactly what the relying party sent — nothing here is trusted yet.
 */
export interface AuthorizeParams {
  clientId: string;
  redirectUri: string;
  responseType: string;
  scope: string | null;
  state: string | null;
  nonce: string | null;
  codeChallenge: string | null;
  codeChallengeMethod: string;
  prompt: string | null;
  /** Raw `max_age` query value — validated (digits, bounded) before use. */
  maxAge: string | null;
}

/** A request that has survived validation. Every field is safe to act on. */
export interface ValidatedAuthorizeRequest {
  client: OidcClient;
  redirectUri: string;
  scope: string;
  state: string | null;
  nonce: string | null;
  codeChallenge: string;
  /** Seconds, already parsed and bounded. Null when the client didn't ask. */
  maxAge: number | null;
}

/** The device's session as `/authorize` sees it: who, and since when. */
export interface AuthorizeSession {
  accountId: string;
  /** Unix seconds — when the person signed in on this device, i.e. the real auth_time. */
  authTime: number;
}

type AuthorizeValidation =
  | { kind: "ok"; request: ValidatedAuthorizeRequest; prompts: Set<string> }
  | {
      kind: "error";
      client: OidcClient;
      redirectUri: string;
      state: string | null;
      code: OidcErrorCode;
      description: string;
    };

type AuthorizeOutcome =
  | { kind: "code"; code: string }
  | {
      kind: "interaction";
      requestId: string;
      reason: "login" | "select_account" | "consent" | "create";
      bindingSecret: string;
    }
  | { kind: "error"; code: OidcErrorCode; description: string };

/** One profile of an account, and whether one app is on for it. */
export interface AccountProfileApp {
  profileId: string;
  /** Null while the app is off. Its scope is null when no `/authorize` turned it on. */
  enabled: { scope: string | null } | null;
}

/**
 * The account behind a session, as `/authorize` must treat it: gone, with
 * its deletion pending, or live with its profiles, the main one first and
 * then the oldest. For an app people sign in to as their main profile, that one alone.
 */
export type AuthorizingAccount =
  | { state: "gone" }
  | { state: "pending_deletion" }
  | { state: "live"; profiles: readonly AccountProfileApp[] };

/** What the sign-in page has to ask before one parked request is answered. */
export interface AuthorizeNeeds {
  /** Whether the person must choose a profile before anything is answered. */
  chooseProfile: boolean;
  /** The listed profiles an approval may name with no consent screen shown. */
  readyProfileIds: readonly string[];
}

/** The person's answer to a parked request. */
export interface DecisionInput {
  requestId: string;
  accountId: string;
  profileId: string;
  approved: boolean;
  /**
   * False when the approval came with no consent screen shown, which only a
   * profile in `AuthorizeNeeds.readyProfileIds` may do. Absent means true.
   */
  consentShown?: boolean;
  /** Unix seconds — when the person signed in to the session making the decision. */
  authTime: number;
  /** The binding cookie's value, or null when the browser sent none. */
  bindingSecret: string | null;
}

/** A refusal from a browser with no session: which request, and its binding. */
export interface DeclineInput {
  requestId: string;
  /** The binding cookie's value, or null when the browser sent none. */
  bindingSecret: string | null;
}

/** Where to send the browser next, plus whether this was a first-time link. */
export interface DecisionResult {
  redirectTo: string;
  isNewLink: boolean;
  /** For the consent-granted metric — meaningful only when `isNewLink`. */
  isFirstParty: boolean;
}

interface CodeProfile {
  id: string;
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  email: string;
  accountDeletedAt: number | null;
  grantedScope: string | null;
}

interface IssueCodeInput {
  clientId: string;
  accountId: string;
  profileId: string;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  nonce: string | null;
  authTime: number;
}

/** A token-endpoint request, already parsed out of the form body / auth header. */
export interface ExchangeInput {
  clientId: string;
  clientSecret: string | null;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}

/** What the token endpoint hands back on a successful exchange. */
interface OidcTokenResponse {
  access_token: string;
  id_token: string;
  token_type: "Bearer";
  expires_in: number;
  scope: string;
}

/**
 * A successful exchange plus the metric dimension the route needs, so the
 * route does not have to re-read the client purely to label a counter.
 */
export interface ExchangeResult {
  response: OidcTokenResponse;
  isFirstParty: boolean;
}

/** What `POST /oidc/clients` accepts, already shape-validated by TypeBox. */
export interface ClientRegistrationInput {
  ownerAccountId: string;
  name: string;
  redirectUris: string[];
  logoUrl: string | null;
  /** True mints a client secret (server-side RP); false is a public client. */
  confidential: boolean;
}

/** A registered client as shown to its owner. Never the secret hash. */
export interface OwnedClientSummary {
  clientId: string;
  name: string;
  logoUrl: string | null;
  redirectUris: string[];
  sectorIdentifier: string;
  /** True when a secret exists (confidential client). */
  confidential: boolean;
  createdAt: number;
  disabledAt: number | null;
}

/** The one-time registration response: summary plus the raw secret, once. */
export interface ClientRegistrationResult {
  client: OwnedClientSummary;
  /** Shown exactly once; only its SHA-256 is stored. Null for public clients. */
  clientSecret: string | null;
}

/** One row of the user-facing list of apps that are on: one per profile and app. */
export interface OidcConnectionSummary {
  clientId: string;
  /** Null only if the client row was hand-deleted out from under the connection. */
  clientName: string | null;
  logoUrl: string | null;
  profileId: string;
  /** Empty when no `/authorize` turned the app on. */
  scope: string;
  /** Unix seconds. */
  grantedAt: number;
  /** The app's own remove-my-data screen, only while it passes `manageDataLink`'s rule. */
  manageDataUrl: string | null;
}

const parseScope = (scope: string): string[] =>
  scope
    .split(/\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

function narrowScope(requested: string, allowed: string): string {
  const permitted = new Set(parseScope(allowed));
  const kept = parseScope(requested).filter((s) => permitted.has(s));
  return [...new Set(kept)].join(" ");
}

function scopeCovers(granted: string, requested: string): boolean {
  const have = new Set(parseScope(granted));
  return parseScope(requested).every((s) => have.has(s));
}

function mergeScope(a: string, b: string): string {
  return [...new Set([...parseScope(a), ...parseScope(b)])].join(" ");
}

/**
 * What the sign-in page must ask for `account` to answer `parked`. The context
 * route sends it and `completeAuthorization` enforces its `readyProfileIds`.
 */
export function authorizeNeeds(
  parked: Pick<PendingAuthorizeRequest, "scope" | "asksAccount" | "asksConsent">,
  client: Pick<OidcClient, "isFirstParty">,
  account: AuthorizingAccount | null,
): AuthorizeNeeds {
  if (account?.state !== "live") return { chooseProfile: false, readyProfileIds: [] };
  const asksAccount = parked.asksAccount ?? true;
  const asksConsent = parked.asksConsent ?? true;
  const { profiles } = account;
  const on = profiles.filter((profile) => profile.enabled !== null);
  const covered = on.filter((profile) => scopeCovers(profile.enabled?.scope ?? "", parked.scope));
  const ready = client.isFirstParty ? profiles : covered;
  return {
    chooseProfile: profiles.length > 1 && (asksAccount || asksConsent || on.length !== 1),
    readyProfileIds: asksConsent ? [] : ready.map((profile) => profile.profileId),
  };
}

const sha256Hex = (input: string): string => createHash("sha256").update(input).digest("hex");

const base64Url = (buf: Uint8Array): string => Buffer.from(buf).toString("base64url");

const hexEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
};

const generateAuthorizationCode = (): string => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return "cod_" + base64Url(Buffer.from(bytes));
};

const generateBindingSecret = (): string => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return "oab_" + base64Url(Buffer.from(bytes));
};

function hasDeceptiveNameChar(name: string): boolean {
  for (const ch of name) {
    const cp = ch.codePointAt(0)!;
    if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)) return true;
    if (cp >= 0x200b && cp <= 0x200f) return true;
    if (cp >= 0x202a && cp <= 0x202e) return true;
    if (cp >= 0x2060 && cp <= 0x2064) return true;
    if (cp >= 0x2066 && cp <= 0x206f) return true;
    if (cp === 0xfeff) return true;
  }
  return false;
}

const CONFUSABLE_FOLD = {
  "0": "o",
  "1": "l",
  "3": "e",
  "4": "a",
  "5": "s",
  "6": "g",
  "7": "t",
  "8": "b",
  "9": "g",
  "|": "l",
  "!": "i",
  $: "s",
  "@": "a",
  а: "a",
  в: "b",
  с: "c",
  ԁ: "d",
  е: "e",
  һ: "h",
  і: "i",
  ј: "j",
  ӏ: "l",
  м: "m",
  н: "h",
  о: "o",
  р: "p",
  ѕ: "s",
  т: "t",
  ԛ: "q",
  ԝ: "w",
  х: "x",
  у: "y",
  ѵ: "v",
  α: "a",
  β: "b",
  ε: "e",
  ι: "i",
  κ: "k",
  ν: "v",
  ο: "o",
  ρ: "p",
  τ: "t",
  υ: "u",
  χ: "x",
  ω: "w",
} satisfies Record<string, string>;

const isConfusable = (ch: string): ch is keyof typeof CONFUSABLE_FOLD =>
  Object.hasOwn(CONFUSABLE_FOLD, ch);

/**
 * Folds a name to a confusable skeleton for impersonation checks: NFKC,
 * lowercase, strip combining marks (so accented Latin like "Músübi" collapses
 * to base Latin), map digit/symbol/Cyrillic/Greek look-alikes to their Latin
 * twin, then drop every remaining non-`[a-z]`. "Musubi", "MUSUBI",
 * "M-u-s-u-b-i", "Musub1", "Мусубі" (Cyrillic) and "Músübi" all fold to
 * `musubi`.
 */
export function clientNameSkeleton(name: string): string {
  const base = name.normalize("NFKC").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
  return [...base]
    .map((ch) => (isConfusable(ch) ? CONFUSABLE_FOLD[ch] : ch))
    .join("")
    .replace(/[^a-z]/g, "");
}

const RESERVED_NAME_SKELETONS: ReadonlySet<string> = new Set(
  RESERVED_OIDC_CLIENT_NAMES.map(clientNameSkeleton),
);

/**
 * Semantic validation for client registration, beyond the TypeBox shape.
 * Pure and exported so the rules are unit-testable and reusable by any future
 * admin surface. Returns the normalised inputs on success — trimmed name,
 * deduplicated URIs — or the first human-readable problem.
 *
 * The rules exist because every one of them is an attack surface:
 *  - redirect URIs are the open-redirect / code-theft boundary — https only
 *    (http tolerated solely for loopback development), no fragments (RFC 6749
 *    §3.1.2), exact strings, bounded count and length;
 *  - `logo_url` flows into the first-party consent/connections UI as an image
 *    `src`, so a non-https scheme is a stored-XSS-adjacent foothold;
 *  - the name renders on the consent screen, so it is length-bounded.
 *
 * `client_id` is server-generated (`cid_` + random), so the reserved-id
 * deny-list cannot collide by construction — `findClient` still enforces it
 * as defence in depth for hand-seeded rows.
 */
export function validateClientRegistration(input: {
  name: string;
  redirectUris: string[];
  logoUrl: string | null;
}):
  | { ok: true; name: string; redirectUris: string[]; logoUrl: string | null }
  | { ok: false; message: string } {
  const name = input.name.normalize("NFKC").trim();
  if (name.length === 0 || name.length > OIDC_CLIENT_NAME_MAX_LENGTH) {
    return { ok: false, message: `name must be 1–${OIDC_CLIENT_NAME_MAX_LENGTH} characters` };
  }
  if (hasDeceptiveNameChar(name)) {
    return { ok: false, message: "name must not contain control or direction-override characters" };
  }
  if (RESERVED_NAME_SKELETONS.has(clientNameSkeleton(name))) {
    return { ok: false, message: "name is reserved and cannot be used" };
  }

  const uris = [...new Set(input.redirectUris)];
  if (uris.length === 0 || uris.length > OIDC_CLIENT_MAX_REDIRECT_URIS) {
    return {
      ok: false,
      message: `between 1 and ${OIDC_CLIENT_MAX_REDIRECT_URIS} redirect URIs are required`,
    };
  }
  for (const uri of uris) {
    if (uri.length > OIDC_CLIENT_URI_MAX_LENGTH) {
      return { ok: false, message: "redirect URI exceeds the maximum length" };
    }
    let parsed: URL;
    try {
      parsed = new URL(uri);
    } catch {
      return { ok: false, message: `redirect URI is not a valid URL: ${uri}` };
    }
    if (!isClientUrlScheme(parsed)) {
      return { ok: false, message: "redirect URIs must be https (http only for loopback)" };
    }
    if (parsed.hash !== "") {
      return { ok: false, message: "redirect URIs must not carry a fragment" };
    }
  }

  const logoUrl = input.logoUrl;
  if (logoUrl !== null) {
    if (logoUrl.length > OIDC_CLIENT_URI_MAX_LENGTH) {
      return { ok: false, message: "logo_url exceeds the maximum length" };
    }
    let parsed: URL;
    try {
      parsed = new URL(logoUrl);
    } catch {
      return { ok: false, message: "logo_url is not a valid URL" };
    }
    if (parsed.protocol !== "https:") {
      return { ok: false, message: "logo_url must be https" };
    }
  }

  return { ok: true, name, redirectUris: uris, logoUrl };
}

function generateClientSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return "cs_" + base64Url(Buffer.from(bytes));
}

export function hashClientSecret(secret: string): string {
  return sha256Hex(secret);
}

/**
 * Deletes every authorization code whose lifetime has elapsed.
 *
 * A code is normally cleared the instant it is redeemed (`consumeAuthorizationCode`
 * DELETEs it), so this only reaps codes that were minted and never exchanged —
 * an abandoned sign-in, or a request pointed at the endpoint purely to write a
 * row. Nothing else removes those: the redemption DELETE never fires for them,
 * and the 60-second lifetime means every such row is dead within a minute of
 * being written. Left unswept they accumulate without bound and are cheap to
 * drive, so a scheduled pass keeps the table to only live codes. Uses the
 * `oauth_codes_expires_idx` range index rather than a scan.
 *
 * Standalone (not a member of the module closure) so the Workers `scheduled`
 * handler can call it beside the account-deletion sweeps, taking `Db` from the
 * same layer.
 */
export const runExpiredAuthCodeSweep = (
  opts: { now?: Temporal.Instant } = {},
): Effect.Effect<{ deleted: number }, DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const nowSec = toEpochSeconds(opts.now ?? now());
    const deleted = yield* Effect.tryPromise({
      try: () =>
        db
          .delete(oauthAuthorizationCodes)
          .where(lte(oauthAuthorizationCodes.expiresAt, nowSec))
          .returning({ id: oauthAuthorizationCodes.id }),
      catch: (cause) => new DatabaseError({ cause }),
    });
    return { deleted: deleted.length };
  });

const APP_WRITE_PASSES = 2;

const isForeignKeyFailure = (error: DatabaseError | CoordinationError): boolean =>
  error._tag === "DatabaseError" &&
  driverErrorText(error.cause).includes("FOREIGN KEY constraint failed");

const rowKeptChanging = () =>
  new DatabaseError({ cause: "the app's row changed under each pass of its write" });

const ID_TOKEN_TTL_SEC = ID_TOKEN_TTL.total("seconds");

export function createOidcModule(ctx: AuthContext, profiles: ProfilesModule) {
  const { config } = ctx;
  const { findProfileByIdIncludingTombstoned } = profiles;

  const isMainProfileOnly = (client: Pick<OidcClient, "clientId" | "appKey">): boolean =>
    MAIN_PROFILE_APPS.has(client.appKey) || client.clientId === config.cireOidcClientId;

  const rowToClient = (
    row: Omit<
      typeof oauthClients.$inferSelect,
      "createdAt" | "disabledAt" | "ownerAccountId" | "manageDataUrl"
    >,
  ): OidcClient => ({
    id: row.id,
    clientId: row.clientId,
    name: row.name,
    logoUrl: row.logoUrl,
    redirectUris: row.redirectUris,
    clientSecretHash: row.clientSecretHash,
    sectorIdentifier: row.sectorIdentifier,
    allowedScopes: row.allowedScopes,
    isFirstParty: row.isFirstParty,
    appKey: row.app ?? row.clientId,
  });

  const findClient = (clientId: string): Effect.Effect<OidcClient | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      if (isReservedOidcClientId(clientId)) return null;
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              id: oauthClients.id,
              clientId: oauthClients.clientId,
              name: oauthClients.name,
              logoUrl: oauthClients.logoUrl,
              redirectUris: oauthClients.redirectUris,
              clientSecretHash: oauthClients.clientSecretHash,
              sectorIdentifier: oauthClients.sectorIdentifier,
              allowedScopes: oauthClients.allowedScopes,
              isFirstParty: oauthClients.isFirstParty,
              app: oauthClients.app,
              disabledAt: oauthClients.disabledAt,
            })
            .from(oauthClients)
            .where(eq(oauthClients.clientId, clientId))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const row = rows[0];
      if (!row || row.disabledAt !== null) return null;
      return rowToClient(row);
    });

  const authenticateClient = (client: OidcClient, secret: string | null): boolean => {
    if (client.clientSecretHash === null) return secret === null;
    if (secret === null) return false;
    return hexEqual(client.clientSecretHash, hashClientSecret(secret));
  };

  const isRegisteredRedirectUri = (client: OidcClient, redirectUri: string): boolean =>
    client.redirectUris.includes(redirectUri);

  const registerClient = (
    input: ClientRegistrationInput,
  ): Effect.Effect<ClientRegistrationResult, OidcError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ disabledAt: oauthClients.disabledAt })
            .from(oauthClients)
            .where(eq(oauthClients.ownerAccountId, input.ownerAccountId)),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const liveCount = rows.filter((r) => r.disabledAt === null).length;
      if (liveCount >= MAX_OIDC_CLIENTS_PER_ACCOUNT) {
        return yield* Effect.fail(
          new OidcError({
            code: "invalid_request",
            description: `An account may hold at most ${MAX_OIDC_CLIENTS_PER_ACCOUNT} active clients`,
          }),
        );
      }
      if (rows.length >= MAX_OIDC_CLIENT_ROWS_PER_ACCOUNT) {
        return yield* Effect.fail(
          new OidcError({
            code: "invalid_request",
            description: "Too many client registrations for this account",
          }),
        );
      }

      const clientId = genId("cid_");
      const clientSecret = input.confidential ? generateClientSecret() : null;
      const nowSec = toEpochSeconds(now());
      const sectorIdentifier = clientId;

      yield* Effect.tryPromise({
        try: () =>
          db.insert(oauthClients).values({
            id: genId("oc_"),
            clientId,
            name: input.name,
            logoUrl: input.logoUrl,
            redirectUris: input.redirectUris,
            clientSecretHash: clientSecret === null ? null : hashClientSecret(clientSecret),
            sectorIdentifier,
            isFirstParty: false,
            ownerAccountId: input.ownerAccountId,
            createdAt: nowSec,
          }),
        catch: (cause) => new DatabaseError({ cause }),
      });

      return {
        client: {
          clientId,
          name: input.name,
          logoUrl: input.logoUrl,
          redirectUris: input.redirectUris,
          sectorIdentifier,
          confidential: clientSecret !== null,
          createdAt: nowSec,
          disabledAt: null,
        },
        clientSecret,
      };
    });

  const listOwnedClients = (
    accountId: string,
  ): Effect.Effect<OwnedClientSummary[], DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              clientId: oauthClients.clientId,
              name: oauthClients.name,
              logoUrl: oauthClients.logoUrl,
              redirectUris: oauthClients.redirectUris,
              sectorIdentifier: oauthClients.sectorIdentifier,
              clientSecretHash: oauthClients.clientSecretHash,
              createdAt: oauthClients.createdAt,
              disabledAt: oauthClients.disabledAt,
            })
            .from(oauthClients)
            .where(eq(oauthClients.ownerAccountId, accountId))
            .orderBy(oauthClients.createdAt),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return rows.map(({ clientSecretHash, ...rest }) => ({
        ...rest,
        confidential: clientSecretHash !== null,
      }));
    });

  const disableOwnedClient = (
    accountId: string,
    clientId: string,
  ): Effect.Effect<{ disabled: boolean }, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const updated = yield* Effect.tryPromise({
        try: () =>
          db
            .update(oauthClients)
            .set({ disabledAt: toEpochSeconds(now()) })
            .where(
              and(
                eq(oauthClients.ownerAccountId, accountId),
                eq(oauthClients.clientId, clientId),
                isNull(oauthClients.disabledAt),
              ),
            )
            .returning({ id: oauthClients.id }),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return { disabled: updated.length > 0 };
    });

  const pairwiseSub = (client: OidcClient, profileId: string): string => {
    const salt = config.pairwiseSalt ?? "osn-dev-pairwise-salt";
    const mac = createHmac("sha256", salt)
      .update(`${client.sectorIdentifier}|${profileId}`)
      .digest();
    return "pw_" + base64Url(mac);
  };

  const findCodeProfile = (
    accountId: string,
    client: Pick<OidcClient, "clientId" | "appKey">,
    profileId: string,
  ): Effect.Effect<CodeProfile | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              id: users.id,
              handle: users.handle,
              displayName: users.displayName,
              avatarUrl: users.avatarUrl,
              email: accounts.email,
              accountDeletedAt: accounts.deletedAt,
              grantedScope: profileApps.scope,
            })
            .from(users)
            .innerJoin(accounts, eq(accounts.id, users.accountId))
            .innerJoin(
              profileApps,
              and(
                eq(profileApps.profileId, users.id),
                eq(profileApps.app, client.appKey),
                isNull(profileApps.disabledAt),
              ),
            )
            .where(
              and(
                eq(users.id, profileId),
                eq(users.accountId, accountId),
                isMainProfileOnly(client) ? eq(users.isDefault, true) : undefined,
              ),
            )
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return rows[0] ?? null;
    });

  const findAuthorizingAccount = (
    accountId: string,
    client: Pick<OidcClient, "clientId" | "appKey">,
  ): Effect.Effect<AuthorizingAccount, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              deletedAt: accounts.deletedAt,
              profileId: users.id,
              rowId: profileApps.id,
              scope: profileApps.scope,
              disabledAt: profileApps.disabledAt,
            })
            .from(accounts)
            .leftJoin(
              users,
              and(
                eq(users.accountId, accounts.id),
                isMainProfileOnly(client) ? eq(users.isDefault, true) : undefined,
              ),
            )
            .leftJoin(
              profileApps,
              and(eq(profileApps.profileId, users.id), eq(profileApps.app, client.appKey)),
            )
            .where(eq(accounts.id, accountId))
            .orderBy(desc(users.isDefault), asc(users.createdAt), asc(users.id)),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const first = rows[0];
      if (!first) return { state: "gone" as const };
      if (first.deletedAt !== null) return { state: "pending_deletion" as const };
      return {
        state: "live" as const,
        profiles: rows.flatMap((row): AccountProfileApp[] =>
          row.profileId === null
            ? []
            : [
                {
                  profileId: row.profileId,
                  enabled:
                    row.rowId !== null && row.disabledAt === null ? { scope: row.scope } : null,
                },
              ],
        ),
      };
    });

  const enableApp = (
    client: Pick<OidcClient, "appKey">,
    profileId: string,
    scope: string,
  ): Effect.Effect<boolean, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const nowSec = toEpochSeconds(now());
      for (let pass = 0; pass < APP_WRITE_PASSES; pass++) {
        const inserted = yield* Effect.tryPromise({
          try: () =>
            db
              .insert(profileApps)
              .values({
                id: genId("pap_"),
                profileId,
                app: client.appKey,
                scope,
                enabledAt: nowSec,
              })
              .onConflictDoNothing({ target: [profileApps.profileId, profileApps.app] })
              .returning({ id: profileApps.id }),
          catch: (cause) => new DatabaseError({ cause }),
        });
        if (inserted.length > 0) return true;

        const existing = yield* Effect.tryPromise({
          try: () =>
            db
              .select({
                id: profileApps.id,
                scope: profileApps.scope,
                disabledAt: profileApps.disabledAt,
              })
              .from(profileApps)
              .where(and(eq(profileApps.profileId, profileId), eq(profileApps.app, client.appKey)))
              .limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        });
        const row = existing[0];
        if (!row) continue;

        const wasOff = row.disabledAt !== null;
        const updated = yield* Effect.tryPromise({
          try: () =>
            db
              .update(profileApps)
              .set({
                scope: wasOff ? scope : mergeScope(row.scope ?? "", scope),
                enabledAt: nowSec,
                disabledAt: null,
              })
              .where(
                and(
                  eq(profileApps.id, row.id),
                  row.scope === null ? isNull(profileApps.scope) : eq(profileApps.scope, row.scope),
                  row.disabledAt === null
                    ? isNull(profileApps.disabledAt)
                    : eq(profileApps.disabledAt, row.disabledAt),
                ),
              ),
          catch: (cause) => new DatabaseError({ cause }),
        });
        if (rowsChanged(updated) === 1) return wasOff;
      }
      return yield* Effect.fail(rowKeptChanging());
    });

  const widenApp = (
    client: Pick<OidcClient, "appKey">,
    profileId: string,
    held: string | null,
    scope: string,
  ): Effect.Effect<boolean, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const updated = yield* Effect.tryPromise({
        try: () =>
          db
            .update(profileApps)
            .set({ scope: mergeScope(held ?? "", scope), enabledAt: toEpochSeconds(now()) })
            .where(
              and(
                eq(profileApps.profileId, profileId),
                eq(profileApps.app, client.appKey),
                held === null ? isNull(profileApps.scope) : eq(profileApps.scope, held),
                isNull(profileApps.disabledAt),
              ),
            ),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return rowsChanged(updated) === 1;
    });

  const disableApp = (
    accountId: string,
    clientId: string,
    profileId: string,
  ): Effect.Effect<{ revoked: boolean }, DatabaseError, Db> =>
    Effect.gen(function* () {
      if (isReservedOidcClientId(clientId)) return { revoked: false };
      const { db } = yield* Db;
      const { off } = yield* Effect.tryPromise({
        try: () =>
          commitNamedBatch(db, {
            off: db
              .update(profileApps)
              .set({ disabledAt: toEpochSeconds(now()) })
              .where(
                and(
                  eq(profileApps.profileId, profileId),
                  or(
                    eq(profileApps.app, clientId),
                    inArray(
                      profileApps.app,
                      db
                        .select({ app: oauthClients.app })
                        .from(oauthClients)
                        .where(eq(oauthClients.clientId, clientId)),
                    ),
                  ),
                  isNull(profileApps.disabledAt),
                  exists(
                    db
                      .select({ id: users.id })
                      .from(users)
                      .where(and(eq(users.id, profileId), eq(users.accountId, accountId))),
                  ),
                ),
              ),
            codes: db
              .delete(oauthAuthorizationCodes)
              .where(
                and(
                  eq(oauthAuthorizationCodes.accountId, accountId),
                  eq(oauthAuthorizationCodes.profileId, profileId),
                  eq(oauthAuthorizationCodes.clientId, clientId),
                ),
              ),
          }),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return { revoked: rowsChanged(off) > 0 };
    }).pipe(Effect.withSpan("auth.oidc.connection.revoke"));

  const listProfileApps = (
    accountId: string,
  ): Effect.Effect<OidcConnectionSummary[], DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              app: profileApps.app,
              clientId: oauthClients.clientId,
              clientName: oauthClients.name,
              logoUrl: oauthClients.logoUrl,
              profileId: profileApps.profileId,
              scope: profileApps.scope,
              enabledAt: profileApps.enabledAt,
              manageDataUrl: oauthClients.manageDataUrl,
              redirectUris: sql<string | null>`${oauthClients.redirectUris}`,
              disabledAt: oauthClients.disabledAt,
            })
            .from(profileApps)
            .innerJoin(users, eq(users.id, profileApps.profileId))
            .leftJoin(
              oauthClients,
              or(
                eq(oauthClients.app, profileApps.app),
                and(isNull(oauthClients.app), eq(oauthClients.clientId, profileApps.app)),
              ),
            )
            .where(
              and(
                eq(users.accountId, accountId),
                isNull(profileApps.disabledAt),
                or(
                  isNotNull(oauthClients.id),
                  // oxlint-disable-next-line house/no-unbounded-in-array -- three, the constant's length
                  notInArray(profileApps.app, [...FIRST_PARTY_APPS]),
                ),
              ),
            )
            .orderBy(asc(profileApps.enabledAt), asc(profileApps.id)),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return rows.map((row): OidcConnectionSummary => {
        const clientId = row.clientId ?? row.app;
        const link = manageDataLink(row, config.clientAppOrigins?.get(clientId));
        if (link !== null && "refused" in link) metricOidcManageDataLinkRefused(link.refused);
        return {
          clientId,
          clientName: row.clientName,
          logoUrl: row.logoUrl,
          profileId: row.profileId,
          scope: row.scope ?? "",
          grantedAt: row.enabledAt,
          manageDataUrl: link !== null && "url" in link ? link.url : null,
        };
      });
    });

  const createAuthorizationCode = (
    input: IssueCodeInput,
  ): Effect.Effect<string, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const code = generateAuthorizationCode();
      const at = now();
      const nowSec = toEpochSeconds(at);
      yield* Effect.tryPromise({
        try: () =>
          db.insert(oauthAuthorizationCodes).values({
            id: sha256Hex(code),
            clientId: input.clientId,
            accountId: input.accountId,
            profileId: input.profileId,
            redirectUri: input.redirectUri,
            scope: input.scope,
            codeChallenge: input.codeChallenge,
            nonce: input.nonce,
            authTime: input.authTime,
            expiresAt: toEpochSeconds(at.add(AUTHORIZATION_CODE_TTL)),
            createdAt: nowSec,
          }),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return code;
    });

  const consumeAuthorizationCode = (
    rawCode: string,
  ): Effect.Effect<typeof oauthAuthorizationCodes.$inferSelect | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .delete(oauthAuthorizationCodes)
            .where(eq(oauthAuthorizationCodes.id, sha256Hex(rawCode)))
            .returning(),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const row = rows[0];
      if (!row) return null;
      if (toEpochSeconds(now()) >= row.expiresAt) return null;
      return row;
    });

  const verifyPkce = (codeChallenge: string, codeVerifier: string): boolean => {
    const computed = base64Url(createHash("sha256").update(codeVerifier).digest());
    if (computed.length !== codeChallenge.length) return false;
    return timingSafeEqual(Buffer.from(computed), Buffer.from(codeChallenge));
  };

  const exchangeAuthorizationCode = (
    input: ExchangeInput,
  ): Effect.Effect<ExchangeResult, OidcError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const client = yield* findClient(input.clientId);
      if (!client || !authenticateClient(client, input.clientSecret)) {
        return yield* Effect.fail(
          new OidcError({ code: "invalid_client", description: "Client authentication failed" }),
        );
      }

      const row = yield* consumeAuthorizationCode(input.code);
      if (!row) {
        return yield* Effect.fail(
          new OidcError({ code: "invalid_grant", description: "Invalid or expired code" }),
        );
      }

      if (row.clientId !== client.clientId || row.redirectUri !== input.redirectUri) {
        return yield* Effect.fail(
          new OidcError({ code: "invalid_grant", description: "Code does not match this request" }),
        );
      }

      if (!verifyPkce(row.codeChallenge, input.codeVerifier)) {
        return yield* Effect.fail(
          new OidcError({ code: "invalid_grant", description: "PKCE verification failed" }),
        );
      }

      const profile = yield* findCodeProfile(row.accountId, client, row.profileId);
      if (!profile || !scopeCovers(profile.grantedScope ?? "", row.scope)) {
        return yield* Effect.fail(
          new OidcError({
            code: "invalid_grant",
            description: "The authorization behind this code has been revoked",
          }),
        );
      }

      if (profile.accountDeletedAt !== null) {
        return yield* Effect.fail(
          new OidcError({ code: "invalid_grant", description: "Profile is no longer available" }),
        );
      }

      const sub = pairwiseSub(client, profile.id);
      const scopes = new Set(parseScope(row.scope));

      const claims: IdTokenClaims = {
        sub,
        aud: client.clientId,
        auth_time: row.authTime,
      };
      if (row.nonce !== null) claims["nonce"] = row.nonce;
      if (client.isFirstParty) claims["osn_profile_id"] = profile.id;
      if (scopes.has("profile")) {
        claims["preferred_username"] = profile.handle;
        if (profile.displayName !== null) claims["name"] = profile.displayName;
        if (profile.avatarUrl !== null) claims["picture"] = profile.avatarUrl;
      }
      if (scopes.has("email")) {
        claims["email"] = profile.email;
        claims["email_verified"] = true;
      }

      const { idToken, accessToken } = yield* Effect.all(
        {
          idToken: Effect.tryPromise({
            try: () =>
              signJwt(
                claims,
                config.jwtPrivateKey,
                config.jwtKid,
                ID_TOKEN_TTL_SEC,
                config.issuerUrl,
              ),
            catch: (cause) =>
              new OidcError({
                code: "server_error",
                description: "Failed to issue tokens",
                cause,
              }),
          }),
          accessToken: Effect.tryPromise({
            try: () =>
              signJwt(
                { sub, aud: client.clientId, scope: row.scope },
                config.jwtPrivateKey,
                config.jwtKid,
                ID_TOKEN_TTL_SEC,
                config.issuerUrl,
                "at+jwt",
              ),
            catch: (cause) =>
              new OidcError({
                code: "server_error",
                description: "Failed to issue tokens",
                cause,
              }),
          }),
        },
        { concurrency: 2 },
      );

      return {
        response: {
          access_token: accessToken,
          id_token: idToken,
          token_type: "Bearer" as const,
          expires_in: ID_TOKEN_TTL_SEC,
          scope: row.scope,
        },
        isFirstParty: client.isFirstParty,
      };
    });

  const validateAuthorizeRequest = (
    params: AuthorizeParams,
  ): Effect.Effect<AuthorizeValidation, OidcError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const client = yield* findClient(params.clientId);
      if (!client) {
        return yield* Effect.fail(
          new OidcError({ code: "invalid_client", description: "Unknown client" }),
        );
      }
      if (!isRegisteredRedirectUri(client, params.redirectUri)) {
        return yield* Effect.fail(
          new OidcError({
            code: "invalid_request",
            description: "redirect_uri is not registered for this client",
          }),
        );
      }

      const redirectUri = params.redirectUri;
      const state = params.state;
      const fail = (code: OidcErrorCode, description: string): AuthorizeValidation => ({
        kind: "error",
        client,
        redirectUri,
        state,
        code,
        description,
      });

      const tooLong = [params.state, params.nonce, params.codeChallenge, params.scope].some(
        (v) => v !== null && v.length > OIDC_PARAM_MAX_LENGTH,
      );
      if (tooLong) return fail("invalid_request", "Parameter exceeds the maximum length");

      if (params.responseType !== "code") {
        return fail("unsupported_response_type", "Only the authorization code flow is supported");
      }
      if (params.codeChallengeMethod !== "S256") {
        return fail("invalid_request", "code_challenge_method must be S256");
      }
      if (params.codeChallenge === null || !/^[A-Za-z0-9_-]{43}$/.test(params.codeChallenge)) {
        return fail("invalid_request", "A valid S256 code_challenge is required");
      }

      let maxAge: number | null = null;
      if (params.maxAge !== null) {
        if (!/^\d{1,9}$/.test(params.maxAge)) {
          return fail("invalid_request", "max_age must be a non-negative integer");
        }
        maxAge = Number(params.maxAge);
        if (maxAge > OIDC_MAX_AGE_CEILING.total("seconds")) {
          return fail("invalid_request", "max_age is out of range");
        }
      }

      const scope = narrowScope(params.scope ?? "", client.allowedScopes);
      if (!parseScope(scope).includes("openid")) {
        return fail("invalid_scope", "The openid scope is required and must be allowed");
      }

      const prompts = new Set(parseScope(params.prompt ?? ""));
      if (prompts.has("none") && prompts.size > 1) {
        return fail("invalid_request", "prompt=none cannot be combined with other prompt values");
      }

      return {
        kind: "ok",
        prompts,
        request: {
          client,
          redirectUri,
          scope,
          state,
          nonce: params.nonce,
          codeChallenge: params.codeChallenge,
          maxAge,
        },
      };
    });

  const buildCodeRedirect = (redirectUri: string, code: string, state: string | null): string => {
    const url = new URL(redirectUri);
    url.searchParams.set("code", code);
    url.searchParams.set("iss", config.issuerUrl);
    if (state !== null) url.searchParams.set("state", state);
    return url.toString();
  };

  const buildErrorRedirect = (
    redirectUri: string,
    code: OidcErrorCode,
    description: string,
    state: string | null,
  ): string => {
    const url = new URL(redirectUri);
    url.searchParams.set("error", code);
    url.searchParams.set("error_description", description);
    url.searchParams.set("iss", config.issuerUrl);
    if (state !== null) url.searchParams.set("state", state);
    return url.toString();
  };

  const parkRequest = (
    request: ValidatedAuthorizeRequest,
    prompts: Set<string>,
    requireAuthAfter: number | null,
  ): Effect.Effect<{ requestId: string; bindingSecret: string }, CoordinationError, never> =>
    Effect.gen(function* () {
      const requestId = genId("oar_");
      const bindingSecret = generateBindingSecret();
      yield* storeCall(ctx.stores.authorizeRequests, "set", () =>
        ctx.stores.authorizeRequests.set(
          requestId,
          {
            clientId: request.client.clientId,
            redirectUri: request.redirectUri,
            scope: request.scope,
            state: request.state,
            nonce: request.nonce,
            codeChallenge: request.codeChallenge,
            maxAge: request.maxAge,
            requireAuthAfter,
            asksAccount: prompts.has("select_account"),
            asksConsent: prompts.has("consent"),
            bindingHash: sha256Hex(bindingSecret),
            expiresAt: now().add(AUTHORIZE_REQUEST_TTL).epochMilliseconds,
          },
          AUTHORIZE_REQUEST_TTL,
        ),
      );
      return { requestId, bindingSecret };
    });

  const prepareAuthorization = (
    request: ValidatedAuthorizeRequest,
    prompts: Set<string>,
    session: AuthorizeSession | null,
  ): Effect.Effect<AuthorizeOutcome, DatabaseError | CoordinationError, Db> =>
    Effect.gen(function* () {
      const silent = prompts.has("none");
      const nowSec = toEpochSeconds(now());

      const interaction = (
        reason: "login" | "select_account" | "consent" | "create",
        requireAuthAfter: number | null = null,
      ) =>
        Effect.map(
          parkRequest(request, prompts, requireAuthAfter),
          ({ requestId, bindingSecret }) => ({
            kind: "interaction" as const,
            requestId,
            reason,
            bindingSecret,
          }),
        );

      if (prompts.has("create")) {
        return yield* interaction("create", nowSec);
      }

      if (session === null) {
        return silent
          ? { kind: "error" as const, code: "login_required" as const, description: "No session" }
          : yield* interaction("login", prompts.has("login") ? nowSec : null);
      }

      if (prompts.has("login")) {
        return yield* interaction("login", nowSec);
      }

      const { accountId, authTime } = session;

      const readAccount = () => findAuthorizingAccount(accountId, request.client);
      const noSession = {
        kind: "error" as const,
        code: "login_required" as const,
        description: "No session",
      };
      const silentRead = silent ? yield* readAccount() : null;
      if (silentRead?.state === "pending_deletion") return noSession;

      const stale = request.maxAge !== null && nowSec - session.authTime > request.maxAge;
      if (stale) {
        return silent
          ? {
              kind: "error" as const,
              code: "login_required" as const,
              description: "Authentication is older than the requested max_age",
            }
          : yield* interaction("login", nowSec);
      }

      if (prompts.has("select_account")) {
        return yield* interaction("select_account");
      }

      const codeFor = (profileId: string) =>
        Effect.map(
          createAuthorizationCode({
            clientId: request.client.clientId,
            accountId,
            profileId,
            redirectUri: request.redirectUri,
            scope: request.scope,
            codeChallenge: request.codeChallenge,
            nonce: request.nonce,
            authTime,
          }),
          (code) => ({ kind: "code" as const, code }),
        );

      const answer = (
        authorizing: AuthorizingAccount,
        isSecondRead: boolean,
      ): Effect.Effect<AuthorizeOutcome, DatabaseError | CoordinationError, Db> =>
        Effect.gen(function* () {
          const readOnceMore = () => Effect.flatMap(readAccount(), (fresh) => answer(fresh, true));
          const orReadOnceMore = (
            write: Effect.Effect<AuthorizeOutcome, DatabaseError | CoordinationError, Db>,
          ) =>
            isSecondRead ? write : write.pipe(Effect.catchIf(isForeignKeyFailure, readOnceMore));

          if (authorizing.state === "gone") {
            return {
              kind: "error" as const,
              code: "access_denied" as const,
              description: "Access denied",
            };
          }
          if (authorizing.state === "pending_deletion") {
            return silent ? noSession : yield* interaction("consent");
          }

          const { client, scope } = request;
          const refusedOr = (
            code: "consent_required" | "account_selection_required",
            description: string,
            reason: "consent" | "select_account",
          ) =>
            silent
              ? Effect.succeed({ kind: "error" as const, code, description })
              : interaction(reason);
          const askConsent = refusedOr(
            "consent_required",
            "The user has not linked this account to this client",
            "consent",
          );
          const askProfile = refusedOr(
            "account_selection_required",
            "The user has to choose a profile",
            "select_account",
          );
          const turnOnFor = (profileId: string) =>
            orReadOnceMore(Effect.andThen(enableApp(client, profileId, scope), codeFor(profileId)));

          if (prompts.has("consent")) return yield* askConsent;

          const { profiles: held } = authorizing;
          const [on, another] = held.filter((profile) => profile.enabled !== null);
          if (another) return yield* askProfile;
          if (on) {
            const heldScope = on.enabled?.scope ?? null;
            if (!scopeCovers(heldScope ?? "", scope)) {
              if (!client.isFirstParty) return yield* askConsent;
              if (!(yield* widenApp(client, on.profileId, heldScope, scope))) {
                return yield* isSecondRead ? Effect.fail(rowKeptChanging()) : readOnceMore();
              }
            }
            return yield* orReadOnceMore(codeFor(on.profileId));
          }

          const [main, second] = held;
          if (!client.isFirstParty || !main) return yield* askConsent;
          return yield* second ? askProfile : turnOnFor(main.profileId);
        });

      return yield* answer(silentRead ?? (yield* readAccount()), false);
    });

  const loadAuthorizeRequest = (
    requestId: string,
  ): Effect.Effect<PendingAuthorizeRequest | null, CoordinationError, never> =>
    Effect.gen(function* () {
      const parked = yield* storeCall(ctx.stores.authorizeRequests, "get", () =>
        ctx.stores.authorizeRequests.get(requestId),
      );
      if (!parked) return null;
      if (now().epochMilliseconds >= parked.expiresAt) {
        yield* storeCall(ctx.stores.authorizeRequests, "delete", () =>
          ctx.stores.authorizeRequests.delete(requestId),
        ).pipe(Effect.ignore);
        return null;
      }
      return parked;
    });

  const unknownRequest = () =>
    new OidcError({ code: "invalid_request", description: "Unknown or expired request" });

  const loadBoundRequest = (
    requestId: string,
    bindingSecret: string | null,
  ): Effect.Effect<PendingAuthorizeRequest, OidcError | CoordinationError, never> =>
    Effect.gen(function* () {
      const parked = yield* loadAuthorizeRequest(requestId);
      if (
        !parked ||
        bindingSecret === null ||
        !hexEqual(sha256Hex(bindingSecret), parked.bindingHash)
      ) {
        return yield* Effect.fail(unknownRequest());
      }
      return parked;
    });

  const claimRequest = (requestId: string): Effect.Effect<void, OidcError | CoordinationError> =>
    Effect.gen(function* () {
      const claimed = yield* storeCall(ctx.stores.authorizeRequests, "consume", () =>
        ctx.stores.authorizeRequests.consume(requestId),
      );
      if (!claimed) return yield* Effect.fail(unknownRequest());
    });

  const refusalRedirect = (parked: PendingAuthorizeRequest): string =>
    buildErrorRedirect(
      parked.redirectUri,
      "access_denied",
      "The user refused the request",
      parked.state,
    );

  const deletionScheduled = () =>
    new OidcError({
      code: "access_denied",
      description: "The account is scheduled for deletion",
    });

  const loadApprovalWithoutConsent = (
    parked: PendingAuthorizeRequest,
    input: DecisionInput,
  ): Effect.Effect<
    { client: OidcClient | null; isListed: boolean },
    OidcError | DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      const client = yield* findClient(parked.clientId);
      if (!client) return { client, isListed: false };
      const account = yield* findAuthorizingAccount(input.accountId, client);
      if (account.state === "pending_deletion") return yield* Effect.fail(deletionScheduled());
      const isListed =
        account.state === "live" &&
        account.profiles.some((profile) => profile.profileId === input.profileId);
      const { readyProfileIds } = authorizeNeeds(parked, client, account);
      if (isListed && !readyProfileIds.includes(input.profileId)) {
        return yield* Effect.fail(
          new OidcError({
            code: "consent_required",
            description: "This app needs your consent first",
          }),
        );
      }
      return { client, isListed };
    });

  const completeAuthorization = (
    input: DecisionInput,
  ): Effect.Effect<DecisionResult, OidcError | DatabaseError | CoordinationError, Db> =>
    Effect.gen(function* () {
      const parked = yield* loadBoundRequest(input.requestId, input.bindingSecret);

      const nowSec = toEpochSeconds(now());
      const tooOld =
        (parked.requireAuthAfter != null && input.authTime < parked.requireAuthAfter) ||
        (parked.maxAge != null && nowSec - input.authTime > parked.maxAge);
      if (tooOld) {
        return yield* Effect.fail(
          new OidcError({
            code: "login_required",
            description: "A fresh sign-in is required before this request can be approved",
          }),
        );
      }

      const named = input.approved
        ? yield* findProfileByIdIncludingTombstoned(input.profileId)
        : null;
      if (named && named.accountId === input.accountId && named.accountDeletedAt != null) {
        return yield* Effect.fail(deletionScheduled());
      }

      const consentShown = input.consentShown ?? true;
      const approvalWithoutConsent =
        input.approved && !consentShown ? yield* loadApprovalWithoutConsent(parked, input) : null;

      yield* claimRequest(input.requestId);

      if (!input.approved) {
        return { redirectTo: refusalRedirect(parked), isNewLink: false, isFirstParty: false };
      }

      const client = approvalWithoutConsent
        ? approvalWithoutConsent.client
        : yield* findClient(parked.clientId);
      if (!client) {
        return yield* Effect.fail(
          new OidcError({ code: "invalid_client", description: "Client is no longer available" }),
        );
      }

      const unknownProfile = () =>
        new OidcError({ code: "invalid_request", description: "Unknown profile" });
      const profile = named;
      if (
        !profile ||
        approvalWithoutConsent?.isListed === false ||
        profile.accountId !== input.accountId ||
        (isMainProfileOnly(client) && !profile.isDefault)
      ) {
        return yield* Effect.fail(unknownProfile());
      }

      const { isNewLink, code } = yield* Effect.gen(function* () {
        const newLink =
          approvalWithoutConsent === null || client.isFirstParty
            ? yield* enableApp(client, profile.id, parked.scope)
            : false;
        const issued = yield* createAuthorizationCode({
          clientId: client.clientId,
          accountId: input.accountId,
          profileId: profile.id,
          redirectUri: parked.redirectUri,
          scope: parked.scope,
          codeChallenge: parked.codeChallenge,
          nonce: parked.nonce,
          authTime: input.authTime,
        });
        return { isNewLink: newLink, code: issued };
      }).pipe(Effect.catchIf(isForeignKeyFailure, () => Effect.fail(unknownProfile())));

      return {
        redirectTo: buildCodeRedirect(parked.redirectUri, code, parked.state),
        isNewLink,
        isFirstParty: client.isFirstParty,
      };
    });

  const declineAuthorization = (
    input: DeclineInput,
  ): Effect.Effect<{ redirectTo: string }, OidcError | CoordinationError, never> =>
    Effect.gen(function* () {
      const parked = yield* loadBoundRequest(input.requestId, input.bindingSecret);
      yield* claimRequest(input.requestId);
      return { redirectTo: refusalRedirect(parked) };
    }).pipe(Effect.withSpan("auth.oidc.authorize.decline"));

  return {
    findClient,
    authenticateClient,
    isRegisteredRedirectUri,
    registerClient,
    listOwnedClients,
    disableOwnedClient,
    pairwiseSub,
    isMainProfileOnly,
    findAuthorizingAccount,
    enableApp,
    disableApp,
    listProfileApps,
    createAuthorizationCode,
    consumeAuthorizationCode,
    verifyPkce,
    exchangeAuthorizationCode,
    validateAuthorizeRequest,
    prepareAuthorization,
    loadAuthorizeRequest,
    completeAuthorization,
    declineAuthorization,
    buildCodeRedirect,
    buildErrorRedirect,
  };
}

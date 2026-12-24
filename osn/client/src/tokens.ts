import { epochMilliseconds } from "@shared/temporal/now";
import { Schema } from "effect";

const TokenResponseSchema = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.optional(Schema.String),
  id_token: Schema.optional(Schema.String),
  expires_in: Schema.Number,
  token_type: Schema.String,
  scope: Schema.optional(Schema.String),
});

const decodeTokenResponse = Schema.decodeUnknownSync(TokenResponseSchema);

/**
 * The first-party session, post-parse. Intentionally lacks a refresh token:
 * the server-side session token is held by the browser as an HttpOnly cookie,
 * and silent refresh via `authFetch` works entirely off that cookie plus the
 * short-lived access token below.
 */
export interface Session {
  accessToken: string;
  idToken: string | null;
  /** Unix timestamp (ms) when the access token expires */
  expiresAt: number;
  scopes: string[];
}

/**
 * The result of a refresh that must not be adopted — a `Session` wrapped
 * rather than returned bare. `adoptSession` and `setSession` take a plain
 * `Session` by name; a `HeldSession` has no `accessToken`/`idToken`/
 * `expiresAt`/`scopes` at its own top level, so passing one where a `Session`
 * is expected is a compile error, not a runtime bug that publishes a
 * restricted token as an ordinary session. A caller unwraps `.session` once
 * it has decided holding, not adopting, is still the right call.
 */
export interface HeldSession {
  readonly held: true;
  readonly session: Session;
}

export function parseTokenResponse(raw: unknown): Session {
  const t = decodeTokenResponse(raw);
  return {
    accessToken: t.access_token,
    idToken: t.id_token ?? null,
    expiresAt: epochMilliseconds() + t.expires_in * 1000,
    scopes: t.scope ? t.scope.split(" ") : [],
  };
}

export interface PublicProfile {
  id: string;
  handle: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
}

/** An account's profiles, the most it may hold, and which of them is its main one. */
export interface ProfileList {
  profiles: PublicProfile[];
  /**
   * The most profiles the account may hold, from osn-api; `null` when the
   * answer named none, so the cap is unknown.
   */
  maxProfiles: number | null;
  /**
   * The id of the account's main profile, its oldest, which osn-api lists
   * first; `null` when the answer named none, so it is unknown.
   */
  mainProfileId: string | null;
}

export interface ProfileToken {
  accessToken: string;
  /** Unix timestamp (ms) when the access token expires */
  expiresAt: number;
}

/**
 * The session a page holds, in memory only. Its tokens are credentials, and
 * page script can read anything in storage, so none of them is ever written
 * there: storage gets the {@link StoredAccount} cut of it. A reload gets its
 * token from the HttpOnly session cookie.
 */
export interface AccountSession {
  hasSession: boolean;
  activeProfileId: string;
  /** The sign-in this session belongs to; see {@link StoredAccount.signInId}. */
  signInId: string;
  /** The server session family epoch for this browser; bumped on every sign-in (`setSession`). */
  sessionEpoch: string;
  profileTokens: Record<string, ProfileToken>;
  scopes: string[];
  idToken: string | null;
}

/**
 * What a reload needs that is not a credential: whether this device holds a
 * session, the profile the page was on, which the reload's grant names, and
 * which sign-in it is. The only auth state the client writes to storage.
 */
export interface StoredAccount {
  hasSession: boolean;
  activeProfileId: string;
  /**
   * A random id each account sign-in on this device gets, and every later
   * write of the same account keeps, a re-authentication included (such as
   * OIDC `prompt=login` or `max_age`), on whichever of its profiles. When the
   * profile alone cannot say it is the same account, the issuer is asked
   * (`OsnAuthService.adoptSession`); which profiles share an account is never
   * written here. A tab whose id is not the stored one belongs to a sign-in
   * that has ended. Never sent anywhere.
   */
  signInId: string;
  /**
   * Random id bumped on every `setSession`, including same-account re-auth.
   * Lets an in-flight refresh carrying a pre-reauth cookie detect that the
   * server session was rotated by another tab without signing sibling tabs out.
   * Never sent anywhere.
   */
  sessionEpoch?: string;
}

const StoredAccountSchema = Schema.Struct({
  hasSession: Schema.Boolean,
  activeProfileId: Schema.String,
  signInId: Schema.optional(Schema.String),
  sessionEpoch: Schema.optional(Schema.String),
});

export const decodeStoredAccount = Schema.decodeUnknownSync(StoredAccountSchema);

const PublicProfileSchema = Schema.Struct({
  id: Schema.String,
  handle: Schema.String,
  email: Schema.String,
  displayName: Schema.NullOr(Schema.String),
  avatarUrl: Schema.NullOr(Schema.String),
});

const ListProfilesResponseSchema = Schema.Struct({
  profiles: Schema.Array(PublicProfileSchema),
  maxProfiles: Schema.optional(Schema.Number.check(Schema.isInt())),
  mainProfileId: Schema.optional(Schema.NullOr(Schema.String)),
});

export const decodeListProfilesResponse = Schema.decodeUnknownSync(ListProfilesResponseSchema);

const SwitchProfileResponseSchema = Schema.Struct({
  access_token: Schema.String,
  expires_in: Schema.Number,
  profile: PublicProfileSchema,
});

export const decodeSwitchProfileResponse = Schema.decodeUnknownSync(SwitchProfileResponseSchema);

const CreateProfileResponseSchema = Schema.Struct({
  profile: PublicProfileSchema,
});

export const decodeCreateProfileResponse = Schema.decodeUnknownSync(CreateProfileResponseSchema);

/** `PATCH /profiles/:profileId` answers the profile as it now stands, as create does. */
export const decodeUpdateProfileResponse = decodeCreateProfileResponse;

const DeleteProfileResponseSchema = Schema.Struct({
  default_profile_id: Schema.NonEmptyString,
});

/**
 * The account's default profile once the deleted one is gone, from a
 * `POST /profiles/delete` answer; `None` when the answer does not name one.
 * Never throws: the server has deleted the profile whatever the body says.
 */
export const decodeDeleteProfileResponse = Schema.decodeUnknownOption(DeleteProfileResponseSchema);

interface JwtClaims {
  readonly sub?: unknown;
  readonly aud?: unknown;
  readonly iat?: unknown;
  readonly exp?: unknown;
}

const PENDING_DELETION_AUDIENCE = "osn-pending-deletion";

function decodeJwtPayload(jwt: string): JwtClaims | null {
  try {
    const payload = jwt.split(".")[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const decoded: unknown = JSON.parse(atob(base64));
    return typeof decoded === "object" && decoded !== null ? (decoded as JwtClaims) : null;
  } catch {
    return null;
  }
}

/** Extract the `sub` claim from a JWT payload without cryptographic verification. */
export function extractJwtSub(jwt: string): string | null {
  const sub = decodeJwtPayload(jwt)?.sub;
  return typeof sub === "string" ? sub : null;
}

/**
 * Whether an access token belongs to an account whose deletion is pending:
 * its `aud` is `osn-pending-deletion`. Such a session reaches only the
 * deletion status, the data download and the restore; every other route
 * answers it 401 without the session having ended. Read without
 * verification: the issuer decides what the token reaches, and this only
 * decides what the page shows.
 */
export function isPendingDeletionToken(jwt: string): boolean {
  const aud = decodeJwtPayload(jwt)?.aud;
  return Array.isArray(aud)
    ? aud.includes(PENDING_DELETION_AUDIENCE)
    : aud === PENDING_DELETION_AUDIENCE;
}

const RESTRICTED_AUDIENCE = "osn-recovery";

/**
 * Whether an access token belongs to a restricted session: its `aud` is
 * `osn-recovery`. Every route but passkey enrolment refuses it, so a page
 * never publishes one as its session. Read without verification: the issuer
 * decides what the token reaches, and this only decides what the page shows.
 */
export function isRestrictedToken(jwt: string): boolean {
  const aud = decodeJwtPayload(jwt)?.aud;
  return Array.isArray(aud) ? aud.includes(RESTRICTED_AUDIENCE) : aud === RESTRICTED_AUDIENCE;
}

/**
 * The lifetime the issuer gave a JWT, `exp - iat`, in milliseconds. Null when
 * either claim is missing or the two do not describe a positive span. Read
 * without verification: the value only tunes when the client renews.
 */
export function extractJwtLifetimeMs(jwt: string): number | null {
  const payload = decodeJwtPayload(jwt);
  const iat = payload?.iat;
  const exp = payload?.exp;
  if (typeof iat !== "number" || typeof exp !== "number" || exp <= iat) return null;
  return (exp - iat) * 1000;
}

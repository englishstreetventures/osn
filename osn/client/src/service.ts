import { epochMilliseconds } from "@shared/temporal/now";
import { Context, Effect, Layer, Option } from "effect";

import { OsnApiError } from "./api-error";
import { withDeadline } from "./auth-fetch";
import {
  ActiveProfileResetError,
  AuthExpiredError,
  AuthFetchTransportError,
  ProfileManagementError,
  StorageError,
  TokenRefreshError,
} from "./errors";
import { errorCode, safeJson } from "./response-body";
import type { SessionChange } from "./runtime";
import { sessionFetch } from "./session-fetch";
import { Storage } from "./storage";
import {
  decodeCreateProfileResponse,
  decodeDeleteProfileResponse,
  decodeListProfilesResponse,
  decodeStoredAccount,
  decodeSwitchProfileResponse,
  decodeUpdateProfileResponse,
  extractJwtLifetimeMs,
  extractJwtSub,
  isPendingDeletionToken,
  isRestrictedToken,
  parseTokenResponse,
} from "./tokens";
import type {
  AccountSession,
  HeldSession,
  ProfileList,
  ProfileToken,
  PublicProfile,
  Session,
  StoredAccount,
} from "./tokens";

/** The storage key of the stored account (`StoredAccount`). */
export const ACCOUNT_SESSION_KEY = "@osn/client:account_session";

const newSignInId = () => crypto.randomUUID();

const SESSION_MARKER_COOKIE = "osn_has_session";

function hasSessionMarker(): boolean {
  if (typeof document === "undefined") return true;
  return document.cookie
    .split(";")
    .some((part) => part.trim().startsWith(`${SESSION_MARKER_COOKIE}=1`));
}

function toSession(account: AccountSession): Session | null {
  const profileToken = account.profileTokens[account.activeProfileId];
  if (!profileToken || epochMilliseconds() >= profileToken.expiresAt) return null;
  return {
    accessToken: profileToken.accessToken,
    idToken: account.idToken,
    expiresAt: profileToken.expiresAt,
    scopes: account.scopes,
  };
}

function sessionToAccountSession(session: Session, signInId?: string): AccountSession {
  const profileId = extractJwtSub(session.accessToken) ?? "default";
  const id = signInId ?? newSignInId();
  return {
    hasSession: true,
    activeProfileId: profileId,
    signInId: id,
    sessionEpoch: newSignInId(),
    profileTokens: {
      [profileId]: {
        accessToken: session.accessToken,
        expiresAt: session.expiresAt,
      },
    },
    scopes: session.scopes,
    idToken: session.idToken,
  };
}

const ADOPT_LIST_DEADLINE_MS = 4_000;

const ACCESS_TOKEN_RENEW_LEAD_MS = 30_000;

function renewLeadMs(accessToken: string): number {
  const lifetime = extractJwtLifetimeMs(accessToken);
  return lifetime === null
    ? ACCESS_TOKEN_RENEW_LEAD_MS
    : Math.min(ACCESS_TOKEN_RENEW_LEAD_MS, lifetime / 2);
}

function needsRenewal(token: ProfileToken | undefined): boolean {
  return !token || epochMilliseconds() >= token.expiresAt - renewLeadMs(token.accessToken);
}

const ROTATION_RACE_MESSAGE = "Session rotated by a concurrent grant";

function grantRefusalLeftStatusUnknown(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  const { error, message } = body as { error?: unknown; message?: unknown };
  if (error !== "invalid_grant" || typeof message !== "string") return false;
  return message.includes(ROTATION_RACE_MESSAGE) || /^DatabaseError\b/.test(message);
}

const RETRY_AFTER_MAX_MS = 60_000;

function parseRetryAfterMs(header: string | null): number | undefined {
  const value = header?.trim();
  if (!value || !/^\d+$/.test(value)) return undefined;
  return Math.min(Number(value) * 1000, RETRY_AFTER_MAX_MS);
}

const RENEW_BACKOFF_FIRST_MS = 2_000;
const RENEW_BACKOFF_MAX_MS = 30_000;

function onIssuerOrigin(input: string, issuerUrl: string): boolean {
  try {
    return new URL(input).origin === new URL(issuerUrl).origin;
  } catch {
    return false;
  }
}

function storedValue(account: AccountSession): string {
  const stored: StoredAccount = {
    hasSession: account.hasSession,
    activeProfileId: account.activeProfileId,
    signInId: account.signInId,
    sessionEpoch: account.sessionEpoch,
  };
  return JSON.stringify(stored);
}

function pruneExpiredTokens(account: AccountSession): void {
  const now = epochMilliseconds();
  for (const id of Object.keys(account.profileTokens)) {
    if (id !== account.activeProfileId && account.profileTokens[id]!.expiresAt <= now) {
      delete account.profileTokens[id];
    }
  }
}

export interface OsnAuthConfig {
  issuerUrl: string;
}

export interface OsnAuthService {
  readonly getSession: () => Effect.Effect<Session | null, StorageError>;

  /**
   * Session-load entry point for app mount (e.g. the SolidJS session resource).
   *
   * Returns the locally-cached session when an account exists. When there is
   * NO stored account — the cold-start case after a post-login full-page
   * navigation — it attempts to bootstrap a session from the HttpOnly refresh
   * cookie via a single `POST /token` (grant_type=refresh_token,
   * credentials: "include"), reconstructing and persisting the account from
   * the token response. If no/expired cookie is present, resolves to `null`
   * (genuinely logged out) — never throws. Single-flighted so concurrent
   * mounts don't double-hit `/token`. A session set, or ended, while that
   * grant is out wins: the load resolves to the session the page holds then,
   * or `null`, and the grant's answer is dropped.
   */
  readonly loadSession: () => Effect.Effect<Session | null, StorageError>;

  /**
   * Renews the active profile's access token through the refresh cookie and
   * returns the active profile's session. The grant names the active profile,
   * and the issuer mints for it while the account owns it. Single-flighted.
   *
   * Fails with `TokenRefreshError` (`refused` true when the issuer refused
   * the grant, and the session has ended then), or with `ActiveProfileResetError` when the issuer minted for
   * the default profile instead — the active one is gone — and the default
   * profile is active now. Fails with `AuthExpiredError`, storing and
   * resetting nothing, when the session was replaced or ended while the grant
   * was out.
   */
  readonly refreshSession: () => Effect.Effect<
    Session,
    TokenRefreshError | ActiveProfileResetError | AuthExpiredError | StorageError
  >;

  /**
   * Redeems the refresh cookie for a fresh token set and hands it back
   * **without adopting it** — nothing is written to storage, nothing is
   * cached, and no session resource is refetched.
   *
   * For a flow that HOLDS a session rather than publishing one. Passkey
   * enrolment on a restricted session — after a recovery, or a sign-up before
   * its first passkey — is the case that needs it: its token carries
   * `aud: "osn-recovery"`, which every ordinary route rejects, and adopting it
   * would announce a signed-in user the rest of the app cannot serve. Holding
   * it also puts the flow outside `authFetch`, so the silent refresh that keeps
   * every other screen alive is unavailable — this is the replacement.
   *
   * Shares the single-flight `/token` grant with `refreshSession` and the
   * cold-start bootstrap, so a component calling this while the provider is
   * bootstrapping produces one request, not two. That matters: each grant
   * rotates the session server-side, and a second grant replaying the
   * rotated-out cookie is what reuse detection revokes a family for.
   *
   * Returns a {@link HeldSession}, not a `Session` — `adoptSession`/
   * `setSession` don't accept one, so the caller must unwrap `.session`
   * explicitly rather than being able to hand the result straight to either.
   *
   * @see wiki/osn/account-recovery-factors.md — the restricted session.
   */
  readonly refreshHeldSession: () => Effect.Effect<HeldSession, TokenRefreshError>;

  /**
   * Ends the session: asks osn-api to end it and clear its cookie
   * (`POST /logout`), then forgets it here whatever the answer. Succeeds with
   * `true` once osn-api answered 2xx, which clears both cookies, and `false`
   * when it could not be reached or failed: then the cookie and the
   * session-marker cookie may both still stand, and a reload can sign this
   * browser back in.
   */
  readonly logout: () => Effect.Effect<boolean, StorageError>;

  /**
   * Persists a Session that was obtained out-of-band (e.g. the ordinary
   * session a new account's cookie renews into once its first passkey is in).
   */
  readonly setSession: (session: Session) => Effect.Effect<void, StorageError>;

  /**
   * Persists the session a sign-in on this page just gained, as `setSession`
   * does, and keeps the other tabs signed in when it is the same account.
   *
   * A sign-in lands on the account's default profile, so when the stored
   * account is on another one, the token's profile cannot say whether the two
   * share an account. The issuer can: the new session lists its own profiles
   * (`GET /profiles/list`, up to 4 s), and the stored sign-in's id is kept
   * when the stored profile is among them. The list is read and dropped;
   * storage gains nothing. Any other answer, or none, gives the session an id
   * of its own, which ends the other tabs. A `logout`, `setSession` or
   * `adoptSession` made meanwhile wins, and this session is not stored.
   */
  readonly adoptSession: (session: Session) => Effect.Effect<void, StorageError>;

  /** The account's profiles, the most it may hold and its main one (`ProfileList`). */
  readonly listProfiles: () => Effect.Effect<
    ProfileList,
    ProfileManagementError | AuthExpiredError | StorageError
  >;

  readonly switchProfile: (
    profileId: string,
  ) => Effect.Effect<
    { session: Session; profile: PublicProfile },
    ProfileManagementError | AuthExpiredError | StorageError
  >;

  readonly createProfile: (
    handle: string,
    displayName?: string,
  ) => Effect.Effect<PublicProfile, ProfileManagementError | AuthExpiredError | StorageError>;

  /**
   * Changes a profile's display name, answering the profile as it now stands.
   * osn-api trims the name and clears it for a name of spaces; a name longer
   * than `DISPLAY_NAME_MAX_LENGTH` is refused with `422`, and a profile that
   * is not the account's with `400 invalid_request`.
   */
  readonly updateProfile: (
    profileId: string,
    patch: { readonly displayName: string },
  ) => Effect.Effect<PublicProfile, ProfileManagementError | AuthExpiredError | StorageError>;

  /**
   * Deletes a profile of the account. Deleting the active profile makes
   * another profile active, never none, so the next grant still names one:
   * a profile this page holds a token for, else the account's default
   * profile as the issuer's answer names it. An answer that names none
   * leaves the deleted profile active, without a token; its next grant is
   * refused, and that ends the session.
   */
  readonly deleteProfile: (
    profileId: string,
  ) => Effect.Effect<void, ProfileManagementError | AuthExpiredError | StorageError>;

  readonly getActiveProfile: () => Effect.Effect<string | null, StorageError>;

  /**
   * Ends this page's session, with no request and without touching storage,
   * when another tab has signed out or signed in since: the stored account is
   * gone, or belongs to another sign-in. `createOsnAuthRuntime` calls it on
   * every `storage` event for the stored account; every `authFetch` makes the
   * same check first.
   */
  readonly checkStoredAccount: () => Effect.Effect<void, StorageError>;

  /**
   * `fetch` with the active profile's access token, renewed as needed. The
   * contract is `AuthFetch`'s (`./runtime`): a token inside its renew lead is
   * renewed before the request goes out, a 401 is renewed and retried once,
   * and the session ends only on a refusal. `fetch`'s own rejection arrives as
   * `AuthFetchTransportError`.
   *
   * `Authorization` is always the account's token, whatever `init` carried;
   * nothing else in `init` is touched. `credentials` defaults to `"include"`.
   */
  readonly authFetch: (
    input: string,
    init?: RequestInit,
  ) => Effect.Effect<
    Response,
    | AuthExpiredError
    | TokenRefreshError
    | ActiveProfileResetError
    | AuthFetchTransportError
    | StorageError
  >;
}

export class OsnAuth extends Context.Service<OsnAuth, OsnAuthService>()("@osn/client/OsnAuth") {}

export interface OsnAuthLiveOptions {
  /**
   * Called after the service ends the session or resets the active profile
   * itself — never for `logout`, `setSession` or `adoptSession`, whose
   * callers already know, nor for the profile a `switchProfile` makes active.
   * `createOsnAuthRuntime` fans it out to its listeners.
   */
  readonly onSessionChange?: (change: SessionChange) => void;
  /** Called as a `logout` begins, before its request goes out. */
  readonly onLogout?: () => void;
}

export function createOsnAuthLive(
  config: OsnAuthConfig,
  options?: OsnAuthLiveOptions,
): Layer.Layer<OsnAuth, never, Storage> {
  return Layer.effect(
    OsnAuth,
    Effect.gen(function* () {
      const storage = yield* Storage;

      let cache: AccountSession | null | undefined;

      const deletedProfiles = new Set<string>();

      let sessionGeneration = 0;

      const supersede = () => {
        sessionGeneration += 1;
        inFlightRefresh = null;
        inFlightBootstrap = null;
        renewBackoffMs = 0;
        renewBlockedUntil = 0;
      };

      const supersededError = () =>
        new AuthExpiredError({ cause: "the session changed while the request was out" });

      const notify = (change: SessionChange) => options?.onSessionChange?.(change);

      const saveAccountSession = (account: AccountSession) => {
        pruneExpiredTokens(account);
        cache = account;
        return storage.set(ACCOUNT_SESSION_KEY, storedValue(account));
      };

      const getAccountSession = () =>
        Effect.gen(function* () {
          if (cache !== undefined) return cache;

          const raw = yield* storage.get(ACCOUNT_SESSION_KEY);
          if (!raw) {
            cache = null;
            return null;
          }
          let stored: ReturnType<typeof decodeStoredAccount>;
          try {
            stored = decodeStoredAccount(JSON.parse(raw));
          } catch {
            yield* storage.remove(ACCOUNT_SESSION_KEY);
            cache = null;
            return null;
          }
          const signInId = stored.signInId ?? newSignInId();
          const account: AccountSession = {
            hasSession: stored.hasSession,
            activeProfileId: stored.activeProfileId,
            signInId,
            sessionEpoch: stored.sessionEpoch ?? signInId,
            profileTokens: {},
            scopes: [],
            idToken: null,
          };
          cache = account;
          const clean = storedValue(account);
          if (clean !== raw) yield* storage.set(ACCOUNT_SESSION_KEY, clean);
          return account;
        });

      const endSession = (keepStored = false) =>
        Effect.gen(function* () {
          const held = cache !== null && cache !== undefined;
          supersede();
          cache = null;
          if (!keepStored) {
            yield* storage.remove(ACCOUNT_SESSION_KEY).pipe(Effect.catch(() => Effect.void));
          }
          if (held) notify({ kind: "ended" });
        });

      const syncFromStorage = () =>
        Effect.gen(function* () {
          const loaded = cache !== undefined;
          const account = yield* getAccountSession();
          if (!loaded || !account) return account;

          const generation = sessionGeneration;
          const raw = yield* storage.get(ACCOUNT_SESSION_KEY);
          if (sessionGeneration !== generation) return cache ?? null;
          if (raw === null) {
            yield* endSession();
            return null;
          }
          let stored: ReturnType<typeof decodeStoredAccount> | null = null;
          try {
            stored = decodeStoredAccount(JSON.parse(raw));
          } catch {}
          if (stored && stored.signInId !== account.signInId) {
            yield* endSession(true);
            return null;
          }
          if (stored?.sessionEpoch && stored.sessionEpoch !== account.sessionEpoch) {
            account.sessionEpoch = stored.sessionEpoch;
          }
          return account;
        });

      interface Mark {
        readonly generation: number;
        readonly signInId: string | null;
        readonly sessionEpoch: string | null;
      }

      const markNow = () =>
        Effect.gen(function* () {
          const generation = sessionGeneration;
          const account = yield* getAccountSession();
          return {
            generation,
            signInId: account?.signInId ?? null,
            sessionEpoch: account?.sessionEpoch ?? null,
          } satisfies Mark;
        });

      type SupersededState =
        | { readonly kind: "none" }
        | { readonly kind: "ended" }
        | { readonly kind: "reauthed"; readonly sessionEpoch: string };

      const checkSuperseded = (mark: Mark): Effect.Effect<SupersededState, StorageError> =>
        Effect.gen(function* () {
          const raw = yield* storage.get(ACCOUNT_SESSION_KEY);
          if (sessionGeneration !== mark.generation) return { kind: "ended" };
          let signInId: string | null | undefined = null;
          let sessionEpoch: string | null | undefined = null;
          if (raw !== null) {
            try {
              const decoded = decodeStoredAccount(JSON.parse(raw));
              signInId = decoded.signInId ?? "";
              sessionEpoch = decoded.sessionEpoch ?? signInId;
            } catch {
              signInId = undefined;
              sessionEpoch = undefined;
            }
          }
          if (signInId === undefined) return { kind: "none" };
          if (signInId !== mark.signInId) {
            yield* endSession(signInId !== null);
            return { kind: "ended" };
          }
          if (
            mark.sessionEpoch !== null &&
            sessionEpoch !== null &&
            sessionEpoch !== undefined &&
            sessionEpoch !== mark.sessionEpoch
          ) {
            if (cache && cache.signInId === signInId) {
              cache.sessionEpoch = sessionEpoch;
            }
            return { kind: "reauthed", sessionEpoch };
          }
          return { kind: "none" };
        });

      const superseded = (mark: Mark) =>
        Effect.map(checkSuperseded(mark), (state) => state.kind === "ended");

      const getSession = () =>
        Effect.gen(function* () {
          const account = yield* getAccountSession();
          if (!account) return null;
          return toSession(account);
        });

      class TerminalGrantError {
        readonly _tag = "TerminalGrantError";
        constructor(readonly status: number) {}
      }

      class UnknownGrantError {
        readonly _tag = "UnknownGrantError";
        constructor(readonly status: number) {}
      }

      class RateLimitedGrantError {
        readonly _tag = "RateLimitedGrantError";
        constructor(readonly retryAfterMs: number | undefined) {}
      }

      class NetworkGrantError {
        readonly _tag = "NetworkGrantError";
        constructor(readonly cause: unknown) {}
      }

      const TOKEN_GRANT_RETRY_DELAYS_MS = [200, 400] as const;

      const NETWORK_GRANT_RETRY_DELAYS_MS = [200] as const;

      const UNKNOWN_GRANT_RETRY_DELAY_MS = 250;

      const fetchTokenGrantOnce = (profileId: string | undefined) =>
        Effect.gen(function* () {
          const response = yield* Effect.tryPromise({
            try: () =>
              sessionFetch(`${config.issuerUrl}/token`, {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                credentials: "include",
                body: new URLSearchParams(
                  profileId === undefined
                    ? { grant_type: "refresh_token" }
                    : { grant_type: "refresh_token", profile_id: profileId },
                ).toString(),
              }),
            catch: (cause) =>
              cause instanceof Error && cause.name === "TypeError"
                ? new NetworkGrantError(cause)
                : new TokenRefreshError({ cause }),
          });

          const raw = yield* Effect.tryPromise({
            try: async () => {
              if (response.ok) return (await response.json()) as unknown;
              if (response.status === 429) {
                throw new RateLimitedGrantError(
                  parseRetryAfterMs(response.headers.get("retry-after")),
                );
              }
              if (response.status >= 400 && response.status < 500) {
                const body: unknown = await response.json().catch(() => null);
                if (response.status === 400 && grantRefusalLeftStatusUnknown(body)) {
                  throw new UnknownGrantError(response.status);
                }
                throw new TerminalGrantError(response.status);
              }
              throw new Error(`Token grant failed (transient): ${response.status}`);
            },
            catch: (cause) =>
              cause instanceof TerminalGrantError ||
              cause instanceof UnknownGrantError ||
              cause instanceof RateLimitedGrantError
                ? cause
                : new TokenRefreshError({ cause }),
          });

          return yield* Effect.try({
            try: () => parseTokenResponse(raw),
            catch: (cause) => new TokenRefreshError({ cause }),
          });
        });

      const grantGone = () =>
        new TokenRefreshError({ cause: "the session this grant was for has gone" });

      const fetchTokenGrant = (profileId: string | undefined, generation: number | null) =>
        Effect.gen(function* () {
          let lastError: TokenRefreshError = new TokenRefreshError({ cause: "no attempt" });
          let unknownRetried = false;
          let attempt = 0;
          for (;;) {
            const result = yield* Effect.result(fetchTokenGrantOnce(profileId));
            if (result._tag === "Success") return result.success;

            const err = result.failure;
            if (err instanceof TerminalGrantError) {
              return yield* Effect.fail(
                new TokenRefreshError({ cause: `invalid_grant (${err.status})`, refused: true }),
              );
            }

            if (err instanceof RateLimitedGrantError) {
              return yield* Effect.fail(
                new TokenRefreshError({
                  cause: "token grant rate limited (429)",
                  retryAfterMs: err.retryAfterMs,
                }),
              );
            }

            if (err instanceof UnknownGrantError) {
              if (unknownRetried) {
                return yield* Effect.fail(
                  new TokenRefreshError({ cause: `invalid_grant (${err.status}), status unknown` }),
                );
              }
              unknownRetried = true;
              yield* Effect.sleep(`${UNKNOWN_GRANT_RETRY_DELAY_MS} millis`);
              if (generation !== null && sessionGeneration !== generation) {
                return yield* Effect.fail(grantGone());
              }
              continue;
            }

            const isNetwork = err instanceof NetworkGrantError;
            lastError = isNetwork ? new TokenRefreshError({ cause: err.cause }) : err;
            const delays = isNetwork ? NETWORK_GRANT_RETRY_DELAYS_MS : TOKEN_GRANT_RETRY_DELAYS_MS;
            const delay: number | undefined = delays[attempt];
            if (delay === undefined) return yield* Effect.fail(lastError);
            attempt += 1;
            yield* Effect.sleep(`${delay} millis`);
            if (generation !== null && sessionGeneration !== generation) {
              return yield* Effect.fail(grantGone());
            }
          }
        });

      type GrantResult =
        | { readonly _tag: "Failure"; readonly failure: TokenRefreshError }
        | { readonly _tag: "Success"; readonly success: ReturnType<typeof parseTokenResponse> };
      interface GrantInFlight {
        readonly profileId: string | undefined;
        readonly generation: number | null;
        readonly promise: Promise<GrantResult>;
      }
      let inFlightGrant: GrantInFlight | null = null;

      const startGrant = (
        profileId: string | undefined,
        generation: number | null,
      ): GrantInFlight => {
        const promise = Effect.runPromise(
          Effect.result(fetchTokenGrant(profileId, generation)),
        ) as Promise<GrantResult>;
        const entry = { profileId, generation, promise };
        inFlightGrant = entry;
        void promise.finally(() => {
          if (inFlightGrant === entry) inFlightGrant = null;
        });
        return entry;
      };

      const sharedTokenGrant = (
        profileId?: string,
        generation: number | null = sessionGeneration,
      ) =>
        Effect.gen(function* () {
          for (;;) {
            if (generation !== null && sessionGeneration !== generation) {
              return yield* Effect.fail(grantGone());
            }
            const entry = inFlightGrant ?? startGrant(profileId, generation);
            const result = yield* Effect.tryPromise({
              try: () => entry.promise,
              catch: (cause) => new TokenRefreshError({ cause }),
            });
            if (generation !== null && entry.generation !== generation) {
              if (inFlightGrant === entry) inFlightGrant = null;
              continue;
            }
            if (result._tag === "Failure") return yield* Effect.fail(result.failure);
            if (
              profileId === undefined ||
              entry.profileId === profileId ||
              extractJwtSub(result.success.accessToken) === profileId
            ) {
              return result.success;
            }
            if (inFlightGrant === entry) inFlightGrant = null;
          }
        });

      type RefreshResult =
        | {
            readonly _tag: "Failure";
            readonly failure:
              | TokenRefreshError
              | ActiveProfileResetError
              | AuthExpiredError
              | StorageError;
          }
        | { readonly _tag: "Success"; readonly success: Session };
      let inFlightRefresh: Promise<RefreshResult> | null = null;

      let renewBackoffMs = 0;
      let renewBlockedUntil = 0;

      const noteRenewal = (result: RefreshResult) => {
        const failure = result._tag === "Failure" ? result.failure : null;
        if (failure instanceof TokenRefreshError) {
          if (failure.refused) return;
          if (failure.reauthenticated) {
            renewBackoffMs = 0;
            renewBlockedUntil = 0;
            return;
          }
          renewBackoffMs =
            renewBackoffMs === 0
              ? RENEW_BACKOFF_FIRST_MS
              : Math.min(renewBackoffMs * 2, RENEW_BACKOFF_MAX_MS);
          renewBlockedUntil = epochMilliseconds() + (failure.retryAfterMs ?? renewBackoffMs);
          return;
        }
        if (failure instanceof StorageError) return;
        renewBackoffMs = 0;
        renewBlockedUntil = 0;
      };

      const doRefresh = () =>
        Effect.gen(function* () {
          const generation = sessionGeneration;
          const account = yield* getAccountSession();
          if (!account) {
            return yield* Effect.fail(
              new TokenRefreshError({ cause: "No session available", refused: true }),
            );
          }
          const mark: Mark = {
            generation,
            signInId: account.signInId,
            sessionEpoch: account.sessionEpoch,
          };

          const wanted = account.activeProfileId;
          const answer = yield* Effect.result(sharedTokenGrant(wanted, generation));

          const state = yield* checkSuperseded(mark);
          if (state.kind === "ended") return yield* Effect.fail(supersededError());
          if (answer._tag === "Failure") {
            if (answer.failure.refused && state.kind === "reauthed") {
              return yield* Effect.fail(
                new TokenRefreshError({
                  cause: "session re-authenticated in another tab while grant was in flight",
                  reauthenticated: true,
                }),
              );
            }
            if (answer.failure.refused) yield* endSession();
            return yield* Effect.fail(answer.failure);
          }
          const next = answer.success;

          const granted = extractJwtSub(next.accessToken);
          if (granted === null) {
            return yield* Effect.fail(
              new TokenRefreshError({ cause: "the granted token names no profile" }),
            );
          }
          if (deletedProfiles.has(granted)) {
            return yield* Effect.fail(
              new ActiveProfileResetError({
                profileId: account.activeProfileId,
                message: "The profile this request was made as is gone; nothing was sent",
              }),
            );
          }
          const before = account.profileTokens[granted]?.accessToken;
          const wasPending = before !== undefined && isPendingDeletionToken(before);
          const isPending = isPendingDeletionToken(next.accessToken);
          account.profileTokens[granted] = {
            accessToken: next.accessToken,
            expiresAt: next.expiresAt,
          };
          account.hasSession = true;
          account.scopes = next.scopes;
          account.idToken = next.idToken;

          if (granted === wanted || account.activeProfileId === granted) {
            yield* saveAccountSession(account);
            if (wasPending !== isPending) notify({ kind: "pending-deletion", pending: isPending });
            return next;
          }

          if (account.activeProfileId !== wanted) {
            yield* saveAccountSession(account);
            return yield* Effect.fail(
              new ActiveProfileResetError({
                profileId: account.activeProfileId,
                message: "The profile this request was made as is gone; nothing was sent",
              }),
            );
          }
          account.activeProfileId = granted;
          yield* saveAccountSession(account);
          notify({ kind: "profile-reset", profileId: granted });
          return yield* Effect.fail(
            new ActiveProfileResetError({
              profileId: granted,
              message: "The active profile is gone; the default profile is active",
            }),
          );
        });

      const startRefresh = () => {
        const generation = sessionGeneration;
        const promise = (
          Effect.runPromise(Effect.result(doRefresh())) as Promise<RefreshResult>
        ).then((result) => {
          if (sessionGeneration === generation) noteRenewal(result);
          return result;
        });
        inFlightRefresh = promise;
        void promise.finally(() => {
          if (inFlightRefresh === promise) inFlightRefresh = null;
        });
        return promise;
      };

      const refreshSession = () =>
        Effect.gen(function* () {
          const flight = inFlightRefresh ?? startRefresh();
          const result = yield* Effect.tryPromise({
            try: () => flight,
            catch: (cause) => new TokenRefreshError({ cause }),
          });
          if (result._tag === "Failure") {
            return yield* Effect.fail(result.failure);
          }
          return result.success;
        });

      const refreshHeldSession = (): Effect.Effect<HeldSession, TokenRefreshError> =>
        Effect.map(sharedTokenGrant(undefined, null), (session): HeldSession => ({
          held: true,
          session,
        }));

      type BootstrapResult =
        | { readonly _tag: "Failure"; readonly failure: StorageError }
        | { readonly _tag: "Success"; readonly success: Session | null };
      let inFlightBootstrap: Promise<BootstrapResult> | null = null;

      const doBootstrap = (
        wanted: string | undefined,
        signInId: string | undefined,
        sessionEpoch: string | undefined,
        retried = false,
      ): Effect.Effect<Session | null, StorageError> =>
        Effect.gen(function* () {
          const mark: Mark = {
            generation: sessionGeneration,
            signInId: signInId ?? null,
            sessionEpoch: sessionEpoch ?? null,
          };
          if (yield* superseded(mark)) return cache ? toSession(cache) : null;
          const answer = yield* Effect.result(sharedTokenGrant(wanted, mark.generation));

          const state = yield* checkSuperseded(mark);
          if (state.kind === "ended") return cache ? toSession(cache) : null;

          const unusable =
            answer._tag === "Failure"
              ? answer.failure.refused === true
              : isRestrictedToken(answer.success.accessToken);
          if (unusable && state.kind === "reauthed" && !retried) {
            return yield* doBootstrap(wanted, signInId, state.sessionEpoch, true);
          }

          if (answer._tag === "Failure") {
            if (answer.failure.refused && state.kind !== "reauthed") {
              cache = null;
              yield* storage.remove(ACCOUNT_SESSION_KEY).pipe(Effect.catch(() => Effect.void));
            }
            return null;
          }
          const next = answer.success;

          if (isRestrictedToken(next.accessToken)) {
            cache = null;
            if (state.kind !== "reauthed") {
              yield* storage.remove(ACCOUNT_SESSION_KEY).pipe(Effect.catch(() => Effect.void));
            }
            return null;
          }

          const profileId = extractJwtSub(next.accessToken) ?? "default";
          const nextSignInId = signInId ?? newSignInId();
          const account: AccountSession = {
            hasSession: true,
            activeProfileId: profileId,
            signInId: nextSignInId,
            sessionEpoch:
              state.kind === "reauthed" ? state.sessionEpoch : (sessionEpoch ?? nextSignInId),
            profileTokens: {
              [profileId]: {
                accessToken: next.accessToken,
                expiresAt: next.expiresAt,
              },
            },
            scopes: next.scopes,
            idToken: next.idToken,
          };
          yield* saveAccountSession(account);
          return next;
        });

      const startBootstrap = (
        wanted: string | undefined,
        signInId: string | undefined,
        sessionEpoch: string | undefined,
      ) => {
        const promise = Effect.runPromise(
          Effect.result(doBootstrap(wanted, signInId, sessionEpoch)),
        ) as Promise<BootstrapResult>;
        inFlightBootstrap = promise;
        void promise.finally(() => {
          if (inFlightBootstrap === promise) inFlightBootstrap = null;
        });
        return promise;
      };

      const bootstrapFromCookie = (wanted?: string, signInId?: string, sessionEpoch?: string) =>
        Effect.gen(function* () {
          const flight = inFlightBootstrap ?? startBootstrap(wanted, signInId, sessionEpoch);

          const result = yield* Effect.tryPromise({
            try: () => flight,
            catch: (cause) => new TokenRefreshError({ cause }),
          }).pipe(Effect.orElseSucceed((): BootstrapResult | null => null));
          return result?._tag === "Success" ? result.success : null;
        });

      const loadSession = (): Effect.Effect<Session | null, StorageError> =>
        Effect.gen(function* () {
          const account = yield* getAccountSession();
          if (!account) {
            return hasSessionMarker() ? yield* bootstrapFromCookie() : null;
          }

          const live = toSession(account);
          if (live) return live;

          if (account.hasSession) {
            return yield* bootstrapFromCookie(
              account.activeProfileId,
              account.signInId,
              account.sessionEpoch,
            );
          }
          return null;
        });

      const logout = () =>
        Effect.gen(function* () {
          sessionWrites += 1;
          options?.onLogout?.();
          const cleared = yield* Effect.tryPromise({
            try: () =>
              sessionFetch(`${config.issuerUrl}/logout`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: "{}",
              }),
            catch: () => new StorageError({ cause: "Logout request failed" }),
          }).pipe(
            Effect.map((res) => res.ok),
            Effect.catch(() => Effect.succeed(false)),
          );
          supersede();
          cache = null;
          yield* storage.remove(ACCOUNT_SESSION_KEY);
          return cleared;
        });

      let sessionWrites = 0;

      const storedSignIn = () =>
        storage.get(ACCOUNT_SESSION_KEY).pipe(
          Effect.catch(() => Effect.succeed(null)),
          Effect.map((raw) => {
            if (raw === null) return null;
            try {
              const { activeProfileId, signInId } = decodeStoredAccount(JSON.parse(raw));
              return signInId ? { activeProfileId, signInId } : null;
            } catch {
              return null;
            }
          }),
        );

      const persistSession = (session: Session, continued: string | null) =>
        Effect.gen(function* () {
          sessionWrites += 1;
          const sub = extractJwtSub(session.accessToken);
          const stored = yield* storedSignIn();
          const kept =
            sub !== null &&
            stored !== null &&
            (stored.activeProfileId === sub || stored.signInId === continued)
              ? stored.signInId
              : undefined;
          supersede();
          yield* saveAccountSession(sessionToAccountSession(session, kept));
        });

      const setSession = (session: Session) => persistSession(session, null);

      const accountHolds = (session: Session, profileId: string) =>
        Effect.promise(() =>
          withDeadline(OsnApiError, ADOPT_LIST_DEADLINE_MS, async (signal) => {
            const res = await fetch(`${config.issuerUrl}/profiles/list`, {
              headers: { Authorization: `Bearer ${session.accessToken}` },
              credentials: "include",
              signal,
            });
            if (!res.ok) return false;
            const { profiles } = decodeListProfilesResponse(await res.json());
            return profiles.some((profile) => profile.id === profileId);
          }).catch(() => false),
        );

      const adoptSession = (session: Session) =>
        Effect.gen(function* () {
          sessionWrites += 1;
          const write = sessionWrites;
          const sub = extractJwtSub(session.accessToken);
          const stored = sub === null ? null : yield* storedSignIn();
          const continued =
            stored !== null &&
            stored.activeProfileId !== sub &&
            (yield* accountHolds(session, stored.activeProfileId))
              ? stored.signInId
              : null;
          if (sessionWrites !== write) return;
          yield* persistSession(session, continued);
        });

      const renew = () =>
        Effect.gen(function* () {
          if (epochMilliseconds() < renewBlockedUntil) {
            return yield* Effect.fail(
              new TokenRefreshError({
                cause: "renewal paused after a failed attempt",
                message: "Could not renew the session; try again",
              }),
            );
          }
          const result = yield* Effect.result(refreshSession());
          if (result._tag === "Success") return result.success;
          const err = result.failure;
          if (err instanceof TokenRefreshError) {
            if (err.refused) return yield* Effect.fail(new AuthExpiredError({ cause: err.cause }));
            return yield* Effect.fail(
              new TokenRefreshError({
                cause: err.cause,
                message: "Could not renew the session; try again",
              }),
            );
          }
          return yield* Effect.fail(err);
        });

      const renewOrKeep = (held: ProfileToken | undefined) =>
        Effect.gen(function* () {
          const renewed = yield* Effect.result(renew());
          if (renewed._tag === "Success") return renewed.success.accessToken;
          if (
            renewed.failure instanceof TokenRefreshError &&
            held &&
            epochMilliseconds() < held.expiresAt
          ) {
            return held.accessToken;
          }
          return yield* Effect.fail(renewed.failure);
        });

      const send = (input: string, init: RequestInit | undefined, accessToken: string) => {
        const headers = new Headers(init?.headers);
        headers.set("Authorization", `Bearer ${accessToken}`);
        return Effect.tryPromise({
          try: () => fetch(input, { credentials: "include", ...init, headers }),
          catch: (cause) => new AuthFetchTransportError({ cause }),
        });
      };

      const authFetch = (input: string, init?: RequestInit) =>
        Effect.gen(function* () {
          if (!onIssuerOrigin(input, config.issuerUrl)) {
            return yield* Effect.fail(
              new AuthFetchTransportError({
                cause: new TypeError("authFetch sends only to the issuer's origin"),
              }),
            );
          }

          const generation = sessionGeneration;
          const account = yield* syncFromStorage();
          if (!account) {
            return yield* Effect.fail(new AuthExpiredError({ cause: "no session" }));
          }
          const mark: Mark = {
            generation,
            signInId: account.signInId,
            sessionEpoch: account.sessionEpoch,
          };
          const madeFor = () =>
            sessionGeneration === generation ? Effect.void : Effect.fail(supersededError());

          const held = account.profileTokens[account.activeProfileId];
          const token = needsRenewal(held) ? yield* renewOrKeep(held) : held!.accessToken;
          yield* madeFor();

          const first = yield* send(input, init, token);
          yield* madeFor();
          if (first.status !== 401) return first;

          const renewed = yield* renew();
          yield* madeFor();
          const second = yield* send(input, init, renewed.accessToken);
          yield* madeFor();
          if (second.status === 401 && isPendingDeletionToken(renewed.accessToken)) return second;
          if (second.status === 401) {
            const state = yield* checkSuperseded(mark);
            if (state.kind === "ended") return yield* Effect.fail(supersededError());
            if (state.kind === "reauthed") {
              return yield* Effect.fail(
                new TokenRefreshError({
                  cause: "session re-authenticated in another tab while request was in flight",
                }),
              );
            }
            yield* endSession();
            return yield* Effect.fail(
              new AuthExpiredError({ cause: "refresh did not repair 401" }),
            );
          }
          return second;
        });

      const profileRequest = <T>(
        path: string,
        init: { method: "GET" | "POST" | "PATCH"; body?: string },
        decode: (raw: unknown) => T,
      ) =>
        Effect.gen(function* () {
          const account = yield* getAccountSession();
          if (!account) {
            return yield* Effect.fail(
              new ProfileManagementError({ cause: "No session available" }),
            );
          }

          const res = yield* authFetch(`${config.issuerUrl}${path}`, {
            ...init,
            headers: { "Content-Type": "application/json" },
            credentials: "include",
          }).pipe(
            Effect.mapError((cause): AuthExpiredError | ProfileManagementError => {
              if (cause instanceof AuthExpiredError) return cause;
              if (cause instanceof AuthFetchTransportError) {
                return new ProfileManagementError({ cause: cause.cause, status: 0 });
              }
              return new ProfileManagementError({ cause });
            }),
          );

          const body = yield* Effect.promise(() => safeJson<unknown>(res));
          if (!res.ok || body === null) {
            return yield* Effect.fail(
              new ProfileManagementError({
                cause: new Error(
                  `${res.ok ? "Invalid response" : "Request failed"}: ${res.status}`,
                ),
                status: res.status,
                code: res.ok ? undefined : errorCode(body),
              }),
            );
          }
          return yield* Effect.try({
            try: () => decode(body),
            catch: (cause) => new ProfileManagementError({ cause }),
          });
        });

      const currentAccount = () =>
        Effect.gen(function* () {
          const account = yield* getAccountSession();
          if (!account) {
            return yield* Effect.fail(
              new ProfileManagementError({ cause: "No session available" }),
            );
          }
          return account;
        });

      const listProfiles = () =>
        Effect.map(
          profileRequest("/profiles/list", { method: "GET" }, decodeListProfilesResponse),
          (res): ProfileList => ({
            profiles: res.profiles as PublicProfile[],
            maxProfiles: res.maxProfiles ?? null,
            mainProfileId: res.mainProfileId ?? null,
          }),
        );

      const switchProfile = (profileId: string) =>
        Effect.gen(function* () {
          const mark = yield* markNow();
          const res = yield* profileRequest(
            "/profiles/switch",
            { method: "POST", body: JSON.stringify({ profile_id: profileId }) },
            decodeSwitchProfileResponse,
          );
          if (yield* superseded(mark)) return yield* Effect.fail(supersededError());

          const account = yield* currentAccount();
          const serverProfileId = (res.profile as PublicProfile).id;
          if (deletedProfiles.has(serverProfileId)) {
            return yield* Effect.fail(
              new ProfileManagementError({ cause: "the profile was deleted during the switch" }),
            );
          }
          const expiresAt = epochMilliseconds() + res.expires_in * 1000;
          account.profileTokens[serverProfileId] = {
            accessToken: res.access_token,
            expiresAt,
          };
          account.activeProfileId = serverProfileId;
          yield* saveAccountSession(account);

          const session: Session = {
            accessToken: res.access_token,
            idToken: account.idToken,
            expiresAt,
            scopes: account.scopes,
          };

          return { session, profile: res.profile as PublicProfile };
        });

      const createProfile = (handle: string, displayName?: string) =>
        Effect.map(
          profileRequest(
            "/profiles/create",
            {
              method: "POST",
              body: JSON.stringify(
                (displayName === undefined
                  ? { handle }
                  : { handle, display_name: displayName }) satisfies Record<string, string>,
              ),
            },
            decodeCreateProfileResponse,
          ),
          (res) => res.profile as PublicProfile,
        );

      const updateProfile = (profileId: string, patch: { readonly displayName: string }) =>
        Effect.map(
          profileRequest(
            `/profiles/${encodeURIComponent(profileId)}`,
            { method: "PATCH", body: JSON.stringify({ display_name: patch.displayName }) },
            decodeUpdateProfileResponse,
          ),
          (res) => res.profile as PublicProfile,
        );

      const deleteProfile = (profileId: string) =>
        Effect.gen(function* () {
          const mark = yield* markNow();
          const answer = yield* profileRequest(
            "/profiles/delete",
            { method: "POST", body: JSON.stringify({ profile_id: profileId }) },
            decodeDeleteProfileResponse,
          );
          if (yield* superseded(mark)) return yield* Effect.fail(supersededError());

          const account = yield* currentAccount();
          deletedProfiles.add(profileId);
          delete account.profileTokens[profileId];
          if (account.activeProfileId === profileId) {
            const held = Object.keys(account.profileTokens)[0];
            account.activeProfileId =
              held ?? Option.getOrUndefined(answer)?.default_profile_id ?? profileId;
          }
          yield* saveAccountSession(account);
        });

      const getActiveProfile = () =>
        Effect.gen(function* () {
          const account = yield* getAccountSession();
          return account?.activeProfileId || null;
        });

      const checkStoredAccount = () => Effect.asVoid(syncFromStorage());

      return {
        getSession,
        loadSession,
        refreshSession,
        refreshHeldSession,
        logout,
        setSession,
        adoptSession,
        listProfiles,
        switchProfile,
        createProfile,
        updateProfile,
        deleteProfile,
        getActiveProfile,
        checkStoredAccount,
        authFetch,
      };
    }),
  );
}

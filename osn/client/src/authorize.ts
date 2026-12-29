import { OsnApiError } from "./api-error";
import type { PublicProfile } from "./tokens";

/**
 * Plain-fetch client for the OIDC consent screen (`/authorize` in @musubi/social).
 *
 * The screen is handed nothing but an opaque request id — every OAuth
 * parameter stays parked server-side. These calls read the request back and
 * post the user's answer:
 *
 *  1. `getContext(requestId)` — who is asking, for what, whether this
 *     browser already holds a session, and whether that account's deletion
 *     is pending.
 *  2. `submitDecision({ requestId, profileId, approved, consentShown })` — the
 *     answer. Success returns an opaque `redirectTo` to assign verbatim.
 *  3. `decline(requestId)` — a refusal with no profile and no session, which
 *     the consent screen's Cancel sends from every screen. The same opaque
 *     `redirectTo`, carrying `access_denied`.
 *
 * Every call must ride the per-request binding cookie
 * (`__Host-osn_oar_<12hex>`, HttpOnly) the provider set on the redirect that
 * brought the user here, so each is `credentials: "include"` and must be
 * made same-site with the issuer. A missing binding cookie is answered
 * exactly like an unknown id: 404 `invalid_request` from the read, 400 from
 * the two writes.
 */

export interface AuthorizeClientConfig {
  /** OSN issuer base URL, e.g. http://localhost:4000 */
  issuerUrl: string;
  /**
   * How long either call may hang before it is aborted, in milliseconds.
   * Defaults to {@link DEFAULT_AUTHORIZE_TIMEOUT_MS}.
   *
   * Without a ceiling a stalled issuer leaves the consent screen on its
   * spinner until the browser's own (minutes-long, unspecified) timeout fires
   * — the retry screen only helps once the promise settles. Pass `0` to opt
   * out and rely on the caller's own `signal`.
   */
  timeoutMs?: number;
}

/**
 * 10s. Long enough to survive a slow mobile handshake on a cold cross-origin
 * landing, short enough that a hung issuer becomes a retry button rather than
 * an indefinite spinner.
 */
export const DEFAULT_AUTHORIZE_TIMEOUT_MS = 10_000;

/** Per-call options. Both calls accept a caller-owned abort signal. */
export interface AuthorizeCallOptions {
  /**
   * Aborted by the caller — e.g. the consent screen cancelling an in-flight
   * context read on unmount. Composed with the timeout, so whichever fires
   * first wins.
   */
  signal?: AbortSignal;
}

/** The error codes the consent screen has to branch on. */
export type AuthorizeErrorCode =
  | "invalid_request"
  | "login_required"
  | "unauthorized"
  | "invalid_client"
  | "access_denied"
  | "consent_required"
  | "rate_limited"
  | "unknown";

export class AuthorizeError extends OsnApiError {
  declare readonly code: AuthorizeErrorCode;

  constructor(code: AuthorizeErrorCode, status: number, message: string) {
    super(message, status, code);
    this.name = "AuthorizeError";
  }

  /** True when the parked request is dead and no retry can revive it. */
  get terminal(): boolean {
    return this.code === "invalid_request" || this.code === "invalid_client";
  }

  /** True when signing in and re-posting the same request id is the fix. */
  get needsSignIn(): boolean {
    return this.code === "login_required" || this.code === "unauthorized";
  }
}

export interface AuthorizeClientInfo {
  clientId: string;
  name: string;
  logoUrl: string | null;
  firstParty: boolean;
  /**
   * The host the authorization code will be delivered to for this request. A
   * verifiable identity signal shown next to the self-asserted `name`, so a
   * user can tell a genuine first-party app from a look-alike third party.
   */
  redirectDomain: string;
}

export interface AuthorizeContext {
  client: AuthorizeClientInfo;
  /** Requested scopes, already split. */
  scopes: string[];
  signedIn: boolean;
  /**
   * True while the signed-in account's deletion is pending. The screen then
   * shows the deletion screen in place of consent, and ignores `profiles`;
   * an approval is refused with `access_denied`.
   */
  pendingDeletion: boolean;
  /** Empty when signed out. */
  profiles: PublicProfile[];
  /**
   * Every profile this client is on for, and so already knows, the main one
   * first; empty when signed out or while the account's deletion is pending.
   * Only one alone is a default choice.
   */
  linkedProfileIds: string[];
  /** The account's main profile; null when signed out, or when it is not in `profiles`. */
  mainProfileId: string | null;
  /**
   * Whether the person must choose a profile before anything is answered.
   * True when the server does not say.
   */
  chooseProfile: boolean;
  /**
   * The profiles an approval may name with no consent screen shown. Empty when
   * the server does not say.
   */
  readyProfileIds: string[];
}

export interface AuthorizeDecisionInput {
  requestId: string;
  profileId: string;
  approved: boolean;
  /**
   * False when no consent screen was in front of the person: they pressed
   * Continue, or a sign-in, a sign-up or a kept account answered a first-party
   * app with nothing to choose. The server answers `consent_required`, and
   * keeps the request, unless the profile is one of `readyProfileIds`. Absent
   * means true.
   */
  consentShown?: boolean;
}

export interface AuthorizeClient {
  /**
   * Read the parked request back. Call on load and again after any sign-in.
   * Throws `AuthorizeError` with code `invalid_request` when the request has
   * expired, been consumed, or was opened in a different browser.
   */
  getContext(requestId: string, options?: AuthorizeCallOptions): Promise<AuthorizeContext>;
  /**
   * Post the user's answer. `approved: false` refuses, as `decline` does, but
   * only for a session fresh enough to approve; the consent screen's Cancel
   * uses `decline`. The returned `redirectTo` is opaque: assign it, never
   * parse it.
   */
  submitDecision(
    input: AuthorizeDecisionInput,
    options?: AuthorizeCallOptions,
  ): Promise<{ redirectTo: string }>;
  /**
   * Refuse the request with no profile and no session: the consent screen's
   * Cancel, signed in or out. Spends the request; the relying party gets
   * `access_denied`. The returned `redirectTo` is opaque: assign it.
   * Throws `AuthorizeError` with code `invalid_request` when the request has
   * expired, been answered, or was opened in a different browser.
   */
  decline(requestId: string, options?: AuthorizeCallOptions): Promise<{ redirectTo: string }>;
}

interface ErrorBody {
  error?: string;
  error_description?: string;
  message?: string;
}

const KNOWN_CODES: AuthorizeErrorCode[] = [
  "invalid_request",
  "login_required",
  "unauthorized",
  "invalid_client",
  "access_denied",
  "consent_required",
];

const toError = (status: number, body: ErrorBody): AuthorizeError => {
  if (status === 429) {
    return new AuthorizeError("rate_limited", status, "Too many attempts. Try again in a minute.");
  }
  const raw = body.error ?? "";
  const code = (KNOWN_CODES as string[]).includes(raw) ? (raw as AuthorizeErrorCode) : "unknown";
  const message = body.error_description ?? body.message ?? raw ?? `Request failed: ${status}`;
  return new AuthorizeError(
    code,
    status,
    message.length > 0 ? message : `Request failed: ${status}`,
  );
};

export function createAuthorizeClient(config: AuthorizeClientConfig): AuthorizeClient {
  const base = config.issuerUrl.replace(/\/$/, "");
  const timeoutMs = config.timeoutMs ?? DEFAULT_AUTHORIZE_TIMEOUT_MS;

  const send = async (
    url: string,
    init: RequestInit,
    options: AuthorizeCallOptions | undefined,
    callTimeoutMs: number,
  ): Promise<{ res: Response; json: unknown }> => {
    const caller = options?.signal;
    if (caller?.aborted) throw caller.reason;

    const controller = new AbortController();
    const onCallerAbort = () => controller.abort(caller!.reason);
    caller?.addEventListener("abort", onCallerAbort, { once: true });

    let timedOut = false;
    const timer =
      callTimeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, callTimeoutMs)
        : undefined;

    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      try {
        return { res, json: await res.json() };
      } catch (cause) {
        if (controller.signal.aborted) throw cause;
        return { res, json: {} };
      }
    } catch (cause) {
      if (caller?.aborted) throw cause;
      if (timedOut) {
        throw new AuthorizeError("unknown", 0, "This is taking too long. Try again.");
      }
      throw new AuthorizeError("unknown", 0, "Could not reach the server. Check your connection.");
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      caller?.removeEventListener("abort", onCallerAbort);
    }
  };

  const getContext = async (
    requestId: string,
    options?: AuthorizeCallOptions,
  ): Promise<AuthorizeContext> => {
    const { res, json: body } = await send(
      `${base}/authorize/context?request=${encodeURIComponent(requestId)}`,
      { method: "GET", credentials: "include", headers: { Accept: "application/json" } },
      options,
      timeoutMs,
    );
    const json = body as Partial<AuthorizeContext> & ErrorBody;
    if (!res.ok || !json.client || !Array.isArray(json.scopes)) {
      throw toError(res.status, json);
    }
    return {
      client: json.client,
      scopes: json.scopes,
      signedIn: json.signedIn === true,
      pendingDeletion: json.pendingDeletion === true,
      profiles: Array.isArray(json.profiles) ? json.profiles : [],
      linkedProfileIds: Array.isArray(json.linkedProfileIds) ? json.linkedProfileIds : [],
      mainProfileId: json.mainProfileId ?? null,
      chooseProfile: json.chooseProfile !== false,
      readyProfileIds: Array.isArray(json.readyProfileIds) ? json.readyProfileIds : [],
    };
  };

  const submitDecision = async (
    input: AuthorizeDecisionInput,
    options?: AuthorizeCallOptions,
  ): Promise<{ redirectTo: string }> => {
    const { res, json: body } = await send(
      `${base}/authorize/decision`,
      {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
      options,
      0,
    );
    const json = body as { redirectTo?: string } & ErrorBody;
    if (!res.ok || typeof json.redirectTo !== "string") {
      throw toError(res.status, json);
    }
    return { redirectTo: json.redirectTo };
  };

  const decline = async (
    requestId: string,
    options?: AuthorizeCallOptions,
  ): Promise<{ redirectTo: string }> => {
    const { res, json: body } = await send(
      `${base}/authorize/decline`,
      {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId }),
      },
      options,
      0,
    );
    const json = body as { redirectTo?: string } & ErrorBody;
    if (!res.ok || typeof json.redirectTo !== "string") {
      throw toError(res.status, json);
    }
    return { redirectTo: json.redirectTo };
  };

  return { getContext, submitDecision, decline };
}

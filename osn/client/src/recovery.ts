import { OsnApiError } from "./api-error";
import { reach, readJson, responseError } from "./auth-fetch";
import { safeJson } from "./response-body";
import type { AuthFetch } from "./runtime";
import { sessionFetch } from "./session-fetch";
import { parseTokenResponse, type Session } from "./tokens";

/**
 * Plain-fetch helpers for Copenhagen Book M2 — recovery codes.
 *
 *  1. `generateRecoveryCodes({ stepUpToken })` — authenticated (through
 *     `authFetch`) and step-up gated. Returns the fresh set once; replaces any
 *     existing set on the server.
 *  2. `getRecoveryCodesStatus()` — authenticated. Counts only, so a settings
 *     panel can say "you have none" without a ceremony.
 *  3. `loginWithRecoveryCode({ identifier, code })` — unauthenticated. Burns
 *     the supplied code and establishes a full session + profile. All other
 *     existing sessions for the account are revoked server-side.
 *  4. `emailRecoveryBegin` / `emailRecoveryStatus` / `emailRecoveryResend`
 *     and `totpRecoveryComplete` — unauthenticated account recovery by a
 *     factor that is neither a passkey nor a recovery code: an emailed link,
 *     confirmed on any device, or an authenticator code. Unlike (3) these
 *     establish a RESTRICTED session that can only enrol a passkey and expires
 *     in 15 minutes; a UI must send the user straight into passkey enrolment.
 *     See `wiki/osn/account-recovery-factors.md` and `wiki/osn/email-links.md`.
 *  5. `endRecoverySession({ accessToken })` — ends such a restricted session
 *     by its own access token, for a UI leaving recovery without a passkey.
 *
 * Kept in its own module so UI surfaces (settings panel, sign-in recovery
 * modal) can import the exact shape they need without pulling in the full
 * Effect-based `OsnAuth` service.
 */

export interface RecoveryClientConfig {
  /** OSN issuer base URL, e.g. http://localhost:4000 */
  issuerUrl: string;
  /** The page runtime's `authFetch`, for the two authenticated methods. */
  authFetch: AuthFetch;
}

export class RecoveryError extends OsnApiError {
  constructor(message: string, status: number, code?: string) {
    super(message, status, code);
    this.name = "RecoveryError";
  }
}

/** Matches `PublicProfile` in `@osn/api`. */
export interface RecoveryProfile {
  id: string;
  handle: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface RecoveryLoginResult {
  session: Session;
  profile: RecoveryProfile;
}

/** An email recovery the tab began: what it keeps, and the number it shows. */
export interface EmailRecoveryRequest {
  readonly requestId: string;
  /** Kept by this tab alone; whoever holds it receives the restricted session. */
  readonly claimSecret: string;
  /** Shown while waiting: the link's confirm step asks for it. */
  readonly pairingCode: string;
  /** Unix seconds. */
  readonly expiresAt: number;
}

/**
 * What an email-recovery status poll learned: still waiting, gone (every
 * refusal, including a request someone else's poll finished), or the
 * restricted session.
 */
export type EmailRecoveryStatus =
  | {
      readonly status: "pending";
      /** The number the waiting screen shows, for a tab that lost it. Never stored or logged. */
      readonly pairingCode?: string;
    }
  | { readonly status: "expired" }
  | ({ readonly status: "complete" } & RecoveryLoginResult);

export interface RecoveryCodesStatus {
  /** Codes in the current set that have not been used yet. */
  active: number;
  /** Codes in the current set, used or not. 0 when none were ever generated. */
  total: number;
  /** Unix seconds the current set was minted, or null if there is no set. */
  generatedAt: number | null;
}

export interface RecoveryClient {
  /**
   * Generate a fresh batch of recovery codes. Returns the raw codes exactly
   * once — the caller must display + prompt the user to save them. Replaces
   * any previously generated set.
   *
   * Step-up gated (M-PK1): without a fresh `stepUpToken` the server answers
   * 403 `step_up_required`, so run the step-up ceremony first and pass the
   * token it mints.
   */
  generateRecoveryCodes(input: { stepUpToken?: string }): Promise<{ codes: string[] }>;
  /**
   * How many codes the account has left and when the set was minted. Carries
   * no secret, so it needs no step-up.
   */
  getRecoveryCodesStatus(): Promise<RecoveryCodesStatus>;
  /**
   * Exchange an identifier + recovery code for a session. Consumes the code
   * (single-use) and revokes all other sessions for the account.
   */
  loginWithRecoveryCode(input: { identifier: string; code: string }): Promise<RecoveryLoginResult>;
  /**
   * Ask for an account-recovery link by email. Unauthenticated.
   *
   * `identifier` must be the **email address** on the account — a handle is
   * refused, because this call puts mail in somebody's inbox and a handle is
   * public. Resolves with the request this tab holds, the same whether or not
   * the address matched an account, a link was sent, or the account has hit a
   * cap, so a caller cannot use it to test whether somebody has an OSN account.
   *
   * Pass `turnstileToken` wherever the sign-in surface renders a widget: once a
   * Turnstile secret is configured the server requires one and fails closed.
   */
  emailRecoveryBegin(input: {
    identifier: string;
    turnstileToken?: string;
  }): Promise<EmailRecoveryRequest>;
  /**
   * Polls the recovery with the claim secret. Once the link is confirmed (on
   * any device) it answers `complete` with a **restricted recovery session**:
   * it can do exactly one thing — enrol a passkey — and expires 15 minutes
   * after it is issued; every other session on the account is revoked. A
   * refusal answers `expired`; a rate limit, a server error or no answer
   * throws, and the caller polls again later.
   */
  emailRecoveryStatus(input: {
    requestId: string;
    claimSecret: string;
  }): Promise<EmailRecoveryStatus>;
  /** Another link for the same request. `limit` once it has sent all it may. */
  emailRecoveryResend(input: {
    requestId: string;
    claimSecret: string;
  }): Promise<{ status: "sent" | "limit" | "expired" }>;
  /**
   * The same restricted session, from an authenticator-app code instead. This
   * is the path for somebody who has lost the device AND cannot reach the
   * mailbox. `identifier` may be a handle or an email address.
   */
  totpRecoveryComplete(input: { identifier: string; code: string }): Promise<RecoveryLoginResult>;
  /**
   * End a restricted recovery session by its own access token, as the UI
   * holding it leaves recovery without a passkey. The server deletes that
   * session's restricted rows and clears the session cookie only when the
   * cookie names that session, so a cookie another tab's sign-in has set since
   * is left alone; `/logout`, which ends whatever the cookie names, is never
   * the way to do this.
   *
   * Resolves on every outcome the server describes: it answers 204 whether or
   * not the token named a session it could end. Only a refusal it owes a reason
   * for — a rate limit — or no answer at all rejects.
   */
  endRecoverySession(input: { accessToken: string }): Promise<void>;
  /**
   * Undo a recovery from the "this wasn't me" token in the notice email.
   *
   * Unauthenticated — the person who needs this has just been signed out of
   * everything, and the token is the credential. It revokes the credentials the
   * recovery enrolled, every session on the account, and the recovery window,
   * so the owner can recover again straight away.
   *
   * Resolves on every outcome the server is willing to describe: a good token,
   * a wrong one, a spent one and an expired one all answer 202. Only a refusal
   * the server owes a reason for — a malformed body, a rate limit — rejects.
   */
  disown(input: { token: string }): Promise<void>;
}

export function createRecoveryClient(config: RecoveryClientConfig): RecoveryClient {
  const base = config.issuerUrl.replace(/\/$/, "");
  // The two authenticated methods send through the page's `authFetch`.
  const sendAuthed = (url: string, init: RequestInit) =>
    reach(RecoveryError, url, init, config.authFetch);

  const generateRecoveryCodes = async (input: { stepUpToken?: string }) => {
    const res = await sendAuthed(`${base}/recovery/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(input.stepUpToken ? { step_up_token: input.stepUpToken } : {}),
    });
    const json = await readJson<{ recoveryCodes?: string[] }>(RecoveryError, res);
    if (!Array.isArray(json.recoveryCodes)) throw responseError(RecoveryError, res, json);
    return { codes: json.recoveryCodes };
  };

  const getRecoveryCodesStatus = async () => {
    const res = await sendAuthed(`${base}/recovery/status`, { credentials: "include" });
    const json = await readJson<Partial<RecoveryCodesStatus>>(RecoveryError, res);
    if (typeof json.active !== "number" || typeof json.total !== "number") {
      throw responseError(RecoveryError, res, json);
    }
    return {
      active: json.active,
      total: json.total,
      generatedAt: typeof json.generatedAt === "number" ? json.generatedAt : null,
    };
  };

  const loginWithRecoveryCode = async (input: { identifier: string; code: string }) => {
    // `sessionFetch`: this route sets the refresh cookie. See
    // `./session-fetch.ts`.
    const res = await reach(
      RecoveryError,
      `${base}/login/recovery/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(input),
      },
      sessionFetch,
    );
    const json = await readJson<{ session?: unknown; profile?: RecoveryProfile }>(
      RecoveryError,
      res,
    );
    if (!json.session || !json.profile) throw responseError(RecoveryError, res, json);
    return {
      session: parseTokenResponse(json.session),
      profile: json.profile,
    };
  };

  const emailRecoveryBegin = async (input: {
    identifier: string;
    turnstileToken?: string;
  }): Promise<EmailRecoveryRequest> => {
    const res = await reach(RecoveryError, `${base}/login/recovery/email/begin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(input),
    });
    // 202 on every outcome the server is willing to describe. Anything else is
    // a refusal it owes the caller a reason for — a malformed identifier, a
    // rate limit, a failed bot check.
    const json = await readJson<Partial<EmailRecoveryRequest>>(RecoveryError, res);
    if (
      typeof json.requestId !== "string" ||
      typeof json.claimSecret !== "string" ||
      typeof json.pairingCode !== "string" ||
      typeof json.expiresAt !== "number"
    ) {
      throw responseError(RecoveryError, res, json);
    }
    return {
      requestId: json.requestId,
      claimSecret: json.claimSecret,
      pairingCode: json.pairingCode,
      expiresAt: json.expiresAt,
    };
  };

  const emailRecoveryStatus = async (input: {
    requestId: string;
    claimSecret: string;
  }): Promise<EmailRecoveryStatus> => {
    // `sessionFetch` + `credentials: "include"`: the completing answer sets the
    // restricted session's refresh cookie, which passkey enrolment then reads.
    // See `./session-fetch.ts`.
    const res = await reach(
      RecoveryError,
      `${base}/login/recovery/email/${encodeURIComponent(input.requestId)}/status`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ claimSecret: input.claimSecret }),
      },
      sessionFetch,
    );
    if (res.status === 429 || res.status >= 500) {
      throw responseError(RecoveryError, res, await safeJson(res));
    }
    if (!res.ok) return { status: "expired" };
    const raw = await readJson<{
      status?: unknown;
      pairingCode?: unknown;
      session?: unknown;
      profile?: RecoveryProfile;
    }>(RecoveryError, res);
    if (raw.status === "pending") {
      return typeof raw.pairingCode === "string"
        ? { status: "pending", pairingCode: raw.pairingCode }
        : { status: "pending" };
    }
    if (raw.status === "expired") return { status: "expired" };
    if (raw.status !== "complete" || !raw.session || !raw.profile) {
      throw responseError(RecoveryError, res, raw);
    }
    return {
      status: "complete",
      session: parseTokenResponse(raw.session),
      profile: raw.profile,
    };
  };

  const emailRecoveryResend = async (input: {
    requestId: string;
    claimSecret: string;
  }): Promise<{ status: "sent" | "limit" | "expired" }> => {
    const res = await reach(
      RecoveryError,
      `${base}/login/recovery/email/${encodeURIComponent(input.requestId)}/resend`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ claimSecret: input.claimSecret }),
      },
    );
    const json = await readJson<{ status?: unknown }>(RecoveryError, res);
    if (json.status !== "sent" && json.status !== "limit" && json.status !== "expired") {
      throw responseError(RecoveryError, res, json);
    }
    return { status: json.status };
  };

  const totpRecoveryComplete = async (input: { identifier: string; code: string }) => {
    // `sessionFetch`: this route sets the refresh cookie. See
    // `./session-fetch.ts`.
    const res = await reach(
      RecoveryError,
      `${base}/login/recovery/totp/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(input),
      },
      sessionFetch,
    );
    const json = await readJson<{ session?: unknown; profile?: RecoveryProfile }>(
      RecoveryError,
      res,
    );
    if (!json.session || !json.profile) throw responseError(RecoveryError, res, json);
    return { session: parseTokenResponse(json.session), profile: json.profile };
  };

  const endRecoverySession = async (input: { accessToken: string }) => {
    // `sessionFetch` + `credentials: "include"`: the server reads the session
    // cookie to decide whether to clear it, and clears it in the answer.
    const res = await reach(
      RecoveryError,
      `${base}/login/recovery/end`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${input.accessToken}` },
        credentials: "include",
      },
      sessionFetch,
    );
    if (!res.ok) throw responseError(RecoveryError, res, await safeJson(res));
  };

  const disown = async (input: { token: string }) => {
    // No `credentials: "include"`: this route sets no cookie and reads none.
    // Every session on the account is about to be revoked anyway.
    const res = await reach(RecoveryError, `${base}/recovery/disown`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!res.ok) throw responseError(RecoveryError, res, await safeJson(res));
  };

  return {
    generateRecoveryCodes,
    getRecoveryCodesStatus,
    loginWithRecoveryCode,
    emailRecoveryBegin,
    emailRecoveryStatus,
    emailRecoveryResend,
    totpRecoveryComplete,
    endRecoverySession,
    disown,
  };
}

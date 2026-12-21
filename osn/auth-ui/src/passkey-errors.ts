import { describeAuthError, isAuthExpiredError, type AuthErrorContext } from "@osn/client";

/** Which WebAuthn ceremony failed: adding a passkey, or using one. */
export type PasskeyCeremony = "registration" | "authentication";

const GENERAL = "Something went wrong with the passkey. Try again.";

const BY_NAME = {
  AbortError: "The passkey request was stopped. Try again.",
  SecurityError: "Your browser didn't allow a passkey here. Try another browser or device.",
  NotSupportedError: "This device can't use a passkey here. Try another device or a security key.",
  ConstraintError: "This device can't use a passkey here. Try another device or a security key.",
} as const satisfies Record<string, string>;

const BY_CEREMONY = {
  authentication: {
    NotAllowedError: "That passkey didn't work. Try again.",
  },
  registration: {
    NotAllowedError: "The passkey wasn't added. Try again.",
    InvalidStateError: "This device already has a passkey for this account.",
  },
} as const satisfies Record<PasskeyCeremony, Record<string, string>>;

const SIGN_IN_ABORT = "Sign-in was cancelled. Check your email or handle and try again.";
const SIGN_IN_NOT_ALLOWED =
  "That passkey didn't work, or the prompt was cancelled. Check your email or handle and try again.";

const SERVER_CONTEXT = {
  authentication: "passkey",
  registration: "new-passkey",
} as const satisfies Record<PasskeyCeremony, AuthErrorContext>;

function lookup(table: Readonly<Record<string, string>>, name: string): string | undefined {
  return Object.hasOwn(table, name) ? table[name] : undefined;
}

function browserErrorName(err: unknown): string | null {
  if (isAuthExpiredError(err)) return null;
  if ((typeof err !== "object" && typeof err !== "function") || err === null) return null;
  const { status, name, code } = err as { status?: unknown; name?: unknown; code?: unknown };
  if (typeof status === "number" && Number.isFinite(status)) return null;
  if (code === "ERROR_CEREMONY_ABORTED" || name === "AbortError") return "AbortError";
  return typeof name === "string" ? name : null;
}

/**
 * Classification of a browser-side WebAuthn sign-in failure: `"abort"` for an
 * explicit abort (`AbortError` or `ERROR_CEREMONY_ABORTED`), `"not_allowed"`
 * for `NotAllowedError`, or `"other"` for any other server or browser error.
 */
export type SignInPasskeyErrorKind = "abort" | "not_allowed" | "other";

/** Structured result of classifying and describing a sign-in passkey error. */
export interface SignInPasskeyError {
  readonly kind: SignInPasskeyErrorKind;
  readonly text: string;
}

/**
 * Classifies and describes an identifier-bound passkey sign-in error using
 * one central copy map so sign-in views never hard-code WebAuthn sentences.
 */
export function describeSignInPasskeyError(err: unknown): SignInPasskeyError {
  try {
    const name = browserErrorName(err);
    if (name === "AbortError") return { kind: "abort", text: SIGN_IN_ABORT };
    if (name === "NotAllowedError") return { kind: "not_allowed", text: SIGN_IN_NOT_ALLOWED };
    return { kind: "other", text: describePasskeyError(err, "authentication") };
  } catch {
    return { kind: "other", text: GENERAL };
  }
}

/**
 * One plain sentence for a failed passkey step, for a person to read.
 *
 * A browser ceremony's failure is read by its `name` alone — never its
 * `message`, which carries the browser's own text and, in Chrome, a URL — and
 * by `ceremony`, which the caller passes to say which one ran. A failure from
 * an `@osn/client` call in the same flow (any error with a numeric `status`,
 * a transport failure at status `0` included, or an expired session) gets
 * `describeAuthError` with the ceremony's context (`passkey` signing in,
 * `new-passkey` adding one), so a passkey `catch` needs this one call.
 * Anything else gets the general sentence. Never throws.
 */
export function describePasskeyError(err: unknown, ceremony: PasskeyCeremony): string {
  try {
    if (!Object.hasOwn(BY_CEREMONY, ceremony)) return GENERAL;
    if (isAuthExpiredError(err)) return describeAuthError(err, SERVER_CONTEXT[ceremony]);
    if ((typeof err !== "object" && typeof err !== "function") || err === null) return GENERAL;
    const { status, name, code } = err as { status?: unknown; name?: unknown; code?: unknown };
    if (typeof status === "number" && Number.isFinite(status)) {
      return describeAuthError(err, SERVER_CONTEXT[ceremony]);
    }
    if (code === "ERROR_CEREMONY_ABORTED") return BY_NAME.AbortError;
    if (typeof name !== "string") return GENERAL;
    return lookup(BY_CEREMONY[ceremony], name) ?? lookup(BY_NAME, name) ?? GENERAL;
  } catch {
    return GENERAL;
  }
}

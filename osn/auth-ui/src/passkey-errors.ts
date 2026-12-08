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

const SERVER_CONTEXT = {
  authentication: "passkey",
  registration: "new-passkey",
} as const satisfies Record<PasskeyCeremony, AuthErrorContext>;

function lookup(table: Readonly<Record<string, string>>, name: string): string | undefined {
  return Object.hasOwn(table, name) ? table[name] : undefined;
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
    const { status, name } = err as { status?: unknown; name?: unknown };
    if (typeof status === "number" && Number.isFinite(status)) {
      return describeAuthError(err, SERVER_CONTEXT[ceremony]);
    }
    if (typeof name !== "string") return GENERAL;
    return lookup(BY_CEREMONY[ceremony], name) ?? lookup(BY_NAME, name) ?? GENERAL;
  } catch {
    return GENERAL;
  }
}

// @vitest-environment happy-dom
import { AuthContext } from "@osn/client/solid";
import { cleanup, render, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Settings → Security's wiring: the authenticator-app client goes to the
 * passkey and recovery-code views, so either can step up with a TOTP code,
 * and a device signed out in the session list that turns out to be this one
 * signs the page out, with the sign-out toast. That the four views mount, in
 * order, is checked in `tests/components/SecurityCache.test.tsx`.
 *
 * The views are stubbed: what is under test is the wiring, not their
 * internals, which have their own tests in `@osn/auth-ui`.
 */

const props = vi.hoisted(() => ({
  passkeys: {} as Record<string, unknown>,
  totp: {} as Record<string, unknown>,
  recoveryCodes: {} as Record<string, unknown>,
  sessions: {} as Record<string, unknown>,
}));

vi.mock("@osn/auth-ui/PasskeysView", () => ({
  PasskeysView: (p: Record<string, unknown>) => {
    Object.assign(props.passkeys, p);
    return <div data-testid="passkeys" />;
  },
}));
vi.mock("@osn/auth-ui/TotpView", () => ({
  TotpView: (p: Record<string, unknown>) => {
    Object.assign(props.totp, p);
    return <div data-testid="totp" />;
  },
}));
vi.mock("@osn/auth-ui/RecoveryCodesView", () => ({
  RecoveryCodesView: (p: Record<string, unknown>) => {
    Object.assign(props.recoveryCodes, p);
    return <div data-testid="recovery-codes" />;
  },
}));
vi.mock("@osn/auth-ui/SessionsView", () => ({
  SessionsView: (p: Record<string, unknown>) => {
    Object.assign(props.sessions, p);
    return <div data-testid="sessions" />;
  },
}));
vi.mock("@osn/auth-ui/ChangeEmailForm", () => ({
  ChangeEmailForm: () => <div data-testid="change-email" />,
}));

const clients = vi.hoisted(() => ({
  accountClient: { kind: "account" },
  passkeysClient: { kind: "passkeys" },
  recoveryClient: { kind: "recovery" },
  sessionsClient: { kind: "sessions" },
  stepUpClient: { kind: "stepUp" },
  totpClient: { kind: "totp" },
}));

vi.mock("../../src/lib/authClients", () => clients);
// The reads go through the page cache, which `SecurityCache.test.tsx` covers.
vi.mock("../../src/lib/security-data", () => ({
  passkeyList: {},
  authenticatorStatus: {},
  recoveryCodesStatus: {},
  sessionList: {},
  useSettingsRead: () => ({}),
}));
vi.mock("../../src/lib/webauthn-ceremony", () => ({ runPasskeyCeremony: () => {} }));
vi.mock("../../src/lib/webauthn-registration", () => ({ runPasskeyRegistration: () => {} }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@shared/toast", () => ({ toast }));

import SecuritySection from "../../src/components/SecuritySection";

const logout = vi.fn(() => Promise.resolve(true));

function renderSection() {
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext the section reads
    <AuthContext.Provider value={{ logout } as any}>
      <SecuritySection profileId="prof_1" />
    </AuthContext.Provider>
  ));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SecuritySection", () => {
  it("offers the authenticator as a step-up factor on the surfaces that admit it", () => {
    renderSection();
    // `passkey_register` and `recovery_generate` both admit a `totp` AMR, so
    // a user whose passkey is on a lost device can still act here.
    expect(props.passkeys.totpClient).toBe(clients.totpClient);
    expect(props.recoveryCodes.totpClient).toBe(clients.totpClient);
  });

  it("hands the session list its client, and signs the page out when a device signed out there was this one", async () => {
    renderSection();
    expect(props.sessions.client).toBe(clients.sessionsClient);

    (props.sessions.onSignedOutHere as () => void)();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Signed out"));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });
});

import { AuthContext } from "@osn/client/solid";
import { cleanup, render, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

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
    <AuthContext value={{ logout } as any}>
      <SecuritySection profileId="prof_1" />
    </AuthContext>
  ));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SecuritySection", () => {
  it("offers the authenticator as a step-up factor on the surfaces that admit it", () => {
    renderSection();
    expect(props.passkeys.totpClient).toBe(clients.totpClient);
    expect(props.recoveryCodes.totpClient).toBe(clients.totpClient);
  });

  it("names the profile a step-up is waited on under, on every surface that asks", () => {
    renderSection();
    for (const surface of [props.passkeys, props.totp, props.recoveryCodes]) {
      expect(surface.profileId).toBe("prof_1");
    }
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

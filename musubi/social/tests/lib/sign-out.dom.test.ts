import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@shared/toast", () => ({
  toast: toastMock,
}));

import {
  captureEmailLinkSecret,
  clearEmailLinkSecret,
  emailLinkSecret,
} from "../../src/lib/email-link";
import { clearShellError } from "../../src/lib/shell-error";
import { signOut } from "../../src/lib/sign-out";

describe("signOut session cleanup", () => {
  beforeEach(() => {
    sessionStorage.clear();
    clearEmailLinkSecret();
    clearShellError();
    toastMock.success.mockReset();
    toastMock.error.mockReset();
  });

  afterEach(() => {
    sessionStorage.clear();
    clearEmailLinkSecret();
  });

  it("clears pending step-up, email-change, and verify-link state before calling logout", async () => {
    sessionStorage.setItem(
      "osn.step_up.pending",
      JSON.stringify({
        purpose: "passkey_register",
        requestId: "stepup_0123456789ab",
        claimSecret: "a".repeat(64),
        expiresAt: Math.floor(Date.now() / 1000) + 300,
      }),
    );
    sessionStorage.setItem(
      "osn.email_change.pending",
      JSON.stringify({
        email: "next@example.com",
        requestId: "email_0123456789ab",
        claimSecret: "b".repeat(64),
        expiresAt: Math.floor(Date.now() / 1000) + 300,
        phase: "wait",
      }),
    );
    window.history.replaceState(null, "", `/verify/signup_0123456789ab#${"c".repeat(64)}`);
    captureEmailLinkSecret();

    let clearedBeforeLogout = false;
    await signOut(async () => {
      clearedBeforeLogout =
        sessionStorage.getItem("osn.step_up.pending") === null &&
        sessionStorage.getItem("osn.email_change.pending") === null &&
        emailLinkSecret("signup_0123456789ab") === null;
      return true;
    });

    expect(clearedBeforeLogout).toBe(true);
    expect(sessionStorage.getItem("osn.step_up.pending")).toBeNull();
    expect(sessionStorage.getItem("osn.email_change.pending")).toBeNull();
    expect(sessionStorage.getItem("osn.verify.link")).toBeNull();
    expect(toastMock.success).toHaveBeenCalledWith("Signed out");
  });
});

// @vitest-environment happy-dom
import { render, cleanup, screen, fireEvent, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

/**
 * Every way back into an account that is not a passkey.
 *
 * Three factors, and the split that matters is between the recovery code —
 * which mints an ordinary session — and the two that mint a *restricted*
 * recovery session whose only permitted action is enrolling a passkey.
 *
 * `browserSupportsWebAuthn` is mocked rather than left to the environment.
 * happy-dom has no `PublicKeyCredential`, so the real function returns false
 * and the "hides the restricted factors" assertion would pass whether or not
 * the guard existed — a test that cannot go red. Both branches are driven.
 */

const hoisted = vi.hoisted(() => ({
  adoptSession: vi.fn(),
  refreshHeldSession: vi.fn(),
  logout: vi.fn(),
  webauthnSupported: true,
}));

vi.mock("@osn/client/solid", () => ({
  useAuth: () => ({
    adoptSession: hoisted.adoptSession,
    refreshHeldSession: hoisted.refreshHeldSession,
    logout: hoisted.logout,
  }),
}));

vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => hoisted.webauthnSupported,
}));

import type { RecoveryClient, RegistrationClient } from "@osn/client";
import { Dialog, DialogContent } from "@shared/ui/ui/dialog";

import { RecoveryLoginForm } from "../src/RecoveryLoginForm";
import { enterCode, expectTied } from "./helpers/code";
import {
  CHECK_FAILED,
  DETAILS,
  PASSKEY_NOT_ADDED,
  RECOVERY,
  WAIT,
  alertsText,
  apiError,
  ceremonyError,
} from "./helpers/errors";

interface ClientStub {
  generateRecoveryCodes: ReturnType<typeof vi.fn>;
  loginWithRecoveryCode: ReturnType<typeof vi.fn>;
  emailRecoveryBegin: ReturnType<typeof vi.fn>;
  emailRecoveryStatus: ReturnType<typeof vi.fn>;
  emailRecoveryResend: ReturnType<typeof vi.fn>;
  totpRecoveryComplete: ReturnType<typeof vi.fn>;
  endRecoverySession: ReturnType<typeof vi.fn>;
}

interface RegistrationStub {
  passkeyRegisterBegin: ReturnType<typeof vi.fn>;
  passkeyRegisterComplete: ReturnType<typeof vi.fn>;
}

function makeClientStub(): ClientStub {
  return {
    generateRecoveryCodes: vi.fn(),
    loginWithRecoveryCode: vi.fn(),
    emailRecoveryBegin: vi.fn(),
    emailRecoveryStatus: vi.fn(),
    emailRecoveryResend: vi.fn(),
    totpRecoveryComplete: vi.fn(),
    endRecoverySession: vi.fn().mockResolvedValue(undefined),
  };
}

function makeRegistrationStub(): RegistrationStub {
  return {
    passkeyRegisterBegin: vi.fn().mockResolvedValue({ challenge: "abc" }),
    passkeyRegisterComplete: vi.fn().mockResolvedValue({ passkeyId: "pk_new" }),
  };
}

const asClient = (s: ClientStub): RecoveryClient => s as unknown as RecoveryClient;
const asRegistration = (s: RegistrationStub): RegistrationClient =>
  s as unknown as RegistrationClient;

const ACCESS_TOKEN = "acc_recovery";

/** A restricted recovery session, five minutes out. */
const restrictedSession = {
  accessToken: ACCESS_TOKEN,
  idToken: null,
  expiresAt: Date.now() + 300_000,
  scopes: [],
};

const sampleSession = {
  accessToken: "acc_x",
  idToken: null,
  expiresAt: Date.now() + 60_000,
  scopes: [],
};

const sampleProfile = {
  id: "usr_1",
  handle: "alice",
  email: "alice@example.com",
  displayName: "Alice",
  avatarUrl: null,
};

const attestation = { id: "cred", rawId: "cred", type: "public-key" };

/**
 * A promise that settles on `mock`'s next call. The mock keeps answering as
 * it was set to; this adds the signal a test awaits instead of polling it.
 * Never pair it with a `mock…Once` answer: `getMockImplementation()` returns
 * the queued once-answer, which this would then give on every call.
 */
function nextCall(mock: ReturnType<typeof vi.fn>): Promise<void> {
  const answer = mock.getMockImplementation() as ((...args: unknown[]) => unknown) | undefined;
  return new Promise<void>((resolve) => {
    mock.mockImplementation((...args: unknown[]) => {
      resolve();
      return answer?.(...args);
    });
  });
}

let stub: ClientStub;
let registration: RegistrationStub;

function fill(label: RegExp, value: string) {
  const input = screen.getByLabelText(label) as HTMLInputElement;
  fireEvent.input(input, { target: { value } });
  return input;
}

function typeCode(value: string) {
  const boxes = screen.getAllByLabelText(/^Digit \d$/);
  for (const [i, ch] of [...value].entries()) {
    fireEvent.input(boxes[i]!, { target: { value: ch } });
  }
}

/** Mounts with everything the restricted paths need. */
function mountFull(
  overrides: {
    onSuccess?: () => void;
    onCancel?: () => void;
    runPasskeyRegistration?: () => Promise<never>;
    turnstileSiteKey?: string;
    productName?: string;
  } = {},
) {
  render(() => (
    <RecoveryLoginForm
      host="page"
      client={asClient(stub)}
      registrationClient={asRegistration(registration)}
      runPasskeyRegistration={
        overrides.runPasskeyRegistration ?? (async () => attestation as never)
      }
      turnstileSiteKey={overrides.turnstileSiteKey}
      productName={overrides.productName}
      onSuccess={overrides.onSuccess}
      onCancel={overrides.onCancel}
    />
  ));
}

/** Opens the recovery-code form from the chooser. */
function openRecoveryCode() {
  fireEvent.click(screen.getByRole("button", { name: /Use a recovery code/i }));
}

beforeEach(() => {
  stub = makeClientStub();
  registration = makeRegistrationStub();
  hoisted.adoptSession.mockReset();
  hoisted.refreshHeldSession.mockReset();
  hoisted.logout.mockReset().mockResolvedValue(undefined);
  hoisted.webauthnSupported = true;
});

afterEach(() => cleanup());

describe("RecoveryLoginForm — typed identifiers", () => {
  it("asks phones not to capitalise any identifier field", () => {
    mountFull();
    openRecoveryCode();
    expect(screen.getByLabelText(/Email or @handle/i).getAttribute("autocapitalize")).toBe("none");
    fireEvent.click(screen.getByRole("button", { name: /^Back$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    expect(
      screen.getByLabelText(/Email address on the account/i).getAttribute("autocapitalize"),
    ).toBe("none");
    fireEvent.click(screen.getByRole("button", { name: /^Back$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
    expect(screen.getByLabelText(/Email or @handle/i).getAttribute("autocapitalize")).toBe("none");
  });
});

describe("RecoveryLoginForm — recovery code", () => {
  it("submit button is disabled until both fields are populated", () => {
    mountFull();
    openRecoveryCode();
    const submit = screen.getByRole("button", {
      name: /Sign in with recovery code/i,
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    fill(/Email or @handle/i, "alice@example.com");
    expect(submit.disabled).toBe(true); // still missing code

    fill(/Recovery code/i, "abcd-1234-5678-ef00");
    expect(submit.disabled).toBe(false);
  });

  it("calls loginWithRecoveryCode + adoptSession + onSuccess on submit", async () => {
    stub.loginWithRecoveryCode.mockResolvedValue({
      session: sampleSession,
      profile: sampleProfile,
    });
    hoisted.adoptSession.mockResolvedValue(undefined);
    const onSuccess = vi.fn();
    mountFull({ onSuccess });
    openRecoveryCode();

    fill(/Email or @handle/i, "alice@example.com");
    fill(/Recovery code/i, "abcd-1234-5678-ef00");
    fireEvent.click(screen.getByRole("button", { name: /Sign in with recovery code/i }));

    await waitFor(() => {
      expect(stub.loginWithRecoveryCode).toHaveBeenCalledWith({
        identifier: "alice@example.com",
        code: "abcd-1234-5678-ef00",
      });
      // This factor alone mints an ordinary session, so this factor alone
      // adopts one.
      expect(hoisted.adoptSession).toHaveBeenCalledWith(sampleSession);
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });
  });

  it("trims whitespace around identifier and code before submitting", async () => {
    stub.loginWithRecoveryCode.mockResolvedValue({
      session: sampleSession,
      profile: sampleProfile,
    });
    hoisted.adoptSession.mockResolvedValue(undefined);
    mountFull();
    openRecoveryCode();

    fill(/Email or @handle/i, "  alice  ");
    fill(/Recovery code/i, "  abcd-1234-5678-ef00  ");
    fireEvent.click(screen.getByRole("button", { name: /Sign in with recovery code/i }));

    await waitFor(() => {
      expect(stub.loginWithRecoveryCode).toHaveBeenCalledWith({
        identifier: "alice",
        code: "abcd-1234-5678-ef00",
      });
    });
  });

  it("surfaces a generic error on failure and leaves the form usable", async () => {
    // Deliberately pass a verbose server message — the UI must NOT render it
    // verbatim, to preserve the no-enumeration posture of the server response.
    stub.loginWithRecoveryCode.mockRejectedValue(
      apiError("User does not exist: nobody@example.com"),
    );
    mountFull();
    openRecoveryCode();

    fill(/Email or @handle/i, "nobody@example.com");
    fill(/Recovery code/i, "wrng-wrng-wrng-wrng");
    fireEvent.click(screen.getByRole("button", { name: /Sign in with recovery code/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(RECOVERY);
    });
    expect(screen.queryByText(/User does not exist/)).toBeNull();
    expect(hoisted.adoptSession).not.toHaveBeenCalled();

    // A new code makes the form ready again (the refused one goes: the
    // browser tier's `SignInFlow.browser.test.tsx` holds that).
    fill(/Recovery code/i, "abcd-1234-5678-ef00");
    const submit = screen.getByRole("button", {
      name: /Sign in with recovery code/i,
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
  });

  it("invokes onCancel from the chooser", () => {
    const onCancel = vi.fn();
    mountFull({ onCancel });
    fireEvent.click(screen.getByRole("button", { name: /Back to sign in/i }));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe("RecoveryLoginForm — error lines", () => {
  it.each([
    ["a 400", apiError("PLANTED-recovery-400"), RECOVERY, "true"],
    ["a 429", apiError("PLANTED-recovery-429", 429, "rate_limited"), WAIT, null],
  ])(
    "a refused recovery code reads %s as the map's sentence, tied to both fields",
    async (_, error, sentence, invalid) => {
      stub.loginWithRecoveryCode.mockRejectedValue(error);
      mountFull();
      openRecoveryCode();
      const identifier = fill(/Email or @handle/i, "alice");
      const code = fill(/Recovery code/i, "abcd-1234-5678-ef00");
      fireEvent.click(screen.getByRole("button", { name: /Sign in with recovery code/i }));

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(sentence);
      expect(alertsText()).not.toContain("PLANTED");
      for (const field of [identifier, code]) {
        expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(alert.id);
        expect(field.getAttribute("aria-invalid")).toBe(invalid);
      }
      const submit = screen.getByRole("button", { name: /Sign in with recovery code/i });
      expect(alert.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    },
  );

  // Only a refusal empties a recovery code: a wait or an outage says nothing
  // about it, and it is 19 characters typed off paper.
  it.each([
    ["a 429", apiError("PLANTED-recovery-429", 429, "rate_limited")],
    ["no answer", apiError("PLANTED-recovery-0", 0, "network")],
  ])("keeps a recovery code after %s", async (_, error) => {
    stub.loginWithRecoveryCode.mockRejectedValue(error);
    mountFull();
    openRecoveryCode();
    fill(/Email or @handle/i, "alice");
    const code = fill(/Recovery code/i, "abcd-1234-5678-ef00");
    fireEvent.click(screen.getByRole("button", { name: /Sign in with recovery code/i }));
    await screen.findByRole("alert");
    expect(code.value).toBe("abcd-1234-5678-ef00");
    expect(document.activeElement).not.toBe(code);
  });

  it.each([
    ["a 400", apiError("PLANTED-recovery-email"), DETAILS, "true"],
    [
      "a failed verification check",
      apiError("PLANTED-recovery-turnstile", 400, "turnstile_failed"),
      CHECK_FAILED,
      null,
    ],
  ])(
    "a refused send reads %s as the map's sentence, tied to the address",
    async (_, error, sentence, invalid) => {
      stub.emailRecoveryBegin.mockRejectedValue(error);
      mountFull();
      fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
      const field = fill(/Email address on the account/i, "alice@example.com");
      fireEvent.click(screen.getByRole("button", { name: /Send the link/i }));

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(sentence);
      expect(alertsText()).not.toContain("PLANTED");
      expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(alert.id);
      expect(field.getAttribute("aria-invalid")).toBe(invalid);
    },
  );

  it.each([
    ["a 400", apiError("PLANTED-recovery-totp"), RECOVERY, "true"],
    ["a 429", apiError("PLANTED-recovery-totp-429", 429, "rate_limited"), WAIT, null],
  ] as const)(
    "a refused authenticator code reads %s as the map's sentence, tied to the identifier and the boxes",
    async (_, error, sentence, invalid) => {
      stub.totpRecoveryComplete.mockRejectedValue(error);
      mountFull();
      fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
      const field = fill(/Email or @handle/i, "alice");
      const boxes = await enterCode("Code from your authenticator app", "654321");
      fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(sentence);
      expect(alertsText()).not.toContain("PLANTED");
      expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(alert.id);
      expect(field.getAttribute("aria-invalid")).toBe(invalid);
      expectTied(boxes, alert.id, invalid);
    },
  );

  // A code the server may have taken goes, since it refuses it again as a
  // replay: a refusal, and a check that got no answer. A rate limit keeps it.
  async function refuseAuthenticatorCode(error: Error) {
    stub.totpRecoveryComplete.mockRejectedValue(error);
    mountFull();
    fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
    fill(/Email or @handle/i, "alice");
    const boxes = await enterCode("Code from your authenticator app", "654321");
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    await screen.findByRole("alert");
    return boxes;
  }

  it("empties the authenticator boxes after a check that got no answer, focus in box 1", async () => {
    const boxes = await refuseAuthenticatorCode(apiError("PLANTED-totp-0", 0, "network"));
    await waitFor(() => expect(boxes.map((b) => b.value)).toEqual(["", "", "", "", "", ""]));
    await waitFor(() => expect(document.activeElement).toBe(boxes[0]));
  });

  it("keeps the authenticator code after a 429", async () => {
    const boxes = await refuseAuthenticatorCode(apiError("PLANTED-totp-429", 429, "rate_limited"));
    await waitFor(() => expect(boxes.map((b) => b.value)).toEqual(["6", "5", "4", "3", "2", "1"]));
  });

  describe("with the verification check on", () => {
    afterEach(() => {
      delete (globalThis as unknown as { turnstile?: unknown }).turnstile;
    });

    it("names the recovery code as the way round a challenge that cannot load", async () => {
      (globalThis as unknown as { turnstile?: unknown }).turnstile = {
        render: vi.fn((_el: HTMLElement, opts: { "error-callback"?: () => void }) => {
          opts["error-callback"]?.();
          return "widget-err";
        }),
        reset: vi.fn(),
        remove: vi.fn(),
      };
      mountFull({ turnstileSiteKey: "0x4AAAAAADnA2piUnbgG_kVw" });
      fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(
        "A recovery code doesn't need this challenge: go back and choose “Use a recovery code”.",
      );
      expect(
        (screen.getByRole("button", { name: /Send the link/i }) as HTMLButtonElement).disabled,
      ).toBe(true);
    });

    it("asks for a fresh token when the send is refused, and waits for it", async () => {
      let deliver: ((token: string) => void) | undefined;
      const reset = vi.fn();
      (globalThis as unknown as { turnstile?: unknown }).turnstile = {
        render: vi.fn((_el: HTMLElement, opts: { callback?: (t: string) => void }) => {
          deliver = opts.callback;
          deliver?.("tok-1");
          return "widget-1";
        }),
        reset,
        remove: vi.fn(),
      };
      stub.emailRecoveryBegin.mockRejectedValueOnce(apiError("PLANTED-recovery-begin"));
      mountFull({ turnstileSiteKey: "0x4AAAAAADnA2piUnbgG_kVw" });
      fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
      fill(/Email address on the account/i, "alice@example.com");
      const send = () =>
        screen.getByRole("button", { name: /Send the link/i }) as HTMLButtonElement;
      await waitFor(() => expect(send().disabled).toBe(false));

      fireEvent.click(send());
      await screen.findByRole("alert");
      expect(reset).toHaveBeenCalledWith("widget-1");
      expect(send().disabled).toBe(true);
      deliver?.("tok-2");
      await waitFor(() => expect(send().disabled).toBe(false));
    });
  });
});

describe("RecoveryLoginForm — which factors are offered", () => {
  it("offers all three when a WebAuthn ceremony can run", () => {
    mountFull();
    expect(screen.getByRole("button", { name: /Use a recovery code/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Email me a link/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Use your authenticator app/i })).toBeTruthy();
  });

  it("hides both restricted factors when the browser has no WebAuthn", () => {
    // A restricted recovery session's ONE permitted action is a WebAuthn
    // ceremony. Where that cannot run, the session can do nothing at all, so
    // offering either path mints a useless credential and strands the user
    // when it expires.
    hoisted.webauthnSupported = false;
    mountFull();

    expect(screen.getByRole("button", { name: /Use a recovery code/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Email me a link/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Use your authenticator app/i })).toBeNull();
    // And says what does work instead, rather than showing a shorter menu
    // with no explanation, in plain words: no browser jargon, and no way
    // forward (a QR code, a security key) that needs the passkey support
    // this browser lacks.
    expect(screen.getByText(/this browser can't add one/i)).toBeTruthy();
    expect(screen.getByText(/open it in your browser instead/i)).toBeTruthy();
    expect(screen.getByText(/Update this browser/i)).toBeTruthy();
    expect(screen.getByText(/another phone or computer/i)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/WebAuthn|FIDO2|QR|ceremony|cross-device/i);
  });

  it("hides both restricted factors when the host wired no enrolment path", () => {
    // Same rule, other half: a factor is offered only when everything needed
    // to finish it is present.
    render(() => <RecoveryLoginForm host="page" client={asClient(stub)} />);
    expect(screen.getByRole("button", { name: /Use a recovery code/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Email me a link/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Use your authenticator app/i })).toBeNull();
  });
});

describe("RecoveryLoginForm — email recovery", () => {
  it("asks for an email address, not a handle", () => {
    // `/login/recovery/email/begin` refuses a handle — it puts mail in
    // somebody's inbox and a handle is public — and the refusal is flattened
    // on the wire, so a shared "email or @handle" field would produce an error
    // with nothing in it.
    mountFull();
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    expect(screen.getByLabelText(/Email address on the account/i)).toBeTruthy();
    expect(screen.queryByLabelText(/Email or @handle/i)).toBeNull();
  });

  const begun = {
    requestId: "recovery_0123456789ab",
    claimSecret: "c".repeat(64),
    pairingCode: "42",
    expiresAt: Math.floor(Date.now() / 1000) + 600,
  };

  /** Asks for a link for `address` and waits for the waiting view. */
  async function sendLinkTo(address: string) {
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    fill(/Email address on the account/i, address);
    fireEvent.click(screen.getByRole("button", { name: /Send the link/i }));
    await waitFor(() => screen.getByRole("heading", { name: "Check your email" }));
  }

  it("keeps the request, its claim secret and the address in this tab, and never the number", async () => {
    stub.emailRecoveryBegin.mockResolvedValue(begun);
    stub.emailRecoveryStatus.mockResolvedValue({ status: "pending", pairingCode: "42" });
    sessionStorage.clear();
    mountFull();
    await sendLinkTo("alice@example.com");

    const stored = sessionStorage.getItem("osn.recovery.pending");
    expect(JSON.parse(stored!)).toEqual({
      requestId: begun.requestId,
      claimSecret: begun.claimSecret,
      expiresAt: begun.expiresAt,
      email: "alice@example.com",
    });
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)!;
      expect(sessionStorage.getItem(key)).not.toContain('"42"');
      expect(sessionStorage.getItem(key)).not.toContain("pairingCode");
    }
    sessionStorage.clear();
  });

  it("names the product where its wait says to look in the junk folder, once Resend unlocks", async () => {
    vi.useFakeTimers();
    try {
      stub.emailRecoveryBegin.mockResolvedValue(begun);
      stub.emailRecoveryStatus.mockResolvedValue({ status: "pending" });
      sessionStorage.clear();
      mountFull({ productName: "Musubi" });
      await sendLinkTo("alice@example.com");
      expect(screen.queryByText(/^Can't find it\?/)).toBeNull();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(screen.getByText(/^Can't find it\?/).textContent).toBe(
        "Can't find it? Look in your junk or spam folder for an email about Musubi.",
      );
    } finally {
      vi.useRealTimers();
      sessionStorage.clear();
    }
  });

  it("stops polling when the view goes away", async () => {
    vi.useFakeTimers();
    try {
      stub.emailRecoveryBegin.mockResolvedValue(begun);
      stub.emailRecoveryStatus.mockResolvedValue({ status: "pending" });
      sessionStorage.clear();
      mountFull();
      await sendLinkTo("alice@example.com");
      await vi.advanceTimersByTimeAsync(2_500);
      expect(stub.emailRecoveryStatus).toHaveBeenCalledTimes(1);

      cleanup();
      window.dispatchEvent(new Event("focus"));
      flush();
      document.dispatchEvent(new Event("visibilitychange"));
      flush();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(stub.emailRecoveryStatus).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      sessionStorage.clear();
    }
  });

  it("says nothing about whether the address matched an account", async () => {
    stub.emailRecoveryBegin.mockResolvedValue(begun);
    stub.emailRecoveryStatus.mockResolvedValue({ status: "pending" });
    sessionStorage.clear();
    mountFull();
    await sendLinkTo("nobody@example.com");

    // The server answers the same either way; the copy has to match, or the
    // screen becomes the oracle the endpoint refuses to be.
    expect(screen.getByText(/has an account,/i)).toBeTruthy();
    sessionStorage.clear();
  });
});

describe("RecoveryLoginForm — authenticator recovery", () => {
  it("exchanges an identifier and code for a restricted session", async () => {
    stub.totpRecoveryComplete.mockResolvedValue({
      session: restrictedSession,
      profile: sampleProfile,
    });
    mountFull();

    fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
    fill(/Email or @handle/i, "  alice  ");
    typeCode("654321");
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

    await waitFor(() =>
      expect(stub.totpRecoveryComplete).toHaveBeenCalledWith({
        identifier: "alice",
        code: "654321",
      }),
    );
  });
});

describe("RecoveryLoginForm — the restricted session", () => {
  async function reachEnrolment() {
    stub.totpRecoveryComplete.mockResolvedValue({
      session: restrictedSession,
      profile: sampleProfile,
    });
    fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
    fill(/Email or @handle/i, "alice");
    typeCode("654321");
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    await waitFor(() => screen.getByRole("button", { name: /Add a passkey/i }));
  }

  it("routes straight into passkey enrolment and says what the session is", async () => {
    mountFull();
    await reachEnrolment();

    // No menu, no other action: one button, and copy that explains why the
    // user is not simply signed in.
    expect(screen.getByText(/recovery session/i)).toBeTruthy();
    expect(screen.getByText(/add a passkey to this account/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Use a recovery code/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Email me a link/i })).toBeNull();
  });

  it("enrols with the held bearer and no step-up token", async () => {
    mountFull();
    await reachEnrolment();
    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));

    await waitFor(() =>
      expect(registration.passkeyRegisterBegin).toHaveBeenCalledWith({
        profileId: "usr_1",
        accessToken: ACCESS_TOKEN,
      }),
    );
    // A recovery-audience caller is admitted past the step-up gate on the
    // factor its session recorded. Sending a token would be wrong, and there
    // is none to send.
    expect(registration.passkeyRegisterBegin.mock.calls[0]![0]).not.toHaveProperty("stepUpToken");
    await waitFor(() => expect(registration.passkeyRegisterComplete).toHaveBeenCalled());
  });

  it("never adopts the restricted session, before or after enrolment", async () => {
    mountFull();
    await reachEnrolment();
    expect(hoisted.adoptSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));
    // The person is still signed out, so the screen says what happened, not
    // that they are back in.
    await waitFor(() => screen.getByRole("heading", { name: "Passkey added" }));
    expect(screen.queryByText(/back in/i)).toBeNull();

    // The held token has the recovery audience and `/complete` returns no new
    // token set, so publishing it would announce a signed-in user whose token
    // every ordinary route rejects.
    expect(hoisted.adoptSession).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Sign in with your new passkey/i })).toBeTruthy();
  });

  it("gives a timed-out session its own screen rather than a generic error", async () => {
    vi.useFakeTimers();
    try {
      stub.totpRecoveryComplete.mockResolvedValue({
        // Already expired when it arrives.
        session: { ...restrictedSession, expiresAt: Date.now() },
        profile: sampleProfile,
      });
      const answered = nextCall(stub.totpRecoveryComplete);
      mountFull();
      fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
      fill(/Email or @handle/i, "alice");
      typeCode("654321");
      fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

      await answered;
      await vi.advanceTimersByTimeAsync(1000);

      // Somebody who has just proved who they are and then meets a bare 401
      // concludes the product is broken. This is its own state, with its own
      // words and a way onward.
      expect(screen.getByText(/timed out/i)).toBeTruthy();
      expect(screen.getByText(/Nothing has gone wrong/i)).toBeTruthy();
      expect(screen.getByRole("button", { name: /Start again/i })).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Add a passkey/i })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers a retry and a way out when the ceremony fails", async () => {
    mountFull({
      runPasskeyRegistration: async () => {
        throw ceremonyError("NotAllowedError", "PLANTED-recovery-ceremony");
      },
    });
    await reachEnrolment();
    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));

    const alert = await screen.findByRole("alert");
    // A passkey being added: the registration sentence, never the browser's.
    expect(alert.textContent).toContain(PASSKEY_NOT_ADDED);
    expect(alert.textContent).not.toContain("PLANTED");
    expect(screen.getByRole("button", { name: /Try again/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Start again/i })).toBeTruthy();
  });
});

/**
 * Keeping the held session alive.
 *
 * The session row lives fifteen minutes; the access token in the same response
 * is signed with the ordinary five-minute TTL, and holding the session puts
 * this flow outside `authFetch`, where the silent refresh lives. So the screen
 * redeems the refresh cookie itself.
 *
 * Every case here drives `setTimeout`, so they all run on fake timers and use
 * `vi.waitFor` rather than the testing-library one — RTL's polls on the faked
 * `setTimeout` and never advances.
 */
describe("RecoveryLoginForm — keeping the restricted session alive", () => {
  const TTL_MS = 300_000;
  const LEAD_MS = 30_000;

  /** A session `ms` from expiry, measured from the current (faked) clock. */
  function sessionExpiringIn(ms: number, token = ACCESS_TOKEN) {
    return { accessToken: token, idToken: null, expiresAt: Date.now() + ms, scopes: [] };
  }

  /**
   * What `refreshHeldSession` actually resolves to — the session wrapped in
   * `HeldSession`, never bare. Mirrors the real `@osn/client` contract, so a
   * test that drives this mock exercises the same `{ session } = await …`
   * destructuring shape the component reads.
   */
  function heldSessionExpiringIn(ms: number, token = ACCESS_TOKEN) {
    return { held: true as const, session: sessionExpiringIn(ms, token) };
  }

  /**
   * A grant that mints its token when it is called, not when it is set up.
   * `mockResolvedValue` would freeze `expiresAt` at test-setup time, so after
   * the clock advanced the "fresh" token would arrive already stale — the
   * opposite of what the issuer does.
   */
  function grantsTokenExpiringIn(ms: number, token: string) {
    return () => Promise.resolve(heldSessionExpiringIn(ms, token));
  }

  /** A promise the test resolves by hand, for asserting on an in-flight grant. */
  function deferred<T>() {
    let settle!: (value: T) => void;
    let fail!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      settle = res;
      fail = rej;
    });
    return { promise, settle, fail };
  }

  /** Drives the TOTP factor through to the enrolment screen holding `session`. */
  async function reachEnrolmentHolding(session: ReturnType<typeof sessionExpiringIn>) {
    stub.totpRecoveryComplete.mockResolvedValue({ session, profile: sampleProfile });
    mountFull();
    fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
    fill(/Email or @handle/i, "alice");
    typeCode("654321");
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    await vi.waitFor(() => screen.getByRole("button", { name: /Add a passkey/i }));
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("refreshes before the token expires and enrols with the token it got back", async () => {
    // The whole point of the change: at ten minutes the old build had been dead
    // for five, and the button sent a bearer the issuer had stopped honouring.
    hoisted.refreshHeldSession.mockImplementation(grantsTokenExpiringIn(TTL_MS, "acc_refreshed"));
    await reachEnrolmentHolding(sessionExpiringIn(TTL_MS));

    await vi.advanceTimersByTimeAsync(TTL_MS - LEAD_MS);
    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);

    // Well past the original five minutes, and still usable.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(screen.getByRole("button", { name: /Add a passkey/i })).toBeTruthy();

    const begun = nextCall(registration.passkeyRegisterBegin);
    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));
    await begun;
    expect(registration.passkeyRegisterBegin.mock.calls[0]![0].accessToken).toBe("acc_refreshed");
  });

  it("stops granting once the issuer caps a token inside the refresh lead", async () => {
    // The issuer caps a restricted session's token at the life its row has
    // left, so a token arriving with less than the lead on it IS the deadline.
    // Asking again would return the same instant; waiting it out is the end of
    // the window, and it needs no copy of the server's fifteen minutes here.
    await reachEnrolmentHolding(sessionExpiringIn(20_000));

    await vi.advanceTimersByTimeAsync(19_000);
    expect(screen.getByRole("button", { name: /Add a passkey/i })).toBeTruthy();

    await vi.advanceTimersByTimeAsync(2_000);
    expect(hoisted.refreshHeldSession).not.toHaveBeenCalled();
    expect(screen.getByText(/timed out/i)).toBeTruthy();
  });

  it("survives a transient refusal instead of ending the session ten minutes early", async () => {
    // `@osn/client` gives up after ~0.6s of retries and reports a cold isolate
    // exactly like a dead cookie. Treating the first refusal as final would
    // hand back the window this change exists to give.
    hoisted.refreshHeldSession
      .mockRejectedValueOnce(new Error("503"))
      .mockImplementation(grantsTokenExpiringIn(TTL_MS, "acc_second_try"));
    await reachEnrolmentHolding(sessionExpiringIn(TTL_MS));

    await vi.advanceTimersByTimeAsync(TTL_MS - LEAD_MS);
    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(LEAD_MS);
    expect(hoisted.refreshHeldSession.mock.calls.length).toBeGreaterThan(1);
    expect(screen.getByRole("button", { name: /Add a passkey/i })).toBeTruthy();
  });

  it("shows the timed-out screen once the grant is refused for good, and ends the session it drops", async () => {
    // Refused grants reach this screen when the token runs out, while the row
    // behind it may still have ten minutes: the session is ended by its token.
    hoisted.refreshHeldSession.mockRejectedValue(new Error("invalid_grant"));
    await reachEnrolmentHolding(sessionExpiringIn(TTL_MS));

    // The halving retries give up a few seconds before the token's end, and
    // the session is ended then, while its token still verifies.
    await vi.advanceTimersByTimeAsync(TTL_MS - 1_000);
    expect(screen.getByText(/timed out/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add a passkey/i })).toBeNull();
    expect(stub.endRecoverySession).toHaveBeenCalledExactlyOnceWith({ accessToken: ACCESS_TOKEN });
    await vi.advanceTimersByTimeAsync(60_000);

    // Its Start again holds nothing more to end.
    fireEvent.click(screen.getByRole("button", { name: /Start again/i }));
    await vi.advanceTimersByTimeAsync(0);
    expect(stub.endRecoverySession).toHaveBeenCalledOnce();
  });

  it("refreshes before completing a ceremony that outlived its token", async () => {
    // A WebAuthn challenge lives two minutes; the refresh lead is thirty
    // seconds. So a prompt begun just before a scheduled grant routinely
    // outlives the token it started with, and `/complete` would send a dead
    // bearer — the failure in this issue's title, reached by a different road.
    const ceremony = deferred<never>();
    hoisted.refreshHeldSession.mockImplementation(
      grantsTokenExpiringIn(TTL_MS, "acc_mid_ceremony"),
    );
    stub.totpRecoveryComplete.mockResolvedValue({
      session: sessionExpiringIn(TTL_MS),
      profile: sampleProfile,
    });
    render(() => (
      <RecoveryLoginForm
        host="page"
        client={asClient(stub)}
        registrationClient={asRegistration(registration)}
        runPasskeyRegistration={() => ceremony.promise}
      />
    ));
    fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
    fill(/Email or @handle/i, "alice");
    typeCode("654321");
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    await vi.waitFor(() => screen.getByRole("button", { name: /Add a passkey/i }));

    const begun = nextCall(registration.passkeyRegisterBegin);
    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));
    await begun;
    expect(registration.passkeyRegisterBegin.mock.calls[0]![0].accessToken).toBe(ACCESS_TOKEN);

    // The user is still at their authenticator while the token dies.
    await vi.advanceTimersByTimeAsync(TTL_MS);
    const completed = nextCall(registration.passkeyRegisterComplete);
    ceremony.settle(attestation as never);

    await completed;
    expect(registration.passkeyRegisterComplete.mock.calls[0]![0].accessToken).toBe(
      "acc_mid_ceremony",
    );
  });

  it("abandons a grant that resolves after Start again", async () => {
    // Clearing the timer does not stop a grant already on the wire, and its
    // continuation arms the next one. Without a generation guard this re-holds
    // a token from a family the new factor has already deleted, and rotates the
    // session for as long as the page is open.
    const grant = deferred<ReturnType<typeof heldSessionExpiringIn>>();
    hoisted.refreshHeldSession.mockReturnValue(grant.promise);
    // A failed ceremony is what puts "Start again" on the enrolment screen.
    registration.passkeyRegisterBegin.mockRejectedValue(new Error("NotAllowedError"));
    await reachEnrolmentHolding(sessionExpiringIn(TTL_MS));

    // Fails on the token it already holds, so no grant is spent getting here.
    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));
    await vi.waitFor(() => screen.getByRole("button", { name: /Start again/i }));
    expect(hoisted.refreshHeldSession).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(TTL_MS - LEAD_MS);
    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Start again/i }));
    grant.settle(heldSessionExpiringIn(TTL_MS, "acc_stale"));
    await vi.advanceTimersByTimeAsync(TTL_MS * 3);

    expect(screen.getByRole("button", { name: /Use a recovery code/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add a passkey/i })).toBeNull();
    // Still the one grant: nothing re-armed.
    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);
  });

  it("abandons a grant that resolves after enrolment succeeds", async () => {
    // The highest-consequence transition: after a successful recovery the
    // user holds an ORDINARY session, which the issuer never refuses — so a
    // background grant that resolves after this epoch bump and is applied
    // rather than discarded would re-arm a refresh loop with no stop
    // condition at all.
    //
    // `passkeyRegisterComplete` is held open so a background refresh can
    // queue up (and be genuinely dispatched) behind it: both of
    // `enrolPasskey`'s own token reads are comfortably inside the lead here,
    // so it never spends a grant of its own — the one call below is the
    // background timer's, and it lands only once `/complete` has already
    // resolved and epoch has already moved on.
    const grant = deferred<ReturnType<typeof heldSessionExpiringIn>>();
    hoisted.refreshHeldSession.mockReturnValue(grant.promise);
    const complete = deferred<{ passkeyId: string }>();
    registration.passkeyRegisterComplete.mockReturnValue(complete.promise);
    await reachEnrolmentHolding(sessionExpiringIn(TTL_MS));

    const completing = nextCall(registration.passkeyRegisterComplete);
    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));
    await completing;

    // The background timer fires while `/complete` is still on the wire. Its
    // grant takes a place in the queue but isn't dispatched yet.
    await vi.advanceTimersByTimeAsync(TTL_MS - LEAD_MS);
    expect(hoisted.refreshHeldSession).not.toHaveBeenCalled();

    // `/complete` resolves: enrolPasskey bumps epoch and clears `held`.
    // Only then does the queued grant get dispatched — genuinely in flight
    // against a session that, by the time it lands, no longer exists.
    const granting = nextCall(hoisted.refreshHeldSession);
    complete.settle({ passkeyId: "pk_new" });
    await granting;
    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Passkey added" })).toBeTruthy();

    // Settling it now must be a no-op.
    grant.settle(heldSessionExpiringIn(TTL_MS, "acc_late"));
    await vi.advanceTimersByTimeAsync(TTL_MS * 3);

    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Passkey added" })).toBeTruthy();
  });

  it("abandons a grant that resolves after the screen unmounts", async () => {
    // The worst version: after enrolment the user signs in, so the cookie names
    // an ORDINARY session, which the issuer never refuses. A loop re-armed here
    // has no stop condition at all.
    const grant = deferred<ReturnType<typeof heldSessionExpiringIn>>();
    hoisted.refreshHeldSession.mockReturnValue(grant.promise);
    await reachEnrolmentHolding(sessionExpiringIn(TTL_MS));

    await vi.advanceTimersByTimeAsync(TTL_MS - LEAD_MS);
    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);

    cleanup();
    grant.settle(heldSessionExpiringIn(TTL_MS, "acc_orphan"));
    await vi.advanceTimersByTimeAsync(TTL_MS * 3);

    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);
  });

  it("starts no refresh loop for a recovery that completes after the screen unmounts", async () => {
    // The recovery itself answers late: the person left the dialog while the
    // code was checked. Nothing is on screen to hold the session for, so no
    // timer may be armed to rotate it.
    const answer = deferred<{ session: ReturnType<typeof sessionExpiringIn>; profile: unknown }>();
    stub.totpRecoveryComplete.mockReturnValue(answer.promise);
    hoisted.refreshHeldSession.mockImplementation(grantsTokenExpiringIn(TTL_MS, "acc_orphan"));
    const asked = nextCall(stub.totpRecoveryComplete);
    mountFull();
    fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
    fill(/Email or @handle/i, "alice");
    typeCode("654321");
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    await asked;

    cleanup();
    answer.settle({ session: sessionExpiringIn(TTL_MS, "acc_late"), profile: sampleProfile });
    await vi.advanceTimersByTimeAsync(TTL_MS * 3);

    expect(hoisted.refreshHeldSession).not.toHaveBeenCalled();
    // Its cookie is in the browser all the same, so the session is ended by
    // its token rather than left for fifteen minutes.
    expect(stub.endRecoverySession).toHaveBeenCalledExactlyOnceWith({ accessToken: "acc_late" });
  });

  it("abandons a grant that resolves after unmount mid-ceremony", async () => {
    // `freshToken()` has its own `if (mine !== epoch) return null;`, separate
    // from `refreshHeld`'s — triggered on demand from the ceremony rather
    // than the background timer, so it needs its own proof. Minting already
    // inside the lead means `beginRestricted` arms an expiry timer, not a
    // refresh one, so the one grant possible here is the one `freshToken()`
    // requests when `enrolPasskey` clicks — isolating it from the background
    // path the other two tests in this block cover.
    const grant = deferred<ReturnType<typeof heldSessionExpiringIn>>();
    hoisted.refreshHeldSession.mockReturnValue(grant.promise);
    await reachEnrolmentHolding(sessionExpiringIn(LEAD_MS - 5_000));

    const granting = nextCall(hoisted.refreshHeldSession);
    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));
    await granting;
    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);
    // Still waiting on the grant — the ceremony itself never started.
    expect(registration.passkeyRegisterBegin).not.toHaveBeenCalled();

    cleanup();
    grant.settle(heldSessionExpiringIn(TTL_MS, "acc_orphan_ceremony"));
    await vi.advanceTimersByTimeAsync(TTL_MS * 3);

    // Discarded: `freshToken()` returns null, `enrolPasskey` never asks for
    // a ceremony, and nothing re-requests a grant.
    expect(registration.passkeyRegisterBegin).not.toHaveBeenCalled();
    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);
    // The unmount ended the session; the grant's late refusal ends nothing more.
    expect(stub.endRecoverySession).toHaveBeenCalledExactlyOnceWith({ accessToken: ACCESS_TOKEN });
  });
});

/**
 * Each button that starts a call holds the wait as `busy`, not `disabled`, so
 * it keeps focus; a second press sends nothing, and Back waits too.
 */
describe("RecoveryLoginForm — a wait", () => {
  const never = () => new Promise<never>(() => {});

  /**
   * The busy button named `label`, pressed once more: whether it is announced
   * busy and disabled, and how many calls went out.
   */
  async function pressBusy(label: string, call: ReturnType<typeof vi.fn>) {
    const button = (await screen.findByRole("button", { name: label })) as HTMLButtonElement;
    fireEvent.click(button);
    await Promise.resolve();
    return {
      busy: button.getAttribute("aria-busy"),
      disabled: button.disabled,
      calls: call.mock.calls.length,
    };
  }

  /** What a busy button reads while its call is held. */
  const HELD = { busy: "true", disabled: false, calls: 1 };

  /** Whether Back is disabled. */
  const backDisabled = () =>
    (screen.getByRole("button", { name: /^Back$/ }) as HTMLButtonElement).disabled;

  it("holds Sign in with recovery code busy while it signs in", async () => {
    stub.loginWithRecoveryCode.mockReturnValue(never());
    mountFull();
    openRecoveryCode();
    fill(/Email or @handle/i, "alice@example.com");
    fill(/Recovery code/i, "abcd-1234-5678-ef00");
    fireEvent.click(screen.getByRole("button", { name: /Sign in with recovery code/i }));
    expect(await pressBusy("Signing in…", stub.loginWithRecoveryCode)).toEqual(HELD);
    expect(backDisabled()).toBe(true);
  });

  it("holds Send the link busy while it sends", async () => {
    stub.emailRecoveryBegin.mockReturnValue(never());
    mountFull();
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    fill(/Email address on the account/i, "alice@example.com");
    fireEvent.click(screen.getByRole("button", { name: /Send the link/i }));
    expect(await pressBusy("Sending…", stub.emailRecoveryBegin)).toEqual(HELD);
    expect(backDisabled()).toBe(true);
  });

  it("holds Continue busy while it checks an authenticator code", async () => {
    stub.totpRecoveryComplete.mockReturnValue(never());
    mountFull();
    fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
    fill(/Email or @handle/i, "alice");
    typeCode("654321");
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    expect(await pressBusy("Checking…", stub.totpRecoveryComplete)).toEqual(HELD);
    expect(backDisabled()).toBe(true);
  });

  it("holds Add a passkey busy while the ceremony runs", async () => {
    stub.totpRecoveryComplete.mockResolvedValue({
      session: restrictedSession,
      profile: sampleProfile,
    });
    mountFull({ runPasskeyRegistration: never });
    fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
    fill(/Email or @handle/i, "alice");
    typeCode("654321");
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Add a passkey/i }));
    expect(await pressBusy("Waiting for your passkey…", registration.passkeyRegisterBegin)).toEqual(
      HELD,
    );
  });
});

describe("RecoveryLoginForm in a dialog", () => {
  function mountInDialog(onDismiss = vi.fn()) {
    render(() => (
      <Dialog open onOpenChange={() => {}}>
        <DialogContent presentation="sheet">
          <div>
            <RecoveryLoginForm
              host="dialog"
              client={asClient(stub)}
              registrationClient={asRegistration(registration)}
              runPasskeyRegistration={async () => attestation as never}
              onCancel={() => {}}
              onDismiss={onDismiss}
            />
          </div>
        </DialogContent>
      </Dialog>
    ));
    return onDismiss;
  }

  /** The buttons in the footer Cancel sits in, by name, in order. */
  function footer(): HTMLButtonElement[] {
    const cancel = screen.getByRole("button", { name: "Cancel" });
    return [...cancel.parentElement!.querySelectorAll("button")];
  }
  const names = () => footer().map((b) => b.textContent);

  // Cancel leads the footer, beside each step's own action.
  it("puts Cancel first in the footer, beside each step's action", () => {
    const onDismiss = mountInDialog();
    // The emailed link is the chooser's action (the owner's D22); the other
    // two factors sit above it in the body.
    expect(names()).toEqual(["Cancel", "Email me a link"]);
    // Back to sign in is a way back inside the view, not the dialog's way out.
    expect(names()).not.toContain("Back to sign in");
    openRecoveryCode();
    expect(names()).toEqual(["Cancel", "Sign in with recovery code"]);
    const submit = screen.getByRole("button", { name: "Sign in with recovery code" });
    expect((submit as HTMLButtonElement).form).toBe(
      (screen.getByLabelText(/Email or @handle/i) as HTMLInputElement).form,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  // Cancel ends the emailed link's wait on this side, as Back does: the
  // request and its claim secret leave this tab's storage, so the next
  // sign-in here does not resume someone's wait.
  it("ends the emailed link's wait when the footer's Cancel leaves the dialog", async () => {
    stub.emailRecoveryBegin.mockResolvedValue({
      requestId: "recovery_0123456789ab",
      claimSecret: "c".repeat(64),
      pairingCode: "42",
      expiresAt: Math.floor(Date.now() / 1000) + 600,
    });
    stub.emailRecoveryStatus.mockReturnValue(new Promise(() => {}));
    sessionStorage.clear();
    const onDismiss = mountInDialog();
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    fill(/Email address on the account/i, "alice@example.com");
    fireEvent.click(screen.getByRole("button", { name: /Send the link/i }));
    await screen.findByRole("heading", { name: "Check your email" });
    expect(sessionStorage.getItem("osn.recovery.pending")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem("osn.recovery.pending")).toBeNull();
  });

  // Nothing leaves the view while a call it started runs.
  it("holds the footer's Cancel while a recovery code is checked", async () => {
    stub.loginWithRecoveryCode.mockReturnValue(new Promise(() => {}));
    const onDismiss = mountInDialog();
    openRecoveryCode();
    fill(/Email or @handle/i, "alice@example.com");
    fill(/Recovery code/i, "abcd-1234-5678-ef00");
    fireEvent.click(screen.getByRole("button", { name: "Sign in with recovery code" }));
    await screen.findByRole("button", { name: "Signing in…" });
    const cancel = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    fireEvent.click(cancel);
    expect(onDismiss).not.toHaveBeenCalled();
  });
});

/**
 * A held recovery session, in a dialog.
 *
 * The session can do one thing, add a passkey, and the person has just proved
 * who they are to get it. So nothing leaves it by accident: the host is told
 * while one is held, and refuses its passive closes; the footer's Cancel (and
 * the host's Escape and press outside, which run the same handler) asks first;
 * and every way out ends it the way the others do, so no grant brings it back.
 * One case per way that can fail (`NEW-FEAT.md`).
 */
describe("RecoveryLoginForm — a held session", () => {
  const TTL_MS = 300_000;
  // The refresh lead (`REFRESH_LEAD_MS`): a session this close to its end is
  // renewed at once, or, closer still, waited out.
  const LEAD_MS = 30_000;

  function sessionExpiringIn(ms: number) {
    return { accessToken: ACCESS_TOKEN, idToken: null, expiresAt: Date.now() + ms, scopes: [] };
  }

  function deferred<T>() {
    let settle!: (value: T) => void;
    const promise = new Promise<T>((res) => {
      settle = res;
    });
    return { promise, settle };
  }

  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  type Hold = { cancel?: () => void } | null;

  /**
   * In a dialog, as Musubi's sign-in holds it. happy-dom drops a click inside
   * Kobalte's dialog once timers are faked, so these cases run on real time,
   * with sessions a few hundred milliseconds from their end where time
   * matters; the page host below takes the faked clock.
   */
  function mountHolding(
    overrides: { runPasskeyRegistration?: () => Promise<never>; host?: "dialog" | "page" } = {},
  ): {
    holds: Hold[];
    onDismiss: ReturnType<typeof vi.fn>;
    onCancel: ReturnType<typeof vi.fn>;
  } {
    const holds: Hold[] = [];
    const onDismiss = vi.fn();
    const onCancel = vi.fn();
    const shared = {
      client: asClient(stub),
      registrationClient: asRegistration(registration),
      runPasskeyRegistration:
        overrides.runPasskeyRegistration ?? (async () => attestation as never),
      onCancel,
      onHoldChange: (hold: Hold) => holds.push(hold),
    };
    if (overrides.host === "page") {
      render(() => <RecoveryLoginForm host="page" {...shared} />);
    } else {
      render(() => (
        <Dialog open onOpenChange={() => {}}>
          <DialogContent presentation="sheet">
            <div>
              <RecoveryLoginForm host="dialog" onDismiss={onDismiss} {...shared} />
            </div>
          </DialogContent>
        </Dialog>
      ));
    }
    return { holds, onDismiss, onCancel };
  }

  /**
   * Authenticator recovery through to the enrolment step, the session ending
   * `ms` after the server grants it.
   */
  async function reachEnrolment(ms = TTL_MS, identifier = "alice") {
    stub.totpRecoveryComplete.mockImplementation(async () => ({
      session: sessionExpiringIn(ms),
      profile: sampleProfile,
    }));
    fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
    fill(/Email or @handle/i, identifier);
    typeCode("654321");
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    await vi.waitFor(() => screen.getByRole("heading", { name: "Add a passkey to get back in" }));
  }

  const cancel = () => screen.getByRole("button", { name: "Cancel" });
  const footerNames = () =>
    [...cancel().parentElement!.querySelectorAll("button")].map((b) => b.textContent);
  const lastHold = (holds: Hold[]) => holds.at(-1);

  it("tells the host once a session is held, with the footer's Cancel to run", async () => {
    const { holds } = mountHolding();
    expect(holds).toEqual([]);
    await reachEnrolment();
    expect(holds).toHaveLength(1);
    expect(typeof lastHold(holds)?.cancel).toBe("function");
  });

  it("tells the host nothing more when a grant renews the held session", async () => {
    vi.useFakeTimers();
    try {
      hoisted.refreshHeldSession.mockImplementation(() =>
        Promise.resolve({ held: true, session: sessionExpiringIn(TTL_MS) }),
      );
      const { holds } = mountHolding({ host: "page" });
      await reachEnrolment();
      await vi.advanceTimersByTimeAsync(TTL_MS);
      expect(hoisted.refreshHeldSession).toHaveBeenCalled();
      expect(holds).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [
      "the passkey is added",
      async () => {
        fireEvent.click(screen.getByRole("button", { name: "Add a passkey" }));
        await screen.findByRole("heading", { name: "Passkey added" });
      },
    ],
    [
      "Leave is pressed",
      async () => {
        fireEvent.click(cancel());
        fireEvent.click(screen.getByRole("button", { name: "Leave" }));
      },
    ],
    ["the form unmounts", async () => cleanup()],
  ])("tells the host the session is gone when %s", async (_, end) => {
    const { holds } = mountHolding();
    await reachEnrolment();
    await end();
    expect(holds).toHaveLength(2);
    expect(lastHold(holds)).toBeNull();
  });

  it("tells the host the session is gone when Start again follows a failed passkey", async () => {
    const { holds } = mountHolding({
      runPasskeyRegistration: async () => {
        throw ceremonyError("NotAllowedError", "PLANTED");
      },
    });
    await reachEnrolment();
    fireEvent.click(screen.getByRole("button", { name: "Add a passkey" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start again" }));
    expect(lastHold(holds)).toBeNull();
    // Never `/logout`: it ends whatever session the browser's cookie names,
    // which may be another tab's sign-in by now.
    expect(hoisted.logout).not.toHaveBeenCalled();
  });

  it("tells the host the session is gone when it times out", async () => {
    vi.useFakeTimers();
    try {
      const { holds } = mountHolding({ host: "page" });
      await reachEnrolment(20_000);
      await vi.advanceTimersByTimeAsync(21_000);
      expect(screen.getByRole("heading", { name: "That recovery session timed out" })).toBeTruthy();
      expect(lastHold(holds)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks before Cancel leaves the session, and Cancel there goes back", async () => {
    const { holds, onDismiss } = mountHolding();
    await reachEnrolment();

    fireEvent.click(cancel());
    const question = screen.getByRole("heading", { name: "Leave without a passkey?" });
    expect(onDismiss).not.toHaveBeenCalled();
    // The new step's Cancel, where the old one was, takes focus: the safe
    // choice, described by the question so a screen reader hears it.
    expect(footerNames()).toEqual(["Cancel", "Leave"]);
    expect(document.activeElement).toBe(cancel());
    expect(cancel().getAttribute("aria-describedby")?.split(" ")).toContain(question.id);

    fireEvent.click(cancel());
    const back = screen.getByRole("heading", { name: "Add a passkey to get back in" });
    expect(document.activeElement).toBe(back);
    expect(footerNames()).toEqual(["Cancel", "Add a passkey"]);

    // The host's Escape and press outside run the same handler.
    lastHold(holds)?.cancel?.();
    expect(screen.getByRole("heading", { name: "Leave without a passkey?" })).toBeTruthy();
    lastHold(holds)?.cancel?.();
    expect(screen.getByRole("heading", { name: "Add a passkey to get back in" })).toBeTruthy();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("leaves the dialog on Leave with the question still showing, and ends no session by the cookie", async () => {
    // The end by token fails; Leave goes all the same.
    stub.endRecoverySession.mockRejectedValue(new Error("offline"));
    const { onDismiss } = mountHolding();
    await reachEnrolment();
    fireEvent.click(cancel());
    const ended = nextCall(stub.endRecoverySession);
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(onDismiss).toHaveBeenCalledOnce();
    await ended;
    expect(stub.endRecoverySession).toHaveBeenCalledExactlyOnceWith({
      accessToken: ACCESS_TOKEN,
    });
    // The sheet leaves showing what Leave was pressed on: no taller step
    // swapped in mid-slide.
    expect(screen.getByRole("heading", { name: "Leave without a passkey?" })).toBeTruthy();
    // Never `/logout`: it ends whatever session the browser's cookie names,
    // which may be another tab's sign-in by now.
    expect(hoisted.logout).not.toHaveBeenCalled();
  });

  // The host runs the same Cancel on Escape and a press outside, which the
  // footer's disabled Cancel does not stop.
  it("asks nothing, and leaves nothing, while the passkey call runs", async () => {
    const begin = deferred<{ challenge: string }>();
    registration.passkeyRegisterBegin.mockReturnValue(begin.promise);
    const { holds, onDismiss } = mountHolding();
    await reachEnrolment();
    fireEvent.click(screen.getByRole("button", { name: "Add a passkey" }));
    await screen.findByRole("button", { name: "Waiting for your passkey…" });
    lastHold(holds)?.cancel?.();
    expect(screen.queryByRole("heading", { name: "Leave without a passkey?" })).toBeNull();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  // An emailed link's poll still out from an earlier wait can hold a session
  // while an authenticator code is checked; the code's refusal then belongs to
  // no step on screen.
  it("draws a late refusal on no step when a link's poll has moved the form on", async () => {
    const poll = deferred<unknown>();
    stub.emailRecoveryBegin.mockResolvedValue({
      requestId: "recovery_0123456789ab",
      claimSecret: "c".repeat(64),
      pairingCode: "42",
      expiresAt: Math.floor(Date.now() / 1000) + 600,
    });
    stub.emailRecoveryStatus.mockReturnValue(poll.promise);
    const polled = nextCall(stub.emailRecoveryStatus);
    let refuse!: (reason: unknown) => void;
    stub.totpRecoveryComplete.mockReturnValue(
      new Promise((_, reject) => {
        refuse = reject;
      }),
    );
    sessionStorage.clear();
    mountHolding({ host: "page" });
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    fill(/Email address on the account/i, "alice@example.com");
    fireEvent.click(screen.getByRole("button", { name: /Send the link/i }));
    await screen.findByRole("heading", { name: "Check your email" });
    // The first poll goes out two seconds after the link.
    await polled;

    fireEvent.click(screen.getByRole("button", { name: /^Back$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
    fill(/Email or @handle/i, "alice");
    typeCode("654321");
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    poll.settle({ status: "complete", session: sessionExpiringIn(TTL_MS), profile: sampleProfile });
    await screen.findByRole("heading", { name: "Add a passkey to get back in" });

    refuse(apiError("PLANTED-late", 400));
    await pause(50);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Add a passkey" })).toBeTruthy();
    sessionStorage.clear();
  });

  it("ends the held session when a second factor's session replaces it", async () => {
    const poll = deferred<unknown>();
    stub.emailRecoveryBegin.mockResolvedValue({
      requestId: "recovery_0123456789ab",
      claimSecret: "c".repeat(64),
      pairingCode: "42",
      expiresAt: Math.floor(Date.now() / 1000) + 600,
    });
    stub.emailRecoveryStatus.mockReturnValue(poll.promise);
    const polled = nextCall(stub.emailRecoveryStatus);
    const code = deferred<unknown>();
    stub.totpRecoveryComplete.mockReturnValue(code.promise);
    sessionStorage.clear();
    mountHolding({ host: "page" });
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    fill(/Email address on the account/i, "alice@example.com");
    fireEvent.click(screen.getByRole("button", { name: /Send the link/i }));
    await screen.findByRole("heading", { name: "Check your email" });
    await polled;

    fireEvent.click(screen.getByRole("button", { name: /^Back$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
    fill(/Email or @handle/i, "alice");
    typeCode("654321");
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    poll.settle({ status: "complete", session: sessionExpiringIn(TTL_MS), profile: sampleProfile });
    await screen.findByRole("heading", { name: "Add a passkey to get back in" });
    expect(stub.endRecoverySession).not.toHaveBeenCalled();

    const ended = nextCall(stub.endRecoverySession);
    code.settle({
      session: { ...sessionExpiringIn(TTL_MS), accessToken: "acc_second" },
      profile: sampleProfile,
    });
    await ended;
    expect(stub.endRecoverySession).toHaveBeenCalledExactlyOnceWith({
      accessToken: ACCESS_TOKEN,
    });
    expect(screen.getByRole("button", { name: "Add a passkey" })).toBeTruthy();
    sessionStorage.clear();
  });

  it("holds nothing after Leave, however late a grant already on its way lands", async () => {
    const grant = deferred<{ held: true; session: ReturnType<typeof sessionExpiringIn> }>();
    hoisted.refreshHeldSession.mockReturnValue(grant.promise);
    const granting = nextCall(hoisted.refreshHeldSession);
    const { holds } = mountHolding();
    // Just outside the lead, so the grant goes out a moment after the session
    // is held.
    await reachEnrolment(LEAD_MS + 200);
    await granting;
    expect(hoisted.refreshHeldSession).toHaveBeenCalledOnce();

    fireEvent.click(cancel());
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    grant.settle({ held: true, session: sessionExpiringIn(TTL_MS) });
    await pause(300);

    expect(lastHold(holds)).toBeNull();
    expect(holds).toHaveLength(2);
    expect(hoisted.refreshHeldSession).toHaveBeenCalledOnce();
    expect(screen.queryByRole("heading", { name: "Add a passkey to get back in" })).toBeNull();
  });

  it("shows the timed-out step, not the question, when the session ends under it", async () => {
    mountHolding();
    // Inside the lead, so no grant: the session is waited out, a second on.
    await reachEnrolment(1_000);
    fireEvent.click(cancel());
    expect(screen.getByRole("heading", { name: "Leave without a passkey?" })).toBeTruthy();

    const ended = await screen.findByRole(
      "heading",
      { name: "That recovery session timed out" },
      { timeout: 3_000 },
    );
    expect(document.activeElement).toBe(ended);
    expect(screen.queryByRole("heading", { name: "Leave without a passkey?" })).toBeNull();

    // A new session after Start again opens on the enrolment step, not on
    // the question.
    fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    await reachEnrolment();
    expect(screen.queryByRole("heading", { name: "Leave without a passkey?" })).toBeNull();
  });

  it("hands sign-in the identifier the session was granted for, not what the field holds later", async () => {
    const check = deferred<{ session: ReturnType<typeof sessionExpiringIn>; profile: unknown }>();
    stub.totpRecoveryComplete.mockReturnValue(check.promise);
    const { onCancel } = mountHolding();
    fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
    fill(/Email or @handle/i, "  @alice ");
    typeCode("654321");
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    // Edited while the code is checked.
    fill(/Email or @handle/i, "@mallory");
    check.settle({ session: sessionExpiringIn(TTL_MS), profile: sampleProfile });

    fireEvent.click(await screen.findByRole("button", { name: "Add a passkey" }));
    await screen.findByRole("heading", { name: "Passkey added" });
    fireEvent.click(screen.getByRole("button", { name: "Sign in with your new passkey" }));
    expect(onCancel).toHaveBeenCalledWith("@alice");
  });
});

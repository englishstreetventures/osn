import { epochMilliseconds } from "@shared/temporal/now";
import { render, cleanup, screen, fireEvent, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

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

import { hasPendingRecovery } from "../src/pending-recovery";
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

const restrictedSession = {
  accessToken: ACCESS_TOKEN,
  idToken: null,
  expiresAt: epochMilliseconds() + 300_000,
  scopes: [],
};

const sampleSession = {
  accessToken: "acc_x",
  idToken: null,
  expiresAt: epochMilliseconds() + 60_000,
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

describe("RecoveryLoginForm — an account scheduled for deletion", () => {
  it.each([["Use a recovery code"], ["Use your authenticator app"]])(
    "%s: the identifier field says to use the account's email address",
    (factor) => {
      mountFull();
      fireEvent.click(screen.getByRole("button", { name: factor }));
      const field = screen.getByLabelText(/Email or @handle/i);
      const hint = screen.getByText(
        "Account scheduled for deletion? Sign in with its email address.",
      );
      expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(hint.id);
    },
  );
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
    expect(submit.disabled).toBe(true);

    fill(/Recovery code/i, "abcd-1234-5678-ef00-0123-4567-89ab-cdef");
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
    fill(/Recovery code/i, "abcd-1234-5678-ef00-0123-4567-89ab-cdef");
    fireEvent.click(screen.getByRole("button", { name: /Sign in with recovery code/i }));

    await waitFor(() => {
      expect(stub.loginWithRecoveryCode).toHaveBeenCalledWith({
        identifier: "alice@example.com",
        code: "abcd-1234-5678-ef00-0123-4567-89ab-cdef",
      });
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
    fill(/Recovery code/i, "  abcd-1234-5678-ef00-0123-4567-89ab-cdef  ");
    fireEvent.click(screen.getByRole("button", { name: /Sign in with recovery code/i }));

    await waitFor(() => {
      expect(stub.loginWithRecoveryCode).toHaveBeenCalledWith({
        identifier: "alice",
        code: "abcd-1234-5678-ef00-0123-4567-89ab-cdef",
      });
    });
  });

  it("surfaces a generic error on failure and leaves the form usable", async () => {
    stub.loginWithRecoveryCode.mockRejectedValue(
      apiError("User does not exist: nobody@example.com"),
    );
    mountFull();
    openRecoveryCode();

    fill(/Email or @handle/i, "nobody@example.com");
    fill(/Recovery code/i, "wrng-wrng-wrng-wrng-wrng-wrng-wrng-wrng");
    fireEvent.click(screen.getByRole("button", { name: /Sign in with recovery code/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(RECOVERY);
    });
    expect(screen.queryByText(/User does not exist/)).toBeNull();
    expect(hoisted.adoptSession).not.toHaveBeenCalled();

    fill(/Recovery code/i, "abcd-1234-5678-ef00-0123-4567-89ab-cdef");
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

    it.each([
      ["Email me a link", /Send the link/i, "email"] as const,
      ["Use a recovery code", /Sign in with recovery code/i, "code"] as const,
      ["Use your authenticator app", /^Continue$/i, "totp"] as const,
    ])(
      "shows the load-failed alert without bypass copy on %s and keeps submit disabled even with valid inputs",
      async (choice, submitName, kind) => {
        (globalThis as unknown as { turnstile?: unknown }).turnstile = {
          render: vi.fn((_el: HTMLElement, opts: { "error-callback"?: () => void }) => {
            opts["error-callback"]?.();
            return "widget-err";
          }),
          reset: vi.fn(),
          remove: vi.fn(),
        };
        mountFull({ turnstileSiteKey: "0x4AAAAAADnA2piUnbgG_kVw" });
        fireEvent.click(screen.getByRole("button", { name: choice }));
        if (kind === "email") {
          fill(/Email address on the account/i, "alice@example.com");
        } else if (kind === "code") {
          fill(/Email or @handle/i, "alice");
          fill(/Recovery code/i, "abcd-1234-5678-ef00");
        } else {
          fill(/Email or @handle/i, "alice");
          await enterCode("Code from your authenticator app", "654321");
        }
        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toContain("Couldn't load the verification challenge.");
        expect(alert.textContent).not.toContain("doesn't need this challenge");
        expect(
          (screen.getByRole("button", { name: submitName }) as HTMLButtonElement).disabled,
        ).toBe(true);
      },
    );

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

    it("gates recovery-code submit on Turnstile, forwards token, resets on refusal, preserves code on turnstile_failed, and holds focus", async () => {
      let deliver: ((token: string) => void) | undefined;
      const reset = vi.fn();
      (globalThis as unknown as { turnstile?: unknown }).turnstile = {
        render: vi.fn((_el: HTMLElement, opts: { callback?: (t: string) => void }) => {
          deliver = opts.callback;
          return "widget-code";
        }),
        reset,
        remove: vi.fn(),
      };
      stub.loginWithRecoveryCode
        .mockRejectedValueOnce(apiError("PLANTED-rc-ts", 400, "turnstile_failed"))
        .mockResolvedValueOnce({ session: sampleSession, profile: sampleProfile });
      hoisted.adoptSession.mockResolvedValue(undefined);
      mountFull({ turnstileSiteKey: "0x4AAAAAADnA2piUnbgG_kVw" });
      openRecoveryCode();
      fill(/Email or @handle/i, "alice");
      const codeField = fill(/Recovery code/i, "abcd-1234-5678-ef00");
      const submit = () =>
        screen.getByRole("button", { name: /Sign in with recovery code/i }) as HTMLButtonElement;
      expect(submit().disabled).toBe(true);

      await waitFor(() => expect(deliver).toBeDefined());
      deliver?.("tok-code-1");
      await waitFor(() => expect(submit().disabled).toBe(false));
      submit().focus();
      fireEvent.click(submit());

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(CHECK_FAILED);
      expect(stub.loginWithRecoveryCode).toHaveBeenCalledWith({
        identifier: "alice",
        code: "abcd-1234-5678-ef00",
        turnstileToken: "tok-code-1",
      });
      expect(reset).toHaveBeenCalledWith("widget-code");
      expect(submit().disabled).toBe(true);
      expect(codeField.value).toBe("abcd-1234-5678-ef00");
      expect(document.activeElement).toBe(
        screen.getByRole("group", { name: "Human verification challenge" }),
      );

      deliver?.("tok-code-2");
      await waitFor(() => expect(submit().disabled).toBe(false));
      expect(document.activeElement).toBe(submit());
      fireEvent.click(submit());
      await waitFor(() =>
        expect(stub.loginWithRecoveryCode).toHaveBeenLastCalledWith({
          identifier: "alice",
          code: "abcd-1234-5678-ef00",
          turnstileToken: "tok-code-2",
        }),
      );
      expect(reset).toHaveBeenCalledTimes(2);
    });

    it("gates TOTP recovery submit on Turnstile, forwards token, resets on refusal, preserves code on turnstile_failed, holds focus, and clears stale tokens across views", async () => {
      let deliver: ((token: string) => void) | undefined;
      const clearDeliver = () => {
        deliver = undefined;
      };
      const sendToken = (token: string) => {
        deliver?.(token);
      };
      const reset = vi.fn();
      (globalThis as unknown as { turnstile?: unknown }).turnstile = {
        render: vi.fn((_el: HTMLElement, opts: { callback?: (t: string) => void }) => {
          deliver = opts.callback;
          return `widget-${reset.mock.calls.length + 1}`;
        }),
        reset,
        remove: vi.fn(),
      };
      stub.totpRecoveryComplete
        .mockRejectedValueOnce(apiError("PLANTED-totp-ts", 400, "turnstile_failed"))
        .mockResolvedValueOnce({ session: restrictedSession, profile: sampleProfile });
      mountFull({ turnstileSiteKey: "0x4AAAAAADnA2piUnbgG_kVw" });

      fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
      await waitFor(() => expect(deliver).toBeDefined());
      sendToken("stale-email-tok");
      clearDeliver();
      fireEvent.click(screen.getByRole("button", { name: /^Back$/i }));

      fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
      fill(/Email or @handle/i, "alice");
      const boxes = await enterCode("Code from your authenticator app", "654321");
      const submit = () => screen.getByRole("button", { name: /^Continue$/i }) as HTMLButtonElement;
      expect(submit().disabled).toBe(true);

      await waitFor(() => expect(deliver).toBeDefined());
      sendToken("tok-totp-1");
      await waitFor(() => expect(submit().disabled).toBe(false));
      submit().focus();
      fireEvent.click(submit());

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(CHECK_FAILED);
      expect(stub.totpRecoveryComplete).toHaveBeenCalledWith({
        identifier: "alice",
        code: "654321",
        turnstileToken: "tok-totp-1",
      });
      expect(reset).toHaveBeenCalledTimes(1);
      expect(submit().disabled).toBe(true);
      expect(boxes.map((b) => b.value)).toEqual(["6", "5", "4", "3", "2", "1"]);
      expect(document.activeElement).toBe(
        screen.getByRole("group", { name: "Human verification challenge" }),
      );

      sendToken("tok-totp-2");
      await waitFor(() => expect(submit().disabled).toBe(false));
      expect(document.activeElement).toBe(submit());
      fireEvent.click(submit());
      await screen.findByRole("heading", { name: /Add a passkey to get back in/i });
      expect(stub.totpRecoveryComplete).toHaveBeenLastCalledWith({
        identifier: "alice",
        code: "654321",
        turnstileToken: "tok-totp-2",
      });
      expect(reset).toHaveBeenCalledTimes(1);
    });

    it("focuses box 1 without bouncing through the challenge group when TOTP code is invalid", async () => {
      let deliver: ((token: string) => void) | undefined;
      const sendToken = (token: string) => {
        deliver?.(token);
      };
      (globalThis as unknown as { turnstile?: unknown }).turnstile = {
        render: vi.fn((_el: HTMLElement, opts: { callback?: (t: string) => void }) => {
          deliver = opts.callback;
          return "widget-totp-invalid";
        }),
        reset: vi.fn(),
        remove: vi.fn(),
      };
      stub.totpRecoveryComplete.mockRejectedValueOnce(
        apiError("PLANTED-totp-bad", 400, "invalid_request"),
      );
      mountFull({ turnstileSiteKey: "0x4AAAAAADnA2piUnbgG_kVw" });
      fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
      fill(/Email or @handle/i, "alice");
      const boxes = await enterCode("Code from your authenticator app", "654321");
      const challenge = screen.getByRole("group", { name: "Human verification challenge" });
      const challengeFocused = vi.fn();
      challenge.addEventListener("focus", challengeFocused);

      await waitFor(() => expect(deliver).toBeDefined());
      sendToken("tok-totp-bad");
      const submit = () => screen.getByRole("button", { name: /^Continue$/i }) as HTMLButtonElement;
      await waitFor(() => expect(submit().disabled).toBe(false));
      submit().focus();
      fireEvent.click(submit());

      await screen.findByRole("alert");
      expect(boxes.map((b) => b.value)).toEqual(["", "", "", "", "", ""]);
      expect(document.activeElement).toBe(boxes[0]);
      expect(challengeFocused).not.toHaveBeenCalled();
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
    hoisted.webauthnSupported = false;
    mountFull();

    expect(screen.getByRole("button", { name: /Use a recovery code/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Email me a link/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Use your authenticator app/i })).toBeNull();
    expect(screen.getByText(/this browser can't add one/i)).toBeTruthy();
    expect(screen.getByText(/open it in your browser instead/i)).toBeTruthy();
    expect(screen.getByText(/Update this browser/i)).toBeTruthy();
    expect(screen.getByText(/another phone or computer/i)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/WebAuthn|FIDO2|QR|ceremony|cross-device/i);
  });

  it("hides both restricted factors when the host wired no enrolment path", () => {
    render(() => <RecoveryLoginForm host="page" client={asClient(stub)} />);
    expect(screen.getByRole("button", { name: /Use a recovery code/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Email me a link/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Use your authenticator app/i })).toBeNull();
  });
});

describe("RecoveryLoginForm — email recovery", () => {
  it("asks for an email address, not a handle", () => {
    mountFull();
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    expect(screen.getByLabelText(/Email address on the account/i)).toBeTruthy();
    expect(screen.queryByLabelText(/Email or @handle/i)).toBeNull();
  });

  const begun = {
    requestId: "recovery_0123456789ab",
    claimSecret: "c".repeat(64),
    pairingCode: "42",
    expiresAt: Math.floor(epochMilliseconds() / 1000) + 600,
  };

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

  it.each([
    ["a minute left", 60, true],
    ["run out", 0, false],
  ])("a stored wait with %s (%i s) after a reload: kept is %s", (_name, left, kept) => {
    sessionStorage.setItem(
      "osn.recovery.pending",
      JSON.stringify({
        requestId: begun.requestId,
        claimSecret: begun.claimSecret,
        email: "alice@example.com",
        expiresAt: Math.floor(epochMilliseconds() / 1000) + left,
      }),
    );
    expect(hasPendingRecovery()).toBe(kept);
    expect(sessionStorage.getItem("osn.recovery.pending") !== null).toBe(kept);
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
    expect(registration.passkeyRegisterBegin.mock.calls[0]![0]).not.toHaveProperty("stepUpToken");
    await waitFor(() => expect(registration.passkeyRegisterComplete).toHaveBeenCalled());
  });

  it("never adopts the restricted session, before or after enrolment", async () => {
    mountFull();
    await reachEnrolment();
    expect(hoisted.adoptSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));
    await waitFor(() => screen.getByRole("heading", { name: "Passkey added" }));
    expect(screen.queryByText(/back in/i)).toBeNull();

    expect(hoisted.adoptSession).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Sign in with your new passkey/i })).toBeTruthy();
  });

  it("gives a timed-out session its own screen rather than a generic error", async () => {
    vi.useFakeTimers();
    try {
      stub.totpRecoveryComplete.mockResolvedValue({
        session: { ...restrictedSession, expiresAt: epochMilliseconds() },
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
    expect(alert.textContent).toContain(PASSKEY_NOT_ADDED);
    expect(alert.textContent).not.toContain("PLANTED");
    expect(screen.getByRole("button", { name: /Try again/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Start again/i })).toBeTruthy();
  });
});

describe("RecoveryLoginForm — keeping the restricted session alive", () => {
  const TTL_MS = 300_000;
  const LEAD_MS = 30_000;

  function sessionExpiringIn(ms: number, token = ACCESS_TOKEN) {
    return { accessToken: token, idToken: null, expiresAt: epochMilliseconds() + ms, scopes: [] };
  }

  function heldSessionExpiringIn(ms: number, token = ACCESS_TOKEN) {
    return { held: true as const, session: sessionExpiringIn(ms, token) };
  }

  function grantsTokenExpiringIn(ms: number, token: string) {
    return () => Promise.resolve(heldSessionExpiringIn(ms, token));
  }

  function deferred<T>() {
    let settle!: (value: T) => void;
    let fail!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      settle = res;
      fail = rej;
    });
    return { promise, settle, fail };
  }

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
    hoisted.refreshHeldSession.mockImplementation(grantsTokenExpiringIn(TTL_MS, "acc_refreshed"));
    await reachEnrolmentHolding(sessionExpiringIn(TTL_MS));

    await vi.advanceTimersByTimeAsync(TTL_MS - LEAD_MS);
    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(120_000);
    expect(screen.getByRole("button", { name: /Add a passkey/i })).toBeTruthy();

    const begun = nextCall(registration.passkeyRegisterBegin);
    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));
    await begun;
    expect(registration.passkeyRegisterBegin.mock.calls[0]![0].accessToken).toBe("acc_refreshed");
  });

  it("stops granting once the issuer caps a token inside the refresh lead", async () => {
    await reachEnrolmentHolding(sessionExpiringIn(20_000));

    await vi.advanceTimersByTimeAsync(19_000);
    expect(screen.getByRole("button", { name: /Add a passkey/i })).toBeTruthy();

    await vi.advanceTimersByTimeAsync(2_000);
    expect(hoisted.refreshHeldSession).not.toHaveBeenCalled();
    expect(screen.getByText(/timed out/i)).toBeTruthy();
  });

  it("survives a transient refusal instead of ending the session ten minutes early", async () => {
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
    hoisted.refreshHeldSession.mockRejectedValue(new Error("invalid_grant"));
    await reachEnrolmentHolding(sessionExpiringIn(TTL_MS));

    await vi.advanceTimersByTimeAsync(TTL_MS - 1_000);
    expect(screen.getByText(/timed out/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add a passkey/i })).toBeNull();
    expect(stub.endRecoverySession).toHaveBeenCalledExactlyOnceWith({ accessToken: ACCESS_TOKEN });
    await vi.advanceTimersByTimeAsync(60_000);

    fireEvent.click(screen.getByRole("button", { name: /Start again/i }));
    await vi.advanceTimersByTimeAsync(0);
    expect(stub.endRecoverySession).toHaveBeenCalledOnce();
  });

  it("refreshes before completing a ceremony that outlived its token", async () => {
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

    await vi.advanceTimersByTimeAsync(TTL_MS);
    const completed = nextCall(registration.passkeyRegisterComplete);
    ceremony.settle(attestation as never);

    await completed;
    expect(registration.passkeyRegisterComplete.mock.calls[0]![0].accessToken).toBe(
      "acc_mid_ceremony",
    );
  });

  it("abandons a grant that resolves after Start again", async () => {
    const grant = deferred<ReturnType<typeof heldSessionExpiringIn>>();
    hoisted.refreshHeldSession.mockReturnValue(grant.promise);
    registration.passkeyRegisterBegin.mockRejectedValue(new Error("NotAllowedError"));
    await reachEnrolmentHolding(sessionExpiringIn(TTL_MS));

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
    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);
  });

  it("abandons a grant that resolves after enrolment succeeds", async () => {
    const grant = deferred<ReturnType<typeof heldSessionExpiringIn>>();
    hoisted.refreshHeldSession.mockReturnValue(grant.promise);
    const complete = deferred<{ passkeyId: string }>();
    registration.passkeyRegisterComplete.mockReturnValue(complete.promise);
    await reachEnrolmentHolding(sessionExpiringIn(TTL_MS));

    const completing = nextCall(registration.passkeyRegisterComplete);
    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));
    await completing;

    await vi.advanceTimersByTimeAsync(TTL_MS - LEAD_MS);
    expect(hoisted.refreshHeldSession).not.toHaveBeenCalled();

    const granting = nextCall(hoisted.refreshHeldSession);
    complete.settle({ passkeyId: "pk_new" });
    await granting;
    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Passkey added" })).toBeTruthy();

    grant.settle(heldSessionExpiringIn(TTL_MS, "acc_late"));
    await vi.advanceTimersByTimeAsync(TTL_MS * 3);

    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Passkey added" })).toBeTruthy();
  });

  it("abandons a grant that resolves after the screen unmounts", async () => {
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
    expect(stub.endRecoverySession).toHaveBeenCalledExactlyOnceWith({ accessToken: "acc_late" });
  });

  it("abandons a grant that resolves after unmount mid-ceremony", async () => {
    const grant = deferred<ReturnType<typeof heldSessionExpiringIn>>();
    hoisted.refreshHeldSession.mockReturnValue(grant.promise);
    await reachEnrolmentHolding(sessionExpiringIn(LEAD_MS - 5_000));

    const granting = nextCall(hoisted.refreshHeldSession);
    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));
    await granting;
    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);
    expect(registration.passkeyRegisterBegin).not.toHaveBeenCalled();

    cleanup();
    grant.settle(heldSessionExpiringIn(TTL_MS, "acc_orphan_ceremony"));
    await vi.advanceTimersByTimeAsync(TTL_MS * 3);

    expect(registration.passkeyRegisterBegin).not.toHaveBeenCalled();
    expect(hoisted.refreshHeldSession).toHaveBeenCalledTimes(1);
    expect(stub.endRecoverySession).toHaveBeenCalledExactlyOnceWith({ accessToken: ACCESS_TOKEN });
  });
});

describe("RecoveryLoginForm — a wait", () => {
  const never = () => new Promise<never>(() => {});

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

  const HELD = { busy: "true", disabled: false, calls: 1 };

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

  function footer(): HTMLButtonElement[] {
    const cancel = screen.getByRole("button", { name: "Cancel" });
    return [...cancel.parentElement!.querySelectorAll("button")];
  }
  const names = () => footer().map((b) => b.textContent);

  it("puts Cancel first in the footer, beside each step's action", () => {
    const onDismiss = mountInDialog();
    expect(names()).toEqual(["Cancel", "Email me a link"]);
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

  it("ends the emailed link's wait when the footer's Cancel leaves the dialog", async () => {
    stub.emailRecoveryBegin.mockResolvedValue({
      requestId: "recovery_0123456789ab",
      claimSecret: "c".repeat(64),
      pairingCode: "42",
      expiresAt: Math.floor(epochMilliseconds() / 1000) + 600,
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

describe("RecoveryLoginForm — a held session", () => {
  const TTL_MS = 300_000;
  const LEAD_MS = 30_000;

  function sessionExpiringIn(ms: number) {
    return {
      accessToken: ACCESS_TOKEN,
      idToken: null,
      expiresAt: epochMilliseconds() + ms,
      scopes: [],
    };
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
    expect(footerNames()).toEqual(["Cancel", "Leave"]);
    expect(document.activeElement).toBe(cancel());
    expect(cancel().getAttribute("aria-describedby")?.split(" ")).toContain(question.id);

    fireEvent.click(cancel());
    const back = screen.getByRole("heading", { name: "Add a passkey to get back in" });
    expect(document.activeElement).toBe(back);
    expect(footerNames()).toEqual(["Cancel", "Add a passkey"]);

    lastHold(holds)?.cancel?.();
    expect(screen.getByRole("heading", { name: "Leave without a passkey?" })).toBeTruthy();
    lastHold(holds)?.cancel?.();
    expect(screen.getByRole("heading", { name: "Add a passkey to get back in" })).toBeTruthy();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("leaves the dialog on Leave with the question still showing, and ends no session by the cookie", async () => {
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
    expect(screen.getByRole("heading", { name: "Leave without a passkey?" })).toBeTruthy();
    expect(hoisted.logout).not.toHaveBeenCalled();
  });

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

  it("draws a late refusal on no step when a link's poll has moved the form on", async () => {
    const poll = deferred<unknown>();
    stub.emailRecoveryBegin.mockResolvedValue({
      requestId: "recovery_0123456789ab",
      claimSecret: "c".repeat(64),
      pairingCode: "42",
      expiresAt: Math.floor(epochMilliseconds() / 1000) + 600,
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
      expiresAt: Math.floor(epochMilliseconds() / 1000) + 600,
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
    fill(/Email or @handle/i, "@mallory");
    check.settle({ session: sessionExpiringIn(TTL_MS), profile: sampleProfile });

    fireEvent.click(await screen.findByRole("button", { name: "Add a passkey" }));
    await screen.findByRole("heading", { name: "Passkey added" });
    fireEvent.click(screen.getByRole("button", { name: "Sign in with your new passkey" }));
    expect(onCancel).toHaveBeenCalledWith("@alice");
  });
});

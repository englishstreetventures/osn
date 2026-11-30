// @vitest-environment happy-dom
import { render, cleanup, screen, fireEvent, waitFor } from "@solidjs/testing-library";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

/**
 * SignIn.tsx drives WebAuthn (passkey / security key) primary login through
 * an injected `LoginClient`, with a "Lost your passkey?" escape hatch that
 * routes into `RecoveryLoginForm`. When WebAuthn is unsupported it shows an
 * informational screen instead of a broken form.
 */

const hoisted = vi.hoisted(() => ({
  webauthnSupported: true,
  adoptSession: vi.fn(),
  startAuthentication: vi.fn(),
}));

vi.mock("@osn/client/solid", () => ({
  useAuth: () => ({
    adoptSession: hoisted.adoptSession,
    refreshHeldSession: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => hoisted.webauthnSupported,
  startAuthentication: hoisted.startAuthentication,
}));

vi.mock("@shared/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import type { LoginClient, RecoveryClient, RegistrationClient } from "@osn/client";
import { toast } from "@shared/toast";
import { Dialog, DialogContent } from "@shared/ui/ui/dialog";

import { SignIn } from "../src/SignIn";
import {
  CHECK_FAILED,
  WAIT,
  PASSKEY_NOT_USED,
  alertsText,
  apiError,
  ceremonyError,
} from "./helpers/errors";
import { withoutAnimations } from "./helpers/motion";

interface LoginStub {
  passkeyBegin: ReturnType<typeof vi.fn>;
  passkeyComplete: ReturnType<typeof vi.fn>;
}

interface RecoveryStub {
  generateRecoveryCodes: ReturnType<typeof vi.fn>;
  loginWithRecoveryCode: ReturnType<typeof vi.fn>;
}

const makeLogin = (): LoginStub => ({
  passkeyBegin: vi.fn(),
  passkeyComplete: vi.fn(),
});

const makeRecovery = (): RecoveryStub => ({
  generateRecoveryCodes: vi.fn(),
  loginWithRecoveryCode: vi.fn(),
});

const asLogin = (s: LoginStub): LoginClient => s as unknown as LoginClient;
const asRecovery = (s: RecoveryStub): RecoveryClient => s as unknown as RecoveryClient;

const sampleSession = {
  accessToken: "acc_x",
  idToken: null,
  expiresAt: Date.now() + 60_000,
  scopes: [],
};

const sampleUser = {
  id: "usr_1",
  handle: "alice",
  email: "alice@example.com",
  displayName: "Alice",
  avatarUrl: null,
};

function fillIdentifier(value: string) {
  const input = screen.getByLabelText(/Email or @handle/) as HTMLInputElement;
  fireEvent.input(input, { target: { value } });
}

describe("SignIn component", () => {
  let login: LoginStub;
  let recovery: RecoveryStub;

  beforeEach(() => {
    login = makeLogin();
    recovery = makeRecovery();
    hoisted.webauthnSupported = true;
    hoisted.adoptSession.mockReset();
    hoisted.startAuthentication.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("asks phones not to capitalise the typed identifier", () => {
    render(() => (
      <SignIn
        host="page"
        client={asLogin(login)}
        recoveryClient={asRecovery(recovery)}
        productName="Musubi"
      />
    ));
    expect(screen.getByLabelText(/Email or @handle/).getAttribute("autocapitalize")).toBe("none");
  });

  // On a page nothing moves — Continue spans the column and "Lost your
  // passkey?" sits under it, as `/authorize`'s placeholder draws them.
  it("puts Lost your passkey? under Continue on a page", () => {
    render(() => (
      <SignIn
        host="page"
        client={asLogin(login)}
        recoveryClient={asRecovery(recovery)}
        productName="Musubi"
      />
    ));
    const proceed = screen.getByRole("button", { name: /^Continue$/ });
    const link = screen.getByRole("button", { name: "Lost your passkey?" });
    expect(proceed.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  describe("WebAuthn login (passkey or security key)", () => {
    it("happy path: begin → WebAuthn → complete → adoptSession", async () => {
      login.passkeyBegin.mockResolvedValue({ options: { challenge: "ch" } });
      hoisted.startAuthentication.mockResolvedValue({ id: "cred", rawId: "raw" });
      login.passkeyComplete.mockResolvedValue({ session: sampleSession, user: sampleUser });
      hoisted.adoptSession.mockResolvedValue(undefined);

      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
        />
      ));
      fillIdentifier("alice");
      fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));

      await waitFor(() => {
        expect(hoisted.adoptSession).toHaveBeenCalledWith(sampleSession);
      });
      expect(login.passkeyBegin).toHaveBeenCalledWith("alice");
      expect(hoisted.startAuthentication).toHaveBeenCalledWith({
        optionsJSON: { challenge: "ch" },
      });
      expect(login.passkeyComplete).toHaveBeenCalledWith({
        identifier: "alice",
        assertion: { id: "cred", rawId: "raw" },
      });
    });

    it("shows the map's sentence for a refused passkey, never the error's text, and adopts nothing", async () => {
      login.passkeyBegin.mockResolvedValue({ options: {} });
      hoisted.startAuthentication.mockResolvedValue({ id: "cred" });
      login.passkeyComplete.mockRejectedValue(apiError("PLANTED-signin-complete"));

      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
        />
      ));
      fillIdentifier("alice");
      fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("We couldn't verify that passkey. Try again.");
      expect(document.body.textContent).not.toContain("PLANTED");
      expect(hoisted.adoptSession).not.toHaveBeenCalled();
    });
  });

  // A sign-in replaces the browser's session, so a sign-up kept in this
  // browser has nothing left to resume: what was typed on its form and the
  // account its passkey step was for both go, on every host, the `/authorize`
  // page included.
  describe("a sign-in under a kept sign-up", () => {
    const DRAFT = "osn.signup.draft";
    const ENROLLING = "osn.signup.enrolling";

    beforeEach(() => {
      sessionStorage.setItem(
        DRAFT,
        JSON.stringify({
          email: "ada@example.com",
          handle: "ada",
          birthdate: "1990-01-01",
          displayName: "Ada",
        }),
      );
      localStorage.setItem(
        ENROLLING,
        JSON.stringify({ profileId: "usr_ada", handle: "ada", expiresAt: Date.now() + 600_000 }),
      );
    });

    afterEach(() => {
      sessionStorage.clear();
      localStorage.clear();
    });

    const mountOnPage = () =>
      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
        />
      ));

    it("removes both once a passkey sign-in's session is published", async () => {
      login.passkeyBegin.mockResolvedValue({ options: { challenge: "ch" } });
      hoisted.startAuthentication.mockResolvedValue({ id: "cred", rawId: "raw" });
      login.passkeyComplete.mockResolvedValue({ session: sampleSession, user: sampleUser });
      let published = false;
      hoisted.adoptSession.mockImplementation(async () => {
        // Still there while the session is being published.
        expect(sessionStorage.getItem(DRAFT)).not.toBeNull();
        expect(localStorage.getItem(ENROLLING)).not.toBeNull();
        published = true;
      });
      mountOnPage();
      fillIdentifier("alice");
      fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));

      await waitFor(() => expect(sessionStorage.getItem(DRAFT)).toBeNull());
      expect(published).toBe(true);
      expect(localStorage.getItem(ENROLLING)).toBeNull();
    });

    it("removes both once a recovery code's session is published", async () => {
      recovery.loginWithRecoveryCode.mockResolvedValue({
        session: sampleSession,
        profile: sampleUser,
      });
      hoisted.adoptSession.mockResolvedValue(undefined);
      mountOnPage();
      fireEvent.click(screen.getByRole("button", { name: /Lost your passkey/i }));
      fireEvent.click(await screen.findByRole("button", { name: /Use a recovery code/i }));
      fireEvent.input(screen.getByLabelText(/Email or @handle/i), {
        target: { value: "alice@example.com" },
      });
      fireEvent.input(screen.getByLabelText(/Recovery code/i), {
        target: { value: "abcd-1234-5678-ef00" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Sign in with recovery code/i }));

      await waitFor(() => expect(hoisted.adoptSession).toHaveBeenCalledWith(sampleSession));
      await waitFor(() => expect(sessionStorage.getItem(DRAFT)).toBeNull());
      expect(localStorage.getItem(ENROLLING)).toBeNull();
    });

    it("keeps both when the sign-in fails", async () => {
      login.passkeyBegin.mockResolvedValue({ options: {} });
      hoisted.startAuthentication.mockResolvedValue({ id: "cred" });
      login.passkeyComplete.mockRejectedValue(apiError("PLANTED-signin-complete"));
      mountOnPage();
      fillIdentifier("alice");
      fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));

      await screen.findByRole("alert");
      expect(sessionStorage.getItem(DRAFT)).not.toBeNull();
      expect(localStorage.getItem(ENROLLING)).not.toBeNull();
    });
  });

  describe("error line", () => {
    function mount() {
      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
        />
      ));
    }

    async function submitAndFail(error: Error) {
      login.passkeyBegin.mockRejectedValue(error);
      mount();
      fillIdentifier("alice");
      fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));
      return screen.findByRole("alert");
    }

    it.each([
      ["a 400", apiError("PLANTED-signin-400"), "We couldn't verify that passkey. Try again."],
      ["a 429", apiError("PLANTED-signin-429", 429, "rate_limited"), WAIT],
      [
        "a 503",
        apiError("PLANTED-signin-503", 503, "temporarily_unavailable"),
        "Something went wrong on our side. Try again.",
      ],
    ])("reads %s as the map's sentence, never its text", async (_, error, sentence) => {
      const alert = await submitAndFail(error);
      expect(alert.textContent).toContain(sentence);
      expect(alertsText()).not.toContain("PLANTED");
    });

    it("ties the line to the identifier field", async () => {
      const alert = await submitAndFail(apiError("PLANTED-signin-tie"));
      const field = screen.getByLabelText(/Email or @handle/);
      expect(alert.id).not.toBe("");
      expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(alert.id);
      // A 400 refused what was typed.
      expect(field.getAttribute("aria-invalid")).toBe("true");
    });

    it.each([
      ["a 429", apiError("PLANTED-signin-429", 429, "rate_limited"), WAIT],
      [
        "a failed verification check",
        apiError("PLANTED-signin-turnstile", 400, "turnstile_failed"),
        CHECK_FAILED,
      ],
    ])(
      "does not mark the field invalid for %s, where nothing typed was wrong",
      async (_, error, sentence) => {
        const alert = await submitAndFail(error);
        expect(alert.textContent).toContain(sentence);
        expect(alertsText()).not.toContain("PLANTED");
        const field = screen.getByLabelText(/Email or @handle/);
        expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(alert.id);
        expect(field.getAttribute("aria-invalid")).toBeNull();
      },
    );

    it("raises no error toast", async () => {
      vi.mocked(toast.error).mockClear();
      await submitAndFail(apiError("PLANTED-signin-toast"));
      expect(toast.error).not.toHaveBeenCalled();
    });

    it("keeps a way out beside a refused passkey", async () => {
      login.passkeyBegin.mockResolvedValue({ options: {} });
      hoisted.startAuthentication.mockRejectedValue(
        ceremonyError("NotAllowedError", "PLANTED https://www.w3.org/TR/webauthn-2/"),
      );
      mount();
      fillIdentifier("alice");
      fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(PASSKEY_NOT_USED);
      expect(alert.textContent).not.toContain("PLANTED");
      const way = alert.querySelector("button");
      expect(way?.textContent).toBe("Lost your passkey?");
      expect(way?.getAttribute("type")).toBe("button");
      fireEvent.click(way!);
      await waitFor(() => screen.getByRole("button", { name: /Use a recovery code/i }));
    });

    it("drops the sign-in error on the way to recovery, so it is gone on the way back", async () => {
      await submitAndFail(apiError("PLANTED-signin-switch"));
      // The standalone link below Continue.
      const links = screen.getAllByRole("button", { name: /Lost your passkey/i });
      fireEvent.click(links[links.length - 1]!);
      await waitFor(() => screen.getByRole("button", { name: /Use a recovery code/i }));
      expect(screen.queryByRole("alert")).toBeNull();
      // The error's own view unmounts on the way, so only the way back shows it.
      fireEvent.click(screen.getByRole("button", { name: "Back to sign in" }));
      const field = await screen.findByLabelText(/Email or @handle/);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(field.getAttribute("aria-invalid")).toBeNull();
    });
  });

  describe("conditional-UI / discoverable login on mount", () => {
    afterEach(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- happy-dom shim
      delete (window as any).PublicKeyCredential;
    });

    it("kicks off passkeyBegin() (no identifier) → passkeyComplete({ challengeId, assertion })", async () => {
      const isAvail = vi.fn(async () => true);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- happy-dom shim
      (window as any).PublicKeyCredential = { isConditionalMediationAvailable: isAvail };

      login.passkeyBegin.mockResolvedValue({
        options: { challenge: "ch-disc" },
        challengeId: "cid-1",
      });
      hoisted.startAuthentication.mockResolvedValue({ id: "cred-disc", rawId: "raw-disc" });
      login.passkeyComplete.mockResolvedValue({ session: sampleSession, user: sampleUser });
      hoisted.adoptSession.mockResolvedValue(undefined);

      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
        />
      ));

      await waitFor(() => expect(login.passkeyBegin).toHaveBeenCalledWith());
      await waitFor(() =>
        expect(hoisted.startAuthentication).toHaveBeenCalledWith({
          optionsJSON: { challenge: "ch-disc" },
          useBrowserAutofill: true,
        }),
      );
      await waitFor(() =>
        expect(login.passkeyComplete).toHaveBeenCalledWith({
          challengeId: "cid-1",
          assertion: { id: "cred-disc", rawId: "raw-disc" },
        }),
      );

      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- cleanup
      delete (window as any).PublicKeyCredential;
    });

    it.each([
      ["has no isConditionalMediationAvailable", {}],
      [
        "says conditional mediation is unavailable",
        { isConditionalMediationAvailable: async () => false },
      ],
    ])("starts no passkey sign-in when the browser %s", async (_, credential) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- happy-dom shim
      (window as any).PublicKeyCredential = credential;

      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
        />
      ));

      for (let i = 0; i < 20; i += 1) await Promise.resolve();
      expect(login.passkeyBegin).not.toHaveBeenCalled();
      expect(login.passkeyComplete).not.toHaveBeenCalled();
    });
  });

  describe("Turnstile single-use token (login-loop regression)", () => {
    // A minimal stand-in for Cloudflare's `window.turnstile`. `render` issues
    // a fresh token synchronously; `reset` issues another and re-fires the
    // callback — exactly Cloudflare's contract. This lets us prove the form
    // never replays a redeemed (single-use) token, which is what trapped
    // organisers on the login screen once the prod sitekey went live (#160).
    function installTurnstileStub() {
      let n = 0;
      let cb: ((token: string) => void) | undefined;
      const reset = vi.fn(() => {
        n += 1;
        cb?.(`tok-${n}`);
      });
      const stub = {
        render: vi.fn((_el: HTMLElement, opts: { callback?: (t: string) => void }) => {
          cb = opts.callback;
          n += 1;
          cb?.(`tok-${n}`);
          return "widget-1";
        }),
        reset,
        remove: vi.fn(),
      };
      (globalThis as unknown as { turnstile?: unknown }).turnstile = stub;
      return { stub, reset };
    }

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
      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          turnstileSiteKey="0x4AAAAAADnA2piUnbgG_kVw"
          productName="Musubi"
        />
      ));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(
        "Signing in with a recovery code doesn't need this challenge: choose “Lost your passkey?”.",
      );
    });

    it("retries with a FRESH token after a failed ceremony — never replays the redeemed one", async () => {
      const { reset } = installTurnstileStub();

      login.passkeyBegin.mockResolvedValue({ options: { challenge: "ch" } });
      // First ceremony fails (user cancels / wrong passkey); second succeeds.
      hoisted.startAuthentication
        .mockRejectedValueOnce(new Error("ceremony cancelled"))
        .mockResolvedValueOnce({ id: "cred", rawId: "raw" });
      login.passkeyComplete.mockResolvedValue({ session: sampleSession, user: sampleUser });
      hoisted.adoptSession.mockResolvedValue(undefined);

      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          turnstileSiteKey="0x4AAAAAADnA2piUnbgG_kVw"
          productName="Musubi"
        />
      ));

      fillIdentifier("alice");
      // Wait for the widget to deliver its first token + enable the button.
      const button = () => screen.getByRole("button", { name: /^Continue$/ }) as HTMLButtonElement;
      await waitFor(() => expect(button().disabled).toBe(false));

      // Attempt 1 — begin consumes tok-1, then the ceremony fails.
      fireEvent.click(button());
      await waitFor(() => expect(login.passkeyBegin).toHaveBeenCalledTimes(1));
      expect(login.passkeyBegin).toHaveBeenLastCalledWith("alice", "tok-1");
      // The widget must have been reset so a retry gets a fresh token.
      await waitFor(() => expect(reset).toHaveBeenCalled());

      // Attempt 2 — must carry a DIFFERENT (fresh) token, not the redeemed tok-1.
      await waitFor(() => expect(button().disabled).toBe(false));
      fireEvent.click(button());
      await waitFor(() => expect(login.passkeyBegin).toHaveBeenCalledTimes(2));
      const secondToken = login.passkeyBegin.mock.calls[1]![1] as string;
      expect(secondToken).not.toBe("tok-1");
      await waitFor(() => expect(hoisted.adoptSession).toHaveBeenCalledWith(sampleSession));
    });

    // The server checks the token before it answers, so a refused begin has
    // spent it too. Retrying with it would earn `turnstile_failed`.
    it("asks for a fresh token when begin itself is refused, and waits for it", async () => {
      let cb: ((token: string) => void) | undefined;
      const reset = vi.fn();
      (globalThis as unknown as { turnstile?: unknown }).turnstile = {
        render: vi.fn((_el: HTMLElement, opts: { callback?: (t: string) => void }) => {
          cb = opts.callback;
          cb?.("tok-1");
          return "widget-1";
        }),
        reset,
        remove: vi.fn(),
      };
      login.passkeyBegin.mockRejectedValueOnce(apiError("PLANTED-begin", 400, "invalid_request"));

      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          turnstileSiteKey="0x4AAAAAADnA2piUnbgG_kVw"
          productName="Musubi"
        />
      ));
      fillIdentifier("alice");
      const button = () => screen.getByRole("button", { name: /^Continue$/ }) as HTMLButtonElement;
      await waitFor(() => expect(button().disabled).toBe(false));

      fireEvent.click(button());
      await screen.findByRole("alert");
      expect(reset).toHaveBeenCalledWith("widget-1");
      expect(button().disabled).toBe(true);

      cb?.("tok-2");
      await waitFor(() => expect(button().disabled).toBe(false));
    });

    // Begin spends the token and the widget drops it at once, while the
    // passkey prompt is still open. The button that started the wait stays
    // busy, not disabled, so it keeps focus for the whole ceremony.
    it("keeps Continue busy, and not disabled, while the passkey prompt is open", async () => {
      (globalThis as unknown as { turnstile?: unknown }).turnstile = {
        render: vi.fn((_el: HTMLElement, opts: { callback?: (t: string) => void }) => {
          opts.callback?.("tok-1");
          return "widget-1";
        }),
        reset: vi.fn(),
        remove: vi.fn(),
      };
      login.passkeyBegin.mockResolvedValue({ options: { challenge: "ch" } });
      hoisted.startAuthentication.mockReturnValue(new Promise(() => {}));

      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          turnstileSiteKey="0x4AAAAAADnA2piUnbgG_kVw"
          productName="Musubi"
        />
      ));
      fillIdentifier("alice");
      const idle = screen.getByRole("button", { name: /^Continue$/ }) as HTMLButtonElement;
      await waitFor(() => expect(idle.disabled).toBe(false));

      fireEvent.click(idle);
      await waitFor(() => expect(hoisted.startAuthentication).toHaveBeenCalled());
      const waiting = screen.getByRole("button", { name: /Verifying…/ }) as HTMLButtonElement;
      expect(waiting.getAttribute("aria-busy")).toBe("true");
      expect(waiting.disabled).toBe(false);
    });
  });

  describe("WebAuthn-unsupported fallback", () => {
    it("shows the informational screen and routes to recovery on click", async () => {
      hoisted.webauthnSupported = false;
      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
        />
      ));
      await waitFor(() => {
        expect(screen.queryByLabelText(/Email or @handle/)).toBeNull();
      });
      // Plain words, with no browser jargon and no way forward (a QR code, a
      // security key) that needs the passkey support this browser lacks.
      expect(
        screen.getByText(/You sign in to Musubi with a passkey, and this browser can't use one/i),
      ).toBeTruthy();
      expect(screen.getByText(/open it in your browser instead/i)).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/WebAuthn|FIDO2|QR|ceremony|cross-device/i);
      fireEvent.click(screen.getByRole("button", { name: /Use a recovery code/i }));
      // The recovery surface opens on a factor chooser. With no WebAuthn it
      // offers only the recovery code, because the other two mint a session
      // whose one permitted action is a ceremony this browser cannot run.
      await waitFor(() => screen.getByRole("button", { name: /Use a recovery code/i }));
      expect(screen.queryByRole("button", { name: /Email me a link/i })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /Use a recovery code/i }));
      await waitFor(() => {
        expect(screen.getByLabelText(/Recovery code/i)).toBeTruthy();
      });
    });
  });

  describe("Lost your passkey? escape hatch", () => {
    it("names the product on the emailed recovery link's wait, as the junk-mail line", async () => {
      vi.useFakeTimers();
      try {
        sessionStorage.clear();
        const emailed = {
          ...recovery,
          emailRecoveryBegin: vi.fn().mockResolvedValue({
            requestId: "recovery_0123456789ab",
            claimSecret: "c".repeat(64),
            pairingCode: "42",
            expiresAt: Math.floor(Date.now() / 1000) + 600,
          }),
          emailRecoveryStatus: vi.fn().mockResolvedValue({ status: "pending" }),
        };
        render(() => (
          <SignIn
            host="page"
            client={asLogin(login)}
            recoveryClient={asRecovery(emailed)}
            registrationClient={{} as unknown as RegistrationClient}
            runPasskeyRegistration={vi.fn()}
            productName="Musubi"
          />
        ));
        fireEvent.click(screen.getByRole("button", { name: /Lost your passkey/i }));
        fireEvent.click(await screen.findByRole("button", { name: /Email me a link/i }));
        fireEvent.input(screen.getByLabelText(/Email address on the account/i), {
          target: { value: "alice@example.com" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Send the link/i }));
        await vi.advanceTimersByTimeAsync(0);
        expect(screen.getByRole("heading", { name: "Check your email" })).toBeTruthy();
        await vi.advanceTimersByTimeAsync(120_000);
        expect(screen.getByText(/^Can't find it\?/).textContent).toBe(
          "Can't find it? Look in your junk or spam folder for an email about Musubi.",
        );
      } finally {
        vi.useRealTimers();
        sessionStorage.clear();
      }
    });
  });

  describe("onCancel", () => {
    it("renders a Cancel button only when onCancel is provided", () => {
      const onCancel = vi.fn();
      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          onCancel={onCancel}
          productName="Musubi"
        />
      ));
      fireEvent.click(screen.getByRole("button", { name: /^Cancel$/ }));
      expect(onCancel).toHaveBeenCalled();
    });

    // A page's Cancel would unmount the recovery form and drop a session the
    // person has just proved they own, so it goes while one is held.
    it("hides a page's Cancel while a recovery session is held", async () => {
      const withTotp = {
        ...recovery,
        totpRecoveryComplete: vi.fn().mockResolvedValue({
          session: { ...sampleSession, expiresAt: Date.now() + 300_000 },
          profile: sampleUser,
        }),
      };
      const onCancel = vi.fn();
      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(withTotp)}
          registrationClient={{} as unknown as RegistrationClient}
          runPasskeyRegistration={vi.fn()}
          onCancel={onCancel}
          productName="Musubi"
        />
      ));
      fireEvent.click(screen.getByRole("button", { name: "Lost your passkey?" }));
      expect(screen.getByRole("button", { name: /^Cancel$/ })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Use your authenticator app/i }));
      fillIdentifier("alice");
      const boxes = screen.getAllByLabelText(/^Digit \d$/);
      for (const [i, ch] of [..."654321"].entries()) {
        fireEvent.input(boxes[i]!, { target: { value: ch } });
      }
      fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));
      await screen.findByRole("heading", { name: "Add a passkey to get back in" });
      expect(screen.queryByRole("button", { name: /^Cancel$/ })).toBeNull();
      expect(onCancel).not.toHaveBeenCalled();
    });

    it("omits the Cancel button when no onCancel prop is given", () => {
      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
        />
      ));
      expect(screen.queryByRole("button", { name: /^Cancel$/ })).toBeNull();
    });
  });

  describe("in a dialog", () => {
    withoutAnimations();

    /** The one element the dialog takes its name from, read through its id. */
    function dialogNamedOnce(name: string) {
      const dialog = screen.getByRole("dialog", { name });
      const id = dialog.getAttribute("aria-labelledby");
      expect(id).toBeTruthy();
      expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
      expect(dialog.querySelectorAll("h2")).toHaveLength(1);
    }

    it("names the dialog by its title, and renames it for recovery and back, by one element", async () => {
      render(() => (
        <Dialog open onOpenChange={() => {}}>
          <DialogContent presentation="sheet">
            <SignIn
              host="dialog"
              client={asLogin(login)}
              recoveryClient={asRecovery(recovery)}
              productName="Musubi"
              onCancel={() => {}}
            />
          </DialogContent>
        </Dialog>
      ));
      dialogNamedOnce("Sign in to Musubi");
      fireEvent.click(screen.getByRole("button", { name: "Lost your passkey?" }));
      await waitFor(() => dialogNamedOnce("Recover your account"));
      fireEvent.click(screen.getByRole("button", { name: "Back to sign in" }));
      await waitFor(() => dialogNamedOnce("Sign in to Musubi"));
      expect(screen.getByLabelText(/Email or @handle/)).toBeTruthy();
    });

    /**
     * The view in an open sheet, as musubi's sign-in dialog holds it. Like
     * every real host it passes `onOpenChange`, so a test can show that Cancel
     * never asks the dialog to close: only the view's handler decides that.
     */
    function renderInDialog(onCancel = vi.fn(), onOpenChange = vi.fn()) {
      render(() => (
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent presentation="sheet">
            <SignIn
              host="dialog"
              client={asLogin(login)}
              recoveryClient={asRecovery(recovery)}
              productName="Musubi"
              onCancel={onCancel}
            />
          </DialogContent>
        </Dialog>
      ));
      return { onCancel, onOpenChange };
    }

    /** The buttons in the footer Cancel sits in, by name, in order. */
    function footer(): string[] {
      const cancel = screen.getByRole("button", { name: "Cancel" });
      return [...cancel.parentElement!.querySelectorAll("button")].map((b) => b.textContent ?? "");
    }

    // The header holds the title alone; Cancel leads the footer pair,
    // calls the view's handler once and leaves closing to it.
    it("puts Cancel first in the footer, beside Continue, with no button in the header", () => {
      const { onCancel, onOpenChange } = renderInDialog();
      const title = screen.getByRole("heading", { name: "Sign in to Musubi" });
      expect(title.parentElement!.querySelectorAll("button")).toHaveLength(0);
      expect(footer()).toEqual(["Cancel", "Continue"]);
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    // The footer sits inside the form, so Enter in the field submits.
    it("keeps Continue the form's submit, so Enter in the field sends it", () => {
      renderInDialog();
      const field = screen.getByLabelText(/Email or @handle/) as HTMLInputElement;
      const proceed = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
      expect(proceed.type).toBe("submit");
      expect(proceed.form).not.toBeNull();
      expect(proceed.form).toBe(field.form);
    });

    it("puts Cancel beside the recovery chooser's own action, and it still leaves the dialog", async () => {
      const { onCancel, onOpenChange } = renderInDialog();
      fireEvent.click(screen.getByRole("button", { name: "Lost your passkey?" }));
      await screen.findByRole("heading", { name: "Recover your account" });
      expect(footer()).toEqual(["Cancel", "Use a recovery code"]);
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(onOpenChange).not.toHaveBeenCalled();
      // Cancel leaves the dialog; it does not go back to sign-in.
      expect(screen.getByRole("heading", { name: "Recover your account" })).toBeTruthy();
    });

    // The footer's Cancel is the dialog's way out, so it holds while the
    // passkey call runs.
    it("holds the footer's Cancel while the passkey call runs", async () => {
      login.passkeyBegin.mockReturnValue(new Promise(() => {}));
      const { onCancel } = renderInDialog();
      fillIdentifier("alice");
      fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));
      await screen.findByRole("button", { name: "Verifying…" });
      const cancel = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
      expect(cancel.disabled).toBe(true);
      fireEvent.click(cancel);
      expect(onCancel).not.toHaveBeenCalled();
    });

    /**
     * The owner's "Continue when filled" (#2050, 2026-11-30): a sign-in view
     * that comes back with the identifier already in its field puts focus on
     * Continue, so a phone's keyboard does not rise for a field with nothing
     * left to type; an empty field still takes focus.
     */
    describe("coming back to sign-in with the identifier filled in", () => {
      function renderBack(turnstileSiteKey?: string) {
        render(() => (
          <Dialog open onOpenChange={() => {}}>
            <DialogContent presentation="sheet">
              <SignIn
                host="dialog"
                client={asLogin(login)}
                recoveryClient={asRecovery(recovery)}
                turnstileSiteKey={turnstileSiteKey}
                productName="Musubi"
                onCancel={() => {}}
              />
            </DialogContent>
          </Dialog>
        ));
      }

      afterEach(() => {
        delete (globalThis as unknown as { turnstile?: unknown }).turnstile;
      });

      it("puts focus on Continue", () => {
        renderBack();
        fillIdentifier("alice");
        fireEvent.click(screen.getByRole("button", { name: "Lost your passkey?" }));
        fireEvent.click(screen.getByRole("button", { name: "Back to sign in" }));
        expect(document.activeElement).toBe(screen.getByRole("button", { name: "Continue" }));
      });

      // With the challenge on, as Musubi ships, so the identifier check is
      // what keeps focus off the challenge.
      it("puts focus in the field when it comes back empty", () => {
        (globalThis as unknown as { turnstile?: unknown }).turnstile = {
          render: vi.fn(() => "widget-1"),
          reset: vi.fn(),
          remove: vi.fn(),
        };
        renderBack("0x4AAAAAADnA2piUnbgG_kVw");
        fireEvent.click(screen.getByRole("button", { name: "Lost your passkey?" }));
        fireEvent.click(screen.getByRole("button", { name: "Back to sign in" }));
        expect(document.activeElement).toBe(screen.getByLabelText(/Email or @handle/));
      });

      // Waiting on the verification challenge's token, focus is held on the
      // challenge and handed to Continue: `SignInFlow.browser.test.tsx`, since
      // happy-dom's focus() does not tell Kobalte's focus trap where focus is.
    });

    it("takes no Cancel words in a dialog", () => {
      render(() => (
        <Dialog open onOpenChange={() => {}}>
          <DialogContent presentation="sheet">
            <SignIn
              host="dialog"
              client={asLogin(login)}
              recoveryClient={asRecovery(recovery)}
              productName="Musubi"
              onCancel={() => {}}
              // @ts-expect-error A dialog's Cancel always reads "Cancel".
              cancelLabel="Sign in instead"
            />
          </DialogContent>
        </Dialog>
      ));
      expect(screen.queryByRole("button", { name: "Sign in instead" })).toBeNull();
    });
  });
});

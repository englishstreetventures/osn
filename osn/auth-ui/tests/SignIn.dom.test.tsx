import { epochMilliseconds } from "@shared/temporal/now";
import { render, cleanup, screen, fireEvent, waitFor, within } from "@tools/solid-testing";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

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
import { CHECK_FAILED, WAIT, alertsText, apiError, ceremonyError } from "./helpers/errors";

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
  expiresAt: epochMilliseconds() + 60_000,
  scopes: [],
};

const sampleUser = {
  id: "usr_1",
  handle: "alice",
  email: "alice@example.com",
  displayName: "Alice",
  avatarUrl: null,
};

function describes(field: HTMLElement, line: HTMLElement): boolean {
  const ids = field.getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids.some((id) => document.getElementById(id)?.contains(line) ?? false);
}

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
        JSON.stringify({
          profileId: "usr_ada",
          handle: "ada",
          expiresAt: epochMilliseconds() + 600_000,
        }),
      );
      sessionStorage.setItem(
        "osn.step_up.pending",
        JSON.stringify({
          purpose: "passkey_register",
          requestId: "stepup_0123456789ab",
          claimSecret: "a".repeat(64),
          expiresAt: Math.floor(epochMilliseconds() / 1000) + 300,
        }),
      );
      sessionStorage.setItem(
        "osn.email_change.pending",
        JSON.stringify({
          email: "next@example.com",
          requestId: "email_0123456789ab",
          claimSecret: "b".repeat(64),
          expiresAt: Math.floor(epochMilliseconds() / 1000) + 300,
          phase: "check_email",
        }),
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
      expect(sessionStorage.getItem("osn.step_up.pending")).toBeNull();
      expect(sessionStorage.getItem("osn.email_change.pending")).toBeNull();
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
      expect(describes(field, alert)).toBe(true);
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
        expect(describes(field, alert)).toBe(true);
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
      expect(alert.textContent).toContain(
        "That passkey didn't work, or the prompt was cancelled. Check your email or handle and try again.",
      );
      expect(alert.textContent).not.toContain("PLANTED");
      const way = within(alert.parentElement!).getByRole("button", { name: "Lost your passkey?" });
      expect(alert.contains(way)).toBe(false);
      expect(way.getAttribute("type")).toBe("button");
      fireEvent.click(way);
      await waitFor(() => screen.getByRole("button", { name: /Use a recovery code/i }));
    });

    it("distinguishes an intentional AbortError cancel from a failed passkey and hints to check the identifier", async () => {
      login.passkeyBegin.mockResolvedValue({ options: {} });
      hoisted.startAuthentication.mockRejectedValue(
        ceremonyError("AbortError", "PLANTED user aborted"),
      );
      mount();
      fillIdentifier("alice");
      fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(
        "Sign-in was cancelled. Check your email or handle and try again.",
      );
      expect(alert.textContent).not.toContain("PLANTED");
      expect(
        within(alert.parentElement!).queryByRole("button", { name: "Lost your passkey?" }),
      ).toBeNull();
      expect(screen.getByLabelText(/Email or @handle/).getAttribute("aria-invalid")).toBeNull();
    });

    it("tells pending-deletion accounts to sign in with their email address", () => {
      mount();
      expect(
        screen.getByText("Account scheduled for deletion? Sign in with its email address."),
      ).toBeTruthy();
    });

    it("drops the sign-in error on the way to recovery, so it is gone on the way back", async () => {
      await submitAndFail(apiError("PLANTED-signin-switch"));
      const links = screen.getAllByRole("button", { name: /Lost your passkey/i });
      fireEvent.click(links[links.length - 1]!);
      await waitFor(() => screen.getByRole("button", { name: /Use a recovery code/i }));
      expect(screen.queryByRole("alert")).toBeNull();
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

    function autofillReady() {
      (window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential = {
        isConditionalMediationAvailable: async () => true,
      };
      login.passkeyBegin.mockResolvedValue({
        options: { challenge: "ch-disc" },
        challengeId: "cid-1",
      });
      hoisted.startAuthentication.mockResolvedValue({ id: "cred-disc", rawId: "raw-disc" });
      hoisted.adoptSession.mockResolvedValue(undefined);
    }

    function mountPage(onSuccess?: () => void) {
      return render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
          onSuccess={onSuccess}
        />
      ));
    }

    it("publishes the session osn-api made when the view closes before its answer", async () => {
      autofillReady();
      let answer!: (value: unknown) => void;
      login.passkeyComplete.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const onSuccess = vi.fn();
      sessionStorage.setItem("osn.signup.draft", JSON.stringify({ email: "ada@example.com" }));
      const { unmount } = mountPage(onSuccess);
      await waitFor(() => expect(login.passkeyComplete).toHaveBeenCalledTimes(1));

      unmount();
      answer({ session: sampleSession, user: sampleUser });

      await waitFor(() => expect(hoisted.adoptSession).toHaveBeenCalledWith(sampleSession));
      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
      expect(sessionStorage.getItem("osn.signup.draft")).toBeNull();
    });

    it("starts no autofill prompt over a sign-in the person has already pressed", async () => {
      autofillReady();
      let autofillBegun!: (value: unknown) => void;
      login.passkeyBegin.mockImplementation((identifier?: string) =>
        identifier === undefined
          ? new Promise((resolve) => (autofillBegun = resolve))
          : Promise.resolve({ options: { challenge: "ch-typed" } }),
      );
      hoisted.startAuthentication.mockReturnValue(new Promise(() => {}));
      mountPage();
      await waitFor(() => expect(login.passkeyBegin).toHaveBeenCalledTimes(1));

      fillIdentifier("alice");
      fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));
      await waitFor(() => expect(hoisted.startAuthentication).toHaveBeenCalledTimes(1));
      autofillBegun({ options: { challenge: "ch-disc" }, challengeId: "cid-1" });
      for (let i = 0; i < 20; i += 1) await Promise.resolve();

      expect(hoisted.startAuthentication).toHaveBeenCalledTimes(1);
      expect(hoisted.startAuthentication).toHaveBeenCalledWith({
        optionsJSON: { challenge: "ch-typed" },
      });
    });

    it("completes nothing for a passkey picked after the person went to recovery", async () => {
      autofillReady();
      let pick!: (value: unknown) => void;
      hoisted.startAuthentication.mockReturnValue(new Promise((resolve) => (pick = resolve)));
      mountPage();
      await waitFor(() => expect(hoisted.startAuthentication).toHaveBeenCalledTimes(1));

      fireEvent.click(screen.getByRole("button", { name: "Lost your passkey?" }));
      await screen.findByRole("button", { name: /Use a recovery code/i });
      pick({ id: "cred-disc", rawId: "raw-disc" });
      for (let i = 0; i < 20; i += 1) await Promise.resolve();

      expect(login.passkeyComplete).not.toHaveBeenCalled();
      expect(hoisted.adoptSession).not.toHaveBeenCalled();
    });

    it("holds the way to recovery while osn-api checks a picked passkey", async () => {
      autofillReady();
      login.passkeyComplete.mockReturnValue(new Promise(() => {}));
      mountPage();
      await waitFor(() => expect(login.passkeyComplete).toHaveBeenCalledTimes(1));

      const lost = screen.getByRole("button", { name: "Lost your passkey?" });
      await waitFor(() => expect((lost as HTMLButtonElement).disabled).toBe(true));
      fireEvent.click(lost);
      expect(screen.queryByRole("button", { name: /Use a recovery code/i })).toBeNull();
    });

    it("asks for no autofill challenge once the person has pressed Continue", async () => {
      autofillReady();
      let available!: (value: boolean) => void;
      (window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential = {
        isConditionalMediationAvailable: () => new Promise((resolve) => (available = resolve)),
      };
      hoisted.startAuthentication.mockReturnValue(new Promise(() => {}));
      mountPage();
      await waitFor(() => expect(available).toBeTypeOf("function"));
      fillIdentifier("alice");
      fireEvent.click(screen.getByRole("button", { name: /^Continue$/ }));
      available(true);
      await waitFor(() => expect(hoisted.startAuthentication).toHaveBeenCalledTimes(1));
      for (let i = 0; i < 20; i += 1) await Promise.resolve();

      expect(login.passkeyBegin.mock.calls).toEqual([["alice"]]);
    });

    it("surfaces errors when conditional-UI passkey completion fails instead of swallowing them", async () => {
      (window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential = {
        isConditionalMediationAvailable: async () => true,
      };
      login.passkeyBegin.mockResolvedValue({
        options: { challenge: "ch-disc" },
        challengeId: "cid-1",
      });
      hoisted.startAuthentication.mockResolvedValue({ id: "cred-disc", rawId: "raw-disc" });
      login.passkeyComplete.mockRejectedValue(apiError("PLANTED-autofill-complete"));

      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
        />
      ));

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("We couldn't verify that passkey. Try again.");
      expect(alert.textContent).not.toContain("PLANTED");
      expect(screen.getByLabelText(/Email or @handle/).getAttribute("aria-invalid")).toBeNull();
    });

    it("stays silent when background conditional mediation is aborted", async () => {
      (window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential = {
        isConditionalMediationAvailable: async () => true,
      };
      login.passkeyBegin.mockResolvedValue({
        options: { challenge: "ch-disc" },
        challengeId: "cid-1",
      });
      hoisted.startAuthentication.mockRejectedValue(
        Object.assign(new Error("aborted"), { code: "ERROR_CEREMONY_ABORTED" }),
      );

      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
        />
      ));

      await waitFor(() => expect(hoisted.startAuthentication).toHaveBeenCalledTimes(1));
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("stays silent on conditional-UI NotAllowedError, surfaces SecurityError, and ignores late errors after switching to recovery", async () => {
      (window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential = {
        isConditionalMediationAvailable: async () => true,
      };
      login.passkeyBegin.mockResolvedValue({
        options: { challenge: "ch-disc" },
        challengeId: "cid-1",
      });
      hoisted.startAuthentication.mockRejectedValueOnce(
        ceremonyError("NotAllowedError", "PLANTED passive dismiss"),
      );

      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
        />
      ));
      await waitFor(() => expect(hoisted.startAuthentication).toHaveBeenCalledTimes(1));
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
      expect(screen.queryByRole("alert")).toBeNull();

      cleanup();
      hoisted.startAuthentication.mockRejectedValueOnce(
        ceremonyError("SecurityError", "PLANTED origin mismatch"),
      );
      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
        />
      ));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Your browser didn't allow a passkey here.");
      expect(alert.textContent).not.toContain("PLANTED");

      cleanup();
      let rejectAuth!: (err: Error) => void;
      hoisted.startAuthentication.mockReturnValueOnce(
        new Promise((_, reject) => {
          rejectAuth = reject;
        }),
      );
      render(() => (
        <SignIn
          host="page"
          client={asLogin(login)}
          recoveryClient={asRecovery(recovery)}
          productName="Musubi"
        />
      ));
      await waitFor(() => expect(hoisted.startAuthentication).toHaveBeenCalledTimes(3));
      fireEvent.click(screen.getByRole("button", { name: "Lost your passkey?" }));
      await screen.findByRole("button", { name: /Use a recovery code/i });
      rejectAuth(ceremonyError("SecurityError", "PLANTED-late-autofill"));
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  describe("Turnstile single-use token (login-loop regression)", () => {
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

    it("shows the load-failed alert without claiming recovery codes skip the challenge, and keeps Continue disabled", async () => {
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
      fillIdentifier("alice");
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Couldn't load the verification challenge.");
      expect(alert.textContent).not.toContain("doesn't need this challenge");
      expect(
        (screen.getByRole("button", { name: /^Continue$/ }) as HTMLButtonElement).disabled,
      ).toBe(true);
    });

    it("retries with a FRESH token after a failed ceremony — never replays the redeemed one", async () => {
      const { reset } = installTurnstileStub();

      login.passkeyBegin.mockResolvedValue({ options: { challenge: "ch" } });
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
      const button = () => screen.getByRole("button", { name: /^Continue$/ }) as HTMLButtonElement;
      await waitFor(() => expect(button().disabled).toBe(false));

      fireEvent.click(button());
      await waitFor(() => expect(login.passkeyBegin).toHaveBeenCalledTimes(1));
      expect(login.passkeyBegin).toHaveBeenLastCalledWith("alice", "tok-1");
      await waitFor(() => expect(reset).toHaveBeenCalled());

      await waitFor(() => expect(button().disabled).toBe(false));
      fireEvent.click(button());
      await waitFor(() => expect(login.passkeyBegin).toHaveBeenCalledTimes(2));
      const secondToken = login.passkeyBegin.mock.calls[1]![1] as string;
      expect(secondToken).not.toBe("tok-1");
      await waitFor(() => expect(hoisted.adoptSession).toHaveBeenCalledWith(sampleSession));
    });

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
      expect(
        screen.getByText(/You sign in to Musubi with a passkey, and this browser can't use one/i),
      ).toBeTruthy();
      expect(screen.getByText(/open it in your browser instead/i)).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/WebAuthn|FIDO2|QR|ceremony|cross-device/i);
      fireEvent.click(screen.getByRole("button", { name: /Use a recovery code/i }));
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
            expiresAt: Math.floor(epochMilliseconds() / 1000) + 600,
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

    it("hides a page's Cancel while a recovery session is held", async () => {
      const withTotp = {
        ...recovery,
        totpRecoveryComplete: vi.fn().mockResolvedValue({
          session: { ...sampleSession, expiresAt: epochMilliseconds() + 300_000 },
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

    function footer(): string[] {
      const cancel = screen.getByRole("button", { name: "Cancel" });
      return [...cancel.parentElement!.querySelectorAll("button")].map((b) => b.textContent ?? "");
    }

    it("puts Cancel first in the footer, beside Continue, with no button in the header", () => {
      const { onCancel, onOpenChange } = renderInDialog();
      const title = screen.getByRole("heading", { name: "Sign in to Musubi" });
      expect(title.parentElement!.querySelectorAll("button")).toHaveLength(0);
      expect(footer()).toEqual(["Cancel", "Continue"]);
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(onOpenChange).not.toHaveBeenCalled();
    });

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
      expect(screen.getByRole("heading", { name: "Recover your account" })).toBeTruthy();
    });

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

// @vitest-environment happy-dom
import { render, cleanup, screen, fireEvent, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { vi, describe, it, expect, beforeEach, afterEach, onTestFinished } from "vitest";

/**
 * Register.tsx is the consumer of the entire registration flow. It
 * orchestrates input sanitisation, debounced handle availability, the
 * details/verify/passkey/done step machine, the WebAuthn auto-skip branch,
 * and the adoptSession hand-off. None of those is covered anywhere else.
 *
 * Strategy: inject a stub RegistrationClient directly via the `client` prop,
 * mock `@osn/client/solid` (useAuth → adoptSession spy), and mock
 * `@simplewebauthn/browser` (toggleable support flag). The WebAuthn mock is
 * hoisted via vi.hoisted() so tests can flip `webauthnSupported` between
 * renders before the component imports it.
 */

const hoisted = vi.hoisted(() => {
  return {
    webauthnSupported: true,
    adoptSession: vi.fn(),
    refreshHeldSession: vi.fn(),
    startRegistration: vi.fn(),
  };
});

vi.mock("@osn/client/solid", () => ({
  useAuth: () => ({
    adoptSession: hoisted.adoptSession,
    refreshHeldSession: hoisted.refreshHeldSession,
  }),
}));

vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => hoisted.webauthnSupported,
  startRegistration: hoisted.startRegistration,
}));

vi.mock("@shared/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import type { RegistrationClient } from "@osn/client";
import { toast } from "@shared/toast";
// Import after mocks so the component picks them up.
import { Dialog, DialogContent } from "@shared/ui/ui/dialog";

import { hasPendingSignUp, keepEnrolling } from "../src/pending-sign-up";
import { Register } from "../src/Register";
import {
  CONNECTION,
  DETAILS,
  PASSKEY_GENERAL,
  PASSKEY_NOT_ADDED,
  WAIT,
  alertsText,
  apiError,
  ceremonyError,
} from "./helpers/errors";
import { withoutAnimations } from "./helpers/motion";

interface ClientStub {
  checkHandle: ReturnType<typeof vi.fn>;
  beginRegistration: ReturnType<typeof vi.fn>;
  registrationStatus: ReturnType<typeof vi.fn>;
  resendRegistrationLink: ReturnType<typeof vi.fn>;
  passkeyRegisterBegin: ReturnType<typeof vi.fn>;
  passkeyRegisterComplete: ReturnType<typeof vi.fn>;
}

function makeClientStub(): ClientStub {
  return {
    checkHandle: vi.fn(),
    beginRegistration: vi.fn(),
    registrationStatus: vi.fn(),
    resendRegistrationLink: vi.fn(),
    passkeyRegisterBegin: vi.fn(),
    passkeyRegisterComplete: vi.fn(),
  };
}

/** A sign-up as `beginRegistration` answers it; `n` tells two apart. */
function begun(n = 1) {
  return {
    requestId: `signup_00000000000${n}`,
    claimSecret: String(n).repeat(64),
    retireSecret: `${"f".repeat(63)}${n}`,
    pairingCode: `4${n}`,
    expiresAt: Math.floor(Date.now() / 1000) + 600,
  };
}

/** What the completing status poll answers. */
function completed() {
  return {
    status: "complete" as const,
    profileId: "usr_abc",
    handle: "alice",
    email: "alice@example.com",
    session: sampleSession,
  };
}

/** A promise and the functions that settle it. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Cast site: the stub shape intentionally loosens RegistrationClient's
// precise function signatures (each method is a plain vi.fn) so tests can
// mock return values without dealing with mock-type gymnastics. The
// component only ever reads from `props.client`, so the runtime shape is
// all that matters.
const asClient = (s: ClientStub): RegistrationClient => s as unknown as RegistrationClient;

/**
 * Where the host keeps its terms and privacy notice. Neither is a path any
 * host uses, so a link the view wrote for itself fails the agreement test.
 */
const LEGAL = { termsHref: "/fixture/terms", privacyHref: "/fixture/privacy" };

let stub: ClientStub;

const sampleSession = {
  accessToken: "acc_x",
  idToken: null,
  expiresAt: Date.now() + 60_000,
  scopes: [],
};

/** A JWT for `sub` on `aud`, as osn-api writes one; the signature is never read here. */
function jwtFor(sub: string, aud: string): string {
  const part = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, "");
  return `${part({ alg: "ES256" })}.${part({ sub, aud })}.sig`;
}

/** The ordinary session the cookie renews into once the passkey is in. */
const renewedSession = {
  accessToken: jwtFor("usr_abc", "osn-access"),
  idToken: null,
  expiresAt: Date.now() + 300_000,
  scopes: [],
};

/** The number the waiting view shows, or null: the digits after its hidden "Your number:". */
function shownNumber(): string | null {
  const label = screen.queryByText("Your number:");
  return label?.parentElement?.querySelector('[translate="no"]')?.textContent ?? null;
}

function fillEmail(value: string) {
  const input = screen.getByLabelText(/Email/) as HTMLInputElement;
  fireEvent.input(input, { target: { value } });
}

function fillHandle(value: string) {
  const input = screen.getByLabelText(/Handle/) as HTMLInputElement;
  fireEvent.input(input, { target: { value } });
  return input;
}

function fillBirthdate(value: string) {
  const input = screen.getByLabelText(/Date of birth/) as HTMLInputElement;
  fireEvent.input(input, { target: { value } });
  return input;
}

describe("Register component", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    hoisted.webauthnSupported = true;
    stub = makeClientStub();
    hoisted.adoptSession.mockReset();
    hoisted.refreshHeldSession.mockReset();
    // Once the passkey is in, the cookie renews into the account's ordinary
    // session, which is what the view publishes.
    hoisted.refreshHeldSession.mockResolvedValue({ held: true, session: renewedSession });
    hoisted.startRegistration.mockReset();
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  describe("details step", () => {
    it("sanitises handle input: lowercases and strips invalid chars", () => {
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      const input = fillHandle("Alice WONDERLAND!");
      expect(input.value).toBe("alicewonderland");
    });

    it("flags handle as invalid format synchronously, no fetch", () => {
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      // Empty after sanitisation? No — we want a string that survives
      // sanitisation but fails HANDLE_RE. The sanitiser strips everything
      // except [a-z0-9_], so any input that survives is by construction valid.
      // Instead, drive the "invalid" branch via length: > 30 chars.
      fillHandle("a".repeat(31));
      expect(screen.getByText("Use 30 characters or fewer.")).toBeTruthy();
      expect(stub.checkHandle).not.toHaveBeenCalled();
    });

    it("debounces availability check and shows 'available'", async () => {
      stub.checkHandle.mockResolvedValue({ available: true });
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      fillHandle("alice");
      // Synchronously transitions to "checking".
      expect(screen.getByText(/Checking/)).toBeTruthy();
      expect(stub.checkHandle).not.toHaveBeenCalled();

      // Advance past the 300ms debounce.
      await vi.advanceTimersByTimeAsync(350);
      await waitFor(() => {
        expect(screen.getByText(/@alice is available/)).toBeTruthy();
      });
      expect(stub.checkHandle).toHaveBeenCalledWith("alice", expect.any(AbortSignal));
    });

    it("aborts the previous in-flight check before issuing a new one", async () => {
      stub.checkHandle.mockImplementation(() => new Promise(() => {}));
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      fillHandle("ali");
      await vi.advanceTimersByTimeAsync(350);
      expect(stub.checkHandle).toHaveBeenCalledTimes(1);
      const firstSignal = stub.checkHandle.mock.calls[0][1] as AbortSignal;
      expect(firstSignal.aborted).toBe(false);

      fillHandle("alice");
      await vi.advanceTimersByTimeAsync(350);
      expect(stub.checkHandle).toHaveBeenCalledTimes(2);
      expect(firstSignal.aborted).toBe(true);
      expect((stub.checkHandle.mock.calls[1][1] as AbortSignal).aborted).toBe(false);
    });

    it("shows 'taken' when the server reports unavailable", async () => {
      stub.checkHandle.mockResolvedValue({ available: false });
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      fillHandle("taken");
      await vi.advanceTimersByTimeAsync(350);
      await waitFor(() => {
        expect(screen.getByText(/@taken is taken/)).toBeTruthy();
      });
    });

    it("shows a network error (not a format error) when checkHandle throws", async () => {
      // Regression: a thrown checkHandle used to flip the status to "invalid",
      // which rendered the "1–30 chars…" format error even though the user's
      // input was perfectly valid. Network/server failures must surface
      // separately so the user isn't told their handle is the wrong shape.
      stub.checkHandle.mockRejectedValue(new Error("network down"));
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      fillHandle("alice");
      await vi.advanceTimersByTimeAsync(350);
      await waitFor(() => {
        expect(screen.getByText(/Couldn.t check availability/)).toBeTruthy();
      });
      expect(screen.queryByText(/1.30 chars/)).toBeNull();
    });

    it("submit is disabled while handle status is 'checking'", () => {
      stub.checkHandle.mockImplementation(
        () => new Promise(() => {}), // never resolves
      );
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      fillEmail("alice@example.com");
      fillHandle("alice");
      // Still "checking" — debounce hasn't fired but the synchronous status
      // change to "checking" is enough to keep detailsValid() false.
      const submit = screen.getByRole("button", {
        name: /Send verification link/i,
      }) as HTMLButtonElement;
      expect(submit.disabled).toBe(true);
    });

    // The client mirrors the server's under-13 gate for immediate
    // feedback — the submit button stays disabled and the copy explains why.
    it("keeps submit disabled and warns for an under-13 birthdate", async () => {
      stub.checkHandle.mockResolvedValue({ available: true });
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      fillEmail("alice@example.com");
      fillHandle("alice");
      const tenYearsAgo = new Date();
      tenYearsAgo.setUTCFullYear(tenYearsAgo.getUTCFullYear() - 10);
      fillBirthdate(tenYearsAgo.toISOString().slice(0, 10));
      await vi.advanceTimersByTimeAsync(350);
      await waitFor(() => {
        expect(screen.getByText(/13 and older/)).toBeTruthy();
      });
      const submit = screen.getByRole("button", {
        name: /Send verification link/i,
      }) as HTMLButtonElement;
      expect(submit.disabled).toBe(true);
      expect(stub.beginRegistration).not.toHaveBeenCalled();
    });
  });

  // Creating an account agrees to the host's terms, so the details step says
  // so beside the send, links the host's own pages, and opens each in its own
  // tab, so reading one keeps what was typed here.
  describe("the agreement line", () => {
    const SENTENCE =
      "By creating an account you agree to the Terms of Service and acknowledge the Privacy Notice.";

    it("links the host's terms and privacy notice, each in a tab of its own", () => {
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      const terms = screen.getByRole("link", { name: "Terms of Service" });
      const privacy = screen.getByRole("link", { name: "Privacy Notice" });
      expect(terms.parentElement?.textContent).toBe(SENTENCE);
      expect(privacy.parentElement).toBe(terms.parentElement);
      expect(terms.getAttribute("href")).toBe(LEGAL.termsHref);
      expect(privacy.getAttribute("href")).toBe(LEGAL.privacyHref);
      for (const link of [terms, privacy]) {
        expect(link.getAttribute("target")).toBe("_blank");
        expect(link.getAttribute("rel")?.split(" ")).toContain("noopener");
      }
    });

    it("describes the send by the sentence, so it is heard where the agreement is made", () => {
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      const send = screen.getByRole("button", { name: "Send verification link" });
      const ids = send.getAttribute("aria-describedby")?.split(" ") ?? [];
      expect(ids.map((id) => document.getElementById(id)?.textContent)).toEqual([SENTENCE]);
    });
  });

  // The address verifies the account, is the emailed way back into an
  // account whose passkeys are gone, and receives security notices. The form
  // said none of it, and the recovery job is the one that should steer which
  // address a person types in.
  describe("email explainer", () => {
    it("names the trigger, since a circled glyph announces nothing", () => {
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      const trigger = screen.getByLabelText("What this address is used for");
      expect(trigger.tagName).toBe("BUTTON");
      expect(trigger.textContent).toBe("i");
    });

    it("is a real button that cannot submit the form it sits in", () => {
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      const trigger = screen.getByLabelText("What this address is used for") as HTMLButtonElement;
      expect(trigger.getAttribute("type")).toBe("button");
      expect(trigger.disabled).toBe(false);
      expect(trigger.getAttribute("tabindex")).toBeNull();
    });

    it("gives all three uses of the address, naming the product it was given", async () => {
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Kumiho"
          legal={LEGAL}
        />
      ));
      fireEvent.click(screen.getByLabelText("What this address is used for"));

      const panel = await screen.findByRole("dialog");
      expect(panel.textContent).toMatch(/a link here to confirm the address/);
      expect(panel.textContent).toMatch(/Kumiho account is not created until you confirm it/);
      expect(panel.textContent).toMatch(/lose every device with a passkey/);
      expect(panel.textContent).toMatch(/Security notices/);
    });

    // The form is filled to valid first on purpose. `submitDetails` returns
    // early while the details are invalid, and happy-dom's `requestSubmit`
    // runs `checkValidity()` against three required inputs — so on an empty
    // form a trigger that DID submit would still reach nothing, and this
    // assertion would pass without proving anything.
    it("opening it does not submit the form or advance the step", async () => {
      stub.checkHandle.mockResolvedValue({ available: true });
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      fillEmail("alice@example.com");
      fillHandle("alice");
      fillBirthdate("1990-01-01");
      await vi.advanceTimersByTimeAsync(350);

      const submit = await waitFor(() => {
        const b = screen.getByRole("button", {
          name: /Send verification link/i,
        }) as HTMLButtonElement;
        expect(b.disabled).toBe(false);
        return b;
      });

      fireEvent.click(screen.getByLabelText("What this address is used for"));
      expect(await screen.findByRole("dialog")).toBeTruthy();

      expect(stub.beginRegistration).not.toHaveBeenCalled();
      // Still on the details step: its submit button is the one on screen.
      expect(submit.isConnected).toBe(true);
      expect(screen.queryByText(/Check your email/)).toBeNull();
    });
  });

  /** Fills the details and submits them; resolves once the waiting view shows. */
  async function submitDetailsAs(email = "alice@example.com", handle = "alice") {
    stub.checkHandle.mockResolvedValue({ available: true });
    fillEmail(email);
    fillHandle(handle);
    fillBirthdate("1990-01-01");
    await vi.advanceTimersByTimeAsync(350);
    await waitFor(() => {
      const submit = screen.getByRole("button", {
        name: /Send verification link/i,
      }) as HTMLButtonElement;
      expect(submit.disabled).toBe(false);
    });
    fireEvent.click(screen.getByRole("button", { name: /Send verification link/i }));
    await waitFor(() => expect(screen.getByText(/Check your email/)).toBeTruthy());
  }

  function renderRegister(extra?: { onSuccess?: () => void; onCancel?: () => void }) {
    return render(() => (
      <Register
        host="page"
        client={asClient(stub)}
        onCancel={extra?.onCancel ?? (() => {})}
        onSuccess={extra?.onSuccess}
        productName="Musubi"
        legal={LEGAL}
      />
    ));
  }

  describe("waiting for the link", () => {
    it("begins with the form values and waits on the link, polling with the request it got", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      renderRegister();
      await submitDetailsAs();
      expect(stub.beginRegistration).toHaveBeenCalledWith({
        email: "alice@example.com",
        handle: "alice",
        birthdate: "1990-01-01",
        displayName: undefined,
      });
      expect(stub.registrationStatus).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(stub.registrationStatus).toHaveBeenCalledWith({
        requestId: begun().requestId,
        claimSecret: begun().claimSecret,
      });
    });

    it("shows the number the begin gave on the waiting view, and never writes it to storage", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({
        status: "pending",
        pairingCode: begun().pairingCode,
      });
      renderRegister();
      await submitDetailsAs();
      expect(shownNumber()).toBe(begun().pairingCode);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(stub.registrationStatus).toHaveBeenCalledTimes(1);

      const stored = JSON.parse(sessionStorage.getItem("osn.signup.pending") ?? "null") as Record<
        string,
        unknown
      >;
      expect(new Set(Object.keys(stored))).toEqual(
        new Set(["claimSecret", "email", "expiresAt", "handle", "requestId", "retireSecret"]),
      );
      for (let i = 0; i < sessionStorage.length; i++) {
        const key = sessionStorage.key(i)!;
        expect(Object.values(JSON.parse(sessionStorage.getItem(key)!) as object)).not.toContain(
          begun().pairingCode,
        );
      }
    });

    it("stops polling, and leaves no timer or listener behind, once the view is gone", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      const view = renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(2_000);
      const calls = stub.registrationStatus.mock.calls.length;

      view.unmount();
      window.dispatchEvent(new Event("focus"));
      flush();
      document.dispatchEvent(new Event("visibilitychange"));
      flush();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(stub.registrationStatus.mock.calls.length).toBe(calls);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("shows the expired view and stops polling when the request is gone", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "expired" });
      renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(2_000);
      await waitFor(() => expect(screen.getByText(/Your link has expired/)).toBeTruthy());
      const calls = stub.registrationStatus.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(stub.registrationStatus.mock.calls.length).toBe(calls);
      expect(sessionStorage.getItem("osn.signup.pending")).toBeNull();
    });

    it("sends a new link after expiry from the details, so Turnstile can run again, retiring the old request", async () => {
      stub.beginRegistration.mockResolvedValueOnce(begun(1)).mockResolvedValueOnce(begun(2));
      stub.registrationStatus.mockResolvedValue({ status: "expired" });
      renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(2_000);
      await waitFor(() => screen.getByRole("button", { name: /Send a new link/i }));
      fireEvent.click(screen.getByRole("button", { name: /Send a new link/i }));

      await waitFor(() => screen.getByRole("button", { name: /Send verification link/i }));
      expect((screen.getByLabelText(/Email/) as HTMLInputElement).value).toBe("alice@example.com");
      await vi.advanceTimersByTimeAsync(350);
      await waitFor(() => {
        const submit = screen.getByRole("button", {
          name: /Send verification link/i,
        }) as HTMLButtonElement;
        expect(submit.disabled).toBe(false);
      });
      fireEvent.click(screen.getByRole("button", { name: /Send verification link/i }));
      await waitFor(() => expect(stub.beginRegistration).toHaveBeenCalledTimes(2));
      expect(stub.beginRegistration.mock.calls[1]![0].previous).toEqual({
        requestId: begun(1).requestId,
        retireSecret: begun(1).retireSecret,
      });
    });

    it("names the product where its wait says to look in the junk folder", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(screen.getByText(/^Can't find it\?/).textContent).toBe(
        "Can't find it? Look in your junk or spam folder for an email about Musubi.",
      );
    });

    it("keeps waiting through a poll that failed, and polls again", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus
        .mockRejectedValueOnce(new Error("Failed to fetch"))
        .mockResolvedValue({ status: "pending" });
      renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(stub.registrationStatus).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Check your email/)).toBeTruthy();
      expect(screen.queryByText(/Your link has expired/)).toBeNull();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(stub.registrationStatus).toHaveBeenCalledTimes(2);
    });

    it("resends a link for the same request, and says so only when one went", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      stub.resendRegistrationLink
        .mockResolvedValueOnce({ status: "sent" })
        .mockResolvedValueOnce({ status: "limit" });
      renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(30_000);
      fireEvent.click(await screen.findByRole("button", { name: /^Resend link$/ }));
      await waitFor(() => expect(screen.getByText(/We sent a new link/)).toBeTruthy());
      expect(stub.resendRegistrationLink).toHaveBeenCalledWith({
        requestId: begun().requestId,
        claimSecret: begun().claimSecret,
      });
      expect(stub.beginRegistration).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(30_000);
      fireEvent.click(await screen.findByRole("button", { name: /^Resend link$/ }));
      await waitFor(() => expect(screen.getByText(/all the links we can/i)).toBeTruthy());
      expect(screen.queryByText(/We sent a new link/)).toBeNull();
      const calls = stub.registrationStatus.mock.calls.length;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(stub.registrationStatus.mock.calls.length).toBeGreaterThan(calls);
    });

    it.each([
      ["no answer", apiError("PLANTED-resend-offline", 0, ""), CONNECTION],
      ["a 429", apiError("PLANTED-resend-429", 429, "rate_limited"), WAIT],
    ])(
      "says %s on a failed Resend as the map's sentence, and keeps polling",
      async (_, error, sentence) => {
        stub.beginRegistration.mockResolvedValue(begun());
        stub.registrationStatus.mockResolvedValue({ status: "pending" });
        stub.resendRegistrationLink.mockRejectedValueOnce(error);
        renderRegister();
        await submitDetailsAs();
        await vi.advanceTimersByTimeAsync(30_000);
        fireEvent.click(await screen.findByRole("button", { name: /^Resend link$/ }));
        await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(sentence));
        expect(alertsText()).not.toContain("PLANTED");
        expect(screen.queryByText(/We sent a new link/)).toBeNull();
        expect(screen.queryByText(/Your link has expired/)).toBeNull();
        const calls = stub.registrationStatus.mock.calls.length;
        await vi.advanceTimersByTimeAsync(10_000);
        expect(stub.registrationStatus.mock.calls.length).toBeGreaterThan(calls);
      },
    );

    it("holds Cancel while Resend sends", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      const held = deferred<{ status: "sent" }>();
      stub.resendRegistrationLink.mockReturnValueOnce(held.promise);
      renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(30_000);
      fireEvent.click(await screen.findByRole("button", { name: /^Resend link$/ }));
      await screen.findByRole("button", { name: /Sending…/ });
      const cancel = screen.getByRole("button", { name: /^Cancel$/ }) as HTMLButtonElement;
      expect(cancel.disabled).toBe(true);
      held.resolve({ status: "sent" });
      await waitFor(() => expect(cancel.disabled).toBe(false));
    });

    it("shows the expired view, stops polling and clears the stored wait when Resend answers expired", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      stub.resendRegistrationLink.mockResolvedValueOnce({ status: "expired" });
      renderRegister();
      await submitDetailsAs();
      expect(sessionStorage.getItem("osn.signup.pending")).not.toBeNull();
      await vi.advanceTimersByTimeAsync(30_000);
      fireEvent.click(await screen.findByRole("button", { name: /^Resend link$/ }));
      await waitFor(() => expect(screen.getByText(/Your link has expired/)).toBeTruthy());
      expect(sessionStorage.getItem("osn.signup.pending")).toBeNull();
      const calls = stub.registrationStatus.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(stub.registrationStatus.mock.calls.length).toBe(calls);
    });

    it("keeps the wait in memory when session storage refuses to write", async () => {
      const setItem = vi.spyOn(sessionStorage, "setItem").mockImplementation(() => {
        throw new DOMException("quota", "QuotaExceededError");
      });
      try {
        stub.beginRegistration.mockResolvedValue(begun());
        stub.registrationStatus.mockResolvedValue({ status: "pending" });
        renderRegister();
        await submitDetailsAs();
        expect(setItem).toHaveBeenCalled();
        expect(screen.getByText(/Check your email/)).toBeTruthy();
        expect(screen.queryByText(/could(n't| not)/i)).toBeNull();
        await vi.advanceTimersByTimeAsync(2_000);
        expect(stub.registrationStatus).toHaveBeenCalledWith({
          requestId: begun().requestId,
          claimSecret: begun().claimSecret,
        });
      } finally {
        setItem.mockRestore();
      }
    });

    it("stops waiting on 'Start again' and retires that request on the next begin", async () => {
      stub.beginRegistration.mockResolvedValueOnce(begun(1)).mockResolvedValueOnce(begun(2));
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      renderRegister();
      await submitDetailsAs();
      fireEvent.click(screen.getByRole("button", { name: /Start again/i }));
      await waitFor(() => screen.getByRole("button", { name: /Send verification link/i }));
      await vi.advanceTimersByTimeAsync(20_000);
      expect(stub.registrationStatus).not.toHaveBeenCalled();

      fillEmail("alice@example.org");
      await vi.advanceTimersByTimeAsync(350);
      fireEvent.click(screen.getByRole("button", { name: /Send verification link/i }));
      await waitFor(() => expect(stub.beginRegistration).toHaveBeenCalledTimes(2));
      expect(stub.beginRegistration.mock.calls[1]![0].previous).toEqual({
        requestId: begun(1).requestId,
        retireSecret: begun(1).retireSecret,
      });
    });

    it("retires the request a cancelled dialog left, when the next one begins", async () => {
      stub.beginRegistration.mockResolvedValueOnce(begun(1)).mockResolvedValueOnce(begun(2));
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      const first = renderRegister();
      await submitDetailsAs();
      fireEvent.click(screen.getByRole("button", { name: /Cancel/i }));
      first.unmount();

      renderRegister();
      expect(screen.getByRole("button", { name: /Send verification link/i })).toBeTruthy();
      await submitDetailsAs();
      expect(stub.beginRegistration.mock.calls[1]![0].previous).toEqual({
        requestId: begun(1).requestId,
        retireSecret: begun(1).retireSecret,
      });
    });

    it("polls at once when the person comes back to the tab", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(500);
      expect(stub.registrationStatus).not.toHaveBeenCalled();
      document.dispatchEvent(new Event("visibilitychange"));
      flush();
      await vi.advanceTimersByTimeAsync(0);
      expect(stub.registrationStatus).toHaveBeenCalledTimes(1);
    });

    it("sends one poll when focus and visibility change land together", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      const held = deferred<{ status: "pending" }>();
      stub.registrationStatus.mockReturnValue(held.promise);
      renderRegister();
      await submitDetailsAs();
      window.dispatchEvent(new Event("focus"));
      flush();
      document.dispatchEvent(new Event("visibilitychange"));
      flush();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(stub.registrationStatus).toHaveBeenCalledTimes(1);
      held.resolve({ status: "pending" });
    });

    it("adopts a completing answer that arrives after the person moved on, and drops a stale refusal", async () => {
      stub.beginRegistration.mockResolvedValueOnce(begun(1)).mockResolvedValueOnce(begun(2));
      const late = deferred<unknown>();
      stub.registrationStatus.mockReturnValueOnce(late.promise);
      renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(stub.registrationStatus).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole("button", { name: /Start again/i }));
      await waitFor(() => screen.getByRole("button", { name: /Send verification link/i }));
      // The handle is edited, but the account the server made is the first's.
      fillHandle("alice_two");
      late.resolve({ ...completed(), handle: "alice" });
      await waitFor(() => screen.getByRole("button", { name: /^Add a passkey$/ }));
      expect(hoisted.adoptSession).not.toHaveBeenCalled();
      // The step names the handle the server answered, not the one typed.
      expect(screen.getByText("@alice")).toBeTruthy();
      expect(screen.queryByText("@alice_two")).toBeNull();
    });

    it("keeps the account of a completing answer that lands after the dialog closed, publishes nothing, and clears the stored wait", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      const late = deferred<unknown>();
      stub.registrationStatus.mockReturnValueOnce(late.promise);
      hoisted.adoptSession.mockResolvedValue(undefined);
      const onCancel = vi.fn();
      const view = renderRegister({ onCancel });
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(stub.registrationStatus).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole("button", { name: /Cancel/i }));
      expect(onCancel).toHaveBeenCalledTimes(1);
      view.unmount();
      late.resolve(completed());
      await vi.advanceTimersByTimeAsync(0);

      // The session is the new account's restricted one, which reaches
      // nothing but enrolment: it is never published. The browser keeps the
      // account instead, so the next view opens on its passkey step.
      expect(hoisted.adoptSession).not.toHaveBeenCalled();
      expect(JSON.parse(localStorage.getItem("osn.signup.enrolling")!)).toMatchObject({
        profileId: "usr_abc",
        handle: "alice",
      });
      expect(sessionStorage.getItem("osn.signup.pending")).toBeNull();
      expect(sessionStorage.getItem("osn.signup.previous")).toBeNull();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(stub.registrationStatus).toHaveBeenCalledTimes(1);
      renderRegister();
      expect(screen.getByRole("button", { name: /^Add a passkey$/ })).toBeTruthy();
    });

    it("drops a stale expired answer for a request it no longer waits on", async () => {
      stub.beginRegistration.mockResolvedValueOnce(begun(1)).mockResolvedValueOnce(begun(2));
      const late = deferred<unknown>();
      stub.registrationStatus.mockReturnValueOnce(late.promise).mockResolvedValue({
        status: "pending",
      });
      renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(2_000);
      fireEvent.click(screen.getByRole("button", { name: /Start again/i }));
      await waitFor(() => screen.getByRole("button", { name: /Send verification link/i }));
      fillEmail("alice@example.org");
      await vi.advanceTimersByTimeAsync(350);
      fireEvent.click(screen.getByRole("button", { name: /Send verification link/i }));
      await waitFor(() => expect(screen.getByText(/Check your email/)).toBeTruthy());

      late.resolve({ status: "expired" });
      await vi.advanceTimersByTimeAsync(0);
      expect(screen.queryByText(/Your link has expired/)).toBeNull();
    });

    it("resumes the wait after a reload, polling at once for the number, and drops a stored wait that has expired", async () => {
      const { pairingCode, ...request } = begun();
      sessionStorage.setItem(
        "osn.signup.pending",
        JSON.stringify({ ...request, email: "alice@example.com", handle: "alice" }),
      );
      stub.registrationStatus.mockResolvedValue({ status: "pending", pairingCode });
      const resumed = renderRegister();
      expect(screen.getByText(/Check your email/)).toBeTruthy();
      expect(screen.getByText(/alice@example.com/)).toBeTruthy();
      await vi.advanceTimersByTimeAsync(0);
      expect(stub.registrationStatus).toHaveBeenCalledWith({
        requestId: begun().requestId,
        claimSecret: begun().claimSecret,
      });
      await waitFor(() => expect(shownNumber()).toBe(pairingCode));
      resumed.unmount();

      sessionStorage.setItem(
        "osn.signup.pending",
        JSON.stringify({
          ...begun(),
          expiresAt: Math.floor(Date.now() / 1000) - 1,
          email: "alice@example.com",
          handle: "alice",
        }),
      );
      renderRegister();
      expect(screen.getByRole("button", { name: /Send verification link/i })).toBeTruthy();
      expect(sessionStorage.getItem("osn.signup.pending")).toBeNull();
    });

    it("reads the reason out as an alert and puts focus on the handle field", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "conflict" });
      renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(2_000);
      await waitFor(() => screen.getByRole("button", { name: /Send verification link/i }));
      expect(screen.getByRole("alert").textContent).toMatch(/taken while you waited/i);
      expect(document.activeElement).toBe(screen.getByLabelText("Handle"));
    });

    it("ties the reason to the handle field, so it is read with the field that took focus", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "conflict" });
      renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(2_000);
      await waitFor(() => screen.getByRole("button", { name: /Send verification link/i }));
      const alert = screen.getByRole("alert");
      expect(alert.id).not.toBe("");
      // After the standing hint, which the field always names.
      const names = screen.getByLabelText("Handle").getAttribute("aria-describedby")!.split(" ");
      expect(names).toHaveLength(2);
      expect(document.getElementById(names[0]!)?.textContent).toMatch(/^Up to 30 lowercase/);
      expect(names[1]).toBe(alert.id);
    });

    it("drops the reason once the person changes the handle, and with it the field's description", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "conflict" });
      renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(2_000);
      await waitFor(() => screen.getByRole("button", { name: /Send verification link/i }));
      const field = fillHandle("alice_2");
      expect(screen.queryByText(/taken while you waited/i)).toBeNull();
      // Only the standing hint is left.
      const names = field.getAttribute("aria-describedby")!.split(" ");
      expect(names).toHaveLength(1);
      expect(document.getElementById(names[0]!)?.textContent).toMatch(/^Up to 30 lowercase/);
    });
  });

  describe("the entry other tabs of the browser read", () => {
    const LIVE = "osn.signup.live";

    /** The shared entry as stored, or null. */
    const live = () =>
      JSON.parse(localStorage.getItem(LIVE) ?? "null") as Record<string, unknown> | null;

    /** Every value `localStorage` holds. */
    function localValues(): string[] {
      const values: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        values.push(localStorage.getItem(localStorage.key(i)!) ?? "");
      }
      return values;
    }

    /** What a new tab of the same browser starts with: no session storage, the same local storage. */
    function newTab(view: { unmount: () => void }) {
      view.unmount();
      sessionStorage.clear();
      return renderRegister();
    }

    /** An entry another tab wrote for request `n`. */
    function seedLive(n: number, expiresAt = Math.floor(Date.now() / 1000) + 600) {
      localStorage.setItem(
        LIVE,
        JSON.stringify({
          requestId: begun(n).requestId,
          retireSecret: begun(n).retireSecret,
          expiresAt,
        }),
      );
    }

    it("holds only the request, its retire secret and its expiry, after a begin and after a Resend", async () => {
      const answer = begun();
      stub.beginRegistration.mockResolvedValue(answer);
      stub.registrationStatus.mockResolvedValue({
        status: "pending",
        pairingCode: answer.pairingCode,
      });
      stub.resendRegistrationLink.mockResolvedValue({ status: "sent" });
      renderRegister();
      await submitDetailsAs();

      const check = () => {
        const entry = live()!;
        expect(new Set(Object.keys(entry))).toEqual(
          new Set(["expiresAt", "requestId", "retireSecret"]),
        );
        expect(entry).toMatchObject({
          requestId: answer.requestId,
          retireSecret: answer.retireSecret,
          expiresAt: answer.expiresAt,
        });
        for (const value of localValues()) {
          expect(value).not.toContain(answer.claimSecret);
          expect(value).not.toContain("alice@example.com");
          expect(value).not.toContain(`"${answer.pairingCode}"`);
        }
      };
      check();

      localStorage.removeItem(LIVE);
      await vi.advanceTimersByTimeAsync(30_000);
      fireEvent.click(await screen.findByRole("button", { name: /^Resend link$/ }));
      await waitFor(() => expect(screen.getByText(/We sent a new link/)).toBeTruthy());
      check();
    });

    it("lets a new tab, or one opened after the waiting tab closed, retire the earlier request for the same address in any case", async () => {
      stub.beginRegistration.mockResolvedValueOnce(begun(1)).mockResolvedValueOnce(begun(2));
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      const first = renderRegister();
      await submitDetailsAs();
      expect(live()).not.toBeNull();

      newTab(first);
      await submitDetailsAs("Alice@Example.COM");
      expect(stub.beginRegistration.mock.calls[1]![0].previous).toEqual({
        requestId: begun(1).requestId,
        retireSecret: begun(1).retireSecret,
      });
      await waitFor(() => expect(live()?.requestId).toBe(begun(2).requestId));
    });

    it("removes an expired or malformed entry when the view opens, and never sends it", async () => {
      seedLive(1, Math.floor(Date.now() / 1000) - 1);
      const expired = renderRegister();
      expect(localStorage.getItem(LIVE)).toBeNull();
      expired.unmount();

      localStorage.setItem(LIVE, JSON.stringify({ requestId: begun(1).requestId }));
      renderRegister();
      expect(localStorage.getItem(LIVE)).toBeNull();

      stub.beginRegistration.mockResolvedValue(begun(2));
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      await submitDetailsAs();
      expect(stub.beginRegistration.mock.calls[0]![0].previous).toBeUndefined();
    });

    it("is removed once the account is made, and another request's entry is left alone", async () => {
      stub.beginRegistration.mockResolvedValue(begun(1));
      stub.registrationStatus.mockResolvedValue(completed());
      const view = renderRegister();
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(2_000);
      await waitFor(() => screen.getByRole("button", { name: /^Add a passkey$/ }));
      expect(localStorage.getItem(LIVE)).toBeNull();
      view.unmount();

      // A new sign-up from a fresh tab, with no account waiting for a passkey.
      sessionStorage.clear();
      localStorage.removeItem("osn.signup.enrolling");
      renderRegister();
      await submitDetailsAs();
      expect(live()?.requestId).toBe(begun(1).requestId);
      // Another tab began since, for its own request.
      seedLive(3);
      await vi.advanceTimersByTimeAsync(2_000);
      await waitFor(() => screen.getByRole("button", { name: /^Add a passkey$/ }));
      expect(live()?.requestId).toBe(begun(3).requestId);
    });

    it("is removed when the poll finds the request gone", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "expired" });
      renderRegister();
      await submitDetailsAs();
      expect(live()).not.toBeNull();
      await vi.advanceTimersByTimeAsync(2_000);
      await waitFor(() => expect(screen.getByText(/Your link has expired/)).toBeTruthy());
      expect(localStorage.getItem(LIVE)).toBeNull();
    });

    it("is removed when Resend finds the request gone", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      stub.resendRegistrationLink.mockResolvedValueOnce({ status: "expired" });
      renderRegister();
      await submitDetailsAs();
      expect(live()).not.toBeNull();
      await vi.advanceTimersByTimeAsync(30_000);
      fireEvent.click(await screen.findByRole("button", { name: /^Resend link$/ }));
      await waitFor(() => expect(screen.getByText(/Your link has expired/)).toBeTruthy());
      expect(localStorage.getItem(LIVE)).toBeNull();
    });

    it("is not written by a Resend over another request's entry", async () => {
      stub.beginRegistration.mockResolvedValue(begun(1));
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      stub.resendRegistrationLink.mockResolvedValue({ status: "sent" });
      renderRegister();
      await submitDetailsAs();
      expect(live()?.requestId).toBe(begun(1).requestId);
      // Another tab began since, for its own request.
      seedLive(3);
      await vi.advanceTimersByTimeAsync(30_000);
      fireEvent.click(await screen.findByRole("button", { name: /^Resend link$/ }));
      await waitFor(() => expect(screen.getByText(/We sent a new link/)).toBeTruthy());
      expect(live()?.requestId).toBe(begun(3).requestId);
    });

    it("leaves the sign-up working when local storage refuses every call", async () => {
      const refuse = () => {
        throw new DOMException("denied", "SecurityError");
      };
      const spies = [
        vi.spyOn(localStorage, "getItem").mockImplementation(refuse),
        vi.spyOn(localStorage, "setItem").mockImplementation(refuse),
        vi.spyOn(localStorage, "removeItem").mockImplementation(refuse),
      ];
      try {
        stub.beginRegistration.mockResolvedValue(begun());
        stub.registrationStatus.mockResolvedValue({ status: "pending" });
        renderRegister();
        await submitDetailsAs();
        expect(stub.beginRegistration.mock.calls[0]![0].previous).toBeUndefined();
        expect(screen.queryByText(/could(n't| not)/i)).toBeNull();
        await vi.advanceTimersByTimeAsync(2_000);
        expect(stub.registrationStatus).toHaveBeenCalledWith({
          requestId: begun().requestId,
          claimSecret: begun().claimSecret,
        });
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    });

    it("is kept on 'Start again', so another tab can still retire the request", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      renderRegister();
      await submitDetailsAs();
      expect(live()).not.toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /Start again/i }));
      await waitFor(() => screen.getByRole("button", { name: /Send verification link/i }));
      expect(live()?.requestId).toBe(begun().requestId);
    });

    it("drops a stored previous of another shape rather than send it", async () => {
      sessionStorage.setItem(
        "osn.signup.previous",
        JSON.stringify({ requestId: begun(1).requestId, claimSecret: begun(1).claimSecret }),
      );
      stub.beginRegistration.mockResolvedValue(begun(2));
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      renderRegister();
      await submitDetailsAs();
      expect(stub.beginRegistration.mock.calls[0]![0].previous).toBeUndefined();
      expect(sessionStorage.getItem("osn.signup.previous")).toBeNull();
    });

    it("is removed when its request expires while the view is open", async () => {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      renderRegister();
      await submitDetailsAs();
      expect(live()).not.toBeNull();
      await vi.advanceTimersByTimeAsync(590_000);
      expect(live()).not.toBeNull();
      await vi.advanceTimersByTimeAsync(15_000);
      expect(localStorage.getItem(LIVE)).toBeNull();
    });

    it("is removed by hasPendingSignUp once it has expired", () => {
      seedLive(1, Math.floor(Date.now() / 1000) - 1);
      expect(hasPendingSignUp()).toBe(false);
      expect(localStorage.getItem(LIVE)).toBeNull();
    });

    // `AuthDialogs` and `/authorize` read it to reopen `Register`, which then
    // opens on the passkey step of the account the browser kept.
    it("reports an account waiting for its first passkey, and drops one whose session has ended", () => {
      const ENROLLING = "osn.signup.enrolling";
      localStorage.setItem(
        ENROLLING,
        JSON.stringify({ profileId: "usr_abc", handle: "alice", expiresAt: Date.now() + 60_000 }),
      );
      expect(hasPendingSignUp()).toBe(true);

      localStorage.setItem(
        ENROLLING,
        JSON.stringify({ profileId: "usr_abc", handle: "alice", expiresAt: Date.now() - 1 }),
      );
      expect(hasPendingSignUp()).toBe(false);
      expect(localStorage.getItem(ENROLLING)).toBeNull();
    });

    it("leaves another tab's entry in place when a begin that carried it is refused, and does not send it again", async () => {
      seedLive(3);
      stub.beginRegistration
        .mockRejectedValueOnce(apiError("PLANTED-refused", 400, "invalid_request"))
        .mockResolvedValueOnce(begun(2));
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      stub.checkHandle.mockResolvedValue({ available: true });
      renderRegister();
      fillEmail("alice@example.com");
      fillHandle("alice");
      fillBirthdate("1990-01-01");
      await vi.advanceTimersByTimeAsync(350);
      fireEvent.click(screen.getByRole("button", { name: /Send verification link/i }));
      await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
      expect(stub.beginRegistration.mock.calls[0]![0].previous).toEqual({
        requestId: begun(3).requestId,
        retireSecret: begun(3).retireSecret,
      });
      expect(live()?.requestId).toBe(begun(3).requestId);

      fireEvent.click(screen.getByRole("button", { name: /Send verification link/i }));
      await waitFor(() => expect(stub.beginRegistration).toHaveBeenCalledTimes(2));
      expect(stub.beginRegistration.mock.calls[1]![0].previous).toBeUndefined();
    });

    it("sends the request this tab left when it was for the address typed, though another tab's entry is newer", async () => {
      stub.beginRegistration.mockResolvedValueOnce(begun(1)).mockResolvedValueOnce(begun(2));
      stub.registrationStatus.mockResolvedValue({ status: "pending" });
      renderRegister();
      await submitDetailsAs();
      fireEvent.click(screen.getByRole("button", { name: /Start again/i }));
      await waitFor(() => screen.getByRole("button", { name: /Send verification link/i }));
      // Another tab began since, for another address.
      seedLive(3);
      fillEmail("ALICE@example.com");
      await vi.advanceTimersByTimeAsync(350);
      fireEvent.click(screen.getByRole("button", { name: /Send verification link/i }));
      await waitFor(() => expect(stub.beginRegistration).toHaveBeenCalledTimes(2));
      expect(stub.beginRegistration.mock.calls[1]![0].previous).toEqual({
        requestId: begun(1).requestId,
        retireSecret: begun(1).retireSecret,
      });
    });

    it.each([
      ["a 400 drops it", apiError("PLANTED-refused", 400, "invalid_request"), true],
      ["a 429 keeps it", apiError("PLANTED-limited", 429, "rate_limited"), false],
    ])(
      "after a begin that carried previous is refused, %s for the next try",
      async (_, error, dropped) => {
        stub.beginRegistration
          .mockResolvedValueOnce(begun(1))
          .mockRejectedValueOnce(error)
          .mockResolvedValueOnce(begun(2));
        stub.registrationStatus.mockResolvedValue({ status: "pending" });
        renderRegister();
        await submitDetailsAs();
        fireEvent.click(screen.getByRole("button", { name: /Start again/i }));
        await waitFor(() => screen.getByRole("button", { name: /Send verification link/i }));
        await vi.advanceTimersByTimeAsync(350);
        fireEvent.click(screen.getByRole("button", { name: /Send verification link/i }));
        await waitFor(() => expect(stub.beginRegistration).toHaveBeenCalledTimes(2));
        expect(stub.beginRegistration.mock.calls[1]![0].previous).toEqual({
          requestId: begun(1).requestId,
          retireSecret: begun(1).retireSecret,
        });
        await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
        // A rate limit holds Send for its minute.
        if (!dropped) await vi.advanceTimersByTimeAsync(60_000);

        fireEvent.click(screen.getByRole("button", { name: /Send verification link/i }));
        await waitFor(() => expect(stub.beginRegistration).toHaveBeenCalledTimes(3));
        expect(stub.beginRegistration.mock.calls[2]![0].previous).toEqual(
          dropped
            ? undefined
            : { requestId: begun(1).requestId, retireSecret: begun(1).retireSecret },
        );
      },
    );
  });

  describe("the ended steps on the /authorize page", () => {
    // The page host has no sign-in of its own to pass: its Cancel is "Sign in
    // instead", and the ended steps send the person there.
    it("a ran-out sign-up sends the person to the host's Cancel when no sign-in is given", async () => {
      localStorage.setItem(
        "osn.signup.enrolling",
        JSON.stringify({ profileId: "usr_abc", handle: "alice", expiresAt: Date.now() + 60_000 }),
      );
      hoisted.refreshHeldSession.mockRejectedValue(
        Object.assign(new Error("refused"), { refused: true }),
      );
      const onCancel = vi.fn();
      renderRegister({ onCancel });

      fireEvent.click(await screen.findByRole("button", { name: /^Add a passkey$/ }));
      const signIn = await screen.findByRole("button", { name: /^Sign in$/ });
      expect(onCancel).not.toHaveBeenCalled();
      fireEvent.click(signIn);

      expect(onCancel).toHaveBeenCalledTimes(1);
    });
  });

  describe("passkey step (mandatory)", () => {
    async function reachPasskey(extra?: { onSuccess?: () => void }) {
      stub.beginRegistration.mockResolvedValue(begun());
      stub.registrationStatus.mockResolvedValue(completed());
      hoisted.adoptSession.mockResolvedValue(undefined);
      renderRegister(extra);
      await submitDetailsAs();
      await vi.advanceTimersByTimeAsync(2_000);
      await waitFor(() => screen.getByRole("button", { name: /^Add a passkey$/ }));
    }

    // The passkey step is the whole reason this component holds `accessToken`
    // in a signal: enrollment is authenticated by that explicit bearer token,
    // not by an adopted session. Adopting early published a session to the
    // app while the account still had zero passkeys — and in `@musubi/social`
    // that unmounted the dialog mid-flow, skipping enrollment entirely.
    it("does not adopt the session when the account is made — enrollment carries its own token", async () => {
      await reachPasskey();
      expect(hoisted.adoptSession).not.toHaveBeenCalled();
      expect(stub.passkeyRegisterBegin).not.toHaveBeenCalled();
      expect(sessionStorage.getItem("osn.signup.pending")).toBeNull();
    });

    it("adopts the session only once the credential is enrolled", async () => {
      await reachPasskey();
      stub.passkeyRegisterBegin.mockResolvedValue({ challenge: "ch" });
      hoisted.startRegistration.mockResolvedValue({ id: "cred", rawId: "raw" });
      stub.passkeyRegisterComplete.mockResolvedValue({ passkeyId: "pk_1" });

      fireEvent.click(screen.getByRole("button", { name: /^Add a passkey$/ }));

      // What is published is the session the cookie renews into once the
      // passkey is in, never the restricted one the step held.
      await waitFor(() => {
        expect(hoisted.adoptSession).toHaveBeenCalledWith(renewedSession);
      });
      expect(hoisted.adoptSession).not.toHaveBeenCalledWith(sampleSession);
      expect(stub.passkeyRegisterComplete.mock.invocationCallOrder[0]).toBeLessThan(
        hoisted.refreshHeldSession.mock.invocationCallOrder[0],
      );
      expect(hoisted.refreshHeldSession.mock.invocationCallOrder[0]).toBeLessThan(
        hoisted.adoptSession.mock.invocationCallOrder[0],
      );
    });

    it("leaves the user signed out when enrollment fails", async () => {
      await reachPasskey();
      stub.passkeyRegisterBegin.mockResolvedValue({ challenge: "ch" });
      hoisted.startRegistration.mockRejectedValue(new Error("PLANTED ceremony cancelled"));

      fireEvent.click(screen.getByRole("button", { name: /^Add a passkey$/ }));

      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain(PASSKEY_GENERAL);
      });
      expect(alertsText()).not.toContain("PLANTED");
      // No session, so no half-made account signed in behind a dismissed
      // dialog — the user is still on the step that can finish the job.
      expect(hoisted.adoptSession).not.toHaveBeenCalled();
    });

    // `adoptSession` writes the session to `localStorage`, which throws when
    // storage is disabled or full — Safari private mode, quota exceeded. The
    // credential exists by then, so the account is fine; what must not happen
    // is the user being parked on the "done" step, which has no error slot and
    // no retry, while the app still considers them signed out.
    it("stays on the passkey step when adopting the session fails", async () => {
      await reachPasskey();
      stub.passkeyRegisterBegin.mockResolvedValue({ challenge: "ch" });
      hoisted.startRegistration.mockResolvedValue({ id: "cred", rawId: "raw" });
      stub.passkeyRegisterComplete.mockResolvedValue({ passkeyId: "pk_1" });
      hoisted.adoptSession.mockRejectedValue(new Error("PLANTED storage unavailable"));

      fireEvent.click(screen.getByRole("button", { name: /^Add a passkey$/ }));

      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain(
          "Your passkey is added, but we couldn't sign you in. Try again.",
        );
      });
      expect(alertsText()).not.toContain("PLANTED");
      // The passkey is in: a press only tries the sign-in again.
      hoisted.adoptSession.mockResolvedValue(undefined);
      fireEvent.click(screen.getByRole("button", { name: /^Try again$/ }));
      await waitFor(() => expect(hoisted.adoptSession).toHaveBeenCalledTimes(2));
      expect(stub.passkeyRegisterBegin).toHaveBeenCalledTimes(1);
      expect(stub.passkeyRegisterComplete).toHaveBeenCalledTimes(1);
    });

    it("happy path: enrolls a WebAuthn credential using the freshly-issued access token", async () => {
      await reachPasskey();
      stub.passkeyRegisterBegin.mockResolvedValue({ challenge: "ch" });
      hoisted.startRegistration.mockResolvedValue({ id: "cred", rawId: "raw" });
      stub.passkeyRegisterComplete.mockResolvedValue({ passkeyId: "pk_1" });

      fireEvent.click(screen.getByRole("button", { name: /^Add a passkey$/ }));

      await waitFor(() => {
        expect(stub.passkeyRegisterComplete).toHaveBeenCalled();
      });
      expect(stub.passkeyRegisterBegin).toHaveBeenCalledWith({
        profileId: "usr_abc",
        accessToken: sampleSession.accessToken,
      });
      expect(hoisted.startRegistration).toHaveBeenCalledWith({ optionsJSON: { challenge: "ch" } });
      expect(stub.passkeyRegisterComplete).toHaveBeenCalledWith({
        profileId: "usr_abc",
        accessToken: sampleSession.accessToken,
        attestation: { id: "cred", rawId: "raw" },
      });
    });

    it("there is no 'Skip' button — enrollment is required to finish the flow", async () => {
      await reachPasskey();
      expect(screen.queryByRole("button", { name: /Skip/i })).toBeNull();
    });

    // onSuccess is the contract this prop exists for — consumers that
    // own navigation (cire's standalone login page) redirect from it. Pin
    // that it fires exactly once on the enrollment success path.
    it("fires onSuccess after a successful enrollment", async () => {
      const onSuccess = vi.fn();
      await reachPasskey({ onSuccess });
      stub.passkeyRegisterBegin.mockResolvedValue({ challenge: "ch" });
      hoisted.startRegistration.mockResolvedValue({ id: "cred", rawId: "raw" });
      stub.passkeyRegisterComplete.mockResolvedValue({ passkeyId: "pk_1" });

      fireEvent.click(screen.getByRole("button", { name: /^Add a passkey$/ }));

      // onSuccess now sits behind the adoptSession await, one microtask hop
      // further out than `waitFor`'s fake-timer loop drains on its own.
      await vi.advanceTimersByTimeAsync(0);
      await waitFor(() => {
        expect(onSuccess).toHaveBeenCalledTimes(1);
      });
      // It must follow a real enrollment, never precede it.
      expect(stub.passkeyRegisterComplete).toHaveBeenCalled();
    });

    // The "every account has ≥1 passkey" invariant rests on onSuccess
    // (and the redirect it drives) NOT firing until enrollment truly
    // succeeds. A failed ceremony must keep the user on the passkey step.
    it("does not fire onSuccess and surfaces an error when enrollment fails", async () => {
      const onSuccess = vi.fn();
      await reachPasskey({ onSuccess });
      stub.passkeyRegisterBegin.mockResolvedValue({ challenge: "ch" });
      hoisted.startRegistration.mockRejectedValue(
        ceremonyError("NotAllowedError", "PLANTED ceremony cancelled"),
      );

      fireEvent.click(screen.getByRole("button", { name: /^Add a passkey$/ }));

      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain(PASSKEY_NOT_ADDED);
      });
      expect(alertsText()).not.toContain("PLANTED");
      expect(onSuccess).not.toHaveBeenCalled();
      // Still on the passkey step — enrollment remains required.
      expect(screen.getByRole("button", { name: /^Add a passkey$/ })).toBeTruthy();
    });

    // onSuccess is optional — consumers that react to session()
    // directly (musubi/social) omit it. Omission must not break completion.
    it("completes to the done step when onSuccess is omitted", async () => {
      await reachPasskey();
      stub.passkeyRegisterBegin.mockResolvedValue({ challenge: "ch" });
      hoisted.startRegistration.mockResolvedValue({ id: "cred", rawId: "raw" });
      stub.passkeyRegisterComplete.mockResolvedValue({ passkeyId: "pk_1" });

      fireEvent.click(screen.getByRole("button", { name: /^Add a passkey$/ }));

      await waitFor(() => {
        expect(screen.getByText(/You.re all set/)).toBeTruthy();
      });
      // The done step names the product it is loading. It named a different
      // one for as long as this component was written for a single consumer,
      // so the assertion is on the name and not just on the sentence.
      expect(screen.getByText(/You.re all set\. Loading Musubi/)).toBeTruthy();
    });

    // The passkey-step marker is one slot for the whole browser. Another tab's
    // sign-up may have written its own account over this tab's since, and this
    // tab must not remove it: that tab would reopen at the details for an
    // address that already has an account.
    describe("another account's marker", () => {
      const other = { profileId: "usr_other", handle: "bob", expiresAt: Date.now() + 600_000 };
      const markerOwner = () =>
        (
          JSON.parse(localStorage.getItem("osn.signup.enrolling") ?? "null") as {
            profileId?: string;
          } | null
        )?.profileId;

      it("survives this tab's enrolment", async () => {
        await reachPasskey();
        expect(markerOwner()).toBe("usr_abc");
        keepEnrolling(other);
        stub.passkeyRegisterBegin.mockResolvedValue({ challenge: "ch" });
        hoisted.startRegistration.mockResolvedValue({ id: "cred", rawId: "raw" });
        stub.passkeyRegisterComplete.mockResolvedValue({ passkeyId: "pk_1" });

        fireEvent.click(screen.getByRole("button", { name: /^Add a passkey$/ }));

        await waitFor(() => expect(hoisted.adoptSession).toHaveBeenCalledWith(renewedSession));
        expect(markerOwner()).toBe("usr_other");
      });

      it("survives this tab's sign-up ending on a renewal for that account", async () => {
        await reachPasskey();
        keepEnrolling(other);
        // The cookie is the other sign-up's now, so the held token's renewal
        // answers for that account.
        stub.passkeyRegisterBegin.mockRejectedValue(apiError("unauthorized", 401));
        hoisted.refreshHeldSession.mockResolvedValue({
          held: true,
          session: { ...renewedSession, accessToken: jwtFor("usr_other", "osn-recovery") },
        });

        fireEvent.click(screen.getByRole("button", { name: /^Add a passkey$/ }));

        await screen.findByRole("heading", { name: "This sign-up ran out of time" });
        expect(hoisted.adoptSession).not.toHaveBeenCalled();
        expect(markerOwner()).toBe("usr_other");
      });

      it("is removed when it names this tab's account", async () => {
        await reachPasskey();
        stub.passkeyRegisterBegin.mockResolvedValue({ challenge: "ch" });
        hoisted.startRegistration.mockResolvedValue({ id: "cred", rawId: "raw" });
        stub.passkeyRegisterComplete.mockResolvedValue({ passkeyId: "pk_1" });

        fireEvent.click(screen.getByRole("button", { name: /^Add a passkey$/ }));

        await waitFor(() => expect(hoisted.adoptSession).toHaveBeenCalledWith(renewedSession));
        expect(localStorage.getItem("osn.signup.enrolling")).toBeNull();
      });
    });
  });

  describe("error lines and waits", () => {
    async function fillValidDetails(siteKey?: string) {
      stub.checkHandle.mockResolvedValue({ available: true });
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          turnstileSiteKey={siteKey}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      fillEmail("alice@example.com");
      fillHandle("alice");
      fillBirthdate("1990-01-01");
      await vi.advanceTimersByTimeAsync(350);
    }

    const send = () =>
      screen.getByRole("button", {
        name: /Send verification link|Sending…|Try again in/,
      }) as HTMLButtonElement;

    it.each([
      ["a 400", apiError("PLANTED-register-400"), DETAILS],
      [
        "a 422",
        apiError("PLANTED-register-422", 422, "age_restricted"),
        "You must be 13 or older to create an account.",
      ],
      ["a 429", apiError("PLANTED-register-429", 429, "rate_limited"), WAIT],
    ])(
      "a refused send reads %s as the map's sentence, above the button, with no toast",
      async (_, error, sentence) => {
        vi.mocked(toast.error).mockClear();
        stub.beginRegistration.mockRejectedValue(error);
        await fillValidDetails();
        fireEvent.click(send());
        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toContain(sentence);
        expect(alertsText()).not.toContain("PLANTED");
        expect(toast.error).not.toHaveBeenCalled();
        // The line comes before the button it is about.
        expect(
          alert.compareDocumentPosition(send()) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      },
    );

    it("ties a malformed email to its field once the field is left", async () => {
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      const field = screen.getByLabelText(/Email/) as HTMLInputElement;
      fireEvent.input(field, { target: { value: "alice@" } });
      // Not announced on every keystroke.
      expect(screen.queryByRole("alert")).toBeNull();
      fireEvent.blur(field);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Please enter a valid email address");
      expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(alert.id);
      expect(field.getAttribute("aria-invalid")).toBe("true");
    });

    it("describes the date of birth by its hint, then by the under-13 line", async () => {
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      const field = screen.getByLabelText(/Date of birth/) as HTMLInputElement;
      const hint = screen.getByText("You must be 13 or older to create an account.");
      expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(hint.id);
      expect(field.getAttribute("aria-invalid")).toBeNull();

      const tenYearsAgo = new Date();
      tenYearsAgo.setUTCFullYear(tenYearsAgo.getUTCFullYear() - 10);
      fillBirthdate(tenYearsAgo.toISOString().slice(0, 10));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Musubi is for users 13 and older");
      expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(alert.id);
      expect(field.getAttribute("aria-invalid")).toBe("true");
    });

    // Only the button that started the wait shows it, and nothing leaves the
    // dialog while it runs.
    it("keeps the send busy, not disabled, and holds Cancel while it sends", async () => {
      await fillValidDetails();
      stub.beginRegistration.mockReturnValueOnce(new Promise(() => {}));
      await waitFor(() => expect(send().disabled).toBe(false));
      fireEvent.click(send());
      const sending = await screen.findByRole("button", { name: /Sending…/ });
      expect(sending.getAttribute("aria-busy")).toBe("true");
      expect((sending as HTMLButtonElement).disabled).toBe(false);
      const cancel = screen.getByRole("button", { name: /^Cancel$/ }) as HTMLButtonElement;
      expect(cancel.disabled).toBe(true);
      fireEvent.submit(sending.closest("form")!);
      await vi.advanceTimersByTimeAsync(0);
      expect(stub.beginRegistration).toHaveBeenCalledTimes(1);
    });

    describe("with the verification check on", () => {
      let deliver: ((token: string) => void) | undefined;
      let reset: ReturnType<typeof vi.fn>;

      beforeEach(() => {
        reset = vi.fn();
        // Like Cloudflare's: a token on render, and another only once the
        // challenge runs again after `reset`.
        (globalThis as unknown as { turnstile?: unknown }).turnstile = {
          render: vi.fn((_el: HTMLElement, opts: { callback?: (t: string) => void }) => {
            deliver = opts.callback;
            deliver?.("tok-render");
            return "widget-1";
          }),
          reset,
          remove: vi.fn(),
        };
      });

      afterEach(() => {
        delete (globalThis as unknown as { turnstile?: unknown }).turnstile;
        document.getElementById("cf-turnstile-script")?.remove();
      });

      it("asks for a fresh token when the send is refused, and waits for it", async () => {
        stub.beginRegistration.mockRejectedValueOnce(apiError("PLANTED-begin"));
        await fillValidDetails("0x4AAAAAADnA2piUnbgG_kVw");
        await waitFor(() => expect(send().disabled).toBe(false));
        fireEvent.click(send());
        await screen.findByRole("alert");
        expect(reset).toHaveBeenCalled();
        expect(send().disabled).toBe(true);
        deliver?.("tok-2");
        await waitFor(() => expect(send().disabled).toBe(false));
      });

      // A sign-up that sends runs one challenge: the spent token goes with the
      // details step's widget, and the waiting view runs none of its own.
      it("runs no second challenge once the link is sent", async () => {
        const challenges = (
          globalThis as unknown as { turnstile: { render: ReturnType<typeof vi.fn> } }
        ).turnstile.render;
        stub.beginRegistration.mockResolvedValueOnce(begun());
        stub.registrationStatus.mockResolvedValue({ status: "pending" });
        await fillValidDetails("0x4AAAAAADnA2piUnbgG_kVw");
        await waitFor(() => expect(send().disabled).toBe(false));
        fireEvent.click(send());
        await waitFor(() => expect(screen.getByText(/Check your email/)).toBeTruthy());
        await vi.advanceTimersByTimeAsync(31_000);
        expect(challenges).toHaveBeenCalledTimes(1);
        expect(reset).not.toHaveBeenCalled();
      });
    });
  });

  describe("WebAuthn-unsupported environment", () => {
    // Every case after this one needs the form.
    afterEach(() => {
      hoisted.webauthnSupported = true;
    });

    it("blocks the flow at the start with an informational screen", async () => {
      hoisted.webauthnSupported = false;
      render(() => (
        <Register
          host="page"
          client={asClient(stub)}
          onCancel={() => {}}
          productName="Musubi"
          legal={LEGAL}
        />
      ));
      // No form fields render; only the fallback copy.
      expect(screen.queryByLabelText(/Email/)).toBeNull();
      expect(
        screen.getByText(
          /You need a passkey to create a Musubi account, and this browser can't use one/i,
        ),
      ).toBeTruthy();
      expect(screen.getByText(/open it in your browser instead/i)).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/WebAuthn|FIDO2|QR|ceremony|cross-device/i);
      expect(stub.beginRegistration).not.toHaveBeenCalled();
    });
  });
});

describe("Register in a dialog", () => {
  withoutAnimations();
  afterEach(cleanup);

  it("names the dialog by its title, through one element", () => {
    render(() => (
      <Dialog open onOpenChange={() => {}}>
        <DialogContent presentation="sheet">
          <Register
            host="dialog"
            client={asClient(makeClientStub())}
            onCancel={() => {}}
            productName="Musubi"
            legal={LEGAL}
          />
        </DialogContent>
      </Dialog>
    ));
    const dialog = screen.getByRole("dialog", { name: "Create your Musubi account" });
    const id = dialog.getAttribute("aria-labelledby");
    expect(id).toBeTruthy();
    expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
  });

  it("takes the host's words for Cancel", () => {
    const onCancel = vi.fn();
    render(() => (
      <Register
        host="page"
        client={asClient(makeClientStub())}
        onCancel={onCancel}
        cancelLabel="Sign in instead"
        productName="Musubi"
        legal={LEGAL}
      />
    ));
    fireEvent.click(screen.getByRole("button", { name: "Sign in instead" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  /** The view in an open sheet, with the host's `onOpenChange` watched. */
  function renderInDialog(onCancel = vi.fn(), onOpenChange = vi.fn()) {
    render(() => (
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent presentation="sheet">
          <Register
            host="dialog"
            client={asClient(makeClientStub())}
            onCancel={onCancel}
            productName="Musubi"
            legal={LEGAL}
          />
        </DialogContent>
      </Dialog>
    ));
    return { onCancel, onOpenChange };
  }

  // The header holds the title alone; Cancel leads the footer pair,
  // calls the view's handler once and leaves closing to it.
  it("puts Cancel first in the footer, beside the send, with no button in the header", () => {
    const { onCancel, onOpenChange } = renderInDialog();
    const title = screen.getByRole("heading", { name: "Create your Musubi account" });
    expect(title.parentElement!.querySelectorAll("button")).toHaveLength(0);
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect([...cancel.parentElement!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(
      ["Cancel", "Send verification link"],
    );
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("takes no Cancel words in a dialog", () => {
    render(() => (
      <Dialog open onOpenChange={() => {}}>
        <DialogContent presentation="sheet">
          <Register
            host="dialog"
            client={asClient(makeClientStub())}
            onCancel={() => {}}
            productName="Musubi"
            legal={LEGAL}
            // @ts-expect-error A dialog's Cancel always reads "Cancel".
            cancelLabel="Sign in instead"
          />
        </DialogContent>
      </Dialog>
    ));
    expect(screen.queryByRole("button", { name: "Sign in instead" })).toBeNull();
  });

  // The footer's Cancel is the dialog's way out, so it holds while the send runs.
  it("holds the footer's Cancel while the send runs", async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const client = makeClientStub();
    client.checkHandle.mockResolvedValue({ available: true });
    client.beginRegistration.mockReturnValue(new Promise(() => {}));
    const onCancel = vi.fn();
    render(() => (
      <Dialog open onOpenChange={() => {}}>
        <DialogContent presentation="sheet">
          <Register
            host="dialog"
            client={asClient(client)}
            onCancel={onCancel}
            productName="Musubi"
            legal={LEGAL}
          />
        </DialogContent>
      </Dialog>
    ));
    fillEmail("alice@example.com");
    fillHandle("alice");
    fillBirthdate("1990-01-01");
    await vi.advanceTimersByTimeAsync(350);
    const send = () =>
      screen.getByRole("button", { name: /Send verification link|Sending…/ }) as HTMLButtonElement;
    await waitFor(() => expect(send().disabled).toBe(false));
    fireEvent.click(send());
    await screen.findByRole("button", { name: /Sending…/ });
    const cancel = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    fireEvent.click(cancel);
    expect(onCancel).not.toHaveBeenCalled();
  });

  // The footer sits inside the form, so Enter in a field submits.
  it("keeps the send the form's submit, so Enter in a field sends it", () => {
    renderInDialog();
    const email = screen.getByLabelText("Email") as HTMLInputElement;
    const send = screen.getByRole("button", {
      name: "Send verification link",
    }) as HTMLButtonElement;
    expect(send.type).toBe("submit");
    expect(send.form).not.toBeNull();
    expect(send.form).toBe(email.form);
  });
});

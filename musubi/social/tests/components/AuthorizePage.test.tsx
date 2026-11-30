// @vitest-environment happy-dom
import { storedWait, writeStoredWait } from "@osn/auth-ui/pending-recovery";
import { AuthorizeError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock the authorize client before importing the page so the page's
// module-level `authorizeClient` reference picks up the mock.
const mocks = vi.hoisted(() => ({
  getContext: vi.fn(),
  submitDecision: vi.fn(),
  decline: vi.fn(),
}));

vi.mock("../../src/lib/authorize", () => ({ authorizeClient: mocks }));
// The deletion screen's island carries its own AuthProvider, the restore and
// the step-up; the page only hands it the app and hears back how it ended.
vi.mock("../../src/components/AuthorizeDeletionWindow", () => ({
  AuthorizeDeletionWindow: (props: {
    app: { name: string; back: () => Promise<void> };
    onKept: () => void;
    onSignedOut: () => void;
  }) => (
    <div data-testid="deletion-window" data-app={props.app.name}>
      <button type="button" onClick={() => void props.app.back().catch(() => undefined)}>
        island back
      </button>
      <button type="button" onClick={() => props.onKept()}>
        island kept
      </button>
      <button type="button" onClick={() => props.onSignedOut()}>
        island signed out
      </button>
    </div>
  ),
}));
// The sign-in island carries its own AuthProvider and the WebAuthn client;
// the page only cares that it reports success, and a recovery session it holds.
// `initialMode` is echoed into the DOM because it is a decision the PAGE makes
// — which half of the panel leads — and the only way to assert it from out here.
vi.mock("../../src/components/AuthorizeSignIn", () => ({
  AuthorizeSignIn: (props: {
    onSuccess: () => void;
    initialMode?: string;
    onHoldChange?: (held: boolean) => void;
  }) => (
    <>
      <button
        type="button"
        data-initial-mode={props.initialMode ?? "signIn"}
        onClick={() => props.onSuccess()}
      >
        finish sign-in
      </button>
      <button type="button" onClick={() => props.onHoldChange?.(true)}>
        island hold
      </button>
      <button type="button" onClick={() => props.onHoldChange?.(false)}>
        island release
      </button>
    </>
  ),
}));
vi.mock("../../src/lib/authClients", () => ({
  loginClient: {},
  recoveryClient: {},
  registrationClient: {},
  passkeysClient: {},
  stepUpClient: {},
}));

import { AuthorizePage } from "../../src/pages/AuthorizePage";

const REQUEST_ID = "oar_0123456789ab";

/**
 * A paragraph whose whole text is `text`: the app's name in it is a span of
 * its own (`translate="no"`), so its words are not one text node.
 */
const paragraph = (text: string) => (_: string, element: Element | null) =>
  element?.tagName === "P" && element.textContent === text;

/**
 * The context READ carries the page's abort signal, so a read left in
 * flight past unmount is cancelled rather than resolving into a component that
 * no longer exists. Asserted rather than loosened away, so dropping the signal
 * fails here instead of leaking quietly. The decision POST deliberately gets no
 * signal — see the unmount tests below.
 */
const withAbortSignal = expect.objectContaining({ signal: expect.any(AbortSignal) });

const alice = {
  id: "usr_1",
  handle: "alice",
  email: "alice@example.com",
  displayName: "Alice",
  avatarUrl: null,
};

const bob = {
  id: "usr_2",
  handle: "bob",
  email: "alice@example.com",
  displayName: "Bob",
  avatarUrl: null,
};

/** A profile on a different account from alice's — `bob` is alice's second profile. */
const carol = {
  id: "usr_3",
  handle: "carol",
  email: "carol@example.com",
  displayName: "Carol",
  avatarUrl: null,
};

function context(overrides: Record<string, unknown> = {}) {
  return {
    client: {
      clientId: "cli_abc",
      name: "Cire",
      logoUrl: null,
      firstParty: false,
    },
    scopes: ["openid", "profile", "email"],
    signedIn: true,
    pendingDeletion: false,
    profiles: [alice],
    linkedProfileId: null,
    ...overrides,
  };
}

function authProvider() {
  const resource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: value,
      refetch: () => {},
      mutate: () => {},
    });
  const authValue = {
    session: resource(null),
    profiles: resource([]),
    activeProfileId: () => null,
    logout: () => Promise.resolve(),
    adoptSession: () => Promise.resolve(),
    switchProfile: () => Promise.reject(new Error("unused")),
    createProfile: () => Promise.reject(new Error("unused")),
    deleteProfile: () => Promise.resolve(),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext; full interface fidelity not required for this test
  return authValue as any;
}

function renderPage(search = `?request=${REQUEST_ID}`) {
  const history = createMemoryHistory();
  history.set({ value: `/authorize${search}` });
  return render(() => (
    <AuthContext.Provider value={authProvider()}>
      <MemoryRouter history={history}>
        <Route path="/authorize" component={AuthorizePage} />
      </MemoryRouter>
    </AuthContext.Provider>
  ));
}

let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  assign = vi.fn();
  vi.stubGlobal("location", { assign, href: "http://localhost/authorize" });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  // The inherited-scope test below restores this in its own `finally`,
  // which does not run if the test body is abandoned on a vitest timeout. This
  // runs on every exit path, so one hang cannot pollute the rest of the file.
  delete (Object.prototype as Record<string, unknown>).inheritedScope;
});

describe("<AuthorizePage />", () => {
  it("refuses a malformed request id without calling the API", async () => {
    renderPage("?request=nonsense");

    expect(await screen.findByText("This sign-in link is not valid.")).toBeDefined();
    expect(mocks.getContext).not.toHaveBeenCalled();
  });

  it("shows a terminal expired state on 404 and offers no retry", async () => {
    mocks.getContext.mockRejectedValue(
      new AuthorizeError("invalid_request", 404, "Unknown or expired request"),
    );

    renderPage();

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "This request has already been used or has expired.",
      }),
    ).toBeDefined();
    // No client name was ever loaded, so the copy stays generic.
    expect(screen.getByText("Go back to the app you came from and start again.")).toBeDefined();
    expect(screen.getByRole("link", { name: "Go to Musubi" }).getAttribute("href")).toBe("/");
    expect(screen.queryByText("Allow")).toBeNull();
    expect(screen.queryByText("Try again")).toBeNull();
  });

  it("renders the client, the humanised scopes and the email warning", async () => {
    mocks.getContext.mockResolvedValue(context());

    renderPage();

    expect(await screen.findByText("Cire")).toBeDefined();
    expect(screen.getByText("wants to use your Musubi account")).toBeDefined();
    // A third-party client is called out and never carries the instance's badge.
    expect(screen.getByText("Third-party app")).toBeDefined();
    expect(screen.queryByText("Verified by Musubi")).toBeNull();
    expect(screen.getByText("Confirm who you are")).toBeDefined();
    expect(screen.getByText("See your profile")).toBeDefined();
    expect(screen.getByText("See your email address")).toBeDefined();
    expect(
      screen.getByText(
        "Your email belongs to your account, not this profile — every app you allow sees the same one.",
      ),
    ).toBeDefined();
    expect(mocks.getContext).toHaveBeenCalledWith(REQUEST_ID, withAbortSignal);
  });

  it("does not resolve a scope that is only an inherited Object property", async () => {
    // `isKnownScope` must test OWN membership: `in` walks the prototype
    // chain, so an inherited entry would be read as real consent copy.
    //
    // A scope named after a stock Object.prototype key ("constructor") does not
    // prove that — `scopeLabel` is `scopeCopy(scope)?.label ?? scope`, and no
    // Object.prototype member carries a `label`, so both guards fall through to
    // the raw name and the test passes either way. The difference only shows
    // when the inherited value is shaped like a ScopeCopy, so put one there.
    // Non-enumerable, so no `for...in` in the renderer can see it, and removed
    // again in `finally`.
    const proto = Object.prototype as Record<string, unknown>;
    expect(Object.hasOwn(proto, "inheritedScope")).toBe(false);
    Object.defineProperty(proto, "inheritedScope", {
      value: { label: "Leaked copy", detail: "Leaked detail" },
      configurable: true,
      enumerable: false,
      writable: true,
    });
    try {
      mocks.getContext.mockResolvedValue(context({ scopes: ["openid", "inheritedScope"] }));

      renderPage();

      expect(await screen.findByText("Confirm who you are")).toBeDefined();
      // With `in`, the page would render the inherited copy. With
      // `Object.hasOwn`, an unknown scope shows as its raw name.
      expect(screen.getByText("inheritedScope")).toBeDefined();
      expect(screen.queryByText("Leaked copy")).toBeNull();
      expect(screen.queryByText("Leaked detail")).toBeNull();
    } finally {
      delete proto.inheritedScope;
    }
  });

  it("posts an approval with the selected profile and assigns the redirect verbatim", async () => {
    const redirectTo = "https://app.example.com/cb?code=abc&state=xyz";
    mocks.getContext.mockResolvedValue(context());
    mocks.submitDecision.mockResolvedValue({ redirectTo });

    renderPage();
    fireEvent.click(await screen.findByText("Allow"));

    await waitFor(() =>
      expect(mocks.submitDecision).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        profileId: "usr_1",
        approved: true,
      }),
    );
    await waitFor(() => expect(assign).toHaveBeenCalledWith(redirectTo));
    expect(await screen.findByText("Taking you back…")).toBeDefined();
  });

  // A refusal grants nothing, so it asks for no session: Cancel declines
  // through `/authorize/decline` even where the decision route would first
  // demand a fresh sign-in.
  it("declines on Cancel, and asks for no sign-in to refuse", async () => {
    const redirectTo = "https://app.example.com/cb?error=access_denied";
    mocks.getContext.mockResolvedValue(context());
    mocks.submitDecision.mockRejectedValue(
      new AuthorizeError("login_required", 400, "Re-authentication required"),
    );
    mocks.decline.mockResolvedValue({ redirectTo });

    renderPage();
    fireEvent.click(await screen.findByText("Cancel"));

    await waitFor(() => expect(assign).toHaveBeenCalledWith(redirectTo));
    expect(mocks.decline).toHaveBeenCalledWith(REQUEST_ID);
    expect(mocks.submitDecision).not.toHaveBeenCalled();
    expect(screen.queryByText("finish sign-in")).toBeNull();
  });

  describe("signed out", () => {
    const signedOut = () => context({ signedIn: false, profiles: [] });

    it("ends on the used-or-expired sentence when Cancel finds the request gone", async () => {
      mocks.getContext.mockResolvedValue(signedOut());
      mocks.decline.mockRejectedValue(
        new AuthorizeError("invalid_request", 400, "Unknown or expired request"),
      );

      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

      expect(
        await screen.findByRole("heading", {
          level: 1,
          name: "This request has already been used or has expired.",
        }),
      ).toBeDefined();
      expect(screen.getByText(paragraph("Go back to Cire and start again."))).toBeDefined();
      expect(mocks.decline).toHaveBeenCalledWith(REQUEST_ID);
      expect(assign).not.toHaveBeenCalled();
    });

    // A recovery send still out when the decline answers writes the tab's wait
    // after the decline cleared it. Cancel means the tab keeps nothing of the
    // attempt, so the wait is cleared again as the page leaves.
    it("leaves no recovery wait in the tab after Cancel, even one written late", async () => {
      const wait = {
        requestId: "rec_000000000001",
        claimSecret: "1".repeat(64),
        expiresAt: Math.floor(Date.now() / 1000) + 600,
        email: "alice@example.com",
      };
      writeStoredWait(wait);
      try {
        mocks.getContext.mockResolvedValue(signedOut());
        mocks.decline.mockResolvedValue({
          redirectTo: "https://app.example.com/cb?error=access_denied",
        });

        renderPage();
        fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
        await waitFor(() => expect(assign).toHaveBeenCalled());
        expect(storedWait()).toBeNull();

        writeStoredWait(wait);
        window.dispatchEvent(new Event("pagehide"));
        expect(storedWait()).toBeNull();
      } finally {
        sessionStorage.clear();
      }
    });

    // Leaving while a recovery session is held would lose it, as "Create one"
    // would.
    it("offers no Cancel while the sign-in panel holds a recovery session", async () => {
      mocks.getContext.mockResolvedValue(signedOut());

      renderPage();
      expect(await screen.findByRole("button", { name: "Cancel" })).toBeDefined();
      fireEvent.click(screen.getByText("island hold"));
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
      fireEvent.click(screen.getByText("island release"));
      expect(screen.getByRole("button", { name: "Cancel" })).toBeDefined();
    });
  });

  // Three separate decisions are load-bearing and all invisible to
  // the other tests: the region must stay MOUNTED (a live region added in the
  // same tick as its text is not reliably announced), `error` maps to null so
  // it doesn't talk over that screen's own role="alert", and `redirecting` is
  // the transition a sighted user sees as a flash and a screen-reader user
  // previously experienced as silence.
  describe("screen announcements", () => {
    it("is mounted before any context has resolved", async () => {
      mocks.getContext.mockReturnValue(new Promise(() => {}));
      renderPage();
      const region = await screen.findByRole("status");
      expect(region).toBeDefined();
      expect(region.textContent).toBe("Checking this request.");
    });

    it("announces the hand-off back to the app", async () => {
      mocks.getContext.mockResolvedValue(context());
      mocks.submitDecision.mockResolvedValue({ redirectTo: "https://app.example.com/cb" });

      renderPage();
      fireEvent.click(await screen.findByText("Allow"));

      await waitFor(() =>
        expect(screen.getByRole("status").textContent).toBe("Taking you back to the app."),
      );
    });

    it("stays silent on the error screen, which carries its own role=alert", async () => {
      mocks.getContext.mockRejectedValue(new AuthorizeError("rate_limited", 429, "PLANTED-429"));

      renderPage();
      await screen.findByText("Could not load this request");

      expect(screen.getByRole("status").textContent).toBe("");
      // `Notice` reads its mark as "Error:" before the sentence.
      expect(screen.getByRole("alert").textContent).toBe(
        "Error: Too many attempts. Wait a while, then try again.",
      );
    });

    it("shows a retry as pending and says a second failure aloud", async () => {
      let failAgain: (err: Error) => void = () => {};
      mocks.getContext.mockRejectedValueOnce(
        new AuthorizeError("rate_limited", 429, "Too many attempts."),
      );
      mocks.getContext.mockReturnValueOnce(
        new Promise((_, reject) => {
          failAgain = reject;
        }),
      );

      renderPage();
      await screen.findByText("Could not load this request");
      const tryAgain = screen.getByRole("button", { name: "Try again" });
      tryAgain.focus();
      fireEvent.click(tryAgain);

      // Busy, not disabled: it keeps focus, and a second press loads nothing.
      const pending = await screen.findByRole("button", { name: "Checking…" });
      expect(pending.getAttribute("aria-busy")).toBe("true");
      expect((pending as HTMLButtonElement).disabled).toBe(false);
      expect(document.activeElement).toBe(pending);
      fireEvent.click(pending);
      expect(mocks.getContext).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("status").textContent).toBe("Checking this request.");

      failAgain(new AuthorizeError("rate_limited", 429, "PLANTED-429"));

      await waitFor(() =>
        expect(screen.getByRole("status").textContent).toBe(
          "Too many attempts. Wait a while, then try again.",
        ),
      );
      expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
    });
  });

  // The client honours a caller signal; only the page decides when
  // to fire it. Deleting the `onCleanup` line leaves every other test green.
  describe("in-flight requests on unmount", () => {
    it("aborts the context read", async () => {
      mocks.getContext.mockResolvedValue(context());
      renderPage();
      await screen.findByText("Cire");

      const signal = mocks.getContext.mock.calls[0]![1].signal as AbortSignal;
      expect(signal.aborted).toBe(false);
      cleanup();
      expect(signal.aborted).toBe(true);
    });

    // The decision POST is state-changing: it consumes the parked request,
    // writes the consent row and mints the code. Aborting it cannot undo any of
    // that — it only hides that it may have happened — so the page must not
    // hand it the unmount signal.
    it("does NOT abort the decision POST", async () => {
      mocks.getContext.mockResolvedValue(context());
      mocks.submitDecision.mockResolvedValue({ redirectTo: "https://app.example.com/cb" });

      renderPage();
      fireEvent.click(await screen.findByText("Allow"));
      await waitFor(() => expect(mocks.submitDecision).toHaveBeenCalled());

      const options = mocks.submitDecision.mock.calls[0]![1];
      expect(options?.signal).toBeUndefined();
    });
  });

  it("keeps the request alive on login_required and asks for a fresh sign-in", async () => {
    mocks.getContext.mockResolvedValue(context());
    mocks.submitDecision.mockRejectedValue(
      new AuthorizeError("login_required", 400, "Re-authentication required"),
    );

    renderPage();
    fireEvent.click(await screen.findByText("Allow"));

    expect(await screen.findByText("Please sign in again to continue.")).toBeDefined();
    // Not terminal: the client card is still on screen, the expired copy is not.
    expect(screen.getByText("Cire")).toBeDefined();
    expect(screen.queryByText("This request has already been used or has expired.")).toBeNull();
  });

  it("goes terminal when the client is disabled mid-flow", async () => {
    mocks.getContext.mockResolvedValue(context());
    mocks.submitDecision.mockRejectedValue(
      new AuthorizeError("invalid_client", 401, "Client is no longer available"),
    );

    renderPage();
    fireEvent.click(await screen.findByText("Allow"));

    expect(await screen.findByText("This app is no longer able to sign you in.")).toBeDefined();
    expect(screen.getByText(paragraph("Go back to Cire and start again."))).toBeDefined();
  });

  it("leads with the profile picker, nothing chosen, when the app has seen none of several profiles", async () => {
    mocks.getContext.mockResolvedValue(context({ profiles: [alice, bob] }));
    mocks.submitDecision.mockResolvedValue({ redirectTo: "https://app.example.com/cb" });

    renderPage();

    expect(await screen.findByText("Choose a profile")).toBeDefined();
    // The app knows none of them, so none is chosen for the person, and
    // Continue waits for a pick.
    const checkedNow = () =>
      screen.getAllByRole("radio").filter((radio) => (radio as HTMLInputElement).checked);
    const continueButton = () => screen.getByRole("button", { name: "Continue" });
    expect(checkedNow()).toEqual([]);
    expect((continueButton() as HTMLButtonElement).disabled).toBe(true);
    // Choosing moves the radio and nothing else; Continue leaves.
    fireEvent.click(screen.getByRole("radio", { name: /Bob/ }));
    expect((continueButton() as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText("Choose a profile")).toBeDefined();
    expect((screen.getByRole("radio", { name: /Bob/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    fireEvent.click(await screen.findByText("Allow"));
    await waitFor(() =>
      expect(mocks.submitDecision).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        profileId: "usr_2",
        approved: true,
      }),
    );
  });

  it("skips the picker and defaults to the profile the app already knows", async () => {
    mocks.getContext.mockResolvedValue(
      context({ profiles: [alice, bob], linkedProfileId: "usr_2" }),
    );
    mocks.submitDecision.mockResolvedValue({ redirectTo: "https://app.example.com/cb" });

    renderPage();
    fireEvent.click(await screen.findByText("Allow"));

    await waitFor(() =>
      expect(mocks.submitDecision).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        profileId: "usr_2",
        approved: true,
      }),
    );
  });

  describe("reason=select_account", () => {
    const SELECT = `?request=${REQUEST_ID}&reason=select_account`;

    it("shows the signed-in account even for one profile the app already knows", async () => {
      mocks.getContext.mockResolvedValue(context({ linkedProfileId: "usr_1" }));

      renderPage(SELECT);

      expect(await screen.findByText("Signed in as")).toBeDefined();
      expect(screen.getByText("@alice")).toBeDefined();
      expect(screen.getByText("Continue")).toBeDefined();
      expect(screen.getByText("Use another account")).toBeDefined();
      expect(screen.queryByText("Allow")).toBeNull();
    });

    it("shows the account to a first-party app too, and Continue leads to consent", async () => {
      mocks.getContext.mockResolvedValue(
        context({
          linkedProfileId: "usr_1",
          client: { clientId: "cli_abc", name: "Cire", logoUrl: null, firstParty: true },
        }),
      );
      mocks.submitDecision.mockResolvedValue({ redirectTo: "https://app.example.com/cb" });

      renderPage(SELECT);
      fireEvent.click(await screen.findByText("Continue"));
      // Nothing is granted on Continue alone.
      expect(mocks.submitDecision).not.toHaveBeenCalled();

      const allow = await screen.findByText("Allow");
      // A first-party client carries the instance's badge, not the third-party label.
      expect(screen.getByText("Verified by Musubi")).toBeDefined();
      expect(screen.queryByText("Third-party app")).toBeNull();
      fireEvent.click(allow);
      await waitFor(() =>
        expect(mocks.submitDecision).toHaveBeenCalledWith({
          requestId: REQUEST_ID,
          profileId: "usr_1",
          approved: true,
        }),
      );
    });

    it("lists every profile and carries the one picked through Continue", async () => {
      mocks.getContext.mockResolvedValue(
        context({ profiles: [alice, bob], linkedProfileId: "usr_1" }),
      );
      mocks.submitDecision.mockResolvedValue({ redirectTo: "https://app.example.com/cb" });

      renderPage(SELECT);
      const radio = (name: RegExp) => screen.getByRole("radio", { name }) as HTMLInputElement;
      await screen.findByText("Bob");
      expect(radio(/Alice/).checked).toBe(true);
      fireEvent.click(radio(/Bob/));
      expect(radio(/Bob/).checked).toBe(true);
      expect(radio(/Alice/).checked).toBe(false);
      fireEvent.click(screen.getByText("Continue"));

      // The account screen settled the profile — no second picker.
      expect(screen.queryByText("Choose a profile")).toBeNull();
      fireEvent.click(await screen.findByText("Allow"));
      await waitFor(() =>
        expect(mocks.submitDecision).toHaveBeenCalledWith({
          requestId: REQUEST_ID,
          profileId: "usr_2",
          approved: true,
        }),
      );
    });

    it("signs in as another account and continues as that account", async () => {
      mocks.getContext.mockResolvedValueOnce(context({ linkedProfileId: "usr_1" }));
      mocks.getContext.mockResolvedValue(context({ profiles: [carol] }));
      mocks.submitDecision.mockResolvedValue({ redirectTo: "https://app.example.com/cb" });

      renderPage(SELECT);
      fireEvent.click(await screen.findByText("Use another account"));
      fireEvent.click(await screen.findByText("finish sign-in"));

      // The sign-in was the choice of account: no account screen again.
      fireEvent.click(await screen.findByText("Allow"));
      expect(screen.getByText("@carol")).toBeDefined();
      expect(screen.queryByText("Use another account")).toBeNull();
      await waitFor(() =>
        expect(mocks.submitDecision).toHaveBeenCalledWith({
          requestId: REQUEST_ID,
          profileId: "usr_3",
          approved: true,
        }),
      );
      expect(mocks.getContext).toHaveBeenCalledTimes(2);
    });

    it("goes back to the account screen from the sign-in panel", async () => {
      mocks.getContext.mockResolvedValue(context());

      renderPage(SELECT);
      fireEvent.click(await screen.findByText("Use another account"));
      expect(await screen.findByText("finish sign-in")).toBeDefined();

      fireEvent.click(screen.getByText("Back"));

      expect(await screen.findByText("Use another account")).toBeDefined();
      expect(screen.queryByText("finish sign-in")).toBeNull();
      // Back re-reads who is signed in rather than trusting the old screen.
      expect(mocks.getContext).toHaveBeenCalledTimes(2);
    });

    it("treats Cancel on the account screen as a decision", async () => {
      mocks.getContext.mockResolvedValue(context());
      mocks.decline.mockResolvedValue({ redirectTo: "https://app.example.com/cb?e" });

      renderPage(SELECT);
      fireEvent.click(await screen.findByText("Cancel"));

      await waitFor(() => expect(mocks.decline).toHaveBeenCalledWith(REQUEST_ID));
      expect(mocks.submitDecision).not.toHaveBeenCalled();
    });

    it("shows a failed Cancel on the account screen itself", async () => {
      mocks.getContext.mockResolvedValue(context());
      mocks.decline.mockRejectedValue(new Error("PLANTED Network down."));

      renderPage(SELECT);
      fireEvent.click(await screen.findByText("Cancel"));

      // The copy map's sentence, never the error's own text, in the danger
      // Notice (whose hidden "Error:" a screen reader reads first).
      expect((await screen.findByRole("alert")).textContent).toBe(
        "Error: Something went wrong. Try again.",
      );
      expect(screen.getByText("Use another account")).toBeDefined();
    });

    it("asks for a profile after switching to an account with several", async () => {
      mocks.getContext.mockResolvedValueOnce(context());
      mocks.getContext.mockResolvedValue(context({ profiles: [carol, bob] }));

      renderPage(SELECT);
      fireEvent.click(await screen.findByText("Use another account"));
      fireEvent.click(await screen.findByText("finish sign-in"));

      expect(await screen.findByText("Choose a profile")).toBeDefined();
      // The app knows none of the new account's profiles: none is chosen.
      const checked = screen
        .getAllByRole("radio")
        .filter((radio) => (radio as HTMLInputElement).checked);
      expect(checked).toEqual([]);
    });

    it("skips the account screen after a sign-in on this page", async () => {
      mocks.getContext.mockResolvedValueOnce(context({ signedIn: false, profiles: [] }));
      mocks.getContext.mockResolvedValue(context());

      renderPage(SELECT);
      fireEvent.click(await screen.findByText("finish sign-in"));

      expect(await screen.findByText("Allow")).toBeDefined();
      expect(screen.queryByText("Use another account")).toBeNull();
    });
  });

  // A choice made on the picker belongs to the account it was made for. When a
  // fresh sign-in lands as another account, the picker starts from that
  // account's own profiles with none chosen, and nothing can post the old one.
  it("drops the picker's choice when the account changes under it", async () => {
    const dave = { ...carol, id: "usr_4", handle: "dave", displayName: "Dave" };
    mocks.getContext.mockResolvedValueOnce(context({ profiles: [alice, bob] }));
    mocks.getContext.mockResolvedValue(context({ profiles: [carol, dave] }));
    mocks.submitDecision.mockRejectedValueOnce(
      new AuthorizeError("login_required", 400, "Re-authentication required"),
    );

    renderPage();
    fireEvent.click(await screen.findByRole("radio", { name: /Bob/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    // Allow asks for a fresh sign-in first, and another account signs in.
    fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
    fireEvent.click(await screen.findByText("finish sign-in"));

    expect(await screen.findByText("Choose a profile")).toBeDefined();
    const checked = screen
      .getAllByRole("radio")
      .filter((radio) => (radio as HTMLInputElement).checked)
      .map((radio) => (radio as HTMLInputElement).value);
    expect(checked).toEqual([]);
    expect(screen.queryByText("Bob")).toBeNull();
  });

  it("puts the ceremony before the decision when reason=login", async () => {
    mocks.getContext.mockResolvedValue(context());

    renderPage(`?request=${REQUEST_ID}&reason=login`);

    // A session exists, but the flow demands a fresh one: no Allow yet.
    expect(await screen.findByText("finish sign-in")).toBeDefined();
    expect(screen.queryByText("Allow")).toBeNull();

    fireEvent.click(screen.getByText("finish sign-in"));

    expect(await screen.findByText("Allow")).toBeDefined();
  });

  it("leads with sign-up when this tab was waiting on a sign-up link before a reload", async () => {
    sessionStorage.setItem(
      "osn.signup.pending",
      JSON.stringify({
        requestId: "signup_000000000001",
        claimSecret: "1".repeat(64),
        expiresAt: Math.floor(Date.now() / 1000) + 600,
        email: "alice@example.com",
        handle: "alice",
      }),
    );
    try {
      mocks.getContext.mockResolvedValue(context({ signedIn: false, profiles: [] }));

      renderPage(`?request=${REQUEST_ID}&reason=login`);

      expect((await screen.findByText("finish sign-in")).dataset["initialMode"]).toBe("register");
    } finally {
      sessionStorage.clear();
    }
  });

  it("leads with sign-up when reason=create", async () => {
    mocks.getContext.mockResolvedValue(context({ signedIn: false, profiles: [] }));

    renderPage(`?request=${REQUEST_ID}&reason=create`);

    expect((await screen.findByText("finish sign-in")).dataset["initialMode"]).toBe("register");
  });

  /**
   * The rule is "`create` leads with sign-up until a ceremony happens
   * *here*", not "until a session exists" — the two predicates differ exactly
   * on this case, and only this case tells them apart. `prompt=create` parks
   * with `requireAuthAfter = now` server-side, so an existing session does not
   * satisfy the request and the visitor still has to go through the panel;
   * simplifying the gate to `!ctx().signedIn` would keep every other test green
   * while quietly dropping the sign-up half for anyone already signed in.
   */
  it("still leads with sign-up when reason=create finds an existing session", async () => {
    mocks.getContext.mockResolvedValue(context());

    renderPage(`?request=${REQUEST_ID}&reason=create`);

    const panel = await screen.findByText("finish sign-in");
    expect(panel.dataset["initialMode"]).toBe("register");
    // The session it found is not enough on its own — no decision yet.
    expect(screen.queryByText("Allow")).toBeNull();
  });

  /**
   * The URL still says `create` after the account exists, so anything that
   * sends the user back to the sign-in screen — here, a decision the server
   * answered `login_required` — used to reopen "Create your Musubi account" at
   * someone who had just made one. That reads as the flow having discarded the
   * new account, and it is the loop a relying party's `prompt=create` journey
   * fell into. Once a ceremony has happened on this page, the way forward is
   * signing in.
   */
  it("does not reopen sign-up after an account has already been made here", async () => {
    mocks.getContext.mockResolvedValueOnce(context({ signedIn: false, profiles: [] }));
    mocks.getContext.mockResolvedValue(context());
    mocks.submitDecision.mockRejectedValue(
      new AuthorizeError("login_required", 400, "Re-authentication required"),
    );

    renderPage(`?request=${REQUEST_ID}&reason=create`);

    // Register, land on consent, then have the server demand a fresh sign-in.
    fireEvent.click(await screen.findByText("finish sign-in"));
    fireEvent.click(await screen.findByText("Allow"));

    const panel = await screen.findByText("finish sign-in");
    expect(panel.dataset["initialMode"]).toBe("signIn");
  });

  it("replays the held answer once the same account signs in again", async () => {
    mocks.getContext.mockResolvedValue(context());
    mocks.submitDecision.mockRejectedValueOnce(
      new AuthorizeError("login_required", 400, "Re-authentication required"),
    );
    mocks.submitDecision.mockResolvedValue({ redirectTo: "https://app.example.com/cb" });

    renderPage();
    fireEvent.click(await screen.findByText("Allow"));
    fireEvent.click(await screen.findByText("finish sign-in"));

    await waitFor(() => expect(mocks.submitDecision).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://app.example.com/cb"));
  });

  // A client whose freshness demand no sign-in meets would loop the person
  // through sign-in for ever; the page stops after two fresh sign-ins.
  it("ends after two fresh sign-ins that still do not satisfy the app", async () => {
    mocks.getContext.mockResolvedValue(context());
    mocks.submitDecision.mockRejectedValue(
      new AuthorizeError("login_required", 400, "Re-authentication required"),
    );

    renderPage();
    fireEvent.click(await screen.findByText("Allow"));
    fireEvent.click(await screen.findByText("finish sign-in"));
    await waitFor(() => expect(mocks.submitDecision).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByText("finish sign-in"));

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "This app keeps asking for a newer sign-in than we can provide.",
      }),
    ).toBeDefined();
    expect(screen.getByText(paragraph("Go back to Cire and start again."))).toBeDefined();
    expect(screen.getByRole("link", { name: "Go to Musubi" })).toBeDefined();
    expect(screen.queryByText("finish sign-in")).toBeNull();
    expect(mocks.submitDecision).toHaveBeenCalledTimes(3);
    expect(assign).not.toHaveBeenCalled();
  });

  it("drops the held answer when a different account signs in", async () => {
    mocks.getContext.mockResolvedValueOnce(context());
    mocks.getContext.mockResolvedValue(context({ profiles: [bob] }));
    mocks.submitDecision.mockRejectedValueOnce(
      new AuthorizeError("login_required", 400, "Re-authentication required"),
    );

    renderPage();
    fireEvent.click(await screen.findByText("Allow"));
    fireEvent.click(await screen.findByText("finish sign-in"));

    expect(
      await screen.findByText(
        "You signed in as a different account — check this before continuing.",
      ),
    ).toBeDefined();
    // The answer Alice gave is not posted for Bob.
    expect(mocks.submitDecision).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Allow")).toBeDefined();
  });

  it("offers a retry when the context read is rate limited", async () => {
    mocks.getContext.mockRejectedValueOnce(
      new AuthorizeError("rate_limited", 429, "PLANTED Try again in a minute."),
    );
    mocks.getContext.mockResolvedValue(context());

    renderPage();

    expect(await screen.findByText("Could not load this request")).toBeDefined();
    expect(screen.getByText("Too many attempts. Wait a while, then try again.")).toBeDefined();
    expect(document.body.textContent).not.toContain("PLANTED");

    fireEvent.click(screen.getByText("Try again"));

    expect(await screen.findByText("Allow")).toBeDefined();
  });

  // An account whose deletion is pending: the page shows the deletion screen
  // in place of consent. The E2E flow drives the screen, the way back and the
  // keep through to a code; these are the endings it cannot reach.
  describe("an account whose deletion is pending", () => {
    const pending = () => context({ pendingDeletion: true, linkedProfileId: null });

    it("ends naming the app when the way back finds the request gone", async () => {
      mocks.getContext.mockResolvedValue(pending());
      mocks.decline.mockRejectedValue(
        new AuthorizeError("invalid_request", 400, "Unknown or expired request"),
      );

      renderPage();
      fireEvent.click(await screen.findByText("island back"));

      expect(
        await screen.findByText("This request has already been used or has expired."),
      ).toBeDefined();
      expect(screen.getByText(paragraph("Go back to Cire and start again."))).toBeDefined();
      expect(mocks.decline).toHaveBeenCalledWith(REQUEST_ID);
      expect(assign).not.toHaveBeenCalled();
    });

    it("says the account is back and the request used or expired, naming the app, when it is gone after a keep", async () => {
      mocks.getContext
        .mockResolvedValueOnce(pending())
        .mockRejectedValueOnce(
          new AuthorizeError("invalid_request", 404, "Unknown or expired request"),
        );

      renderPage();
      fireEvent.click(await screen.findByText("island kept"));

      expect(
        await screen.findByText("This request has already been used or has expired."),
      ).toBeDefined();
      expect(
        screen.getByText(paragraph("Your account is back. Go back to Cire and start again.")),
      ).toBeDefined();
      expect(screen.queryByText("Allow")).toBeNull();
    });

    it("shows the deletion screen when the decision answers that the account is being deleted", async () => {
      mocks.getContext.mockResolvedValueOnce(context()).mockResolvedValueOnce(pending());
      mocks.submitDecision.mockRejectedValue(
        new AuthorizeError("access_denied", 400, "The account is scheduled for deletion"),
      );

      renderPage();
      fireEvent.click(await screen.findByText("Allow"));

      expect((await screen.findByTestId("deletion-window")).dataset.app).toBe("Cire");
      expect(screen.queryByText("Allow")).toBeNull();
      expect(assign).not.toHaveBeenCalled();
    });

    // The screen hands back when the deletion's status says nothing is
    // pending; the page reads the account itself. Should the two disagree,
    // the page stops there rather than hand back and forth without end.
    it("ends after one hand-back when the request still reads as pending after a keep", async () => {
      mocks.getContext.mockResolvedValue(pending());

      renderPage();
      fireEvent.click(await screen.findByText("island kept"));

      expect(
        await screen.findByText("Your account is back, but this sign-in can't carry on."),
      ).toBeDefined();
      expect(screen.getByText(paragraph("Go back to Cire and start again."))).toBeDefined();
      expect(screen.queryByTestId("deletion-window")).toBeNull();
      expect(mocks.getContext).toHaveBeenCalledTimes(2);
    });

    it("offers sign-in once the deletion screen's session has ended", async () => {
      mocks.getContext
        .mockResolvedValueOnce(pending())
        .mockResolvedValueOnce(context({ signedIn: false, profiles: [] }));

      renderPage();
      fireEvent.click(await screen.findByText("island signed out"));

      expect(await screen.findByText("finish sign-in")).toBeDefined();
      expect(screen.queryByTestId("deletion-window")).toBeNull();
    });
  });
});

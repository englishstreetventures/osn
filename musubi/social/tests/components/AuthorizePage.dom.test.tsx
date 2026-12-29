import { storedWait, writeStoredWait } from "@osn/auth-ui/pending-recovery";
import { AuthorizeError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getContext: vi.fn(),
  submitDecision: vi.fn(),
  decline: vi.fn(),
}));
const island = vi.hoisted(() => ({ finish: () => {} }));

vi.mock("../../src/lib/authorize", () => ({ authorizeClient: mocks }));
vi.mock("../../src/components/AuthorizeDeletionWindow", () => ({
  AuthorizeDeletionWindow: (props: {
    app: { name: string; back: () => Promise<void> };
    onKept: (pressed: boolean) => void;
    onSignedOut: () => void;
  }) => (
    <div data-testid="deletion-window" data-app={props.app.name}>
      <button type="button" onClick={() => void props.app.back().catch(() => undefined)}>
        island back
      </button>
      <button type="button" onClick={() => props.onKept(true)}>
        island kept
      </button>
      <button type="button" onClick={() => props.onSignedOut()}>
        island signed out
      </button>
    </div>
  ),
}));
vi.mock("../../src/components/AuthorizeSignIn", () => ({
  AuthorizeSignIn: (props: {
    onSuccess: () => void;
    initialMode?: string;
    onHoldChange?: (held: boolean) => void;
  }) => {
    island.finish = () => props.onSuccess();
    return (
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
    );
  },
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

const paragraph = (text: string) => (_: string, element: Element | null) =>
  element?.tagName === "P" && element.textContent === text;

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

const carol = {
  id: "usr_3",
  handle: "carol",
  email: "carol@example.com",
  displayName: "Carol",
  avatarUrl: null,
};

function context(
  overrides: Record<string, unknown> & {
    profiles?: readonly { id: string }[];
    linkedProfileIds?: string[];
  } = {},
) {
  const listed = overrides.profiles ?? [alice];
  const on = overrides.linkedProfileIds ?? [];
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
    linkedProfileIds: [],
    mainProfileId: listed[0]?.id ?? null,
    chooseProfile: listed.length > 1 && on.length !== 1,
    readyProfileIds: on,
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
    sessionError: () => undefined,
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
  return renderAt(`/authorize${search}`, [{ path: "/authorize", component: AuthorizePage }], {
    wrapper: (props) => <AuthContext value={authProvider()}>{props.children}</AuthContext>,
  });
}

let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  assign = vi.fn();
  vi.stubGlobal("location", {
    assign,
    href: "http://localhost/authorize",
    origin: "http://localhost",
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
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
    const allow = await screen.findByText("Allow");
    expect(document.querySelector("main")!.textContent).not.toContain("Main profile");
    fireEvent.click(allow);

    await waitFor(() =>
      expect(mocks.submitDecision).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        profileId: "usr_1",
        approved: true,
        consentShown: true,
      }),
    );
    await waitFor(() => expect(assign).toHaveBeenCalledWith(redirectTo));
    expect(await screen.findByText("Taking you back…")).toBeDefined();
  });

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

    it("leaves no recovery wait in the tab after Cancel, even one written late", async () => {
      const wait = {
        requestId: "rec_000000000001",
        claimSecret: "1".repeat(64),
        expiresAt: Math.floor(epochMilliseconds() / 1000) + 600,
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

  it("leads with the chooser, nothing chosen, when the app has seen none of several profiles", async () => {
    mocks.getContext.mockResolvedValue(context({ profiles: [alice, bob] }));
    mocks.submitDecision.mockResolvedValue({ redirectTo: "https://app.example.com/cb" });

    renderPage();

    expect(await screen.findByText("Choose a profile")).toBeDefined();
    const checkedNow = () =>
      screen.getAllByRole("radio").filter((radio) => (radio as HTMLInputElement).checked);
    const continueButton = () => screen.getByRole("button", { name: "Continue" });
    expect(checkedNow()).toEqual([]);
    expect((continueButton() as HTMLButtonElement).disabled).toBe(true);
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
        consentShown: true,
      }),
    );
  });

  it("skips the chooser and defaults to the profile the app already knows", async () => {
    mocks.getContext.mockResolvedValue(
      context({ profiles: [alice, bob], linkedProfileIds: ["usr_2"] }),
    );
    mocks.submitDecision.mockResolvedValue({ redirectTo: "https://app.example.com/cb" });

    renderPage();
    fireEvent.click(await screen.findByText("Allow"));

    await waitFor(() =>
      expect(mocks.submitDecision).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        profileId: "usr_2",
        approved: true,
        consentShown: true,
      }),
    );
  });

  describe("what the app will know, by how many profiles it has already", () => {
    const text = () => document.querySelector("main")!.textContent;
    const ONLY_THAT_ONE = "Cire will see the profile you pick, and only that one.";
    const AS_THE_PICK = "Cire will sign you in as the profile you pick.";
    const KNOWS_ONE =
      "Cire already knows one of these profiles. Picking a different one looks like a different person to it.";
    const KNOWS_MORE =
      "Cire already knows more than one of these profiles, and may be able to tell they are yours.";
    const ADDS_ANOTHER = "adds another";

    it.each([
      ["none", [], ONLY_THAT_ONE, null],
      ["one", ["usr_2"], ONLY_THAT_ONE, KNOWS_ONE],
      ["two", ["usr_1", "usr_2"], AS_THE_PICK, KNOWS_MORE],
      ["three", ["usr_1", "usr_2", "usr_3"], AS_THE_PICK, KNOWS_MORE],
    ])("says it on the chooser, with %s", async (_, linkedProfileIds, lead, caption) => {
      mocks.getContext.mockResolvedValue(
        context({ profiles: [alice, bob, carol], linkedProfileIds }),
      );
      renderPage();
      if (linkedProfileIds.length === 1) fireEvent.click(await screen.findByText("Change"));
      await screen.findByRole("heading", { name: "Choose a profile" });

      expect([ONLY_THAT_ONE, AS_THE_PICK].filter((words) => text().includes(words))).toEqual([
        lead,
      ]);
      expect([KNOWS_ONE, KNOWS_MORE].filter((words) => text().includes(words))).toEqual(
        caption === null ? [] : [caption],
      );
      expect(text()).not.toContain(ADDS_ANOTHER);
      expect(
        screen.getAllByRole<HTMLInputElement>("radio").filter((radio) => radio.checked),
      ).toHaveLength(linkedProfileIds.length === 1 ? 1 : 0);
    });
  });

  describe("reason=select_account", () => {
    const SELECT = `?request=${REQUEST_ID}&reason=select_account`;

    it("shows the signed-in account even for one profile the app already knows", async () => {
      mocks.getContext.mockResolvedValue(context({ linkedProfileIds: ["usr_1"] }));

      renderPage(SELECT);

      expect(await screen.findByText("Signed in as")).toBeDefined();
      expect(screen.getByText("@alice")).toBeDefined();
      expect(screen.getByText("Continue")).toBeDefined();
      expect(screen.getByText("Use another account")).toBeDefined();
      expect(screen.queryByText("Allow")).toBeNull();
    });

    it("signs in as another account and continues as that account", async () => {
      mocks.getContext.mockResolvedValueOnce(context({ linkedProfileIds: ["usr_1"] }));
      mocks.getContext.mockResolvedValue(context({ profiles: [carol] }));
      mocks.submitDecision.mockResolvedValue({ redirectTo: "https://app.example.com/cb" });

      renderPage(SELECT);
      fireEvent.click(await screen.findByText("Use another account"));
      fireEvent.click(await screen.findByText("finish sign-in"));

      const allow = await screen.findByText("Allow");
      expect(screen.queryByRole("alert")).toBeNull();
      fireEvent.click(allow);
      expect(screen.getByText("@carol")).toBeDefined();
      expect(screen.queryByText("Use another account")).toBeNull();
      await waitFor(() =>
        expect(mocks.submitDecision).toHaveBeenCalledWith({
          requestId: REQUEST_ID,
          profileId: "usr_3",
          approved: true,
          consentShown: true,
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

  it("drops the chooser's choice when the account changes under it", async () => {
    const dave = { ...carol, id: "usr_4", handle: "dave", displayName: "Dave" };
    mocks.getContext.mockResolvedValueOnce(context({ profiles: [alice, bob] }));
    mocks.getContext.mockResolvedValue(context({ profiles: [carol, dave] }));
    mocks.submitDecision.mockRejectedValueOnce(
      new AuthorizeError("login_required", 400, "Re-authentication required"),
    );

    renderPage();
    fireEvent.click(await screen.findByRole("radio", { name: /Bob/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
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
        expiresAt: Math.floor(epochMilliseconds() / 1000) + 600,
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

  it("still leads with sign-up when reason=create finds an existing session", async () => {
    mocks.getContext.mockResolvedValue(context());

    renderPage(`?request=${REQUEST_ID}&reason=create`);

    const panel = await screen.findByText("finish sign-in");
    expect(panel.dataset["initialMode"]).toBe("register");
    expect(screen.queryByText("Allow")).toBeNull();
  });

  it("does not reopen sign-up after an account has already been made here", async () => {
    mocks.getContext.mockResolvedValueOnce(context({ signedIn: false, profiles: [] }));
    mocks.getContext.mockResolvedValue(context());
    mocks.submitDecision.mockRejectedValue(
      new AuthorizeError("login_required", 400, "Re-authentication required"),
    );

    renderPage(`?request=${REQUEST_ID}&reason=create`);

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

  describe("from one screen to the next", () => {
    const SELECT = `?request=${REQUEST_ID}&reason=select_account`;
    const DIFFERENT_ACCOUNT =
      "You signed in as a different account — check this before continuing.";
    const dave = { ...carol, id: "usr_4", handle: "dave", displayName: "Dave" };
    const erin = { ...carol, id: "usr_5", handle: "erin", displayName: "Erin" };
    const finn = { ...carol, id: "usr_6", handle: "finn", displayName: "Finn" };

    const refused = (code: "consent_required" | "login_required" | "access_denied") =>
      new AuthorizeError(code, 400, "PLANTED server text");
    const offline = () => new AuthorizeError("unknown", 0, "PLANTED no answer");
    const signedOut = () => context({ signedIn: false, profiles: [] });
    const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
    const press = async (name: string) =>
      fireEvent.click(await screen.findByRole("button", { name }));
    const pick = (id: string) => fireEvent.click(radios().find(({ value }) => value === id)!);
    const radios = () => screen.queryAllByRole<HTMLInputElement>("radio");
    const listed = () => radios().map(({ value }) => value);
    const ticked = () => radios().flatMap((radio) => (radio.checked ? [radio.value] : []));
    const chooser = () => screen.findByRole("heading", { name: "Choose a profile" });
    const accountScreen = () => screen.findByRole("heading", { name: "Signed in as" });
    const consent = () => screen.findByRole("button", { name: "Allow" });
    const signInPanel = () => screen.findByText("finish sign-in");
    const alerts = () => screen.queryAllByRole("alert").map(({ textContent }) => textContent);
    const settledAlerts = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      return alerts();
    };
    const sent = () =>
      mocks.submitDecision.mock.calls.map(([body]) => [body.profileId, body.consentShown]);

    beforeEach(() => {
      for (const mock of Object.values(mocks)) mock.mockReset();
      mocks.submitDecision.mockResolvedValue({ redirectTo: "https://app.example.com/cb" });
    });

    it("goes from the account screen to consent for a profile that is not ready (T-E1)", async () => {
      mocks.getContext.mockResolvedValue(context());
      renderPage(SELECT);
      await accountScreen();
      await press("Continue");

      await consent();
      expect(sent()).toEqual([]);
      await press("Allow");
      await waitFor(() => expect(sent()).toEqual([["usr_1", true]]));
    });

    it("asks a second account that signed in elsewhere to check itself, once the failed read is tried again (G-L1)", async () => {
      mocks.submitDecision.mockRejectedValueOnce(refused("access_denied"));
      mocks.getContext.mockResolvedValueOnce(context());
      mocks.getContext.mockRejectedValueOnce(offline());
      mocks.getContext.mockResolvedValue(context({ profiles: [dave] }));
      renderPage(SELECT);
      await accountScreen();
      await press("Continue");
      await press("Allow");
      await press("Try again");

      await accountScreen();
      expect(screen.getByText("@dave")).toBeDefined();
      expect(alerts()).toEqual([DIFFERENT_ACCOUNT]);
      expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    });

    it("hides the second account's other profiles again, with the first's revealed (G-L1)", async () => {
      mocks.submitDecision.mockRejectedValueOnce(refused("access_denied"));
      mocks.getContext.mockResolvedValueOnce(
        context({ profiles: [alice, bob, carol], linkedProfileIds: ["usr_1", "usr_2"] }),
      );
      mocks.getContext.mockResolvedValue(
        context({ profiles: [dave, erin, finn], linkedProfileIds: ["usr_4", "usr_5"] }),
      );
      renderPage();
      await press("Show other profiles");
      pick("usr_1");
      await press("Continue");

      await waitFor(() => expect(listed()).toEqual(["usr_4", "usr_5"]));
      expect(ticked()).toEqual([]);
      expect(button("Show other profiles")).toBeDefined();
      expect(alerts()).toEqual([DIFFERENT_ACCOUNT]);
    });

    it("keeps the choice when the same account comes back with one profile more", async () => {
      mocks.submitDecision.mockRejectedValueOnce(refused("access_denied"));
      mocks.getContext.mockResolvedValueOnce(
        context({ profiles: [alice, bob], readyProfileIds: ["usr_1", "usr_2"] }),
      );
      mocks.getContext.mockRejectedValueOnce(offline());
      mocks.getContext.mockResolvedValue(context({ profiles: [alice, bob, carol] }));
      renderPage();
      await chooser();
      pick("usr_2");
      await press("Continue");
      await press("Try again");

      await chooser();
      expect(listed()).toEqual(["usr_1", "usr_2", "usr_3"]);
      expect(ticked()).toEqual(["usr_2"]);
      expect(await settledAlerts()).toEqual([]);
    });

    it("says so when a sign-in lands as another account after Back (G-L2)", async () => {
      mocks.getContext.mockResolvedValueOnce(context({ profiles: [alice, bob] }));
      mocks.getContext.mockResolvedValueOnce(context({ profiles: [alice, bob] }));
      mocks.getContext.mockResolvedValue(context({ profiles: [dave, erin] }));
      renderPage();
      await press("Use another account");
      await signInPanel();
      const late = island.finish;
      await press("Back");
      await chooser();
      pick("usr_2");

      late();

      await waitFor(() => expect(listed()).toEqual(["usr_4", "usr_5"]));
      expect(ticked()).toEqual([]);
      expect(alerts()).toEqual([DIFFERENT_ACCOUNT]);
      expect(sent()).toEqual([]);
    });

    it("leaves an answer that is out alone when a sign-in lands after Back (G-L2)", async () => {
      mocks.submitDecision.mockReturnValue(new Promise(() => {}));
      mocks.getContext.mockResolvedValue(
        context({ profiles: [alice, bob], readyProfileIds: ["usr_1", "usr_2"] }),
      );
      renderPage();
      await press("Use another account");
      await signInPanel();
      const late = island.finish;
      await press("Back");
      await chooser();
      pick("usr_2");
      await press("Continue");
      await screen.findByRole("button", { name: "Continuing…" });

      late();

      expect(await settledAlerts()).toEqual([]);
      expect(mocks.getContext).toHaveBeenCalledTimes(2);
      expect(button("Continuing…")).toBeDefined();
      expect(sent()).toEqual([["usr_2", false]]);
    });

    it.each([
      [
        "the words that asked for consent",
        () => mocks.submitDecision.mockRejectedValueOnce(refused("consent_required")),
        ["Continue"],
        /needs your OK first/,
      ],
      [
        "a failed Allow's words",
        () => mocks.submitDecision.mockRejectedValueOnce(offline()),
        ["Continue", "Allow"],
        /couldn't connect/,
      ],
    ])("leaves %s behind when Change opens the chooser (G-L3)", async (_, fail, steps, words) => {
      fail();
      mocks.getContext.mockResolvedValue(
        context({
          profiles: [alice, bob],
          readyProfileIds: steps.length === 1 ? ["usr_1", "usr_2"] : [],
        }),
      );
      renderPage();
      await chooser();
      pick("usr_2");
      for (const step of steps) {
        // eslint-disable-next-line no-await-in-loop -- one press after the other
        await press(step);
      }
      expect((await screen.findByRole("alert")).textContent).toMatch(words);

      await press("Change");

      await chooser();
      expect(await settledAlerts()).toEqual([]);
    });

    it.each([
      ["login_required", "a sign-in whose session did not hold (G-L3)", true],
      ["consent_required", "a session that has ended (T-E3)", false],
    ] as const)("says nothing of accounts when %s meets %s", async (code, _, signsIn) => {
      mocks.submitDecision.mockRejectedValueOnce(refused(code));
      mocks.getContext.mockResolvedValueOnce(
        context({ profiles: [alice, bob], readyProfileIds: ["usr_1", "usr_2"] }),
      );
      mocks.getContext.mockResolvedValue(signedOut());
      renderPage();
      await chooser();
      pick("usr_2");
      await press("Continue");
      if (signsIn) fireEvent.click(await signInPanel());

      await waitFor(() => expect(mocks.getContext).toHaveBeenCalledTimes(2));
      await signInPanel();
      expect(await settledAlerts()).toEqual([]);
      expect(sent()).toHaveLength(1);
    });

    it("sends no held answer for a profile the same account no longer has", async () => {
      mocks.submitDecision.mockRejectedValueOnce(refused("login_required"));
      mocks.getContext.mockResolvedValueOnce(
        context({ profiles: [alice, bob, carol], readyProfileIds: ["usr_1", "usr_2", "usr_3"] }),
      );
      mocks.getContext.mockResolvedValue(context({ profiles: [alice, bob] }));
      renderPage();
      await chooser();
      pick("usr_3");
      await press("Continue");
      fireEvent.click(await signInPanel());

      await chooser();
      expect(ticked()).toEqual([]);
      expect(await settledAlerts()).toEqual([]);
      expect(sent()).toHaveLength(1);
    });

    it("forgets a refusal once another account has been shown (T-E3)", async () => {
      mocks.submitDecision.mockRejectedValueOnce(refused("consent_required"));
      mocks.getContext.mockResolvedValueOnce(
        context({ profiles: [alice, bob], readyProfileIds: ["usr_1", "usr_2"] }),
      );
      mocks.getContext.mockResolvedValueOnce(context({ profiles: [dave, erin] }));
      mocks.getContext.mockResolvedValueOnce(context({ profiles: [dave, erin] }));
      mocks.getContext.mockResolvedValue(context({ profiles: [alice, bob] }));
      renderPage();
      await chooser();
      pick("usr_2");
      await press("Continue");
      await waitFor(() => expect(alerts()).toEqual([DIFFERENT_ACCOUNT]));
      await press("Use another account");
      await press("Back");

      await chooser();
      expect(listed()).toEqual(["usr_4", "usr_5"]);
      expect(await settledAlerts()).toEqual([]);

      await press("Use another account");
      fireEvent.click(await signInPanel());
      await chooser();
      await press("Use another account");
      await press("Back");

      await waitFor(() => expect(mocks.getContext).toHaveBeenCalledTimes(5));
      await chooser();
      expect(listed()).toEqual(["usr_1", "usr_2"]);
      expect(await settledAlerts()).toEqual([]);
    });

    it("goes to consent when the answer sent again after a sign-in needs one (T-E2)", async () => {
      mocks.submitDecision.mockRejectedValueOnce(refused("login_required"));
      mocks.submitDecision.mockRejectedValueOnce(refused("consent_required"));
      mocks.getContext.mockResolvedValue(
        context({ profiles: [alice, bob], readyProfileIds: ["usr_1", "usr_2"] }),
      );
      renderPage();
      await chooser();
      pick("usr_2");
      await press("Continue");
      fireEvent.click(await signInPanel());

      await consent();
      expect(screen.getByText("@bob")).toBeDefined();
      await press("Allow");
      await waitFor(() =>
        expect(sent()).toEqual([
          ["usr_2", false],
          ["usr_2", false],
          ["usr_2", true],
        ]),
      );
    });

    it("shows another account's consent, not a chooser, when the app is on for one of its two (T-E4)", async () => {
      mocks.submitDecision.mockRejectedValueOnce(refused("login_required"));
      mocks.getContext.mockResolvedValueOnce(
        context({ profiles: [alice, bob], readyProfileIds: ["usr_1", "usr_2"] }),
      );
      mocks.getContext.mockResolvedValue(
        context({ profiles: [dave, erin], linkedProfileIds: ["usr_5"] }),
      );
      renderPage();
      await chooser();
      pick("usr_2");
      await press("Continue");
      fireEvent.click(await signInPanel());

      await consent();
      expect(screen.getByText("@erin")).toBeDefined();
      expect(screen.queryByRole("heading", { name: "Choose a profile" })).toBeNull();
    });

    it("puts the profiles it adds under the ones already listed (T-U2)", async () => {
      mocks.getContext.mockResolvedValue(
        context({ profiles: [alice, bob, carol], linkedProfileIds: ["usr_1", "usr_3"] }),
      );
      renderPage();
      await chooser();
      expect(listed()).toEqual(["usr_1", "usr_3"]);

      await press("Show other profiles");

      await waitFor(() => expect(listed()).toEqual(["usr_1", "usr_3", "usr_2"]));
    });

    it("keeps every row listed as the tick moves, once the app is on for a second profile", async () => {
      mocks.submitDecision.mockRejectedValueOnce(refused("access_denied"));
      const three = [alice, bob, carol];
      const chooseProfile = true;
      mocks.getContext.mockResolvedValueOnce(
        context({
          profiles: three,
          linkedProfileIds: ["usr_1"],
          chooseProfile,
          readyProfileIds: three.map(({ id }) => id),
        }),
      );
      mocks.getContext.mockResolvedValue(
        context({ profiles: three, linkedProfileIds: ["usr_1", "usr_2"], chooseProfile }),
      );
      renderPage();
      await chooser();
      pick("usr_3");
      await press("Continue");
      await waitFor(() => expect(mocks.getContext).toHaveBeenCalledTimes(2));
      await chooser();
      expect(ticked()).toEqual(["usr_3"]);

      pick("usr_1");

      await waitFor(() => expect(ticked()).toEqual(["usr_1"]));
      expect(listed()).toEqual(["usr_1", "usr_2", "usr_3"]);
      expect(screen.queryByRole("button", { name: "Show other profiles" })).toBeNull();
    });

    it("leaves a failed Cancel's words behind on the way to consent (T-S1)", async () => {
      mocks.decline.mockRejectedValue(offline());
      mocks.getContext.mockResolvedValue(context({ profiles: [alice, bob] }));
      renderPage();
      await chooser();
      await press("Cancel");
      await screen.findByRole("alert");
      pick("usr_2");
      await press("Continue");

      await consent();
      expect(await settledAlerts()).toEqual([]);
    });

    it("lists no more profiles while an answer is out (T-S4)", async () => {
      mocks.submitDecision.mockReturnValue(new Promise(() => {}));
      mocks.getContext.mockResolvedValue(
        context({ profiles: [alice, bob, carol], linkedProfileIds: ["usr_1", "usr_2"] }),
      );
      renderPage();
      await chooser();
      pick("usr_2");
      await press("Continue");
      await screen.findByRole("button", { name: "Continuing…" });

      expect(button("Show other profiles").disabled).toBe(true);
    });
  });

  describe("an account whose deletion is pending", () => {
    const pending = () => context({ pendingDeletion: true, linkedProfileIds: [] });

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

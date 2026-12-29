import { AuthorizeError, type AuthorizeContext, type PublicProfile } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getContext: vi.fn(),
  submitDecision: vi.fn(),
  decline: vi.fn(),
}));
const panel = vi.hoisted(() => ({ finish: () => {}, keep: () => {} }));

vi.mock("../../src/lib/authorize", () => ({ authorizeClient: mocks }));
vi.mock("../../src/components/AuthorizeSignIn", () => ({
  AuthorizeSignIn: (props: { onSuccess: () => void }) => {
    panel.finish = () => props.onSuccess();
    return (
      <button type="button" onClick={() => props.onSuccess()}>
        finish sign-in
      </button>
    );
  },
}));
vi.mock("../../src/components/AuthorizeDeletionWindow", () => ({
  AuthorizeDeletionWindow: (props: {
    app: { back: () => Promise<void> };
    onKept: (pressed: boolean) => void;
    onSignedOut: () => void;
  }) => {
    panel.keep = () => props.onKept(true);
    return (
      <>
        <button type="button" onClick={() => void props.app.back().catch(() => undefined)}>
          back to the app
        </button>
        <button type="button" onClick={() => props.onSignedOut()}>
          sign out
        </button>
        <button type="button" onClick={() => props.onKept(true)}>
          keep
        </button>
        <button type="button" onClick={() => props.onKept(false)}>
          kept elsewhere
        </button>
      </>
    );
  },
}));

import { AuthorizePage } from "../../src/pages/AuthorizePage";

const REQUEST_ID = "oar_0123456789ab";
const REDIRECT = "https://app.example.com/cb?code=abc";
const DIFFERENT_ACCOUNT = "You signed in as a different account — check this before continuing.";
const NEEDS_OK = "This app needs your OK first.";
const OFFLINE = "We couldn't connect.";
const CHECKING = "Checking this request…";
const SIGNING_IN = "Signing you in…";

const profile = (n: number, handle: string): PublicProfile => ({
  id: `usr_${n}`,
  handle,
  email: "alice@example.com",
  displayName: handle[0]!.toUpperCase() + handle.slice(1),
  avatarUrl: null,
});

const [alice, bob, dave] = ["alice", "bob", "dave"].map((handle, index) =>
  profile(index + 1, handle),
) as [PublicProfile, PublicProfile, PublicProfile];

interface Account {
  profiles: PublicProfile[];
  on?: PublicProfile[];
  firstParty?: boolean;
  choose?: boolean;
  ready?: PublicProfile[];
  pendingDeletion?: boolean;
}

function context(account: Account): AuthorizeContext {
  const on = account.on ?? [];
  const firstParty = account.firstParty ?? true;
  const ready = account.ready ?? (firstParty ? account.profiles : on);
  return {
    client: {
      clientId: "cli_abc",
      name: "Kite",
      logoUrl: null,
      firstParty,
      redirectDomain: "kite.example",
    },
    scopes: ["openid", "profile"],
    signedIn: true,
    pendingDeletion: account.pendingDeletion ?? false,
    profiles: account.profiles,
    linkedProfileIds: on.map(({ id }) => id),
    mainProfileId: account.profiles[0]?.id ?? null,
    chooseProfile: account.choose ?? (account.profiles.length > 1 && on.length !== 1),
    readyProfileIds: ready.map(({ id }) => id),
  };
}

const signedOut = (firstParty = true): AuthorizeContext => ({
  ...context({ profiles: [], firstParty }),
  signedIn: false,
});
const pending = (account: Account) => context({ ...account, pendingDeletion: true, ready: [] });

function open(reason = "login") {
  const auth = {
    sessionError: () => undefined,
    session: () => null,
    profiles: () => null,
    profilesError: () => undefined,
    activeProfileId: () => null,
  };
  renderAt(
    `/authorize?request=${REQUEST_ID}&reason=${reason}`,
    [{ path: "/authorize", component: AuthorizePage }],
    {
      wrapper: (props) => (
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext the page reads
        <AuthContext value={auth as any}>{props.children}</AuthContext>
      ),
    },
  );
}

const reads = (...contexts: (AuthorizeContext | Error | Promise<AuthorizeContext>)[]) => {
  const last = contexts.pop()!;
  for (const next of contexts) {
    if (next instanceof Error) mocks.getContext.mockRejectedValueOnce(next);
    else mocks.getContext.mockReturnValueOnce(Promise.resolve(next));
  }
  mocks.getContext.mockImplementation(() => Promise.resolve(last));
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}

const account = () => screen.findByRole("heading", { name: "Signed in as" });
const chooser = () => screen.findByRole("heading", { name: "Choose a profile" });
const consent = () => screen.findByRole("button", { name: "Allow" });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const pressed = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }));
const finishSignIn = () => pressed("finish sign-in");
const buttons = () => screen.queryAllByRole("button").map((button) => button.textContent);
const radios = () => screen.queryAllByRole<HTMLInputElement>("radio");
const ticked = () => radios().flatMap((radio) => (radio.checked ? [radio.value] : []));
const pick = (who: PublicProfile) =>
  fireEvent.click(radios().find((radio) => radio.value === who.id)!);
const alertText = async () => (await screen.findByRole("alert")).textContent;
const sent = () => mocks.submitDecision.mock.calls.map(([body]) => body as unknown);
const answer = (who: PublicProfile, consentShown = false) => ({
  requestId: REQUEST_ID,
  profileId: who.id,
  approved: true,
  consentShown,
});
const refused = (code: "consent_required" | "login_required") =>
  new AuthorizeError(code, 400, "PLANTED server text");
const offline = () => new AuthorizeError("unknown", 0, "PLANTED no answer");
const landed = () => waitFor(() => expect(assign).toHaveBeenCalledWith(REDIRECT));
const quiet = () => new Promise((resolve) => setTimeout(resolve, 20));

let assign: ReturnType<typeof vi.fn>;
let watch: MutationObserver | undefined;

function drawnFromNow() {
  const drawn: string[] = [];
  const file = (records: MutationRecord[]) => {
    for (const { addedNodes } of records) {
      for (const node of addedNodes) {
        if (!(node instanceof Element)) continue;
        const inside = [...node.querySelectorAll("button")];
        for (const button of node.matches("button") ? [node, ...inside] : inside) {
          drawn.push(button.textContent);
        }
      }
    }
  };
  watch = new MutationObserver(file);
  watch.observe(document.body, { childList: true, subtree: true });
  return () => {
    file(watch!.takeRecords());
    return drawn;
  };
}

beforeEach(() => {
  assign = vi.fn();
  vi.stubGlobal("location", {
    assign,
    href: "http://localhost/authorize",
    origin: "http://localhost",
  });
  mocks.submitDecision.mockResolvedValue({ redirectTo: REDIRECT });
});

afterEach(() => {
  watch?.disconnect();
  watch = undefined;
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const mock of Object.values(mocks)) mock.mockReset();
});

describe("our own app with nothing to choose, answered with no button drawn", () => {
  it.each([
    { name: "one profile, the app off", profiles: [alice], on: [], as: alice },
    { name: "two profiles, the app on for the second", profiles: [alice, bob], on: [bob], as: bob },
  ])("after a sign-in: $name", async ({ profiles, on, as }) => {
    reads(signedOut(), context({ profiles, on }));
    open();
    await screen.findByText("finish sign-in");
    const drawn = drawnFromNow();
    press("finish sign-in");

    await landed();
    expect(sent()).toEqual([answer(as)]);
    expect(drawn()).toEqual([]);
  });

  it.each(["create", "login"])(
    "reason=%s with a session already there: nothing before the panel, then at once",
    async (reason) => {
      reads(context({ profiles: [alice] }));
      open(reason);
      await screen.findByText("finish sign-in");
      await quiet();
      expect(sent()).toEqual([]);
      const drawn = drawnFromNow();
      press("finish sign-in");

      await landed();
      expect(sent()).toEqual([answer(alice)]);
      expect(drawn()).toEqual([]);
    },
  );

  it("after Use another account", async () => {
    reads(context({ profiles: [alice] }), context({ profiles: [dave] }));
    open("select_account");
    await account();
    press("Use another account");
    await screen.findByText("finish sign-in");
    const drawn = drawnFromNow();
    press("finish sign-in");

    await landed();
    expect(sent()).toEqual([answer(dave)]);
    expect(drawn()).toEqual([]);
  });

  it.each([
    { name: "one profile", profiles: [alice], on: [], as: alice },
    { name: "two profiles, the app on for the second", profiles: [alice, bob], on: [bob], as: bob },
  ])("after Keep my account: $name", async ({ profiles, on, as }) => {
    reads(pending({ profiles, on }), context({ profiles, on }));
    open("consent");
    await screen.findByText("keep");
    const drawn = drawnFromNow();
    press("keep");

    await landed();
    expect(sent()).toEqual([answer(as)]);
    expect(drawn()).toEqual([]);
  });
});

describe("nothing is sent by itself", () => {
  it.each([
    {
      name: "a third-party app, on for the one profile",
      read: context({ profiles: [alice], on: [alice], firstParty: false }),
    },
    {
      name: "an app of ours that asked for consent",
      read: context({ profiles: [alice], on: [alice], ready: [] }),
    },
    {
      name: "two profiles, none on, and no choice asked for",
      read: context({ profiles: [alice, bob], choose: false }),
    },
    {
      name: "one profile, and a choice asked for",
      read: context({ profiles: [alice], choose: true }),
    },
  ])("$name: consent", async ({ read }) => {
    reads(signedOut(), read);
    open();
    await finishSignIn();

    await consent();
    await quiet();
    expect(sent()).toEqual([]);
  });

  it("several profiles to choose from: the chooser", async () => {
    reads(signedOut(), context({ profiles: [alice, bob] }));
    open();
    await finishSignIn();

    await chooser();
    await quiet();
    expect(sent()).toEqual([]);
  });

  it("the account's deletion is pending, whatever else the read says: the deletion screen", async () => {
    reads(signedOut(), context({ profiles: [alice], pendingDeletion: true }));
    open();
    await finishSignIn();

    await screen.findByText("keep");
    await quiet();
    expect(sent()).toEqual([]);
  });

  it("Change was open, and the same account signed in again: the chooser", async () => {
    reads(context({ profiles: [alice, bob], on: [bob] }));
    open("consent");
    await consent();
    press("Change");
    await chooser();
    press("Use another account");
    await finishSignIn();

    await chooser();
    await quiet();
    expect(ticked()).toEqual([bob.id]);
    expect(sent()).toEqual([]);
  });

  it("a Cancel is still out as the sign-in lands: the account, busy cancelling", async () => {
    mocks.decline.mockReturnValue(new Promise(() => {}));
    reads(signedOut(), context({ profiles: [alice] }));
    open();
    await screen.findByText("finish sign-in");
    press("Cancel");
    await finishSignIn();

    await account();
    await quiet();
    expect(screen.getByRole("button", { name: "Cancelling…" })).toBeDefined();
    expect(sent()).toEqual([]);
  });

  it("a Cancel fails while the sign-in's read is out: the account, and why", async () => {
    const declined = deferred<never>();
    const read = deferred<AuthorizeContext>();
    mocks.decline.mockReturnValue(declined.promise);
    reads(signedOut(), read.promise, context({ profiles: [alice] }));
    open();
    await screen.findByText("finish sign-in");
    press("Cancel");
    await finishSignIn();
    declined.reject(offline());
    await quiet();
    read.resolve(context({ profiles: [alice] }));

    await account();
    await quiet();
    expect(await alertText()).toContain(OFFLINE);
    expect(sent()).toEqual([]);
  });

  it("a Cancel had failed before the sign-in: the account", async () => {
    mocks.decline.mockRejectedValue(offline());
    reads(signedOut(), context({ profiles: [alice] }));
    open();
    await screen.findByText("finish sign-in");
    press("Cancel");
    expect(await alertText()).toContain(OFFLINE);
    await finishSignIn();

    await account();
    await quiet();
    expect(sent()).toEqual([]);
  });

  it("the sign-in lands after Back: the account Back went to", async () => {
    reads(context({ profiles: [alice] }));
    open("select_account");
    await account();
    press("Use another account");
    await screen.findByText("finish sign-in");
    const late = panel.finish;
    press("Back");
    late();

    await account();
    await quiet();
    expect(sent()).toEqual([]);
  });

  it("the read after the sign-in failed, and Try again got it: the account", async () => {
    reads(signedOut(), offline(), context({ profiles: [alice] }));
    open();
    await finishSignIn();
    await pressed("Try again");

    await account();
    await quiet();
    expect(sent()).toEqual([]);
  });

  it("Keep my account, when the app asked which account: the account", async () => {
    reads(pending({ profiles: [alice] }), context({ profiles: [alice] }));
    open("select_account");
    await pressed("keep");

    await account();
    await quiet();
    expect(sent()).toEqual([]);
  });

  it("Keep my account, and the browser now holds another: the account, and a notice", async () => {
    reads(pending({ profiles: [alice] }), context({ profiles: [dave] }));
    open("consent");
    await pressed("keep");

    await account();
    await quiet();
    expect(await alertText()).toContain(DIFFERENT_ACCOUNT);
    expect(sent()).toEqual([]);
  });

  it("the deletion was cancelled elsewhere and nothing was pressed here: the account", async () => {
    reads(pending({ profiles: [alice] }), context({ profiles: [alice] }));
    open("consent");
    await pressed("kept elsewhere");

    await account();
    await quiet();
    expect(sent()).toEqual([]);
  });

  it("a slow Keep lands once another account is wanted: the sign-in, left as it is", async () => {
    reads(pending({ profiles: [alice] }), context({ profiles: [alice] }));
    open("consent");
    await pressed("kept elsewhere");
    await account();
    press("Use another account");
    const form = await screen.findByRole("button", { name: "finish sign-in" });
    panel.keep();

    await quiet();
    expect(sent()).toEqual([]);
    expect(form.isConnected).toBe(true);
    expect(screen.getByText("Sign in with the account you want to use.")).toBeTruthy();
  });

  it.each(["Keep my account", "Sign out and a new sign-in"])(
    "Back to the app failed on the deletion screen, then %s: the account",
    async (then) => {
      mocks.decline.mockRejectedValue(offline());
      const live = context({ profiles: [alice] });
      reads(
        pending({ profiles: [alice] }),
        ...(then === "Keep my account" ? [live] : [signedOut(), live]),
      );
      open("consent");
      await pressed("back to the app");
      await quiet();
      if (then === "Keep my account") press("keep");
      else {
        press("sign out");
        await finishSignIn();
      }

      await account();
      await quiet();
      expect(mocks.decline).toHaveBeenCalledOnce();
      expect(sent()).toEqual([]);
    },
  );

  it("a Cancel failed before a sign-in to an account being deleted, then Keep: the account", async () => {
    mocks.decline.mockRejectedValue(offline());
    reads(signedOut(), pending({ profiles: [alice] }), context({ profiles: [alice] }));
    open();
    await screen.findByText("finish sign-in");
    press("Cancel");
    expect(await alertText()).toContain(OFFLINE);
    await finishSignIn();
    await pressed("keep");

    await account();
    await quiet();
    expect(sent()).toEqual([]);
  });

  it("a Cancel failed on Please sign in again: our own app's answer is not repeated", async () => {
    mocks.submitDecision.mockRejectedValueOnce(refused("login_required"));
    mocks.decline.mockRejectedValue(offline());
    reads(signedOut(), context({ profiles: [alice] }));
    open();
    await finishSignIn();
    await screen.findByText("Please sign in again to continue.");
    press("Cancel");
    await waitFor(async () => expect(await alertText()).toContain(OFFLINE));
    await finishSignIn();

    await account();
    await quiet();
    expect(sent()).toEqual([answer(alice)]);
  });

  it("a Cancel failed on Please sign in again: a third party's Allow is not repeated", async () => {
    mocks.submitDecision.mockRejectedValueOnce(refused("login_required"));
    mocks.decline.mockRejectedValue(offline());
    reads(context({ profiles: [alice], firstParty: false }));
    open("consent");
    fireEvent.click(await consent());
    await screen.findByText("Please sign in again to continue.");
    press("Cancel");
    await waitFor(async () => expect(await alertText()).toContain(OFFLINE));
    await finishSignIn();

    await consent();
    await quiet();
    expect(sent()).toEqual([answer(alice, true)]);
  });
});

describe("an answer sent by itself that does not get through", () => {
  const offlineOnce = async (read: AuthorizeContext) => {
    mocks.submitDecision.mockRejectedValueOnce(offline());
    reads(signedOut(), read);
    open();
    await finishSignIn();
    expect(await alertText()).toContain(OFFLINE);
  };

  it("one profile: the account says so, and Continue sends it again", async () => {
    await offlineOnce(context({ profiles: [alice] }));
    await account();
    expect(buttons()).toEqual(["Continue", "Use another account", "Cancel"]);
    press("Continue");

    await landed();
    expect(sent()).toEqual([answer(alice), answer(alice)]);
  });

  it("several: the chooser, and another profile ticked there is not answered over", async () => {
    await offlineOnce(context({ profiles: [alice, bob], on: [bob] }));
    await chooser();
    expect(ticked()).toEqual([bob.id]);
    pick(alice);
    press("Use another account");
    await finishSignIn();

    await chooser();
    await quiet();
    expect(ticked()).toEqual([alice.id]);
    expect(sent()).toEqual([answer(bob)]);
  });

  it("Use another account then Back: the account, never Allow", async () => {
    await offlineOnce(context({ profiles: [alice] }));
    const drawn = drawnFromNow();
    press("Use another account");
    await pressed("Back");

    await account();
    expect(drawn()).not.toContain("Allow");
    expect(sent()).toEqual([answer(alice)]);
  });

  it("a Cancel that failed is taken back by Use another account", async () => {
    mocks.decline.mockRejectedValue(offline());
    await offlineOnce(context({ profiles: [alice] }));
    press("Cancel");
    await waitFor(() => expect(mocks.decline).toHaveBeenCalledOnce());
    await screen.findByRole("button", { name: "Cancel" });
    press("Use another account");
    await finishSignIn();

    await landed();
    expect(sent()).toEqual([answer(alice), answer(alice)]);
  });

  it("a Cancel that failed is taken back by Continue, whose answer is then repeated", async () => {
    mocks.decline.mockRejectedValue(offline());
    await offlineOnce(context({ profiles: [alice] }));
    press("Cancel");
    await waitFor(() => expect(mocks.decline).toHaveBeenCalledOnce());
    await screen.findByRole("button", { name: "Cancel" });
    mocks.submitDecision.mockRejectedValueOnce(refused("login_required"));
    press("Continue");
    await screen.findByText("Please sign in again to continue.");
    await finishSignIn();

    await landed();
    expect(sent()).toEqual([answer(alice), answer(alice), answer(alice)]);
  });

  it("osn-api wants a consent: Allow, for that profile", async () => {
    mocks.submitDecision.mockRejectedValueOnce(refused("consent_required"));
    reads(signedOut(), context({ profiles: [alice, bob], on: [bob] }));
    open();
    await finishSignIn();

    await consent();
    expect(await alertText()).toContain(NEEDS_OK);
    expect(screen.getByText("@bob")).toBeDefined();
    expect(sent()).toEqual([answer(bob)]);
  });

  it("the account changed since the page read it: read again, and nothing answered for the other", async () => {
    mocks.submitDecision.mockRejectedValueOnce(new AuthorizeError("access_denied", 403, "PLANTED"));
    reads(signedOut(), context({ profiles: [alice] }), context({ profiles: [dave] }));
    open();
    await finishSignIn();

    await account();
    await quiet();
    expect(await alertText()).toContain(DIFFERENT_ACCOUNT);
    expect(screen.getByText("@dave")).toBeDefined();
    expect(sent()).toEqual([answer(alice)]);
  });

  it("osn-api wants a fresh sign-in: repeated once the same account makes it", async () => {
    mocks.submitDecision.mockRejectedValueOnce(refused("login_required"));
    reads(signedOut(), context({ profiles: [alice] }));
    open();
    await finishSignIn();
    await screen.findByText("Please sign in again to continue.");
    await finishSignIn();

    await landed();
    expect(sent()).toEqual([answer(alice), answer(alice)]);
  });

  it("osn-api wants a fresh sign-in, and another account makes it: the account, and a notice", async () => {
    mocks.submitDecision.mockRejectedValueOnce(refused("login_required"));
    reads(signedOut(), context({ profiles: [alice] }), context({ profiles: [dave] }));
    open();
    await finishSignIn();
    await screen.findByText("Please sign in again to continue.");
    await finishSignIn();

    await account();
    await quiet();
    expect(await alertText()).toContain(DIFFERENT_ACCOUNT);
    expect(sent()).toEqual([answer(alice)]);
  });
});

describe("an answer that is slow", () => {
  it("shows the app and the request being checked for as long as it takes, and no button", async () => {
    mocks.submitDecision.mockReturnValue(new Promise(() => {}));
    reads(signedOut(), context({ profiles: [alice] }));
    open();
    await screen.findByText("finish sign-in");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    press("finish sign-in");
    await vi.advanceTimersByTimeAsync(0);
    expect(sent()).toEqual([answer(alice)]);

    await vi.advanceTimersByTimeAsync(1_900);
    expect(screen.getByText(SIGNING_IN)).toBeDefined();
    expect(buttons()).toEqual([]);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(screen.getByRole("heading", { level: 1, name: "Kite" })).toBeDefined();
    expect(screen.getByText(SIGNING_IN)).toBeDefined();
    expect(buttons()).toEqual([]);
  });

  it.each([
    ["finish sign-in", signedOut()],
    ["keep", pending({ profiles: [alice] })],
  ])("after %s, keeps the app's name on screen while the tab leaves", async (button, first) => {
    reads(first, context({ profiles: [alice] }));
    open("consent");
    await pressed(button);

    expect(await screen.findByText("Taking you back…")).toBeDefined();
    await quiet();
    expect(screen.getByRole("heading", { level: 1, name: "Kite" })).toBeDefined();
    expect(buttons()).toEqual([]);
  });

  it.each([
    ["our own app's name", true, ["Kite"]],
    ["no third-party app's name", false, []],
  ])("shows %s while the account is read after a sign-in", async (_, firstParty, names) => {
    reads(signedOut(firstParty), new Promise(() => {}));
    open();
    await finishSignIn();

    expect(await screen.findByText(firstParty ? SIGNING_IN : CHECKING)).toBeDefined();
    const headings = screen.queryAllByRole("heading", { level: 1 });
    expect(headings.map((heading) => heading.textContent)).toEqual(names);
  });

  it("asks for nothing in the tab's title or out loud until it fails", async () => {
    const out = deferred<never>();
    mocks.submitDecision.mockReturnValue(out.promise);
    reads(signedOut(), context({ profiles: [alice] }));
    open();
    await screen.findByText("finish sign-in");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    press("finish sign-in");
    await vi.advanceTimersByTimeAsync(2_100);
    expect(document.title).toBe("Signing you in · Musubi");
    expect(screen.getByRole("status").textContent).toBe("Signing you in.");

    out.reject(offline());
    await vi.advanceTimersByTimeAsync(0);
    expect(buttons()).toContain("Continue");
    expect(document.title).toBe("Choose an account · Musubi");
    expect(screen.getByRole("status").textContent).toBe("Check the account to use.");
  });

  it("is not cut short by the wait of one that failed", async () => {
    mocks.submitDecision.mockRejectedValueOnce(offline());
    mocks.submitDecision.mockReturnValue(new Promise(() => {}));
    reads(signedOut(), context({ profiles: [alice] }));
    open();
    await screen.findByText("finish sign-in");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    press("finish sign-in");
    await vi.advanceTimersByTimeAsync(1_500);
    expect(screen.getByRole("alert").textContent).toContain(OFFLINE);
    press("Use another account");
    await vi.advanceTimersByTimeAsync(0);
    press("finish sign-in");
    await vi.advanceTimersByTimeAsync(1_000);

    expect(sent()).toEqual([answer(alice), answer(alice)]);
    expect(screen.getByText(SIGNING_IN)).toBeDefined();
    expect(buttons()).toEqual([]);
  });

  it("shows the same when it repeats one after a fresh sign-in", async () => {
    mocks.submitDecision.mockRejectedValueOnce(refused("login_required"));
    mocks.submitDecision.mockReturnValue(new Promise(() => {}));
    reads(signedOut(), context({ profiles: [alice] }));
    open();
    await finishSignIn();
    await screen.findByText("Please sign in again to continue.");
    await finishSignIn();

    await waitFor(() => expect(sent()).toEqual([answer(alice), answer(alice)]));
    expect(screen.getByRole("heading", { level: 1, name: "Kite" })).toBeDefined();
    expect(screen.getByText(SIGNING_IN)).toBeDefined();
    expect(buttons()).toEqual([]);
  });
});

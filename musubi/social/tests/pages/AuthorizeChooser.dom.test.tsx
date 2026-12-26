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

vi.mock("../../src/lib/authorize", () => ({ authorizeClient: mocks }));
vi.mock("../../src/components/AuthorizeSignIn", () => ({
  AuthorizeSignIn: (props: { onSuccess: () => void }) => (
    <button type="button" onClick={() => props.onSuccess()}>
      finish sign-in
    </button>
  ),
}));

import { AuthorizePage } from "../../src/pages/AuthorizePage";

const REQUEST_ID = "oar_0123456789ab";
const SELECT = "&reason=select_account";
const REDIRECT = "https://app.example.com/cb?code=abc";
const DIFFERENT_ACCOUNT = "You signed in as a different account — check this before continuing.";
const NEEDS_OK = "This app needs your OK first.";
const ADDS_ANOTHER = "Picking one it doesn't know adds another.";

const profile = (n: number, handle: string): PublicProfile => ({
  id: `usr_${n}`,
  handle,
  email: "alice@example.com",
  displayName: handle[0]!.toUpperCase() + handle.slice(1),
  avatarUrl: null,
});

const [alice, bob, carol, dave, erin, finn] = ["alice", "bob", "carol", "dave", "erin", "finn"].map(
  (handle, index) => profile(index + 1, handle),
) as [PublicProfile, PublicProfile, PublicProfile, PublicProfile, PublicProfile, PublicProfile];

interface Account {
  profiles: PublicProfile[];
  on?: PublicProfile[];
  firstParty?: boolean;
  choose?: boolean;
  ready?: PublicProfile[];
}

function context(account: Account): AuthorizeContext {
  const on = account.on ?? [];
  const firstParty = account.firstParty ?? false;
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
    pendingDeletion: false,
    profiles: account.profiles,
    linkedProfileIds: on.map(({ id }) => id),
    mainProfileId: account.profiles[0]?.id ?? null,
    chooseProfile: account.choose ?? (account.profiles.length > 1 && on.length !== 1),
    readyProfileIds: ready.map(({ id }) => id),
  };
}

function open(search = "") {
  const auth = {
    sessionError: () => undefined,
    session: () => null,
    profiles: () => null,
    profilesError: () => undefined,
    activeProfileId: () => null,
  };
  renderAt(
    `/authorize?request=${REQUEST_ID}${search}`,
    [{ path: "/authorize", component: AuthorizePage }],
    {
      wrapper: (props) => (
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext the page reads
        <AuthContext value={auth as any}>{props.children}</AuthContext>
      ),
    },
  );
}

const chooser = () => screen.findByRole("heading", { name: "Choose a profile" });
const consent = () => screen.findByRole("button", { name: "Allow" });
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const radios = () => screen.queryAllByRole<HTMLInputElement>("radio");
const offered = () => radios().map((radio) => radio.value);
const ticked = () => radios().flatMap((radio) => (radio.checked ? [radio.value] : []));
const pick = (who: PublicProfile) =>
  fireEvent.click(radios().find((radio) => radio.value === who.id)!);
const press = (name: string) => fireEvent.click(button(name));
const text = () => document.querySelector("main")!.textContent;
const sent = () => mocks.submitDecision.mock.calls.map(([body]) => body as unknown);
const answer = (who: PublicProfile, consentShown: boolean) => ({
  requestId: REQUEST_ID,
  profileId: who.id,
  approved: true,
  consentShown,
});
const refused = (code: "consent_required" | "login_required") =>
  new AuthorizeError(code, 400, "PLANTED server text");
const offline = () => new AuthorizeError("unknown", 0, "PLANTED no answer");
const finishSignIn = async () => fireEvent.click(await screen.findByText("finish sign-in"));

let assign: ReturnType<typeof vi.fn>;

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
  cleanup();
  vi.unstubAllGlobals();
  for (const mock of Object.values(mocks)) mock.mockReset();
});

describe("which screen, and what is ticked", () => {
  it.each([
    { kind: "first", firstParty: true, on: [], ticks: [alice.id] },
    { kind: "third", firstParty: false, on: [], ticks: [] },
    { kind: "first", firstParty: true, on: [alice, bob], ticks: [] },
    { kind: "third", firstParty: false, on: [alice, bob], ticks: [] },
  ])(
    "a $kind-party app on for $on.length of two profiles: the chooser, $ticks ticked",
    async ({ firstParty, on, ticks }) => {
      mocks.getContext.mockResolvedValue(context({ profiles: [alice, bob], on, firstParty }));
      open();
      await chooser();

      expect(offered()).toEqual([alice.id, bob.id]);
      expect(ticked()).toEqual(ticks);
      expect(button("Continue").disabled).toBe(ticks.length === 0);
      expect(screen.queryByRole("button", { name: "Show other profiles" })).toBeNull();
    },
  );

  it.each([
    { kind: "first", firstParty: true, profiles: [alice], on: [] },
    { kind: "third", firstParty: false, profiles: [alice], on: [] },
    { kind: "first", firstParty: true, profiles: [alice, bob], on: [bob] },
    { kind: "third", firstParty: false, profiles: [alice, bob], on: [bob] },
  ])(
    "a $kind-party app on for $on.length of $profiles.length: consent, and no chooser",
    async ({ firstParty, profiles, on }) => {
      mocks.getContext.mockResolvedValue(context({ profiles, on, firstParty }));
      open();
      await consent();

      expect(screen.queryByRole("heading", { name: "Choose a profile" })).toBeNull();
      expect(radios()).toEqual([]);
    },
  );
});

describe("the profiles an app is not on for", () => {
  it("stay out of the list until Show other profiles puts them under the others", async () => {
    mocks.getContext.mockResolvedValue(
      context({ profiles: [alice, bob, carol], on: [alice, bob] }),
    );
    open();
    await chooser();
    expect(offered()).toEqual([alice.id, bob.id]);
    expect(text()).not.toContain(ADDS_ANOTHER);

    press("Show other profiles");

    await waitFor(() => expect(offered()).toEqual([alice.id, bob.id, carol.id]));
    expect(ticked()).toEqual([]);
    expect((document.activeElement as HTMLInputElement).value).toBe(carol.id);
    expect(screen.queryByRole("button", { name: "Show other profiles" })).toBeNull();
    expect(text()).toContain(ADDS_ANOTHER);
  });

  it("are none to add when the app is on for all three", async () => {
    mocks.getContext.mockResolvedValue(
      context({ profiles: [alice, bob, carol], on: [alice, bob, carol] }),
    );
    open();
    await chooser();

    expect(offered()).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Show other profiles" })).toBeNull();
    expect(text()).not.toContain(ADDS_ANOTHER);
  });

  it("are all listed once one of them is the choice Change goes back to", async () => {
    mocks.getContext.mockResolvedValue(
      context({ profiles: [alice, bob, carol], on: [alice, bob] }),
    );
    open();
    await chooser();
    press("Show other profiles");
    await waitFor(() => expect(offered()).toHaveLength(3));
    pick(carol);
    press("Continue");
    await consent();

    press("Change");
    await chooser();

    expect(offered()).toEqual([alice.id, bob.id, carol.id]);
    expect(ticked()).toEqual([carol.id]);
    expect(screen.queryByRole("button", { name: "Show other profiles" })).toBeNull();
  });
});

describe("Continue", () => {
  it("answers for a ready profile, busy on the chooser until the app is reached", async () => {
    let land!: (value: { redirectTo: string }) => void;
    mocks.submitDecision.mockReturnValue(
      new Promise((resolve) => {
        land = resolve;
      }),
    );
    mocks.getContext.mockResolvedValue(context({ profiles: [alice, bob], firstParty: true }));
    open();
    await chooser();
    pick(bob);
    press("Continue");

    const waiting = await screen.findByRole("button", { name: "Continuing…" });
    expect(waiting.getAttribute("aria-busy")).toBe("true");
    const others = screen.getAllByRole<HTMLButtonElement>("button").filter((b) => b !== waiting);
    expect(others.map((b) => [b.textContent, b.disabled])).toEqual([
      ["Use another account", true],
      ["Cancel", true],
    ]);
    expect(radios().every((radio) => radio.disabled)).toBe(true);
    fireEvent.click(waiting);
    expect(sent()).toEqual([answer(bob, false)]);

    land({ redirectTo: REDIRECT });
    await waitFor(() => expect(assign).toHaveBeenCalledWith(REDIRECT));
  });

  it("leads to consent for a profile that is not ready, and Allow says it was shown", async () => {
    mocks.getContext.mockResolvedValue(
      context({ profiles: [alice, bob], on: [alice], choose: true }),
    );
    open(SELECT);
    await chooser();
    expect(ticked()).toEqual([alice.id]);
    pick(bob);
    press("Continue");

    fireEvent.click(await consent());

    await waitFor(() => expect(sent()).toEqual([answer(bob, true)]));
  });

  it("goes back to consent with the new profile after Change, and answers nothing", async () => {
    mocks.getContext.mockResolvedValue(
      context({ profiles: [alice, bob], on: [bob], firstParty: true }),
    );
    open();
    await consent();
    press("Change");
    await chooser();
    expect(ticked()).toEqual([bob.id]);
    pick(alice);
    press("Continue");

    await consent();
    expect(screen.getByText("@alice")).toBeDefined();
    expect(sent()).toEqual([]);
  });

  it("answers from the one profile cire is given", async () => {
    mocks.getContext.mockResolvedValue(context({ profiles: [alice], firstParty: true }));
    open(SELECT);
    await screen.findByRole("heading", { name: "Signed in as" });

    expect(screen.getByText("@alice")).toBeDefined();
    expect(screen.getByText("Verified by Musubi")).toBeDefined();
    expect(radios()).toEqual([]);
    press("Continue");

    await waitFor(() => expect(sent()).toEqual([answer(alice, false)]));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(REDIRECT));
  });

  it("keeps the choice and says so when the answer does not get through", async () => {
    mocks.submitDecision.mockRejectedValue(offline());
    mocks.getContext.mockResolvedValue(context({ profiles: [alice, bob], firstParty: true }));
    open();
    await chooser();
    pick(bob);
    press("Continue");

    expect((await screen.findByRole("alert")).textContent).toContain("We couldn't connect.");
    expect(ticked()).toEqual([bob.id]);
    expect(button("Continue").disabled).toBe(false);
  });
});

describe("an answer osn-api wants a consent for", () => {
  const revokedElsewhere = () =>
    context({ profiles: [alice, bob, carol], on: [alice, bob], ready: [alice, bob] });

  it("leads to consent for the same profile, whatever the new context calls ready", async () => {
    mocks.submitDecision.mockRejectedValueOnce(refused("consent_required"));
    mocks.getContext.mockResolvedValue(revokedElsewhere());
    open();
    await chooser();
    pick(bob);
    press("Continue");

    await consent();
    expect(screen.getByText("@bob")).toBeDefined();
    expect(screen.getByRole("alert").textContent).toContain(NEEDS_OK);
    expect(mocks.getContext).toHaveBeenCalledTimes(2);
    press("Allow");
    await waitFor(() => expect(sent()).toEqual([answer(bob, false), answer(bob, true)]));
  });

  it("starts afresh when the browser now holds another account", async () => {
    mocks.submitDecision.mockRejectedValueOnce(refused("consent_required"));
    mocks.getContext.mockResolvedValueOnce(revokedElsewhere());
    mocks.getContext.mockResolvedValue(context({ profiles: [dave, erin] }));
    open();
    await chooser();
    pick(bob);
    press("Continue");

    expect((await screen.findByRole("alert")).textContent).toContain(DIFFERENT_ACCOUNT);
    await chooser();
    expect(offered()).toEqual([dave.id, erin.id]);
    expect(ticked()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(sent()).toHaveLength(1);
  });

  it("still leads to consent when the read after it fails and is tried again", async () => {
    mocks.submitDecision.mockRejectedValueOnce(refused("consent_required"));
    mocks.getContext.mockResolvedValueOnce(revokedElsewhere());
    mocks.getContext.mockRejectedValueOnce(offline());
    mocks.getContext.mockResolvedValue(revokedElsewhere());
    open();
    await chooser();
    pick(bob);
    press("Continue");
    await screen.findByText("Could not load this request");

    press("Try again");

    await consent();
    expect(screen.getByText("@bob")).toBeDefined();
    expect(screen.getByRole("alert").textContent).toContain(NEEDS_OK);
  });
});

describe("another account", () => {
  const changing = async (next: AuthorizeContext) => {
    mocks.getContext.mockResolvedValueOnce(
      context({ profiles: [alice, bob, carol], on: [alice, bob] }),
    );
    mocks.getContext.mockResolvedValue(next);
    open();
    await chooser();
    press("Show other profiles");
    await waitFor(() => expect(offered()).toHaveLength(3));
    pick(carol);
    press("Continue");
    await consent();
    press("Change");
    await chooser();
    press("Use another account");
    await finishSignIn();
  };

  it("with one profile goes from an open Change to consent, with no chooser", async () => {
    await changing(context({ profiles: [dave] }));

    await consent();
    expect(screen.getByText("@dave")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Choose a profile" })).toBeNull();
  });

  it("with several starts the chooser afresh", async () => {
    await changing(context({ profiles: [dave, erin, finn], on: [dave, erin] }));

    await waitFor(() => expect(offered()).toEqual([dave.id, erin.id]));
    expect(ticked()).toEqual([]);
    expect(button("Show other profiles")).toBeDefined();
    pick(erin);
    press("Continue");
    await waitFor(() => expect(sent()).toEqual([answer(erin, false)]));
  });

  it("not signed in to after all, Back reads the request again and starts afresh", async () => {
    mocks.getContext.mockResolvedValue(
      context({ profiles: [alice, bob, carol], on: [alice, bob] }),
    );
    open();
    await chooser();
    press("Show other profiles");
    await waitFor(() => expect(offered()).toHaveLength(3));
    pick(carol);
    press("Use another account");
    await screen.findByText("finish sign-in");

    press("Back");

    await chooser();
    expect(offered()).toEqual([alice.id, bob.id]);
    expect(ticked()).toEqual([]);
    expect(mocks.getContext).toHaveBeenCalledTimes(2);
  });
});

describe("an answer osn-api wants a fresh sign-in for", () => {
  it("goes again once from the chooser, for the same profile, as it was first sent", async () => {
    mocks.submitDecision.mockRejectedValueOnce(refused("login_required"));
    mocks.getContext.mockResolvedValue(context({ profiles: [alice, bob], firstParty: true }));
    open();
    await chooser();
    pick(bob);
    press("Continue");
    await finishSignIn();

    await waitFor(() => expect(assign).toHaveBeenCalledWith(REDIRECT));
    expect(sent()).toEqual([answer(bob, false), answer(bob, false)]);
  });

  it("is dropped when another account signs in, with the choice and the rows it saw", async () => {
    mocks.submitDecision.mockRejectedValueOnce(refused("login_required"));
    mocks.getContext.mockResolvedValueOnce(
      context({ profiles: [alice, bob, carol], on: [alice, bob], firstParty: true }),
    );
    mocks.getContext.mockResolvedValue(
      context({ profiles: [dave, erin, finn], on: [dave, erin], firstParty: true }),
    );
    open();
    await chooser();
    press("Show other profiles");
    await waitFor(() => expect(offered()).toHaveLength(3));
    pick(carol);
    press("Continue");
    await finishSignIn();

    expect(await screen.findByText(DIFFERENT_ACCOUNT)).toBeDefined();
    expect(offered()).toEqual([dave.id, erin.id]);
    expect(ticked()).toEqual([]);
    expect(sent()).toHaveLength(1);
  });

  it("is dropped without a word about accounts when the read after the sign-in fails", async () => {
    mocks.submitDecision.mockRejectedValueOnce(refused("login_required"));
    mocks.getContext.mockResolvedValueOnce(context({ profiles: [alice, bob], firstParty: true }));
    mocks.getContext.mockRejectedValueOnce(offline());
    mocks.getContext.mockResolvedValue(context({ profiles: [alice, bob], firstParty: true }));
    open();
    await chooser();
    pick(bob);
    press("Continue");
    await finishSignIn();
    await screen.findByText("Could not load this request");

    press("Try again");

    await chooser();
    expect(ticked()).toEqual([alice.id]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sent()).toHaveLength(1);
  });

  it("leaves the person on the account screen when it fails the second time", async () => {
    mocks.submitDecision.mockRejectedValueOnce(refused("login_required"));
    mocks.submitDecision.mockRejectedValueOnce(offline());
    mocks.getContext.mockResolvedValue(context({ profiles: [alice], firstParty: true }));
    open(SELECT);
    await screen.findByRole("heading", { name: "Signed in as" });
    press("Continue");
    await finishSignIn();

    expect(await screen.findByText(/We couldn't connect\./)).toBeDefined();
    expect(screen.getByRole("heading", { name: "Signed in as" })).toBeDefined();
    expect(button("Continue").disabled).toBe(false);
    expect(sent()).toEqual([answer(alice, false), answer(alice, false)]);
  });
});

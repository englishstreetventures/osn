import { OsnApiError, type OidcConnection, type PublicProfile } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import type { JSX } from "@solidjs/web";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, Errored } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PLANTED = "PLANTED server text";

const list = vi.hoisted(() => ({
  fails: false,
  revoke: vi.fn(),
  next: null as Promise<unknown> | null,
  apps: [] as unknown[],
  revokes: null as Promise<unknown> | null,
}));

vi.mock("../../src/lib/authClients", () => ({
  connectionsClient: {
    list: () =>
      list.next
        ? (() => {
            const next = list.next;
            list.next = null;
            return next;
          })()
        : list.fails
          ? Promise.reject(new OsnApiError(PLANTED, 500, "internal_error"))
          : Promise.resolve({ connections: list.apps }),
    revoke: (...args: unknown[]) => {
      list.revoke(...args);
      if (list.revokes) return list.revokes;
      return Promise.reject(new OsnApiError(PLANTED, 500, "internal_error"));
    },
  },
}));

import { ConnectedAppsSection } from "../../src/components/ConnectedAppsSection";

const app = (
  clientId: string,
  clientName: string | null,
  profileId: string,
  scope = "openid profile",
): OidcConnection => ({
  clientId,
  clientName,
  logoUrl: null,
  profileId,
  scope,
  grantedAt: 1_700_000_000,
  manageDataUrl: null,
});

const profile = (id: string, handle: string): PublicProfile => ({
  id,
  handle,
  email: "alice@example.com",
  displayName: null,
  avatarUrl: null,
});

const PULSE = app("client_1", "Pulse", "usr_1");
const PROFILES = [profile("usr_1", "alice"), profile("usr_2", "alice_work")];
const ONE = () => PROFILES.slice(0, 1);

const newSession = () => ({ accessToken: "tkn", idToken: null, expiresAt: 0, scopes: [] });

function SignedIn(props: {
  children: JSX.Element;
  session?: object;
  profiles?: () => PublicProfile[] | null;
  profilesError?: () => unknown;
}) {
  const session = props.session ?? newSession();
  const value = {
    sessionError: () => undefined,
    session: Object.assign(() => session, { state: "ready", latest: session }),
    profiles: props.profiles ?? (() => PROFILES),
    profilesError: props.profilesError ?? (() => undefined),
    mainProfileId: () => "usr_1",
  };
  return (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext the section reads
    <AuthContext value={value as any}>{props.children}</AuthContext>
  );
}

const NO_APPS = "No apps yet.";
const UNLISTED = "Another of your profiles";
const EMPTY = /haven't connected any apps/;
const FAILED = () => new OsnApiError(PLANTED, 500, "internal_error");

const groups = () =>
  screen.queryAllByRole("heading", { level: 3 }).map((heading) => {
    const group = heading.closest("section")!;
    expect(group.getAttribute("aria-labelledby")).toBe(heading.id);
    const apps = [...group.querySelectorAll("[data-app]")].map(
      (row) => row.querySelector("p")!.textContent,
    );
    const none = within(group).queryByText(NO_APPS) ? [NO_APPS] : [];
    return [heading.textContent.trim()].concat(none, apps);
  });
const names = () =>
  screen.queryAllByRole("button").map((button) => button.getAttribute("aria-label"));
const headingOf = (name: string) =>
  screen.getAllByRole("heading", { level: 3 }).find((h) => h.textContent.trim() === name)!;

function lands(left: OidcConnection[]) {
  list.revokes = Promise.resolve();
  list.revoke.mockImplementationOnce(() => {
    list.apps = left;
  });
}

async function revoke(name: string) {
  const button = await screen.findByRole("button", { name });
  button.focus();
  fireEvent.click(button);
  await waitFor(() => expect(button.isConnected).toBe(false));
}

beforeEach(() => {
  list.apps = [PULSE];
});

afterEach(() => {
  cleanup();
  list.fails = false;
  list.next = null;
  list.revokes = null;
  list.revoke.mockClear();
});

describe("<ConnectedAppsSection /> — a refused revoke", () => {
  it("names what failed in the copy map's words, without the server's text", async () => {
    render(() => (
      <SignedIn profiles={ONE}>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    fireEvent.click(await screen.findByRole("button", { name: "Revoke Pulse" }));

    const alert = await waitFor(() => screen.getByRole("alert"));
    expect(alert.textContent).toContain("Couldn't revoke Pulse.");
    expect(alert.textContent).toContain("Something went wrong on our side. Try again.");
    expect(alert.textContent).not.toContain(PLANTED);
  });

  it("names the profile too, for an app two profiles have on", async () => {
    list.apps = [app("client_2", "Kite", "usr_1"), app("client_2", "Kite", "usr_2")];
    render(() => (
      <SignedIn>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    fireEvent.click(await screen.findByRole("button", { name: "Revoke Kite for @alice_work" }));

    const alert = await waitFor(() => screen.getByRole("alert"));
    expect(alert.textContent).toContain("Couldn't revoke Kite for @alice_work.");
  });
});

describe("<ConnectedAppsSection /> — a list that fails to load", () => {
  it("says so in its own line and draws nothing else for the list", async () => {
    list.fails = true;
    let thrown: unknown;
    render(() => (
      <Errored
        fallback={(err) => {
          thrown = err();
          return <p>BOUNDARY</p>;
        }}
      >
        <SignedIn>
          <ConnectedAppsSection />
        </SignedIn>
      </Errored>
    ));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't load your connected apps.");
    expect(alert.textContent).not.toContain(PLANTED);
    expect(thrown).toBeUndefined();
    expect(screen.queryByText("BOUNDARY")).toBeNull();
    expect(screen.queryByText(/haven't connected any apps/)).toBeNull();
  });
});

describe("<ConnectedAppsSection /> — an app the read in flight removes", () => {
  it("Revoke waits for the read and sends nothing for an app that has gone", async () => {
    const session = newSession();
    const first = render(() => (
      <SignedIn session={session} profiles={ONE}>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByRole("button", { name: "Revoke Pulse" });
    first.unmount();

    let answer!: (value: unknown) => void;
    list.next = new Promise((resolve) => {
      answer = resolve;
    });
    render(() => (
      <SignedIn session={session} profiles={ONE}>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    fireEvent.click(screen.getByRole("button", { name: "Revoke Pulse" }));
    expect(await screen.findByRole("button", { name: "Revoking Pulse…" })).toBeDefined();
    answer({ connections: [] });
    await screen.findByText(/haven't connected any apps/);
    expect(list.revoke).not.toHaveBeenCalled();
  });
});

describe("<ConnectedAppsSection /> — whose each app is", () => {
  const ACCESS = "Access: identity, profile";
  const metaLines = () =>
    [...document.querySelectorAll<HTMLElement>("[data-app]")].map((row) =>
      [...row.querySelectorAll(".text-meta")].map((line) => line.textContent),
    );

  it("puts an app the second profile has on under it, and none under the main one", async () => {
    list.apps = [app("client_1", "Pulse", "usr_2")];
    render(() => (
      <SignedIn>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByText("Pulse");
    expect(groups()).toEqual([
      ["@alice Main profile", NO_APPS],
      ["@alice_work", "Pulse"],
    ]);
    expect(metaLines()).toEqual([[ACCESS]]);
    expect(names()).toEqual(["Revoke Pulse for @alice_work"]);
  });

  it("draws an account's one profile's rows with no head", async () => {
    render(() => (
      <SignedIn profiles={ONE}>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByText("Pulse");
    expect(groups()).toEqual([]);
    expect(names()).toEqual(["Revoke Pulse"]);
  });

  it("draws the empty note alone when no profile has an app on", async () => {
    list.apps = [];
    render(() => (
      <SignedIn>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByText(EMPTY);
    expect(groups()).toEqual([]);
    expect(screen.queryByText(NO_APPS)).toBeNull();
  });

  it("puts an app of a profile the list lacks in a last group, still revocable", async () => {
    list.apps = [app("client_2", "Kite", "usr_gone"), PULSE];
    list.revokes = new Promise(() => {});
    render(() => (
      <SignedIn>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByText("Pulse");
    expect(groups()).toEqual([
      ["@alice Main profile", "Pulse"],
      ["@alice_work", NO_APPS],
      [UNLISTED, "Kite"],
    ]);
    fireEvent.click(
      screen.getByRole("button", { name: "Revoke Kite for another of your profiles" }),
    );
    await waitFor(() =>
      expect(list.revoke.mock.calls).toEqual([[{ clientId: "client_2", profileId: "usr_gone" }]]),
    );
  });

  it.each([
    ["two profiles' apps under one head", "usr_2", [["Your profiles", "Pulse", "Kite"]]],
    ["one profile's apps with no head", "usr_1", []],
  ])("draws, when the profiles failed to load, %s", async (_, second, drawn) => {
    list.apps = [PULSE, app("client_2", "Kite", second)];
    render(() => (
      <SignedIn profiles={() => null} profilesError={FAILED}>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByText("Pulse");
    expect(groups()).toEqual(drawn);
    const whose = drawn.length > 0 ? " for another of your profiles" : "";
    expect(names()).toEqual([`Revoke Pulse${whose}`, `Revoke Kite${whose}`]);
  });

  it("holds the rows back while the profiles load", async () => {
    const [listed, setListed] = createSignal<PublicProfile[] | null>(null);
    const { container } = render(() => (
      <SignedIn profiles={listed}>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await waitFor(() => expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull());
    await Promise.resolve();
    expect(screen.queryByText("Pulse")).toBeNull();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();

    setListed(PROFILES);
    await screen.findByText("Pulse");
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(groups()).toHaveLength(2);
  });

  it("names what each app can see in plain words, and a scope it does not know by its own name", async () => {
    list.apps = [
      app("client_1", "Pulse", "usr_1", "openid profile email"),
      app("client_2", "Kite", "usr_1", "openid toString"),
      app("client_3", "Loom", "usr_1", ""),
    ];
    render(() => (
      <SignedIn profiles={ONE}>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByText("Pulse");
    expect(metaLines()).toEqual([
      ["Access: identity, profile, email address"],
      ["Access: identity, toString"],
      ["Access: —"],
    ]);
  });
});

describe("<ConnectedAppsSection /> — where focus goes once an app is revoked", () => {
  const KITE = app("client_2", "Kite", "usr_1");
  const KITE_WORK = app("client_2", "Kite", "usr_2");

  it("goes to the profile's heading, and the app's other row stays", async () => {
    list.apps = [KITE, KITE_WORK];
    lands([KITE]);
    render(() => (
      <SignedIn>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await revoke("Revoke Kite for @alice_work");

    expect(list.revoke.mock.calls).toEqual([[{ clientId: "client_2", profileId: "usr_2" }]]);
    expect(groups()).toEqual([
      ["@alice Main profile", "Kite"],
      ["@alice_work", NO_APPS],
    ]);
    await waitFor(() => expect(document.activeElement).toBe(headingOf("@alice_work")));
  });

  it.each([
    ["the only app of several profiles", () => PROFILES, "Revoke Pulse for @alice"],
    ["the only app of an account with one", ONE, "Revoke Pulse"],
  ])("goes to the empty note after %s", async (_, profiles, name) => {
    lands([]);
    render(() => (
      <SignedIn profiles={profiles}>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await revoke(name);
    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement!.textContent).toMatch(EMPTY);
    });
    expect(screen.queryAllByRole("heading")).toEqual([]);
  });

  it.each([
    [
      "the last app of a profile the list lacks",
      () => PROFILES,
      app("client_3", "Loom", "usr_gone"),
      "Revoke Loom for another of your profiles",
    ],
    ["one app of an account with one profile", ONE, KITE, "Revoke Kite"],
  ])("goes to the list itself after %s", async (_, profiles, gone, name) => {
    list.apps = [PULSE, gone];
    lands([PULSE]);
    render(() => (
      <SignedIn profiles={profiles}>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await revoke(name);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("group", { name: "Connected apps" })),
    );
    expect(within(document.activeElement as HTMLElement).getByText("Pulse")).toBeDefined();
  });

  it("stays where the person moved it while the revoke was out", async () => {
    list.apps = [PULSE, KITE];
    let land!: () => void;
    list.revokes = new Promise<void>((resolve) => {
      land = resolve;
    });
    render(() => (
      <SignedIn>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    const kite = await screen.findByRole("button", { name: "Revoke Kite for @alice" });
    kite.focus();
    fireEvent.click(kite);
    await waitFor(() => expect(list.revoke).toHaveBeenCalled());
    const pulse = screen.getByRole("button", { name: "Revoke Pulse for @alice" });
    pulse.focus();
    list.apps = [PULSE];
    land();
    await waitFor(() => expect(kite.isConnected).toBe(false));
    fireEvent.click(pulse);
    await waitFor(() => expect(list.revoke).toHaveBeenCalledTimes(2));
    expect(document.activeElement).toBe(pulse);
  });
});

describe("<ConnectedAppsSection /> — one app for two profiles", () => {
  const TWICE = [app("client_2", "Kite", "usr_1"), app("client_2", "Kite", "usr_2"), PULSE];

  it("names each Revoke by its app and its profile", async () => {
    list.apps = [...TWICE, app("client_2", "Kite", "usr_gone"), app("client_3", null, "usr_1")];
    render(() => (
      <SignedIn>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByText("Pulse");
    expect(names()).toEqual([
      "Revoke Kite for @alice",
      "Revoke Pulse for @alice",
      "Revoke Unknown app for @alice",
      "Revoke Kite for @alice_work",
      "Revoke Kite for another of your profiles",
    ]);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(
      names().map(() => "Revoke"),
    );
  });

  it("Revoke names the row's own profile, and only that row is busy", async () => {
    list.apps = TWICE;
    list.revokes = new Promise(() => {});
    render(() => (
      <SignedIn>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByText("Pulse");
    fireEvent.click(screen.getByRole("button", { name: "Revoke Kite for @alice_work" }));

    await waitFor(() => expect(list.revoke).toHaveBeenCalled());
    expect(list.revoke.mock.calls).toEqual([[{ clientId: "client_2", profileId: "usr_2" }]]);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Revoke",
      "Revoke",
      "Revoking…",
    ]);
    expect(names()).toEqual([
      "Revoke Kite for @alice",
      "Revoke Pulse for @alice",
      "Revoking Kite for @alice_work…",
    ]);
  });

  it("sends nothing for a row that has gone while the app stands for another profile", async () => {
    const session = newSession();
    list.apps = TWICE;
    const first = render(() => (
      <SignedIn session={session}>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByText("Pulse");
    first.unmount();

    let answer!: (value: unknown) => void;
    list.next = new Promise((resolve) => {
      answer = resolve;
    });
    render(() => (
      <SignedIn session={session}>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    fireEvent.click(screen.getByRole("button", { name: "Revoke Kite for @alice_work" }));
    expect(
      await screen.findByRole("button", { name: "Revoking Kite for @alice_work…" }),
    ).toBeDefined();
    answer({ connections: [TWICE[0], PULSE] });
    await waitFor(() =>
      expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
        "Revoke",
        "Revoke",
      ]),
    );
    expect(list.revoke).not.toHaveBeenCalled();
  });
});

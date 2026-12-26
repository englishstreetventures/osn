import { OsnApiError, type OidcConnection, type PublicProfile } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import type { JSX } from "@solidjs/web";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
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
  };
  return (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext the section reads
    <AuthContext value={value as any}>{props.children}</AuthContext>
  );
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
      <SignedIn>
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
      <SignedIn session={session}>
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
      <SignedIn session={session}>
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

describe("<ConnectedAppsSection /> — one app for two profiles", () => {
  const TWICE = [app("client_2", "Kite", "usr_1"), app("client_2", "Kite", "usr_2"), PULSE];
  const ACCESS = "Access: identity, profile";
  const UNKNOWN = "Another of your profiles";
  const metaLines = () =>
    [...document.querySelectorAll<HTMLElement>("[data-app]")].map((row) =>
      [...row.querySelectorAll(".text-meta")].map((line) => line.textContent),
    );
  const names = () =>
    screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"));

  it("says whose each row is, and nothing on the app listed once", async () => {
    list.apps = TWICE;
    render(() => (
      <SignedIn>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByText("Pulse");
    expect(metaLines()).toEqual([["@alice", ACCESS], ["@alice_work", ACCESS], [ACCESS]]);
  });

  it.each([
    [
      "the list lacks one of them",
      () => PROFILES.slice(0, 1),
      () => undefined,
      ["@alice", UNKNOWN],
    ],
    [
      "the list of profiles failed to load",
      () => null,
      () => new OsnApiError(PLANTED, 500, "internal_error"),
      [UNKNOWN, UNKNOWN],
    ],
  ])("says the row is another profile's when %s", async (_, profiles, profilesError, whose) => {
    list.apps = TWICE;
    render(() => (
      <SignedIn profiles={profiles} profilesError={profilesError}>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByText("Pulse");
    expect(metaLines()).toEqual([...whose.map((line) => [line, ACCESS]), [ACCESS]]);
  });

  it("leaves the handle's line empty while the profiles load, then fills it", async () => {
    list.apps = TWICE;
    const [listed, setListed] = createSignal<PublicProfile[] | null>(null);
    render(() => (
      <SignedIn profiles={listed}>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByText("Pulse");
    expect(metaLines()).toEqual([["\u00a0", ACCESS], ["\u00a0", ACCESS], [ACCESS]]);

    setListed(PROFILES);
    await screen.findByText("@alice_work");
    expect(metaLines()).toEqual([["@alice", ACCESS], ["@alice_work", ACCESS], [ACCESS]]);
  });

  it("names each Revoke by its app, and by its profile where the app has two rows", async () => {
    list.apps = [...TWICE, app("client_2", "Kite", "usr_gone"), app("client_3", null, "usr_1")];
    render(() => (
      <SignedIn>
        <ConnectedAppsSection />
      </SignedIn>
    ));
    await screen.findByText("Pulse");
    expect(names()).toEqual([
      "Revoke Kite for @alice",
      "Revoke Kite for @alice_work",
      "Revoke Pulse",
      "Revoke Kite for another of your profiles",
      "Revoke Unknown app",
    ]);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(
      names().map(() => "Revoke"),
    );
  });

  it("names what each app can see in plain words, and a scope it does not know by its own name", async () => {
    list.apps = [
      app("client_1", "Pulse", "usr_1", "openid profile email"),
      app("client_2", "Kite", "usr_1", "openid toString"),
      app("client_3", "Loom", "usr_1", ""),
    ];
    render(() => (
      <SignedIn>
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
      "Revoking…",
      "Revoke",
    ]);
    expect(names()).toEqual([
      "Revoke Kite for @alice",
      "Revoking Kite for @alice_work…",
      "Revoke Pulse",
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

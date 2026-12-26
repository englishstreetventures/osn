import type { OidcConnection, PublicProfile } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Out {
  clientId: string;
  profileId: string;
  land: () => void;
}

const server = vi.hoisted(() => ({ apps: [] as unknown[], out: [] as unknown[] }));
const out = () => server.out as Out[];

vi.mock("../../src/lib/authClients", () => ({
  connectionsClient: {
    list: () => Promise.resolve({ connections: server.apps }),
    revoke: (which: { clientId: string; profileId: string }) =>
      new Promise<void>((resolve) => {
        server.out.push({ ...which, land: resolve });
      }),
  },
}));

import { ConnectedAppsSection } from "../../src/components/ConnectedAppsSection";

const app = (clientId: string, clientName: string, profileId: string): OidcConnection => ({
  clientId,
  clientName,
  logoUrl: null,
  profileId,
  scope: "openid profile",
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

const ALICE = profile("usr_1", "alice");
const WORK = profile("usr_2", "alice_work");

function draw(profiles: PublicProfile[], apps: OidcConnection[]) {
  server.apps = apps;
  const session = { accessToken: "tkn", idToken: null, expiresAt: 0, scopes: [] };
  const auth = {
    sessionError: () => undefined,
    session: Object.assign(() => session, { state: "ready", latest: session }),
    profiles: () => profiles,
    profilesError: () => undefined,
    mainProfileId: () => "usr_1",
  };
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext the section reads
    <AuthContext value={auth as any}>
      <ConnectedAppsSection />
    </AuthContext>
  ));
}

const button = (name: string) => screen.findByRole<HTMLButtonElement>("button", { name });

async function press(name: string) {
  const pressed = await button(name);
  pressed.focus();
  fireEvent.click(pressed);
  return pressed;
}

const settled = () => new Promise((resolve) => setTimeout(resolve));

const sent = () => out().map(({ profileId }) => profileId);

function land(at: number) {
  const { clientId, profileId, land: answer } = out()[at]!;
  server.apps = (server.apps as OidcConnection[]).filter(
    (one) => one.clientId !== clientId || one.profileId !== profileId,
  );
  answer();
}

beforeEach(() => {
  server.apps = [];
  server.out = [];
});

afterEach(cleanup);

describe("<ConnectedAppsSection /> — two revokes at once", () => {
  const KITES = [app("client_2", "Kite", "usr_1"), app("client_2", "Kite", "usr_2")];

  it("keeps each row busy until its own is answered, and sends neither twice", async () => {
    draw([ALICE, WORK], KITES);
    await press("Revoke Kite for @alice");
    await waitFor(() => expect(sent()).toEqual(["usr_1"]));
    await press("Revoke Kite for @alice_work");
    await waitFor(() => expect(sent()).toEqual(["usr_1", "usr_2"]));

    await press("Revoking Kite for @alice…");
    expect(screen.getAllByRole("button").map(({ textContent }) => textContent)).toEqual([
      "Revoking…",
      "Revoking…",
    ]);

    land(0);
    await waitFor(() => expect(screen.getAllByRole("button")).toHaveLength(1));
    await settled();
    await press("Revoking Kite for @alice_work…");
    await settled();
    expect(sent()).toEqual(["usr_1", "usr_2"]);
    expect(screen.queryByRole("alert")).toBeNull();

    land(1);
    await screen.findByText(/haven't connected any apps/);
  });
});

describe("<ConnectedAppsSection /> — focus on another row as a revoke takes the headings away", () => {
  it("stays on that row, and a later revoke leaves it where the person put it", async () => {
    draw(
      [ALICE],
      [
        app("client_1", "Pulse", "usr_1"),
        app("client_2", "Kite", "usr_1"),
        app("client_3", "Loom", "usr_gone"),
      ],
    );
    await press("Revoke Loom for another of your profiles");
    await waitFor(() => expect(sent()).toHaveLength(1));
    (await button("Revoke Pulse for @alice")).focus();

    land(0);
    const pulse = await button("Revoke Pulse");
    expect(screen.queryAllByRole("heading")).toEqual([]);
    await waitFor(() => expect(document.activeElement).toBe(pulse));

    await press("Revoke Pulse");
    await waitFor(() => expect(sent()).toHaveLength(2));
    const kite = await button("Revoke Kite");
    kite.focus();
    land(1);
    await waitFor(() => expect(pulse.isConnected).toBe(false));
    await settled();
    expect(document.activeElement).toBe(await button("Revoke Kite"));
  });
});

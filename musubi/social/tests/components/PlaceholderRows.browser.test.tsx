import { AuthContext } from "@osn/client/solid";
import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { renderAt, type MemoryHistory } from "@tools/solid-testing/router";
import { createSignal, Errored, flush, Show, type Component } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/App.css";

const securityHeld = vi.hoisted(() => ({ name: "passkeys" as "passkeys" | "sessions" }));

const reads = vi.hoisted(() => {
  type Held = { resolve: (value: unknown) => void; reject: (err: unknown) => void };
  const pending = new Map<string, Held>();
  const take = (name: string) => {
    const held = pending.get(name);
    if (!held) throw new Error(`no ${name} read is held`);
    pending.delete(name);
    return held;
  };
  return {
    hold<T>(name: string): Promise<T> {
      return new Promise<T>((resolve, reject) =>
        pending.set(name, { resolve: resolve as (value: unknown) => void, reject }),
      );
    },
    held: (name: string) => pending.has(name),
    release: (name: string, value: unknown) => take(name).resolve(value),
    fail: (name: string) => take(name).reject(new Error(`${name} refused`)),
    clear: () => pending.clear(),
  };
});

vi.mock("../../src/lib/api", () => ({
  graphClient: {
    listConnections: () => reads.hold("connections"),
    listPendingRequests: () => reads.hold("pending"),
    acceptConnection: () => reads.hold("accept"),
  },
  recommendationClient: { suggestConnections: () => reads.hold("suggestions") },
  orgClient: {
    listMyOrgs: () => reads.hold("orgs"),
    getOrg: (handle: string) => reads.hold(`org:${handle}`),
    listMembers: (handle: string) => reads.hold(`members:${handle}`),
  },
}));
vi.mock("../../src/lib/authClients", () => ({
  connectionsClient: { list: () => reads.hold("apps") },
  accountClient: {},
  passkeysClient: {
    list: () =>
      securityHeld.name === "passkeys" ? reads.hold("passkeys") : Promise.resolve({ passkeys: [] }),
  },
  totpClient: {
    status: () =>
      Promise.resolve({ enrolled: false, label: null, lastUsedAt: null, createdAt: null }),
  },
  recoveryClient: {
    getRecoveryCodesStatus: () => Promise.resolve({ active: 10, total: 10, generatedAt: null }),
  },
  sessionsClient: {
    list: () =>
      securityHeld.name === "sessions"
        ? reads.hold("sessions")
        : Promise.resolve({
            sessions: [
              {
                id: "aaaa000000000001",
                uaLabel: "Firefox on macOS",
                signedInAt: 1_700_000_000,
                lastUsedAt: 1_700_000_100,
                expiresAt: 1_702_592_000,
                isCurrent: true,
              },
            ],
          }),
  },
  stepUpClient: {},
}));
vi.mock("../../src/components/ShellDialogs", () => ({
  useShellDialogs: () => ({ ready: () => true, failed: () => false, open: () => {} }),
}));

import { ConnectedAppsSection } from "../../src/components/ConnectedAppsSection";
import SecuritySection from "../../src/components/SecuritySection";
import { ConnectionsPage } from "../../src/pages/ConnectionsPage";
import { DiscoverPage } from "../../src/pages/DiscoverPage";
import { OrganisationsPage } from "../../src/pages/OrganisationsPage";
import { OrgDetailPage } from "../../src/pages/OrgDetailPage";

const SHOTS = "../../../../e2e-artifacts/musubi-loading";

const ACCESS_TOKEN = `header.${btoa(JSON.stringify({ sub: "prof_ada", handle: "ada" }))}.signature`;
const newSession = () => ({ accessToken: ACCESS_TOKEN, idToken: null, expiresAt: 0, scopes: [] });
const [session, setSession] = createSignal(newSession());
const auth = {
  sessionError: () => undefined,
  session: Object.defineProperties(() => session(), {
    state: { get: () => "ready" },
    latest: { get: () => session() },
    loading: { get: () => false },
    error: { get: () => undefined },
  }),
  profiles: () => [{ ...person("ada"), id: "prof_ada" }],
  profilesError: () => undefined,
  mainProfileId: () => "prof_ada",
};

let history: MemoryHistory;

function mountAt(path: string) {
  ({ history } = renderAt(path, [{ path: "/organisations/:handle", component: OrgDetailPage }], {
    wrapper: (props) => (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext the page reads
      <AuthContext value={auth as any}>{props.children}</AuthContext>
    ),
  }));
}

function shownBlocks(region: HTMLElement): HTMLElement[] {
  return [...region.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
    (block) => block.getClientRects().length > 0,
  );
}

function busyRegion(blocks: number): Promise<HTMLElement> {
  return waitFor(() => {
    const busy = [...document.querySelectorAll<HTMLElement>('[aria-busy="true"]')];
    expect(busy.map((el) => el.outerHTML.slice(0, 160))).toHaveLength(1);
    expect(shownBlocks(busy[0]!)).toHaveLength(blocks);
    return busy[0]!;
  });
}

const org = (handle: string, name: string) => ({
  organisation: { handle, name, avatarUrl: null, description: null },
  caller: { role: "admin", owner: false },
});
const roster = (...handles: string[]) => ({
  members: handles.map((handle) => ({ handle, displayName: `Member ${handle}`, role: "member" })),
});

async function openOrganisation(handle: string, name: string) {
  history.set({ value: `/organisations/${handle}` });
  await waitFor(() => expect(reads.held(`org:${handle}`)).toBe(true));
  reads.release(`org:${handle}`, org(handle, name));
  await screen.findByRole("heading", { name });
}

beforeEach(() => {
  reads.clear();
  setSession(newSession());
});

afterEach(() => {
  cleanup();
  reads.clear();
  securityHeld.name = "passkeys";
});

describe.each([320, 1440])("a roster's placeholder rows at %ipx", (width) => {
  beforeEach(async () => {
    await page.viewport(width, 2400);
  });

  it("one when nothing is known, the last count next, one again under a new session", async () => {
    mountAt("/organisations/acme");
    await waitFor(() => expect(reads.held("org:acme")).toBe(true));
    reads.release("org:acme", org("acme", "Acme Inc"));
    await screen.findByRole("heading", { name: "Acme Inc" });
    await busyRegion(1);
    reads.release("members:acme", roster("bob", "carol", "dan"));
    await screen.findByText("Member dan");

    await openOrganisation("globex", "Globex");
    const region = await busyRegion(3);
    await page.screenshot({ path: `${SHOTS}/roster-last-count-${width}.png` });
    const held = region.getBoundingClientRect().height;
    reads.release("members:globex", roster("erin", "frank", "grace"));
    await screen.findByText("Member grace");
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
    expect(region.getBoundingClientRect().height).toBeCloseTo(held, 0);

    setSession(newSession());
    await waitFor(() => expect(reads.held("org:globex")).toBe(true));
    reads.release("org:globex", org("globex", "Globex"));
    await screen.findByRole("heading", { name: "Globex" });
    await busyRegion(1);
  });
});

const person = (handle: string) => ({ handle, displayName: `Person ${handle}` });
const three = ["bob", "carol", "dan"];

const DATA_PAGES: {
  title: string;
  read: string;
  Page: Component;
  rows: unknown;
  last: string;
  holds?: "sessions";
}[] = [
  {
    title: "Connections",
    read: "connections",
    Page: ConnectionsPage,
    rows: { connections: three.map(person) },
    last: "Person dan",
  },
  {
    title: "Discover",
    read: "suggestions",
    Page: DiscoverPage,
    rows: {
      suggestions: three.map((handle) => ({
        ...person(handle),
        avatarUrl: null,
        mutualCount: 2,
        reason: "mutual_connections",
        sharedOrganisation: null,
      })),
      generatedAt: "2026-11-14T00:00:00Z",
    },
    last: "Person dan",
  },
  {
    title: "Organisations",
    read: "orgs",
    Page: OrganisationsPage,
    rows: {
      organisations: three.map((handle) => ({
        handle,
        name: `Org ${handle}`,
        avatarUrl: null,
        description: "A place to plan things together",
      })),
    },
    last: "Org dan",
  },
  {
    title: "Connected apps",
    read: "apps",
    Page: ConnectedAppsSection,
    rows: {
      connections: three.map((name) => ({
        clientId: `cli_${name}`,
        clientName: `App ${name}`,
        logoUrl: null,
        profileId: "prof_ada",
        scope: "openid profile",
        manageDataUrl: name === "carol" ? "https://carol.example/remove-data" : null,
      })),
    },
    last: "App dan",
  },
  {
    title: "Security passkeys",
    read: "passkeys",
    Page: () => <SecuritySection profileId="prof_1" />,
    rows: {
      passkeys: three.map((handle) => ({
        id: `pk_${handle}`,
        label: `Key ${handle}`,
        aaguid: null,
        transports: null,
        backupEligible: false,
        backupState: false,
        createdAt: 1_700_000_000,
        lastUsedAt: null,
      })),
    },
    last: "Key dan",
  },
  {
    title: "Security sessions",
    read: "sessions",
    Page: () => <SecuritySection profileId="prof_1" />,
    holds: "sessions",
    rows: {
      sessions: three.map((handle, i) => ({
        id: `aaaa00000000000${i}`,
        uaLabel: `Device ${handle}`,
        signedInAt: 1_700_000_000,
        lastUsedAt: 1_700_000_100,
        expiresAt: 1_702_592_000,
        isCurrent: i === 0,
      })),
    },
    last: "Device dan",
  },
  {
    title: "Security sessions, none marked",
    read: "sessions",
    Page: () => <SecuritySection profileId="prof_1" />,
    holds: "sessions",
    rows: {
      sessions: three.map((handle, i) => ({
        id: `bbbb00000000000${i}`,
        uaLabel: `Device ${handle}`,
        signedInAt: 1_700_000_000,
        lastUsedAt: 1_700_000_100,
        expiresAt: 1_702_592_000,
        isCurrent: false,
      })),
    },
    last: "Device dan",
  },
];

describe.each([320, 1440])("three placeholder rows after a failed read, at %ipx", (width) => {
  beforeEach(async () => {
    await page.viewport(width, 2400);
  });

  it.each(DATA_PAGES)("$title", async ({ title, read, Page, rows, last, holds }) => {
    if (holds) securityHeld.name = holds;
    const [shown, setShown] = createSignal(true);
    const showAgain = () => {
      setShown(false);
      flush();
      setShown(true);
      flush();
    };
    const path = "/page";
    ({ history } = renderAt(
      path,
      [
        {
          path: path,
          component: () => (
            <Show when={shown()}>
              <Errored fallback={<p>The page failed.</p>}>
                <Page />
              </Errored>
            </Show>
          ),
        },
      ],
      {
        wrapper: (props) => (
          // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext the page reads
          <AuthContext value={auth as any}>{props.children}</AuthContext>
        ),
      },
    ));
    await waitFor(() => expect(reads.held(read)).toBe(true));
    reads.release(read, rows);
    await screen.findByText(last);

    showAgain();
    await waitFor(() => expect(reads.held(read)).toBe(true));
    reads.fail(read);
    await waitFor(() => expect(screen.queryByText(last)).toBeNull());

    showAgain();
    const region = await busyRegion(3);
    await page.screenshot({
      path: `${SHOTS}/three-after-failure-${title.toLowerCase().replace(/ /g, "-")}-${width}.png`,
    });
    const held = region.getBoundingClientRect().height;
    reads.release(read, rows);
    await screen.findByText(last);
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
    expect(region.getBoundingClientRect().height).toBeCloseTo(held, 0);
  });
});

describe("a Pending row at 320px, its Accept busy", () => {
  beforeEach(async () => {
    await page.viewport(320, 800);
  });

  it("truncates the name and keeps the buttons inside the row", async () => {
    ({ history } = renderAt(
      "/connections",
      [{ path: "/connections", component: ConnectionsPage }],
      {
        wrapper: (props) => (
          // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext the page reads
          <AuthContext value={auth as any}>{props.children}</AuthContext>
        ),
      },
    ));
    await waitFor(() => expect(reads.held("connections")).toBe(true));
    reads.release("connections", { connections: [] });
    fireEvent.click(await screen.findByText("Pending"));
    await waitFor(() => expect(reads.held("pending")).toBe(true));
    const name = "Bartholomew Featherstonehaugh-Cholmondeley";
    reads.release("pending", {
      pending: [{ handle: "bartholomew", displayName: name, requestedAt: "2026-11-01T00:00:00Z" }],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
    const accepting = await screen.findByRole("button", { name: "Accepting…" });
    const decline = screen.getByRole("button", { name: "Decline" });
    const text = screen.getByText(name);
    const row = text.closest<HTMLElement>(".rounded-lg")!;
    await page.screenshot({ path: `${SHOTS}/pending-row-busy-320.png` });

    expect(text.scrollWidth).toBeGreaterThan(text.clientWidth);
    expect(row.getBoundingClientRect().height).toBeCloseTo(60, 0);
    expect(text.getBoundingClientRect().right).toBeLessThanOrEqual(
      accepting.getBoundingClientRect().left,
    );
    expect(decline.getBoundingClientRect().right).toBeLessThanOrEqual(
      row.getBoundingClientRect().right,
    );
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
  });
});

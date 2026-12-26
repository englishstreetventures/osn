import { AuthContext } from "@osn/client/solid";
import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import type { Component } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/App.css";

const reads = vi.hoisted(() => {
  const pending = new Map<string, (value: unknown) => void>();
  return {
    hold<T>(name: string): Promise<T> {
      return new Promise<T>((resolve) => pending.set(name, resolve as (value: unknown) => void));
    },
    held(name: string): boolean {
      return pending.has(name);
    },
    release(name: string, value: unknown): void {
      const resolve = pending.get(name);
      if (!resolve) throw new Error(`no ${name} read is held`);
      pending.delete(name);
      resolve(value);
    },
    clear(): void {
      pending.clear();
    },
  };
});

vi.mock("../../src/lib/api", () => ({
  graphClient: {
    listConnections: () => reads.hold("connections"),
    listPendingRequests: () => reads.hold("pending"),
    listSentRequests: () => reads.hold("sent"),
    listBlocks: () => reads.hold("blocked"),
  },
  recommendationClient: { suggestConnections: () => reads.hold("suggestions") },
  orgClient: {
    listMyOrgs: () => reads.hold("orgs"),
    getOrg: () => reads.hold("org"),
    listMembers: () => reads.hold("members"),
  },
}));
vi.mock("@osn/auth-ui/ProfileOnboarding", () => ({ ProfileOnboarding: () => null }));
vi.mock("../../src/lib/authClients", () => ({
  accountClient: { getAccountDeletionPreview: () => reads.hold("preview") },
  registrationClient: { checkHandle: () => Promise.resolve({ available: true }) },
  connectionsClient: { list: () => reads.hold("apps") },
  passkeysClient: { list: () => reads.hold("passkeys") },
  stepUpClient: {},
  totpClient: { status: () => Promise.resolve({ enrolled: false }) },
  recoveryClient: { getRecoveryCodesStatus: () => Promise.resolve({ active: 10, total: 10 }) },
  sessionsClient: { list: () => reads.hold("sessions") },
}));
vi.mock("../../src/lib/webauthn-ceremony", () => ({ runPasskeyCeremony: () => {} }));
vi.mock("../../src/components/ShellDialogs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/components/ShellDialogs")>()),
  useShellDialogs: () => ({ load: () => Promise.resolve(), open: () => {} }),
}));
vi.mock("../../src/lib/webauthn-registration", () => ({ runPasskeyRegistration: () => {} }));
vi.mock("../../src/components/ConnectedAppsSection", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/components/ConnectedAppsSection")>();
  const { createMemo, Show } = await import("solid-js");
  return {
    ConnectedAppsSection: () => {
      const arrived = createMemo(() => reads.hold<boolean>("apps-chunk"));
      return (
        <Show when={arrived()}>
          <actual.ConnectedAppsSection />
        </Show>
      );
    },
  };
});
vi.mock("../../src/components/SecuritySection", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/components/SecuritySection")>();
  const { createMemo, Show } = await import("solid-js");
  return {
    default: (props: { profileId: string }) => {
      const arrived = createMemo(() => reads.hold<boolean>("security-chunk"));
      return (
        <Show when={arrived()}>
          <actual.default profileId={props.profileId} />
        </Show>
      );
    },
  };
});

import { ConnectionsPage } from "../../src/pages/ConnectionsPage";
import { DeleteAccountPage } from "../../src/pages/DeleteAccountPage";
import { DiscoverPage } from "../../src/pages/DiscoverPage";
import { OrganisationsPage } from "../../src/pages/OrganisationsPage";
import { OrgDetailPage } from "../../src/pages/OrgDetailPage";
import { SettingsPage } from "../../src/pages/SettingsPage";

const SHOTS = "../../../../e2e-artifacts/musubi-loading";

const ACCESS_TOKEN = `header.${btoa(JSON.stringify({ sub: "prof_1", handle: "ada" }))}.signature`;

function authValue() {
  const session = { accessToken: ACCESS_TOKEN, idToken: null, expiresAt: 0, scopes: [] };
  const resource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: value,
      refetch: () => {},
      mutate: () => {},
    });
  return {
    sessionError: () => undefined,
    session: resource(session),
    profiles: resource([{ ...person("ada", "Ada"), id: "prof_1" }]),
    maxProfiles: () => 5,
    mainProfileId: () => null,
    activeProfileId: () => null,
  };
}

function mountAt(path: string, route: string, component: Component) {
  renderAt(path, [{ path: route, component }], {
    wrapper: (props) => (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
      <AuthContext value={authValue() as any}>{props.children}</AuthContext>
    ),
  });
}

function shownBlocks(region: HTMLElement): HTMLElement[] {
  return [...region.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
    (block) => block.getClientRects().length > 0,
  );
}

function busyRegion(blocks: number): Promise<HTMLElement> {
  return waitFor(() => {
    const busy = [...document.querySelectorAll<HTMLElement>("[aria-busy]")];
    expect(busy.map((el) => el.outerHTML.slice(0, 160))).toHaveLength(1);
    const region = busy[0]!;
    expect(region.getAttribute("aria-busy")).toBe("true");
    expect(shownBlocks(region)).toHaveLength(blocks);
    return region;
  });
}

async function land(el: HTMLElement, read: string, value: unknown, landed: string) {
  const held = el.getBoundingClientRect().height;
  reads.release(read, value);
  await screen.findAllByText(landed);
  await waitFor(() => expect(document.querySelector("[aria-busy]")).toBeNull());
  return { held, landed: el.getBoundingClientRect().height };
}

const person = (handle: string, displayName: string) => ({ handle, displayName });

const THIS_DEVICE = {
  id: "aaaa000000000001",
  uaLabel: "Firefox on macOS",
  signedInAt: 1_700_000_000,
  lastUsedAt: 1_700_005_000,
  expiresAt: 1_702_592_000,
  isCurrent: true,
};

beforeEach(() => {
  reads.clear();
  document.documentElement.classList.remove("dark");
});

afterEach(() => {
  cleanup();
  reads.clear();
});

describe.each([320, 1440])("loading placeholders at %ipx", (width) => {
  beforeEach(async () => {
    await page.viewport(width, 2400);
  });

  it("Connections: one connection row", async () => {
    mountAt("/connections", "/connections", ConnectionsPage);
    const region = await busyRegion(1);
    await page.screenshot({ path: `${SHOTS}/connections-${width}.png` });
    const height = await land(
      region,
      "connections",
      { connections: [person("bob", "Bob Jones")] },
      "Bob Jones",
    );
    expect(height.landed).toBeCloseTo(height.held, 0);
  });

  it("Discover: one suggestion card", async () => {
    mountAt("/discover", "/discover", DiscoverPage);
    const region = await busyRegion(1);
    await page.screenshot({ path: `${SHOTS}/discover-${width}.png` });
    const suggestion = (handle: string, displayName: string) => ({
      ...person(handle, displayName),
      avatarUrl: null,
      mutualCount: 2,
      reason: "mutual_connections",
      sharedOrganisation: null,
    });
    const height = await land(
      region,
      "suggestions",
      { suggestions: [suggestion("bob", "Bob Jones")] },
      "Bob Jones",
    );
    expect(height.landed).toBeCloseTo(height.held, 0);
  });

  it("Organisations: one organisation card", async () => {
    mountAt("/organisations", "/organisations", OrganisationsPage);
    const region = await busyRegion(1);
    await page.screenshot({ path: `${SHOTS}/organisations-${width}.png` });
    const org = (handle: string, name: string) => ({
      handle,
      name,
      avatarUrl: null,
      description: "A place to plan things together",
    });
    const height = await land(
      region,
      "orgs",
      { organisations: [org("acme", "Acme Inc")] },
      "Acme Inc",
    );
    expect(height.landed).toBeCloseTo(height.held, 0);
  });

  it("an organisation: its head, then one member row", async () => {
    mountAt("/organisations/acme", "/organisations/:handle", OrgDetailPage);
    await busyRegion(2);
    reads.release("org", {
      organisation: { handle: "acme", name: "Acme Inc", avatarUrl: null, description: null },
      caller: { role: "admin", owner: false },
    });
    await screen.findByRole("heading", { name: "Acme Inc" });
    const region = await busyRegion(1);
    await page.screenshot({ path: `${SHOTS}/org-members-${width}.png` });
    const height = await land(
      region,
      "members",
      { members: [{ ...person("bob", "Bob Jones"), role: "member" }] },
      "Bob Jones",
    );
    expect(screen.getByRole("button", { name: "Remove @bob" })).toBeTruthy();
    expect(height.landed).toBeCloseTo(height.held, 0);
  });

  it("an organisation read by a plain member: a row with no Remove", async () => {
    mountAt("/organisations/acme", "/organisations/:handle", OrgDetailPage);
    await busyRegion(2);
    reads.release("org", {
      organisation: { handle: "acme", name: "Acme Inc", avatarUrl: null, description: null },
      caller: { role: "member", owner: false },
    });
    await screen.findByRole("heading", { name: "Acme Inc" });
    const region = await busyRegion(1);
    const height = await land(
      region,
      "members",
      { members: [{ ...person("bob", "Bob Jones"), role: "member" }] },
      "Bob Jones",
    );
    expect(screen.queryByRole("button", { name: "Remove @bob" })).toBeNull();
    expect(height.landed).toBeCloseTo(height.held, 0);
  });

  it("Settings → Connected apps: the section's code, then its one app", async () => {
    mountAt("/settings#apps", "/settings", SettingsPage);
    const fallback = await busyRegion(1);
    const card = fallback.parentElement!;
    await page.screenshot({ path: `${SHOTS}/connected-apps-${width}.png` });
    const held = card.getBoundingClientRect().height;
    await waitFor(() => expect(reads.held("apps-chunk")).toBe(true));
    reads.release("apps-chunk", true);
    await waitFor(() => expect(fallback.isConnected).toBe(false));
    const placeholder = await busyRegion(1);
    expect(getComputedStyle(shownBlocks(placeholder)[0]!).borderTopLeftRadius).toBe("8px");
    expect(card.getBoundingClientRect().height).toBeCloseTo(held, 0);
    const height = await land(
      card,
      "apps",
      {
        connections: [
          {
            clientId: "cli_pulse",
            clientName: "Pulse",
            logoUrl: null,
            profileId: "prof_1",
            scope: "openid profile",
            grantedAt: 1_700_000_000,
            manageDataUrl: null,
          },
        ],
      },
      "Pulse",
    );
    expect(height.landed).toBeCloseTo(height.held, 0);
  });

  it("Settings → Security: the section's code, then its views, then one passkey", async () => {
    mountAt("/settings#security", "/settings", SettingsPage);
    const fallback = await busyRegion(2);
    const [headBlock, rowBlock] = shownBlocks(fallback).map(
      (b) => b.getBoundingClientRect().height,
    );

    await page.screenshot({ path: `${SHOTS}/security-${width}.png` });
    await waitFor(() => expect(reads.held("security-chunk")).toBe(true));
    reads.release("security-chunk", true);
    const add = await screen.findByRole("button", { name: "Add a passkey" });
    expect(fallback.isConnected).toBe(false);
    await waitFor(() => expect(reads.held("sessions")).toBe(true));
    reads.release("sessions", { sessions: [THIS_DEVICE] });
    const list = await busyRegion(1);
    expect(add.parentElement!.getBoundingClientRect().height).toBeCloseTo(headBlock!, 0);
    expect(list.getBoundingClientRect().height).toBeCloseTo(rowBlock!, 0);
    const height = await land(
      list,
      "passkeys",
      {
        passkeys: [
          {
            id: "pk_aaaaaaaaaaaa",
            label: "Work laptop",
            aaguid: null,
            transports: null,
            backupEligible: false,
            backupState: false,
            createdAt: 1_700_000_000,
            lastUsedAt: 1_700_005_000,
          },
        ],
      },
      "Work laptop",
    );
    expect(height.landed).toBeCloseTo(height.held, 0);
  });

  it("Settings → Security: the session list's placeholder, then this device's row", async () => {
    mountAt("/settings#security", "/settings", SettingsPage);
    await waitFor(() => expect(reads.held("security-chunk")).toBe(true));
    reads.release("security-chunk", true);
    await screen.findByRole("heading", { name: "Active sessions" });
    await waitFor(() => expect(reads.held("passkeys")).toBe(true));
    reads.release("passkeys", { passkeys: [] });
    const list = await busyRegion(1);
    expect(list.parentElement!.textContent).toContain("Active sessions");

    await page.screenshot({ path: `${SHOTS}/security-sessions-${width}.png` });
    const height = await land(list, "sessions", { sessions: [THIS_DEVICE] }, "This device");
    expect(height.landed).toBeCloseTo(height.held, 0);
  });
});

describe.each([390, 1440])("the deletion flow's step 2 placeholder at %ipx", (width) => {
  beforeEach(async () => {
    await page.viewport(width, 2400);
  });

  it("holds the Delete everything card, the gap and an app's name", async () => {
    mountAt("/settings/delete-account", "/settings/delete-account", DeleteAccountPage);
    screen.getByRole("button", { name: "Continue" }).click();
    const region = await busyRegion(4);
    await page.screenshot({ path: `${SHOTS}/delete-account-step-2-${width}.png` });
    const [card, name] = shownBlocks(region).map((block) => block.getBoundingClientRect());
    const held = { card: card!.height, gap: name!.top - card!.bottom, name: name!.height };

    reads.release("preview", {
      open_actions: [
        {
          id: "pulse:event:ev_1",
          app: "pulse",
          kind: "events_hosted",
          label: "You host “Sunday Picnic”.",
          choices: [
            {
              choice: "cancel",
              description: "Cancelled when your account is deleted.",
              erased_on: null,
            },
            {
              choice: "delete",
              description: "Deleted when your account is deleted.",
              erased_on: null,
            },
          ],
          default_choice: "cancel",
          link: null,
        },
      ],
      could_not_check: [],
      pending_invites: 0,
    });
    const heading = await screen.findByRole("heading", { level: 3, name: "Pulse" });
    await waitFor(() => expect(document.querySelector("[aria-busy]")).toBeNull());
    const everything = heading.closest("section")!.previousElementSibling!;
    within(everything as HTMLElement).getByRole("checkbox", { name: "Delete everything" });
    const landedCard = everything.getBoundingClientRect();
    const landedName = heading.getBoundingClientRect();
    expect(landedCard.height).toBeCloseTo(held.card, 0);
    expect(landedName.top - landedCard.bottom).toBeCloseTo(held.gap, 0);
    expect(landedName.height).toBeCloseTo(held.name, 0);
  });
});

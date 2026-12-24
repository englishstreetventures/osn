import type { OrgInvite, OrgMember, OrgPendingInvite, OrgSummary } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { cleanup, screen, waitFor } from "@tools/solid-testing";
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
    release(name: string, value: unknown): void {
      const resolve = pending.get(name);
      if (!resolve) throw new Error(`no ${name} read is held`);
      pending.delete(name);
      resolve(value);
    },
    held(name: string): boolean {
      return pending.has(name);
    },
    clear(): void {
      pending.clear();
    },
  };
});

vi.mock("../../src/lib/api", () => ({
  graphClient: {},
  recommendationClient: {},
  orgClient: {
    listMyOrgs: () => reads.hold("orgs"),
    getOrg: () => reads.hold("org"),
    listMembers: () => reads.hold("members"),
  },
}));
vi.mock("../../src/lib/authClients", () => ({
  connectionsClient: { list: () => reads.hold("apps") },
}));

import { OrganisationsPage } from "../../src/pages/OrganisationsPage";
import { OrgDetailPage } from "../../src/pages/OrgDetailPage";

const SHOTS = "../../../../e2e-artifacts/musubi-org-invites";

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
    profiles: resource([]),
    maxProfiles: () => 5,
    mainProfileId: () => null,
    activeProfileId: () => null,
  };
}

function open(path: string, route: string, component: Component) {
  const { history } = renderAt(path, [{ path: route, component }], {
    wrapper: (props) => (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
      <AuthContext value={authValue() as any}>{props.children}</AuthContext>
    ),
  });
  return history;
}

const organisation = (handle: string): OrgSummary => ({
  handle,
  name: `Org ${handle}`,
  description: null,
  avatarUrl: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

const member = (handle: string, displayName: string, role: OrgMember["role"]): OrgMember => ({
  handle,
  displayName,
  role,
  joinedAt: "2026-01-01T00:00:00.000Z",
});

const ROSTER = {
  members: [member("ada", "Ada Lovelace", "admin"), member("bob", "Bob Jones", "member")],
};

const OFFER: OrgInvite = {
  kind: "ownership",
  role: "admin",
  expiresAt: "2027-01-09T00:00:00.000Z",
  createdAt: "2026-12-10T00:00:00.000Z",
  invitee: { handle: "bob", displayName: "Bob Jones" },
  inviterHandle: "ada",
};

function shownBlocks(region: HTMLElement): HTMLElement[] {
  return [...region.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
    (block) => block.getClientRects().length > 0,
  );
}

function busyRoster(blocks: number): Promise<HTMLElement> {
  return waitFor(() => {
    const region = document.querySelector<HTMLElement>('[aria-busy="true"]');
    expect(region).not.toBeNull();
    expect(region!.closest("main")?.querySelector("h1")).not.toBeNull();
    expect(shownBlocks(region!)).toHaveLength(blocks);
    return region!;
  });
}

async function openAsOwner(width: number, handle: string, offer: OrgInvite | undefined) {
  const history = open("/organisations/acme", "/organisations/:handle", OrgDetailPage);
  await waitFor(() => expect(reads.held("org")).toBe(true));
  reads.release("org", {
    organisation: organisation("acme"),
    caller: { role: "admin", owner: true },
  });
  await waitFor(() => expect(reads.held("members")).toBe(true));
  reads.release("members", ROSTER);
  await screen.findByText("Bob Jones");

  history.set({ value: `/organisations/${handle}` });
  await waitFor(() => expect(reads.held("org")).toBe(true));
  const read = { organisation: organisation(handle), caller: { role: "admin", owner: true } };
  reads.release("org", offer ? { ...read, offer } : read);
  await screen.findByRole("heading", { name: `Org ${handle}` });
  const region = await busyRoster(2);
  await page.screenshot({ path: `${SHOTS}/owner-roster-${handle}-${width}.png` });
  const held = region.getBoundingClientRect().height;
  reads.release("members", ROSTER);
  await screen.findByText("Bob Jones");
  await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
  return { held, landed: region.getBoundingClientRect().height };
}

const rowOf = (name: string) =>
  screen.getByText(name).closest<HTMLElement>('div[class*="py-2.5"]')!;

beforeEach(() => {
  reads.clear();
  document.documentElement.classList.remove("dark");
});

afterEach(() => {
  cleanup();
  reads.clear();
});

describe.each([390, 1440])("an organisation's owner at %ipx", (width) => {
  beforeEach(async () => {
    await page.viewport(width, 2400);
  });

  it("the roster's placeholder holds the owner's own row and a Hand over row", async () => {
    const height = await openAsOwner(width, "beta", undefined);
    expect(height.held).toBe(width === 390 ? 164 : 116);
    expect(height.landed).toBeCloseTo(height.held, 0);
    expect(screen.getByRole("button", { name: "Hand over to @bob" })).toBeTruthy();
    expect(rowOf("Ada Lovelace").getBoundingClientRect().height).toBe(56);
    expect(rowOf("Bob Jones").getBoundingClientRect().height).toBe(width === 390 ? 104 : 56);
  });

  it("with an offer standing, the placeholder holds Remove rows and no Hand over", async () => {
    const height = await openAsOwner(width, "gamma", OFFER);
    expect(height.held).toBe(width === 390 ? 120 : 116);
    expect(height.landed).toBeCloseTo(height.held, 0);
    expect(screen.queryByRole("button", { name: "Hand over to @bob" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Offer sent to @bob" })).toBeTruthy();
    const day = new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(1_799_452_800_000);
    expect(screen.getByText(new RegExp(`if they accept by ${day}\\.`))).toBeTruthy();
  });
});

const INVITE: OrgPendingInvite = {
  kind: "member",
  role: "member",
  expiresAt: "2027-01-09T00:00:00.000Z",
  organisation: { handle: "climbingclub", name: "The Climbing Club", avatarUrl: null },
  inviter: { handle: "alicecooper", displayName: null },
};

describe.each([390, 1440])("an invite card at %ipx", (width) => {
  beforeEach(async () => {
    await page.viewport(width, 2400);
  });

  it("puts Join first, then Decline, at the card's height", async () => {
    open("/organisations", "/organisations", OrganisationsPage);
    await waitFor(() => expect(reads.held("orgs")).toBe(true));
    reads.release("orgs", { organisations: [], invites: [INVITE] });
    const join = await screen.findByRole("button", { name: "Join @climbingclub" });
    const card = join.closest<HTMLElement>('div[class*="base:p-4"]')!;
    await page.screenshot({ path: `${SHOTS}/invite-card-${width}.png` });

    const buttons = [...card.querySelectorAll("button")].map((button) => button.textContent);
    expect(buttons).toEqual(["Join", "Decline"]);
    const sentence = screen.getByText("@alicecooper invited you to join @climbingclub as a member");
    const lineHeight = Number.parseFloat(getComputedStyle(sentence).lineHeight);
    expect(Math.round(sentence.getBoundingClientRect().height / lineHeight)).toBe(
      width === 390 ? 2 : 1,
    );
    expect(card.getBoundingClientRect().height).toBe(width === 390 ? 142 : 74);
  });
});

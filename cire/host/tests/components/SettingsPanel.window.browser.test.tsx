import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_1" }),
}));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import SettingsPanel from "../../src/components/SettingsPanel";
import { __resetHostsCache, invalidateHosts } from "../../src/lib/hosts-store";
import { MembersChangedContext } from "../../src/lib/members-changed";
import { frames, rect } from "../test-support/guests-stack";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { usePhoneScrollbar } from "../test-support/phone-scrollbar";
import { resetViewCaches } from "../test-support/view-caches";

const root = document.documentElement;

const PROFILE = {
  id: "wed_1",
  slug: "rosa-and-viktor",
  displayName: "Rosa & Viktor",
  country: "AU",
  weddingMonth: "2099-06",
  weddingDate: "2099-06-01",
  guestCountEstimate: 120,
  currency: "AUD",
  budgetTotalMinor: null,
  rsvpDeadline: "2099-05-01" as string | null,
  rsvpDeadlineTimezone: "Australia/Sydney" as string | null,
  codeStyle: undefined as string | undefined,
};

const seat = (n: number, displayName: string, role: string) => ({
  hostId: `seat_${n}`,
  osnProfileId: `usr_${n}`,
  handle: `person${n}`,
  displayName,
  role,
  createdAt: n,
});

const SEATS = [
  seat(1, "Rosa Host", "owner"),
  seat(2, "Viktor Shaw", "editor"),
  seat(3, "Mei Tan", "viewer"),
];

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  resetViewCaches();
  __resetHostsCache();
  root.removeAttribute("style");
});

interface Options {
  profile?: Partial<typeof PROFILE>;
  hosts?: () => Response;
  canManage?: boolean;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

async function open(width: number, height: number, o: Options = {}) {
  await page.viewport(width, height);
  if (width < 600) usePhoneScrollbar();
  routeFetch(authFetch, { settings: { wedding: { ...PROFILE, ...o.profile } } });
  const routed = authFetch.getMockImplementation()!;
  authFetch.mockImplementation(async (input: unknown, init?: RequestInit) =>
    String(input).endsWith("/hosts")
      ? (o.hosts ?? (() => json({ hosts: SEATS, total: SEATS.length })))()
      : routed(input, init),
  );
  renderOrganiserPage({ module: "settings", sub: "wedding", canManage: o.canManage });
  await screen.findByRole("textbox", { name: "Wedding name" });
  await frames(3);
}

const column = () => screen.getByRole("complementary", { name: /^What guests see/ });
const card = (name: string) => screen.getByRole("region", { name });
const guestsSee = () => within(card("What your guests see"));
const nameField = () => screen.getByRole("textbox", { name: "Wedding name" });

describe("what the guests see, beside the settings", () => {
  it("follows the name as it is typed, and says so when there is none", async () => {
    await open(1280, 800);
    expect(rect(column()).left).toBeGreaterThan(rect(nameField()).right);
    expect(guestsSee().getByText("Rosa & Viktor")).toBeVisible();
    expect(guestsSee().getByText("/rosa-and-viktor")).toBeVisible();
    await userEvent.fill(nameField(), "Rosa and Vik");
    expect(guestsSee().getByText("Rosa and Vik")).toBeVisible();
    await userEvent.clear(nameField());
    expect(guestsSee().getByText("Your names")).toBeVisible();
  });

  it("gives the last day to reply, until the host clears it", async () => {
    await open(1280, 800);
    expect(guestsSee().getByText("RSVP by Friday 1 May")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /^RSVP by/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Clear date" }));
    expect(guestsSee().getByText("Replies stay open until the day")).toBeVisible();
  });

  it("holds a name and a link of any length inside the column", async () => {
    await open(951, 800, {
      profile: { displayName: "R".repeat(120), slug: "r".repeat(80) },
    });
    const { right } = rect(column());
    for (const line of card("What your guests see").querySelectorAll("p")) {
      expect(rect(line).right).toBeLessThanOrEqual(right);
      expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
    }
    expect(root.scrollWidth).toBeLessThanOrEqual(innerWidth);
  });
});

describe("the people on the wedding", () => {
  const people = () => within(card("People"));
  const rows = () =>
    people()
      .getAllByRole("listitem")
      .map((row) => row.textContent);

  it("names each and their role, and leads to Co-hosts", async () => {
    await open(1280, 800);
    await waitFor(() =>
      expect(rows()).toEqual(["Rosa HostOwner", "Viktor ShawEditor", "Mei TanViewer"]),
    );
    await userEvent.click(people().getByRole("link", { name: "Manage co-hosts" }));
    expect(await screen.findByRole("combobox", { name: "Musubi handle" })).toBeVisible();
  });

  it("names six, and counts the rest", async () => {
    const many = Array.from({ length: 9 }, (_, i) => seat(i, `Guest ${i}`, "viewer"));
    await open(1280, 800, { hosts: () => json({ hosts: many, total: 9 }) });
    await waitFor(() => expect(rows()).toHaveLength(6));
    expect(people().getByText("and 3 more")).toBeVisible();
  });

  it("gives a role it has never heard of the least there is", async () => {
    await open(1280, 800, {
      hosts: () => json({ hosts: [seat(1, "Rosa Host", "owner"), seat(2, "Ash Lim", "florist")] }),
    });
    await waitFor(() => expect(rows()).toEqual(["Rosa HostOwner", "Ash LimHelper"]));
  });

  it("says so when they cannot be read, and still leads to Co-hosts", async () => {
    await open(1280, 800, { hosts: () => json({ error: "internal" }, 500) });
    await waitFor(() => expect(people().getByText("Couldn't load the names.")).toBeVisible());
    expect(people().queryByRole("listitem")).toBeNull();
    expect(people().getByRole("link", { name: "Manage co-hosts" })).toBeVisible();
    expect(nameField()).toHaveValue("Rosa & Viktor");
  });
});

describe("the people, as seats change", () => {
  const people = () => within(card("People"));
  const rows = () =>
    people()
      .queryAllByRole("listitem")
      .map((row) => row.textContent);

  async function openWith(answers: (() => Response | Promise<Response>)[]) {
    await page.viewport(1280, 800);
    routeFetch(authFetch, { settings: { wedding: PROFILE } });
    const routed = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (input: unknown, init?: RequestInit) =>
      String(input).endsWith("/hosts") ? answers.shift()!() : routed(input, init),
    );
    const [changed, setChanged] = createSignal(0);
    render(() => (
      <MembersChangedContext value={changed}>
        <SettingsPanel
          weddingId="wed_1"
          tier="crimson"
          canManage
          exportPage={{ href: "#/w/wed_1/settings/export", onOpen: () => {} }}
        />
      </MembersChangedContext>
    ));
    await screen.findByRole("textbox", { name: "Wedding name" });
    return () => {
      invalidateHosts("wed_1");
      setChanged((n) => n + 1);
    };
  }

  const seats = (...of: ReturnType<typeof seat>[]) => json({ hosts: of, total: of.length });

  it("follows a seat that is given or taken while the page is open", async () => {
    const change = await openWith([
      () => seats(seat(1, "Rosa Host", "owner"), seat(2, "Viktor Shaw", "editor")),
      () => seats(seat(1, "Rosa Host", "owner"), seat(3, "Mei Tan", "viewer")),
    ]);
    await waitFor(() => expect(rows()).toEqual(["Rosa HostOwner", "Viktor ShawEditor"]));
    change();
    await waitFor(() => expect(rows()).toEqual(["Rosa HostOwner", "Mei TanViewer"]));
  });

  it("shows the newer list when a seat changes during the first read", async () => {
    let land: (answer: Response) => void = () => {};
    const change = await openWith([
      () => new Promise<Response>((done) => (land = done)),
      () => seats(seat(1, "Rosa Host", "owner")),
    ]);
    change();
    await waitFor(() => expect(rows()).toEqual(["Rosa HostOwner"]));
    land(seats(seat(1, "Rosa Host", "owner"), seat(2, "Viktor Shaw", "editor")));
    await frames(3);
    expect(rows()).toEqual(["Rosa HostOwner"]);
  });

  it("tries again on the next change once a read has failed", async () => {
    const change = await openWith([
      () => json({ error: "internal" }, 500),
      () => seats(seat(1, "Rosa Host", "owner")),
    ]);
    await waitFor(() => expect(people().getByText("Couldn't load the names.")).toBeVisible());
    change();
    await waitFor(() => expect(rows()).toEqual(["Rosa HostOwner"]));
    expect(people().queryByText("Couldn't load the names.")).toBeNull();
  });
});

describe("the names on the people card", () => {
  const people = () => within(card("People"));
  const rows = () =>
    people()
      .getAllByRole("listitem")
      .map((row) => row.textContent);

  it("gives the handles of two people who go by one name, though one is not listed", async () => {
    const others = Array.from({ length: 5 }, (_, i) => seat(i + 10, `Guest ${i}`, "viewer"));
    const same = [seat(1, "Rosa Host", "owner"), ...others, seat(2, " rosa  host", "viewer")];
    await open(1280, 800, { hosts: () => json({ hosts: same, total: same.length }) });
    await waitFor(() => expect(rows()).toHaveLength(6));
    expect(rows()[0]).toBe("Rosa Host @person1Owner");
    expect(rows()[1]).toBe("Guest 0Viewer");
  });

  it("puts the owners first", async () => {
    const all = [seat(1, "Mei Tan", "viewer"), seat(2, "Rosa Host", "owner")];
    await open(1280, 800, { hosts: () => json({ hosts: all, total: 2 }) });
    await waitFor(() => expect(rows()).toEqual(["Rosa HostOwner", "Mei TanViewer"]));
  });

  it("offers someone who runs nothing a look at Co-hosts, not the running of it", async () => {
    await open(1280, 800, { canManage: false });
    expect(people().getByRole("link", { name: "See co-hosts" })).toBeVisible();
    expect(people().queryByRole("link", { name: "Manage co-hosts" })).toBeNull();
  });
});

describe("who is shown what", () => {
  const cards = () =>
    within(column())
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);

  it("shows an owner the plan, then the downloads outside it", async () => {
    await open(1280, 800, { profile: { codeStyle: "secure" } });
    expect(cards()).toEqual([
      "What your guests see",
      "People",
      "Household codes",
      "Plan",
      "Downloads",
    ]);
    expect(column()).toHaveAccessibleName("What guests see, people, codes, plan and downloads");
    const whole = within(card("Downloads")).getByRole("link", {
      name: "Download the whole wedding",
    });
    expect(whole).toBeVisible();
    expect(card("Plan")).not.toContainElement(whole);
  });

  it("shows a co-host all of it but the downloads", async () => {
    await open(1280, 800, { canManage: false, profile: { codeStyle: "secure" } });
    expect(cards()).toEqual(["What your guests see", "People", "Household codes", "Plan"]);
    expect(column()).toHaveAccessibleName("What guests see, people, codes and plan");
  });
});

describe("on a phone", () => {
  const introduction = () => screen.getByRole("heading", { name: "Wedding profile" });

  it("starts at the name, its introduction kept for a screen reader", async () => {
    await open(390, 844);
    expect(rect(introduction()).width).toBeLessThanOrEqual(1);
    expect(rect(nameField()).top).toBeLessThan(330);
    expect(rect(column()).top).toBeGreaterThan(rect(nameField()).bottom);
    expect(root.scrollWidth).toBeLessThanOrEqual(390);
  });

  it("draws the introduction where there is room", async () => {
    await open(1280, 800);
    expect(rect(introduction()).width).toBeGreaterThan(100);
  });
});

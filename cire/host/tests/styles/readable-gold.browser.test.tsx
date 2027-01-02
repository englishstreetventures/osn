import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch, routes } = vi.hoisted(() => ({
  authFetch: vi.fn(),
  routes: { value: {} as Record<string, unknown> },
}));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => null }),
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
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => null,
  markRsvpChangesSeen: async () => {},
}));
vi.mock("../../src/lib/osn", () => ({
  CIRE_API_URL: "https://api.test",
  CIRE_WEB_URL: "https://guests.test",
  CIRE_MARKETING_URL: "https://cire.test",
}));

import CommandPalette from "../../src/components/CommandPalette";
import GettingStarted from "../../src/components/GettingStarted";
import FramePicker from "../../src/components/invite/FramePicker";
import ModuleSidebar from "../../src/components/ModuleSidebar";
import Overview from "../../src/components/Overview";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { localDay } from "../../src/lib/days";
import { __resetEventsCache, setCachedEvents } from "../../src/lib/events-store";
import { __resetGuestsCache, setCachedGuests } from "../../src/lib/guests-store";
import { __resetHouseholdsCache } from "../../src/lib/households-store";
import { __resetRsvpsCache } from "../../src/lib/rsvps-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import type { WeddingSummary } from "../../src/lib/wedding-summary";
import { EVENTS_300, GUESTS_300, HOUSEHOLDS_300, RSVPS_300 } from "../test-support/guests-300";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { backdrop, over } from "../test-support/painted";
import { resetViewCaches } from "../test-support/view-caches";

const THEMES = ["light", "dark"] as const;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

function routeByPath() {
  authFetch.mockImplementation(async (input: unknown) => {
    const path = String(input).split("?")[0]!;
    const key = Object.keys(routes.value).find((k) => path.endsWith(`/${k}`));
    return json(key === undefined ? {} : routes.value[key]);
  });
}

beforeAll(() => {
  const style = document.createElement("style");
  style.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(style);
});

beforeAll(async () => {
  await import("../../src/components/MenuSheet");
});

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  routes.value = {};
  __resetBudgetCache();
  __resetEventsCache();
  __resetGuestsCache();
  __resetHouseholdsCache();
  __resetTasksCache();
  __resetVendorsCache();
  __resetRsvpsCache();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

function ratio(el: Element): number {
  const ground = backdrop(el);
  return contrastRatio(over(getComputedStyle(el).color, ground), ground)!;
}

function unreadable(words: Record<string, Element>): (readonly [string, number])[] {
  return Object.entries(words)
    .map(([name, el]) => [name, Math.round(ratio(el) * 100) / 100] as const)
    .filter(([, r]) => r < WCAG_TEXT_MIN);
}

const todayAtNoon = (): string =>
  epochMillisecondsToIso(isoToEpochMilliseconds(`${localDay(epochMilliseconds())}T12:00:00`));

const TASK = {
  id: "t1",
  weddingId: "wed_1",
  title: "Book the florist",
  notes: null,
  timeframeBucket: "6m",
  dueAt: null,
  status: "open",
  sortOrder: 0,
  createdAt: 1,
  completedAt: null,
  assigneeHostIds: [],
};

const RUTH: WeddingSummary = {
  id: "wed_1",
  slug: "ruth-and-vik",
  displayName: "Ruth & Vik",
  role: "owner",
  tier: "ivory",
  entitlements: [],
  guestCap: 100,
};

for (const theme of THEMES) {
  describe(`gold and faint words, ${theme}`, () => {
    it.each([
      ["over the guests, in gold", 700],
      ["in the column", 1280],
    ])("reads the RSVP tally's Attending %s", async (_where, width) => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(width, 800);
      routeFetch(authFetch, {
        rsvps: RSVPS_300,
        guests: GUESTS_300,
        events: EVENTS_300,
        households: HOUSEHOLDS_300,
      });
      renderOrganiserPage({ module: "guests", sub: "rsvps" });
      const attending = await vi.waitFor(() => screen.getByText("Attending", { selector: "dt" }), {
        timeout: 10_000,
      });
      expect([theme, unreadable({ "tally Attending": attending })]).toEqual([theme, []]);
    });

    it("reads the chosen frame card's Current", async () => {
      document.documentElement.dataset.theme = theme;
      render(() => (
        <FramePicker
          entitlements={[]}
          currentId="classic"
          saving={false}
          onSelect={() => {}}
          previewHref={(id) => `https://guests.test/?frame=${id}`}
        />
      ));
      expect([theme, unreadable({ Current: screen.getByText("Current") })]).toEqual([theme, []]);
    });

    it("reads the overview's day, attending, open-task and vendor counts", async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(1280, 800);
      const ceremony = { id: "e1", name: "Ceremony", startAt: todayAtNoon() };
      setCachedEvents("wed_1", [ceremony as never]);
      setCachedGuests("wed_1", [{ familyId: "fam_a", firstName: "Al" } as never]);
      routes.value = {
        settings: { wedding: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null } },
        rsvps: {
          events: [
            {
              id: "e1",
              name: "Ceremony",
              invited: 10,
              attending: 6,
              declined: 2,
              maybe: 1,
              responded: 9,
              noResponse: 1,
            },
          ],
        },
        tasks: { tasks: [TASK], viewerHostId: null },
        vendors: { vendors: [{ id: "v1", name: "Bloom & Co" }] },
        events: [ceremony],
        guests: [],
        budget: { items: [], payments: [], budgetTotalMinor: null, currency: "AUD" },
      };
      routeByPath();
      render(() => <Overview weddingId="wed_1" tier="crimson" canManage onNavigate={() => {}} />);
      const today = await vi.waitFor(() => screen.getByText("Today!"));
      const number = (pattern: RegExp) =>
        vi.waitFor(() => {
          const line = screen.getByText(pattern);
          const value = line.querySelector("span") ?? line.previousElementSibling;
          expect(value).not.toBeNull();
          return value!;
        });
      expect([
        theme,
        unreadable({
          "Today!": today,
          attending: await number(/attending across/),
          "open tasks": (await vi.waitFor(() => screen.getByText(/open\s+task/))).querySelector(
            "span",
          )!,
          vendors: (await vi.waitFor(() => screen.getByText(/tracked/))).querySelector("span")!,
        }),
      ]).toEqual([theme, []]);
    });

    it("reads the overview strip's day, counts, way to the month and failure", async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(390, 800);
      const replies = {
        events: [
          {
            id: "e1",
            name: "Ceremony",
            invited: 10,
            attending: 6,
            declined: 2,
            maybe: 1,
            responded: 9,
            noResponse: 1,
          },
        ],
      };
      const settings = { wedding: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null } };
      const guests = [{ guestId: "g", familyId: "fam_a", familyName: "Al", firstName: "Al" }];
      const strip = async (words: string | RegExp) => {
        const found = await vi.waitFor(() => {
          const at = [...document.querySelectorAll<HTMLElement>("[data-overview-strip]")].find(
            (el) => el.closest("[data-skeleton-outline]") === null,
          );
          if (!at) throw new Error("no strip yet");
          return within(at).getByText(words);
        });
        expect(found.getBoundingClientRect().height).toBeGreaterThan(0);
        return found;
      };
      routeFetch(authFetch, {
        events: [{ id: "e1", name: "Ceremony", startAt: todayAtNoon() }],
        guests,
        rsvps: replies,
        settings,
      });
      const { unmount } = renderOrganiserPage({ module: "overview", sub: "" });
      const drawn = {
        today: await strip("today"),
        event: await strip("Ceremony"),
        attending: await strip("6"),
        replied: await strip(/of 10 replied/),
      };
      expect([theme, unreadable(drawn)]).toEqual([theme, []]);
      unmount();
      __resetEventsCache();
      routeFetch(authFetch, { events: [], guests, rsvps: replies, settings });
      renderOrganiserPage({ module: "overview", sub: "" });
      const month = {
        "no month": await strip("No wedding month yet"),
        "set the month": await strip("Set the month"),
      };
      expect([theme, unreadable(month)]).toEqual([theme, []]);
      cleanup();
      __resetEventsCache();
      resetViewCaches();
      routeFetch(authFetch, { events: [], guests, rsvps: replies });
      const routed = authFetch.getMockImplementation()!;
      authFetch.mockImplementation(async (input: unknown) =>
        String(input).endsWith("/settings") ? new Response("{}", { status: 500 }) : routed(input),
      );
      renderOrganiserPage({ module: "overview", sub: "" });
      const failure = { failure: await strip(/^Couldn't load your wedding month/) };
      expect([theme, unreadable(failure)]).toEqual([theme, []]);
    });

    it("reads the getting-started count and a step's number", async () => {
      document.documentElement.dataset.theme = theme;
      routes.value = {
        events: [],
        guests: [],
        invite: {
          hero: { title: null, subtitle: null, imageUrl: null },
          story: { heading: null, body: null, imageUrl: null },
        },
      };
      routeByPath();
      render(() => <GettingStarted weddingId="wed_1" onJump={() => {}} />);
      const done = await vi.waitFor(() => screen.getByText(/\d+ \/ \d+ done/));
      const step = screen
        .getAllByRole("button")
        .find((b) => b.hasAttribute("data-complete") && b.dataset.complete === "false")!;
      const marker = [...step.querySelectorAll("span")].find((s) => /^\d+$/.test(s.textContent!))!;
      expect([theme, unreadable({ "n / m done": done, "step number": marker })]).toEqual([
        theme,
        [],
      ]);
    });

    it("reads the command palette's group label and its Esc key", async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(1280, 800);
      render(() => (
        <CommandPalette
          open
          onOpenChange={() => {}}
          wedding={RUTH}
          weddings={[RUTH]}
          onModule={() => {}}
          onWedding={() => {}}
          onAll={() => {}}
          onSecurity={() => {}}
          onSignOut={() => {}}
        />
      ));
      const list = await vi.waitFor(() => screen.getByRole("listbox", { name: "Commands" }));
      const label = list.querySelector('[data-slot="command-group-label"]')!;
      expect(label).not.toBeNull();
      const esc = [...document.querySelectorAll("kbd")].find(
        (k) => k.textContent?.trim() === "Esc",
      )!;
      const hint = list.querySelector('[role="option"] span + span');
      expect([
        theme,
        unreadable({
          "group label": label,
          Esc: esc,
          ...(hint ? { "option hint": hint } : {}),
        }),
      ]).toEqual([theme, []]);
    });

    for (const [width, where] of [
      [1200, "rail"],
      [375, "sheet"],
    ] as const) {
      it(`reads a locked module's name in the ${where}`, async () => {
        document.documentElement.dataset.theme = theme;
        render(() => (
          <div class="@container/shell" style={{ width: `${width}px` }}>
            <ModuleSidebar
              active="overview"
              tier="ivory"
              canManage={false}
              weddingId="wed_1"
              weddingSlug="ruth-and-vik"
              onSelect={() => {}}
            />
          </div>
        ));
        if (where === "sheet") {
          screen.getByRole("button", { name: /open wedding navigation$/ }).click();
        }
        const budget = await vi.waitFor(() => {
          const scope =
            where === "sheet" ? screen.getByRole("dialog") : document.querySelector("nav")!;
          const name = within(scope as HTMLElement)
            .getAllByText("Budget")
            .find((el) => el.closest("button"))!;
          expect(name).toBeDefined();
          return name;
        });
        expect(budget.closest("button")!.getAttribute("aria-label")).toBe(
          "Budget — locked. Included with Gold.",
        );
        expect([theme, unreadable({ "locked Budget": budget })]).toEqual([theme, []]);
      });
    }
  });
}

describe("the palette's depth and a chosen design card", () => {
  const paint = (value: string) => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = value;
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  };

  it("floats the palette on the raised surface, lit, on the floating shadow", async () => {
    await page.viewport(1280, 800);
    render(() => (
      <CommandPalette
        open
        onOpenChange={() => {}}
        wedding={RUTH}
        weddings={[RUTH]}
        onModule={() => {}}
        onWedding={() => {}}
        onAll={() => {}}
        onSecurity={() => {}}
        onSignOut={() => {}}
      />
    ));
    const dialog = await vi.waitFor(() => screen.getByRole("dialog"));
    const style = getComputedStyle(dialog);
    expect(style.backgroundColor).toBe(paint("var(--surface-raised)"));
    expect(style.borderTopLeftRadius).toBe("16px");
    const shadows = style.boxShadow.split(/,(?![^(]*\))/).map((s) => s.trim());
    expect(shadows.some((s) => s.includes("inset") && s.includes("0px 1px 0px"))).toBe(true);
    expect(shadows.some((s) => s.includes("12px 32px -8px"))).toBe(true);
  });

  it("marks the chosen frame with a gold edge and a 2px ring, no wash", async () => {
    render(() => (
      <FramePicker
        entitlements={[]}
        currentId="classic"
        saving={false}
        onSelect={() => {}}
        previewHref={(id) => `https://guests.test/?frame=${id}`}
      />
    ));
    const chosen = screen.getByRole("radio", { checked: true }).closest("div")!;
    await Promise.all(chosen.getAnimations().map((a) => a.finished));
    const style = getComputedStyle(chosen);
    const mark = document.createElement("div");
    mark.style.color = "var(--gold-mark)";
    document.body.append(mark);
    expect(style.borderTopColor).toBe(getComputedStyle(mark).color);
    mark.remove();
    expect(style.boxShadow).toMatch(/0px 0px 0px 2px/);
    expect(style.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    const idle = screen.getAllByRole("radio", { checked: false })[0]!.closest("div")!;
    const clock = (token: string) => {
      const probe = document.createElement("div");
      probe.style.transitionDuration = `var(${token})`;
      document.body.append(probe);
      const value = getComputedStyle(probe).transitionDuration;
      probe.remove();
      return value;
    };
    expect(style.transitionDuration).toBe(clock("--dur-base"));
    expect(getComputedStyle(idle).transitionDuration).toBe(clock("--dur-fast"));
  });
});

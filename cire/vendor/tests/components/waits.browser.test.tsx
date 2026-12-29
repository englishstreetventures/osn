import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { auth } = vi.hoisted(() => ({
  auth: {
    setSession: (_session: unknown) => {},
    error: null as string | null,
    fetch: (_input: RequestInfo | URL): Promise<Response> => new Promise(() => {}),
  },
}));
vi.mock("@shared/rp-auth/solid", async () => {
  const { createSignal } = await import("solid-js");
  const [session, setSession] = createSignal<unknown>();
  auth.setSession = (next) => void setSession(() => next);
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session,
      activeProfileId: () => "usr_rosewood",
      authFetch: (input: RequestInfo | URL) => auth.fetch(input),
      logout: async () => {},
      sessionError: () => auth.error,
      refresh: async () => {},
    }),
  };
});
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => {},
  signOutToLogin: async () => {},
}));

import VendorApp from "../../src/components/VendorApp";
import { setThemePreference } from "../../src/lib/preferences";
import billing from "../fixtures/billing-read.json";
import { ENQUIRY, LISTING, ORGS, SESSION } from "../test-support/dashboard";

const SHOTS = "../../../../e2e-artifacts/cire-vendor/waits";
const SIZES = [
  ["desktop", 1280, 900],
  ["phone", 390, 844],
] as const;
const THEMES = ["light", "dark"] as const;

const [ROSEWOOD, HUNTER] = ORGS;
const today = epochMillisecondsToIso(epochMilliseconds()).slice(0, 10);

const ORG_LIST = { "/vendor/orgs": { organisations: [ROSEWOOD] } };
const LISTING_READ = { "/listing": { listing: LISTING, canEdit: true } };
const CALENDAR_READ = {
  "/availability": {
    availability: {
      state: "open",
      listed: "live",
      first: today,
      last: `${Number(today.slice(0, 4)) + 1}-12-31`,
      days: [],
    },
  },
};
const BILLING_READ = {
  "/billing": {
    ...billing,
    status: { subscriptions: [], grants: [], features: {} },
    plans: billing.plans.map((plan) =>
      Object.assign({}, plan, { prices: plan.prices.slice(0, 1) }),
    ),
  },
};
const INBOX_READ = { "/enquiries": { enquiries: [ENQUIRY], nextCursor: null } };

let answers: Record<string, unknown>;
let held: { path: string; send: (response: Response) => void }[];

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
const known = (path: string) => Object.keys(answers).find((end) => path.endsWith(end));

function answer(more: Record<string, unknown>) {
  Object.assign(answers, more);
  held = held.filter(({ path, send }) => {
    const end = known(path);
    if (end) send(json(answers[end]));
    return !end;
  });
}

const frame = () => new Promise(requestAnimationFrame);

async function reset() {
  cleanup();
  answers = {};
  held = [];
  auth.setSession(SESSION);
  auth.error = null;
  history.replaceState(null, "", "/");
  await frame();
  await frame();
}

beforeEach(async () => {
  await reset();
  auth.fetch = (input) => {
    const { pathname } = new URL(String(input));
    const end = known(pathname);
    if (end) return Promise.resolve(json(answers[end]));
    return new Promise((send) => held.push({ path: pathname, send }));
  };
});
afterEach(async () => {
  await reset();
  setThemePreference("system");
});

function open(hash: string, ready: Record<string, unknown> = {}) {
  answer(ready);
  history.replaceState(null, "", `/${hash}`);
  render(() => (
    <div class="@container/frame">
      <VendorApp />
    </div>
  ));
}

const main = () => document.querySelector("main")!;

const outline = (said: string) =>
  waitFor(() => {
    const el = main().querySelector<HTMLElement>(".late-in");
    if (!el || !statuses().includes(said)) throw new Error(`nothing hollow says ${said}`);
    return el;
  });

const statuses = () =>
  [...document.querySelectorAll('output, [role="status"]')]
    .filter((el) => !el.closest("[data-skeleton-outline]"))
    .map((el) => el.textContent)
    .filter((words) => /loading|opening|checking/i.test(words ?? ""));

function visibleWaitingWords(): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent?.trim() ?? "";
    const parent = walker.currentNode.parentElement;
    if (!/loading|^(checking|opening)\b/i.test(text)) continue;
    if (parent?.closest(".sr-only, [data-skeleton-outline], style, script")) continue;
    found.push(text);
  }
  return found;
}

const all = (selector: string) => () => [...main().querySelectorAll(selector)];
const ORG = `#/orgs/${ROSEWOOD!.id}`;

interface Wait {
  name: string;
  said: string;
  open: () => void;
  land: Record<string, unknown>;
  parts: () => Element[];
}

const WAITS: readonly Wait[] = [
  {
    name: "organisations",
    said: "Loading your organisations…",
    open: () => open(""),
    land: ORG_LIST,
    parts: all("h2, li > button"),
  },
  {
    name: "organisation-restored",
    said: "Loading your organisations…",
    open: () => open(ORG, LISTING_READ),
    land: ORG_LIST,
    parts: all("nav, [aria-current], h2, form input, form textarea, form select, form > button"),
  },
  {
    name: "listing",
    said: "Loading listing…",
    open: () => open(ORG, ORG_LIST),
    land: LISTING_READ,
    parts: all("form input, form textarea, form select, form > button"),
  },
  {
    name: "calendar",
    said: "Loading calendar…",
    open: () => open(`${ORG}/availability`, ORG_LIST),
    land: CALENDAR_READ,
    parts: all("fieldset, table"),
  },
  {
    name: "billing",
    said: "Loading billing…",
    open: () => open(`${ORG}/billing`, ORG_LIST),
    land: BILLING_READ,
    parts: all("h3, li"),
  },
  {
    name: "inbox",
    said: "Loading enquiries…",
    open: () => open("#/enquiries"),
    land: INBOX_READ,
    parts: () => all("h2, li")().slice(0, 2),
  },
];

const placeOf = (el: Element) => {
  const { top, left, width: box, height } = el.getBoundingClientRect();
  const width = /^H\d$/.test(el.tagName) ? 0 : box;
  return [top, left, width, height].map(Math.round);
};

async function settled(wait: Wait) {
  await outline(wait.said);
  await waitFor(() => expect(wait.parts().length).toBeGreaterThan(0), { timeout: 10_000 });
  await document.fonts.ready;
  for (const swap of main().querySelectorAll(".panel-in")) {
    for (const animation of swap.getAnimations()) animation.finish();
  }
  await frame();
}

async function picture(name: string) {
  for (const animation of document.getAnimations()) {
    if (!(animation instanceof CSSAnimation) || animation.animationName !== "pulse") {
      if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
      continue;
    }
    animation.pause();
    animation.currentTime = 0;
  }
  await document.fonts.ready;
  await frame();
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

beforeAll(async () => {
  await Promise.all([
    import("../../src/components/AvailabilityPanel"),
    import("../../src/components/BillingPanel"),
  ]);
}, 60_000);

const LINE = 24;

const fading = () =>
  document
    .getAnimations()
    .filter((a) => a instanceof CSSAnimation && a.animationName === "panel-in");

describe("what the vendor portal draws while it reads", () => {
  for (const wait of WAITS) {
    it(`${wait.name}: is hollow, held 300ms, and said once out of sight`, async () => {
      wait.open();
      await settled(wait);
      const el = main().querySelector<HTMLElement>(".late-in")!;
      expect(el.querySelector('[data-skeleton-outline][inert][aria-hidden="true"]')).not.toBeNull();
      const { animationDelay } = getComputedStyle(el);
      const waited = Number.parseFloat(el.style.getPropertyValue("--waited"));
      expect(Number.parseFloat(animationDelay) * 1000).toBeCloseTo(300 - waited, 0);
      el.style.setProperty("--waited", "0ms");
      el.style.animationName = "none";
      expect(getComputedStyle(el).opacity).toBe("1");
      el.style.removeProperty("animation-name");
      expect(getComputedStyle(el).opacity).toBe("0");
      expect(visibleWaitingWords()).toEqual([]);
      expect(statuses()).toEqual([wait.said]);
      expect(document.querySelector('[aria-busy="true"] output')).toBeNull();

      answer(wait.land);
      await waitFor(() => expect(main().querySelector(".late-in")).toBeNull());
      expect(statuses()).toEqual([]);
      expect(wait.parts().length).toBeGreaterThan(0);
    });
  }

  for (const [size, width, height] of SIZES) {
    for (const wait of WAITS) {
      it(`${wait.name}: stands where the real one lands, ${size}`, async () => {
        await page.viewport(width, height);
        wait.open();
        await settled(wait);
        const waiting = wait.parts().map(placeOf);
        answer(wait.land);
        await waitFor(() => expect(main().querySelector(".late-in")).toBeNull());
        await frame();
        for (const animation of document.getAnimations()) {
          if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
        }
        const landed = wait.parts().map(placeOf);
        expect(landed.length).toBe(waiting.length);
        const moved = landed.flatMap((place, i) =>
          place.some((edge, side) => Math.abs(edge - waiting[i]![side]!) > 2)
            ? [{ part: i, from: waiting[i], to: place }]
            : [],
        );
        expect(moved).toEqual([]);
      });
    }

    for (const theme of THEMES) {
      it(`is pictured, ${size}, ${theme}`, async () => {
        await page.viewport(width, height);
        setThemePreference(theme);
        for (const wait of WAITS) {
          wait.open();
          await settled(wait);
          expect(visibleWaitingWords()).toEqual([]);
          await picture(`${wait.name}-${size}-${theme}`);
          await reset();
        }
      });
    }
  }

  it("fades nothing in when a restored organisation lands, and still fades a swap", async () => {
    open(ORG, LISTING_READ);
    await outline("Loading your organisations…");
    answer(ORG_LIST);
    await screen.findByDisplayValue(LISTING.name);
    expect(fading()).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Enquiries" }));
    expect(main().querySelector(".panel-in[data-panel='enquiries:inbox']")).not.toBeNull();
  });

  it("draws the whole outline again when the address names another view", async () => {
    open(`${ORG}/billing`);
    await outline("Loading your organisations…");
    history.replaceState(null, "", `/${ORG}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await waitFor(() => expect(main().querySelector("form")).not.toBeNull());
    expect(main().querySelectorAll("form [data-skeleton-run]").length).toBeGreaterThan(20);
  });

  for (const [size, width, height] of SIZES) {
    for (const [pane, said, land] of [
      ["availability", "Loading calendar…", "table"],
      ["billing", "Loading billing…", "h3"],
    ] as const) {
      it(`${pane}: is as tall before its name is known as after, to a line of text, ${size}`, async () => {
        await page.viewport(width, height);
        open(`${ORG}/${pane}`);
        await outline("Loading your organisations…");
        await document.fonts.ready;
        const before = main().scrollHeight;
        answer(ORG_LIST);
        await outline(said);
        await waitFor(() => expect(main().querySelector(land)).not.toBeNull());
        for (const animation of document.getAnimations()) {
          if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
        }
        await frame();
        const grew = main().scrollHeight - before;
        expect(grew, `grew ${grew}px`).toBeGreaterThanOrEqual(-LINE);
        expect(grew, `grew ${grew}px`).toBeLessThanOrEqual(LINE);
      });
    }
  }

  it("ticks no box in a listing on its way", async () => {
    open(ORG, ORG_LIST);
    await outline("Loading listing…");
    expect(main().querySelectorAll('input[type="checkbox"]').length).toBeGreaterThan(0);
    expect(main().querySelector("input:checked")).toBeNull();
  });

  it("draws a second organisation's own outline, never the first one's listing", async () => {
    open(ORG, { ...ORG_LIST, ...LISTING_READ });
    await screen.findByDisplayValue(LISTING.name);
    answers = {};
    history.replaceState(null, "", `/#/orgs/${HUNTER!.id}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await outline("Loading your organisations…");
    expect(screen.queryByDisplayValue(LISTING.description!)).toBeNull();
    answer({ "/vendor/orgs": { organisations: ORGS } });
    await outline("Loading listing…");
    expect(screen.getByRole("heading", { name: HUNTER!.name })).toBeTruthy();
    expect(screen.queryByDisplayValue(LISTING.description!)).toBeNull();
  });
});

describe("the portal before its session is known", () => {
  const PAGES = [
    ["organisations", "", "h2, li > button"],
    ["enquiries", "#/enquiries", "h2, li > button"],
    ["listing", ORG, "h2, form input"],
    ["availability", `${ORG}/availability`, 'h2, [data-skeleton="block"]'],
  ] as const;

  for (const [name, hash, drawn] of PAGES) {
    it(`draws the page the address names hollow, with no words: ${name}`, async () => {
      auth.setSession(undefined);
      open(hash);
      const el = await outline("Opening your portal");
      expect(el.querySelectorAll(drawn).length).toBeGreaterThan(1);
      expect(statuses()).toEqual(["Opening your portal"]);
      expect(visibleWaitingWords()).toEqual([]);
      await userEvent.keyboard("{Tab}");
      expect(main().contains(document.activeElement)).toBe(false);
    });

    for (const [size, width, height] of SIZES) {
      it(`hands ${name} over in place, with no fade, ${size}`, async () => {
        await page.viewport(width, height);
        auth.setSession(undefined);
        open(hash);
        await outline("Opening your portal");
        await document.fonts.ready;
        const places = () => {
          const { top } = main().getBoundingClientRect();
          return all(drawn)().map((el) => {
            const place = placeOf(el);
            return place.with(0, place[0]! - Math.round(top));
          });
        };
        const gate = places();
        await picture(`gate-${name}-${size}`);
        auth.setSession(SESSION);
        await waitFor(() => expect(statuses()).not.toEqual(["Opening your portal"]));
        expect(fading()).toEqual([]);
        expect(places()).toEqual(gate);
      });
    }
  }

  it("shows an outage at once, with nothing hollow", async () => {
    auth.setSession(undefined);
    auth.error = "network";
    open("");
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
    expect(main().querySelector(".late-in")).toBeNull();
  });
});

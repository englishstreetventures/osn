import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/styles/global.css";

const redirect = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/api", async () => ({
  ...(await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api")),
  redirectToLogin: () => redirect(),
}));

import OrganiserApp from "../../src/components/OrganiserApp";
import type { WeddingSummary } from "../../src/lib/wedding-summary";
import { holdOf, opacityAcrossHold, pauseHolds, stopClock } from "../test-support/late-in";
import { resetViewCaches } from "../test-support/view-caches";

const WEDDING = {
  id: "wed_1",
  slug: "amy-and-jo",
  displayName: "Amy & Jo",
  role: "owner",
  tier: "ivory",
};
const OVERVIEW = "#/w/wed_1";
const SIZES = [
  ["desktop", 1280, 900],
  ["phone", 390, 844],
  ["unfolded phone", 951, 585],
  ["phone on its side", 594, 368],
] as const;

const WITH_CHOICES = [
  ...SIZES.flatMap(([size, width, height]) =>
    ([null, "collapsed", "expanded"] as const).map(
      (chosen) => [size, width, height, chosen] as const,
    ),
  ),
  ["a pixel under 72rem of shell", 1207, 900, null],
  ["72rem of shell", 1208, 900, null],
] as const;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

function deferred() {
  let resolve!: (response: Response) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<Response>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

let answerSession: () => void;
let failSession: () => void;
let answerWeddings: (over?: Pick<WeddingSummary, "guestDataBound" | "setup">) => void;

beforeEach(() => {
  const session = deferred();
  const weddings = deferred();
  answerSession = () =>
    session.resolve(
      json({ signedIn: true, osnProfileId: "usr_owner", expiresAt: "2099-01-01T00:00:00Z" }),
    );
  failSession = () => session.reject(new TypeError("Failed to fetch"));
  answerWeddings = (over) => weddings.resolve(json({ weddings: [{ ...WEDDING, ...over }] }));
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    if (pathname.endsWith("/session")) return session.promise;
    if (pathname === "/api/organiser/weddings") return weddings.promise;
    return new Promise<Response>(() => {});
  });
});

afterEach(async () => {
  cleanup();
  document.getElementById("boot-chrome")?.remove();
  resetViewCaches();
  await commands.emulateMedia({ reducedMotion: "no-preference", colorScheme: "light" });
  redirect.mockReset();
  localStorage.clear();
  history.replaceState(null, "", window.location.pathname + window.location.search);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(hash: string) {
  history.replaceState(null, "", hash);
  const frame = document.createElement("div");
  frame.className = "@container/frame";
  const boot = document.createElement("header");
  boot.id = "boot-chrome";
  boot.className = "chrome-scope sticky top-0 short:relative";
  boot.innerHTML = `<div class="h-[calc(var(--top-bar-h)-1px)]"></div>`;
  boot.style.borderBottom = "1px solid";
  const island = document.createElement("div");
  frame.append(boot, island);
  document.body.append(frame);
  render(() => <OrganiserApp />, { container: island });
}

const late = () => document.querySelector<HTMLElement>(".late-in");
const lateNow = () => {
  const el = late();
  if (!el) throw new Error("no portal outline is drawn");
  return el;
};
const holdLeft = () => Number.parseFloat(getComputedStyle(lateNow()).animationDelay);
const saysLoading = () => /checking session|loading/i.test(document.body.textContent ?? "");
const inDashboard = () => screen.findByRole("button", { name: /account menu/i });
const box = (el: Element | null | undefined) => {
  if (!el) throw new Error("nothing to measure");
  const { left, top, width, height } = el.getBoundingClientRect();
  return [left, top, width, height] as const;
};
const panelTop = (root: Element | null) => {
  const [left, top, width] = box(root?.querySelector('[class*="@container/panel"]'));
  return [left, top, width, 0] as const;
};
function expectSamePlace(
  what: string,
  before: ReturnType<typeof box>,
  after: ReturnType<typeof box>,
) {
  before.forEach((value, i) =>
    expect(
      Math.abs(value - after[i]!),
      `${what}: ${before.join(" ")} then ${after.join(" ")}`,
    ).toBeLessThanOrEqual(2),
  );
}

describe("the portal's outline", () => {
  for (const hash of [OVERVIEW, "#/w/wed_1/vendors", "#/weddings", "#/security"]) {
    it(`draws ${hash} hollow and never says it is loading`, async () => {
      open(hash);
      expect(late()?.querySelector("[data-skeleton-outline]")).not.toBeNull();
      expect(saysLoading()).toBe(false);
      expect(document.querySelector("main")?.getAttribute("aria-busy")).toBe("true");
      answerSession();
      await inDashboard();
      expect(saysLoading()).toBe(false);
    });
  }

  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    it(`stays unseen for 300ms, then shows, motion ${reducedMotion}`, async () => {
      await commands.emulateMedia({ reducedMotion });
      stopClock();
      onTestFinished(pauseHolds());
      open(OVERVIEW);
      expect(opacityAcrossHold(lateNow())).toEqual(["0", "1"]);
    });
  }

  it("is drawn at once when the session has already taken longer than the hold", async () => {
    const pass = stopClock();
    open(OVERVIEW);
    pass(5_000);
    answerSession();
    await inDashboard();
    expect(holdLeft()).toBeLessThanOrEqual(0);
  });

  it("does not hold again for someone who leaves the list and comes back to it", async () => {
    const pass = stopClock();
    open("#/security");
    answerSession();
    await inDashboard();
    expect(late()).toBeNull();
    pass(5_000);
    history.replaceState(null, "", "#/weddings");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await expect.poll(late).not.toBeNull();
    expect(holdLeft()).toBeLessThanOrEqual(0);
  });

  it("draws the rail and plain blocks for a module other than the Overview", async () => {
    open("#/w/wed_1/vendors");
    const rail = lateNow().querySelector("[data-rail-sample]");
    expect(rail).not.toBeNull();
    expect(lateNow().querySelector(".overview-agenda")).toBeNull();
    const blocks = [...lateNow().querySelectorAll(".animate-pulse, [class*=pulse]")].filter(
      (el) => el.getBoundingClientRect().height === 96,
    );
    expect(blocks).toHaveLength(3);
    expect(lateNow().textContent).not.toContain("What’s next");
  });

  it.each([
    ["guests/rsvps", true],
    ["guests", false],
  ] as const)("on %s, keeps the page's middle on the fold: %s", async (path, kept) => {
    await page.viewport(951, 585);
    open(`#/w/wed_1/${path}`);
    expect(lateNow().querySelector("[data-splits-at-fold]") !== null).toBe(kept);
  });

  it("draws plain blocks alone for setup, which covers whatever page is beneath", () => {
    open("#/w/wed_1/setup/size");
    expect(lateNow().querySelector("[data-rail-sample], .overview-agenda")).toBeNull();
    const blocks = [...lateNow().querySelectorAll("[class*=pulse]")].filter(
      (el) => el.getBoundingClientRect().height === 96,
    );
    expect(blocks).toHaveLength(3);
  });

  for (const [when, arrive] of [
    ["before", async () => {}],
    [
      "after",
      async () => {
        answerSession();
        await inDashboard();
      },
    ],
  ] as const) {
    it(`follows the address when it changes ${when} the session answers`, async () => {
      open(OVERVIEW);
      await arrive();
      expect(lateNow().querySelector(".overview-agenda")).not.toBeNull();
      history.replaceState(null, "", "#/weddings");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      await waitFor(() => expect(lateNow().querySelector(".overview-agenda")).toBeNull());
      expect(lateNow().textContent).toContain("Plan another wedding");
    });
  }

  it("holds the rail's rows where Guests lands", async () => {
    await page.viewport(1280, 900);
    open("#/w/wed_1/guests");
    await document.fonts.ready;
    const icons = [...document.querySelectorAll("[data-rail-sample] svg")].map(box);
    const panel = panelTop(late());
    answerSession();
    answerWeddings();
    const labels = await waitFor(() => {
      const found = [...document.querySelectorAll("[data-rail] [data-rail-label]")];
      expect(found.length).toBe(icons.length - 1);
      return found;
    });
    await document.fonts.ready;
    expect(late()).toBeNull();
    expectSamePlace("panel", panel, panelTop(document.querySelector("main")));
    labels.forEach((label, i) =>
      expectSamePlace(
        `rail row ${i}`,
        icons[i + 1]!,
        box(label.parentElement!.querySelector("svg")),
      ),
    );
  });

  it("gives way to an outage's words", async () => {
    open(OVERVIEW);
    failSession();
    await screen.findByRole("button", { name: "Try again" });
    expect(late()).toBeNull();
    expect(document.querySelector("main")?.hasAttribute("aria-busy")).toBe(false);
  });

  it("does not name the list in the bar while a wedding is on its way", async () => {
    open(OVERVIEW);
    answerSession();
    await inDashboard();
    expect(screen.queryByText("All weddings")).toBeNull();
    answerWeddings();
    await screen.findAllByText("Amy & Jo");
  });

  for (const [size, width, height, chosen] of WITH_CHOICES) {
    it(`stands where the Overview lands, ${size}, ${chosen ?? "no choice made"}`, async () => {
      await page.viewport(width, height);
      if (chosen) localStorage.setItem("cire.host.rail", chosen);
      open(OVERVIEW);
      await document.fonts.ready;
      const sampleRail = () => document.querySelector("[data-rail-sample]");
      const parts = () => ({
        panel: panelTop(late()),
        card: box(late()?.querySelector(".overview-agenda")),
      });
      const first = parts();
      const railBox = box(sampleRail());
      const bootBar = box(document.getElementById("boot-chrome"));
      const rows = [...sampleRail()!.querySelectorAll("svg")].map(box);

      answerSession();
      await inDashboard();
      await document.fonts.ready;
      expect(box(document.querySelector("header"))[3]).toBe(bootBar[3]);
      const second = parts();
      expectSamePlace("panel, session answered", first.panel, second.panel);
      expectSamePlace("agenda, session answered", first.card, second.card);

      answerWeddings();
      const real = await waitFor(() => {
        const el = document.querySelector("[data-rail]");
        expect(el).not.toBeNull();
        return el!;
      });
      await document.fonts.ready;
      expectSamePlace("panel", first.panel, panelTop(document.querySelector("main")));
      expectSamePlace("agenda", first.card, box(document.querySelector(".overview-agenda")));
      expectSamePlace("rail", railBox, box(real));
      const landed = [...real.querySelectorAll("[data-rail-label]")].map((label) =>
        box(label.parentElement!.querySelector("svg")),
      );
      expect(rows.length - 1).toBe(landed.length);
      landed.forEach((row, i) => expectSamePlace(`rail row ${i}`, rows[i + 1]!, row));
      expect(late()).toBeNull();
    });
  }

  for (const [name, hash, there] of [
    ["the wedding list", "#/weddings", () => screen.findByRole("button", { name: /Amy & Jo/ })],
    ["Security", "#/security", () => screen.findByRole("heading", { name: /passkeys/ })],
    ["a wedding's notice", "#/w/wed_1/vendors", () => screen.findByTestId("guest-data-bound")],
    [
      "the way back into setup",
      "#/w/wed_1/vendors",
      () => screen.findByRole("link", { name: "Finish setting up" }),
    ],
  ] as const) {
    it(`gives ${name} the page's column in an ultrawide window`, async () => {
      await page.viewport(3440, 1440);
      open(hash);
      answerSession();
      answerWeddings({
        guestDataBound: {
          state: "near",
          reason: "no-events",
          from: "2099-03-01T00:00:00Z",
          events: [],
          eventCount: 0,
        },
        setup: { step: "size" },
      });
      const el = await there();
      const [left, , width] = box(el.closest("main .page-measure"));
      const [, , whole] = box(document.documentElement);
      expect(width).toBe(1856);
      expect(left).toBeCloseTo((whole - 1856) / 2, 1);
    });
  }

  for (const [size, width, height] of SIZES) {
    it(`stands where the list lands, ${size}`, async () => {
      await page.viewport(width, height);
      open("#/weddings");
      await document.fonts.ready;
      const before = box(late()?.querySelector("button"));
      answerSession();
      answerWeddings();
      const tile = await screen.findByRole("button", { name: /Amy & Jo/ });
      await document.fonts.ready;
      expectSamePlace("tile", before, box(tile));
      expect(late()).toBeNull();
    });

    for (const colorScheme of ["light", "dark"] as const) {
      it(`is pictured, ${size}, ${colorScheme}`, async () => {
        await page.viewport(width, height);
        await commands.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        stopClock();
        for (const [name, hash] of [
          ["overview", OVERVIEW],
          ["vendors", "#/w/wed_1/vendors"],
          ["list", "#/weddings"],
        ] as const) {
          open(hash);
          holdOf(lateNow()).finish();
          await expect.poll(() => getComputedStyle(lateNow()).opacity).toBe("1");
          await document.fonts.ready;
          await page.screenshot({
            element: document.querySelector("main")!,
            path: `../../../../e2e-artifacts/cire-host/portal-outline/${name}-${size}-${colorScheme}.png`,
          });
          cleanup();
          document.getElementById("boot-chrome")?.remove();
        }
      });
    }
  }
});

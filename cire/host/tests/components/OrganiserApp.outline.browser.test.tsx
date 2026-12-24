import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/styles/global.css";

const redirect = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/api", async () => ({
  ...(await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api")),
  redirectToLogin: () => redirect(),
}));

import OrganiserApp from "../../src/components/OrganiserApp";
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
let answerWeddings: () => void;

beforeEach(() => {
  const session = deferred();
  const weddings = deferred();
  answerSession = () =>
    session.resolve(
      json({ signedIn: true, osnProfileId: "usr_owner", expiresAt: "2099-01-01T00:00:00Z" }),
    );
  failSession = () => session.reject(new TypeError("Failed to fetch"));
  answerWeddings = () => weddings.resolve(json({ weddings: [WEDDING] }));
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
  boot.className = "chrome-scope h-(--chrome-h)";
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
const shown = () => getComputedStyle(lateNow()).opacity;
const hold = () => {
  const animation = lateNow()
    .getAnimations()
    .find((a) => a instanceof CSSAnimation && a.animationName === "late-in");
  if (!animation) throw new Error("the outline is not held");
  return animation;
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
      open(OVERVIEW);
      const held = hold();
      held.currentTime = 250;
      expect(shown()).toBe("0");
      held.currentTime = 310;
      await expect.poll(shown).toBe("1");
    });
  }

  it("is drawn at once when the session has already taken longer than the hold", async () => {
    const now = performance.now.bind(performance);
    let later = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now() + later);
    open(OVERVIEW);
    later = 5_000;
    answerSession();
    await inDashboard();
    expect(holdLeft()).toBeLessThanOrEqual(0);
  });

  it("does not hold again for someone who leaves the list and comes back to it", async () => {
    const now = performance.now.bind(performance);
    let later = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now() + later);
    open("#/security");
    answerSession();
    await inDashboard();
    expect(late()).toBeNull();
    later = 5_000;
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

  for (const [size, width, height] of SIZES) {
    for (const rail of ["open", "collapsed"] as const) {
      it(`stands where the Overview lands, ${size}, rail ${rail}`, async () => {
        await page.viewport(width, height);
        if (rail === "collapsed") localStorage.setItem("cire.host.rail", "collapsed");
        open(OVERVIEW);
        await document.fonts.ready;
        const sampleRail = () => document.querySelector("[data-rail-sample]");
        const parts = () => ({
          panel: panelTop(late()),
          card: box(late()?.querySelector(".overview-agenda")),
        });
        const first = parts();
        const railBox = box(sampleRail());
        const rows = [...sampleRail()!.querySelectorAll("svg")].map(box);

        answerSession();
        await inDashboard();
        await document.fonts.ready;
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
        for (const [name, hash] of [
          ["overview", OVERVIEW],
          ["vendors", "#/w/wed_1/vendors"],
          ["list", "#/weddings"],
        ] as const) {
          open(hash);
          hold().finish();
          await expect.poll(shown).toBe("1");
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

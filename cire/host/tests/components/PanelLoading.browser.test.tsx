import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const runSheetChunk = vi.hoisted(() => {
  let land!: () => void;
  const landed = new Promise<void>((resolve) => (land = resolve));
  return { landed, land: () => land() };
});
vi.mock("../../src/components/RunSheetView", async (importOriginal) => {
  await runSheetChunk.landed;
  return importOriginal<typeof import("../../src/components/RunSheetView")>();
});

import OrganiserApp from "../../src/components/OrganiserApp";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetRunSheetCache } from "../../src/lib/run-sheet-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { resetViewCaches } from "../test-support/view-caches";
import { visibleWaitingWords } from "../test-support/waiting-words";

const WEDDING = {
  id: "wed_1",
  slug: "amy-and-jo",
  displayName: "Amy & Jo",
  role: "owner",
  tier: "crimson",
  guestCap: 1000,
};
const EVENT = { id: "e_rec", slug: "reception", name: "Reception", sortOrder: 0, startAt: null };
const at = (path: string) => `#/w/wed_1${path}`;
const SIZES = [
  ["desktop", 1280, 900],
  ["phone", 390, 844],
] as const;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

type Answer = () => Response | Promise<Response>;
let answers: Record<string, Answer>;

beforeEach(() => {
  answers = {
    "/session": () =>
      json({ signedIn: true, osnProfileId: "usr_owner", expiresAt: "2099-01-01T00:00:00Z" }),
    "/api/organiser/weddings": () => json({ weddings: [WEDDING] }),
  };
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    const known = Object.entries(answers).find(([path]) => pathname.endsWith(path));
    return known ? Promise.resolve(known[1]()) : new Promise<Response>(() => {});
  });
});

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

afterEach(async () => {
  cleanup();
  document.getElementById("boot-chrome")?.remove();
  resetViewCaches();
  __resetBudgetCache();
  __resetEventsCache();
  __resetRunSheetCache();
  __resetTasksCache();
  __resetVendorsCache();
  await commands.emulateMedia({ reducedMotion: "no-preference", colorScheme: "light" });
  history.replaceState(null, "", window.location.pathname + window.location.search);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await frame();
  await frame();
});

function open(hash: string) {
  history.replaceState(null, "", hash);
  const root = document.createElement("div");
  root.className = "@container/frame";
  const boot = document.createElement("header");
  boot.id = "boot-chrome";
  boot.className = "chrome-scope h-(--chrome-h)";
  const island = document.createElement("div");
  root.append(boot, island);
  document.body.append(root);
  render(() => <OrganiserApp />, { container: island });
}

async function openBudgetAtRest() {
  answers["/budget"] = () =>
    json({ currency: "AUD", budgetTotalMinor: null, items: [], payments: [] });
  answers["/vendors"] = () => json({ vendors: [] });
  open(at("/budget"));
  await screen.findByTestId("budget-paid", undefined, { timeout: 10_000 });
  await waitFor(() => expect(document.querySelector(".late-in")).toBeNull());
  await frame();
  await frame();
}

function go(hash: string) {
  history.replaceState(null, "", hash);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

const busyPanel = () =>
  document.querySelector<HTMLElement>('.view-arrive [aria-busy="true"]:has(.late-in)');
const waiting = () =>
  waitFor(
    () => {
      const el = busyPanel()?.querySelector<HTMLElement>(".late-in");
      if (!el) throw new Error("the panel shows no skeleton");
      return el;
    },
    { timeout: 10_000 },
  );
const blocks = (el: Element) =>
  [...el.querySelectorAll("[aria-hidden=true]")].filter(
    (block) => block.getBoundingClientRect().height > 40,
  );
const holdLeft = (el: Element) => Number.parseFloat(getComputedStyle(el).animationDelay);

function lateClock() {
  const now = performance.now.bind(performance);
  let later = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now() + later);
  return (ms: number) => {
    later += ms;
  };
}

const FIRST_READS = [
  ["seating", at("/seating"), "Loading…"],
  ["invite", at("/invite"), "Loading invite…"],
  ["vendors browse", at("/vendors/browse"), "Loading vendors…"],
  ["vendor enquiries", at("/vendors/enquiries"), "Loading enquiries…"],
  ["run sheet", at("/run-sheet"), "Loading…"],
] as const;

describe("a panel on its way", () => {
  it("counts one wait from the chunk to the first read", async () => {
    const pass = lateClock();
    await openBudgetAtRest();
    go(at("/run-sheet"));
    const chunk = await waiting();
    expect(holdLeft(chunk)).toBeGreaterThan(0);
    pass(5_000);
    runSheetChunk.land();
    await waitFor(() => expect(chunk.isConnected).toBe(false), { timeout: 10_000 });
    const read = await waiting();
    expect(holdLeft(read)).toBeLessThanOrEqual(0);
  });

  for (const [name, hash, said] of FIRST_READS) {
    it(`${name}: shows blocks and no loading words, and tells a screen reader`, async () => {
      runSheetChunk.land();
      open(hash);
      await screen.findByText(said, undefined, { timeout: 10_000 });
      const skeleton = await waiting();
      expect(blocks(skeleton).length).toBeGreaterThanOrEqual(3);
      expect(visibleWaitingWords()).toEqual([]);
      const panel = busyPanel()!;
      const status = within(panel.parentElement!).getByRole("status");
      expect(status.textContent).toBe(said);
      expect(status.closest("[aria-busy]")).toBeNull();
      expect(status.getBoundingClientRect().width).toBeLessThanOrEqual(1);
      expect(panel.getBoundingClientRect().height).toBeGreaterThanOrEqual(320);
      expect(skeleton.closest("[aria-hidden=true]")).toBeNull();
    });
  }

  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    it(`stays unseen for 300ms on a module change, then shows, motion ${reducedMotion}`, async () => {
      await commands.emulateMedia({ reducedMotion });
      await openBudgetAtRest();
      go(at("/seating"));
      const skeleton = await waiting();
      const hold = skeleton
        .getAnimations()
        .find((a) => a instanceof CSSAnimation && a.animationName === "late-in");
      if (!hold) throw new Error("the panel's skeleton is not held");
      hold.currentTime = 250;
      expect(getComputedStyle(skeleton).opacity).toBe("0");
      hold.currentTime = 310;
      await expect.poll(() => getComputedStyle(skeleton).opacity).toBe("1");
    });
  }

  it("is there at once when the portal's outline already was", async () => {
    const pass = lateClock();
    let answer!: (response: Response) => void;
    const weddings = new Promise<Response>((resolve) => (answer = resolve));
    answers["/api/organiser/weddings"] = () => weddings;
    open(at("/seating"));
    await screen.findByRole("button", { name: /account menu/i });
    pass(5_000);
    answer(json({ weddings: [WEDDING] }));
    expect(holdLeft(await waiting())).toBeLessThanOrEqual(0);
  });

  it("waits afresh for the next panel once one has landed", async () => {
    runSheetChunk.land();
    const pass = lateClock();
    let answer!: (response: Response) => void;
    const sheet = new Promise<Response>((resolve) => (answer = resolve));
    answers["/run-sheet"] = () => sheet;
    open(at("/run-sheet"));
    await waiting();
    pass(5_000);
    answer(json({ scope: "full", viewerHostId: null, items: [], people: [] }));
    await screen.findByText("Nothing is timed for the day yet.");
    await frame();
    go(at("/seating"));
    expect(holdLeft(await waiting())).toBeGreaterThan(0.2);
  });

  it("draws the seating chart's own columns while the chart is read", async () => {
    await page.viewport(1280, 900);
    answers["/events"] = () => json([EVENT]);
    open(at("/seating"));
    await screen.findByLabelText("Event", undefined, { timeout: 10_000 });
    const skeleton = await waiting();
    expect(visibleWaitingWords()).toEqual([]);
    expect(screen.getAllByText("Loading…")).toHaveLength(1);
    const [pool, first] = blocks(skeleton).map((el) => el.getBoundingClientRect());
    expect(first!.left).toBeGreaterThan(pool!.right);
  });

  it("gives way to the words of a read that failed", async () => {
    answers["/events"] = () => json({}, 500);
    open(at("/seating"));
    await screen.findByText("Couldn't load your events. Refresh to try again.", undefined, {
      timeout: 10_000,
    });
    expect(busyPanel()).toBeNull();
    expect(screen.queryByText("Loading…")).toBeNull();
    cleanup();
    document.getElementById("boot-chrome")?.remove();
    __resetEventsCache();
    answers["/events"] = () => json([EVENT]);
    answers["/seating/events/e_rec"] = () => json({}, 500);
    open(at("/seating"));
    await screen.findByText("Couldn't load the seating chart. Refresh to try again.");
    expect(busyPanel()).toBeNull();
    expect(screen.queryByText("Loading…")).toBeNull();
  });

  it("draws the starter checklist's rows hollow in its dialog", async () => {
    answers["/tasks"] = () => json({ tasks: [] });
    open(at("/checklist"));
    await userEvent.click(
      await screen.findByRole("button", { name: "Preview the starter checklist" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelector(".late-in [data-skeleton-outline]")).not.toBeNull();
    expect(within(dialog).getByRole("status").textContent).toBe("Loading…");
    expect(within(dialog).queryAllByRole("checkbox")).toEqual([]);
    expect(visibleWaitingWords()).toEqual([]);
  });

  for (const [size, width, height] of SIZES) {
    for (const colorScheme of ["light", "dark"] as const) {
      it(`is pictured, ${size}, ${colorScheme}`, async () => {
        runSheetChunk.land();
        await page.viewport(width, height);
        await commands.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        const shoot = async (name: string) => {
          for (const el of document.querySelectorAll(".late-in")) {
            for (const animation of el.getAnimations()) animation.finish();
          }
          await document.fonts.ready;
          await frame();
          expect(visibleWaitingWords()).toEqual([]);
          await page.screenshot({
            path: `../../../../e2e-artifacts/cire-host/panel-skeleton/${name}-${size}-${colorScheme}.png`,
          });
          cleanup();
          document.getElementById("boot-chrome")?.remove();
          __resetEventsCache();
          resetViewCaches();
        };
        for (const [name, hash] of FIRST_READS) {
          open(hash);
          await waiting();
          await shoot(name.replaceAll(" ", "-"));
        }
        answers["/events"] = () => json([EVENT]);
        open(at("/seating"));
        await screen.findByLabelText("Event");
        await waiting();
        await shoot("seating-chart");
        answers["/tasks"] = () => json({ tasks: [] });
        open(at("/checklist"));
        await userEvent.click(
          await screen.findByRole("button", { name: "Preview the starter checklist" }),
        );
        await screen.findByRole("dialog");
        await shoot("starter-checklist");
      });
    }
  }
});

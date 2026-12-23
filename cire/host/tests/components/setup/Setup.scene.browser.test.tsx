import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { signedInMock } = await import("../../test-support/setup-api");
  return signedInMock();
});
vi.mock("@shared/toast", async () => {
  const { toastsMock } = await import("../../test-support/setup-api");
  return toastsMock();
});
vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));

import type { WeddingSettings } from "../../../src/lib/settings-store";
import { BOTH_PLANS, inSetup, profile } from "../../test-support/setup-api";
import { button, openPortal, question, resetPortal } from "../../test-support/setup-portal";

const YEAR = new Date().getFullYear() + 1;

beforeAll(async () => {
  await import("../../../src/components/setup/Setup");
});

beforeEach(async () => {
  await page.viewport(1440, 900);
});

afterEach(() => {
  cleanup();
  resetPortal();
});

const open = (name: string, saved: Partial<WeddingSettings> = {}) =>
  openPortal(`/#/w/wed_a/setup/${name}`, {
    weddings: [inSetup("plan")],
    upgrades: BOTH_PLANS,
    profile: profile(saved),
  });
const frame = () => document.querySelector<HTMLElement>("[data-setup]")!;
const part = (name: string) => frame().querySelector<HTMLElement>(`.${name}`)!;
const box = (el: Element) => el.getBoundingClientRect();
const opening = () => part("sc-stage").dataset.opening;
const shown = (el: Element) => Number(getComputedStyle(el).opacity);
const press = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));

function lessMotion() {
  onTestFinished(() => commands.emulateMedia({ reducedMotion: "no-preference" }));
  return commands.emulateMedia({ reducedMotion: "reduce" });
}

function firstFrame(): Promise<{ opening: string | undefined; dark: number; covers: boolean }> {
  return new Promise((resolve) => {
    const watch = new MutationObserver(() => {
      if (!frame()) return;
      watch.disconnect();
      const dark = box(part("sc-dark"));
      const covers = dark.width >= innerWidth && dark.height >= innerHeight && dark.top <= 0;
      resolve({ opening: opening(), dark: shown(part("sc-dark")), covers });
    });
    watch.observe(document.body, { childList: true, subtree: true });
  });
}

describe("the dark setup opens from", () => {
  it("is there from the first frame of a new wedding, and lifts by itself", async () => {
    const first = firstFrame();
    openPortal("/#/weddings/new");
    expect(await first).toEqual({ opening: "dark", dark: 1, covers: true });
    await waitFor(() => expect(opening()).toBe("done"), { timeout: 5_000 });
    await waitFor(() => expect(shown(part("sc-dark"))).toBe(0));
    expect(document.activeElement).toBe(await question("Whose wedding is it?"));
  });

  it("goes at the first key, which is typed", async () => {
    openPortal("/#/weddings/new");
    await waitFor(() => expect(document.activeElement?.tagName).toBe("H1"));
    const partner = await screen.findByRole<HTMLInputElement>("textbox", {
      name: "Your partner’s name",
    });
    partner.focus();
    expect(opening()).not.toBe("done");
    await userEvent.keyboard("S");
    expect(opening()).toBe("done");
    expect(partner.value).toBe("S");
  });

  it("never shows for a wedding come back to", async () => {
    const first = firstFrame();
    open("names");
    expect(await first).toMatchObject({ opening: "done", dark: 0 });
  });

  it("only fades for somebody who wants less motion", async () => {
    await lessMotion();
    const first = firstFrame();
    openPortal("/#/weddings/new");
    expect((await first).opening).toBe("dark");
    const seen = new Set<string | undefined>();
    await waitFor(() => {
      seen.add(opening());
      expect(opening()).toBe("done");
    });
    expect([...seen]).not.toContain("lit");
  });
});

describe("the desk", () => {
  it("is out of the way of a keyboard and a screen reader, and keeps no heading's focus", async () => {
    open("country", { country: "GB" });
    const heading = await question("Where are you based?");
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const scene = part("sc-scene");
    expect(scene.getAttribute("aria-hidden")).toBe("true");
    expect(scene.querySelectorAll("a, button, input, select, [tabindex]")).toHaveLength(0);
  });

  it("stands beside the question in a wide window, and above it on a phone", async () => {
    open("names");
    const heading = await question("Whose wedding is it?");
    expect(box(part("sc-card")).right).toBeLessThan(box(heading).left);
    expect(box(part("sc-stage")).height).toBeCloseTo(innerHeight, 0);

    await page.viewport(390, 844);
    await waitFor(() => expect(box(part("sc-stage")).bottom).toBeLessThan(box(heading).top));
    expect(box(part("sc-card")).bottom).toBeLessThan(box(heading).top);
    frame().scrollTop = 400;
    expect(box(part("sc-stage")).top).toBeCloseTo(0, 0);
  });

  it("puts the names on the card as they are typed", async () => {
    open("names");
    const first = await screen.findByRole("textbox", { name: "Your name" });
    await userEvent.fill(first, "Priya");
    await waitFor(() => expect(part("sc-names").textContent).toBe("Priya & Sam"));
  });

  it("prints the country on a stamp once it is chosen, and an envelope for each guest", async () => {
    open("country");
    await userEvent.fill(await screen.findByRole("combobox", { name: "Country" }), "France");
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(part("sc-stamp").querySelector(".sc-st:not([data-gone])")?.textContent).toBe("FRANCE"),
    );
    await press("Continue");
    await question("When is it?");
    await press("Continue");
    const guests = await screen.findByRole("spinbutton", { name: /Guests/ });
    await userEvent.fill(guests, "7");
    await waitFor(() => expect(frame().querySelectorAll(".sc-sheet")).toHaveLength(7));
  });

  it("says what is answered in words, and that the partner is an owner", async () => {
    openPortal("/#/w/wed_a/setup/partner", {
      weddings: [inSetup("plan")],
      upgrades: BOTH_PLANS,
      profile: profile({ guestCountEstimate: 140, budgetTotalMinor: 4_000_000 }),
      hosts: [
        { osnProfileId: "usr_owner", handle: "mia", role: "owner" },
        { osnProfileId: "usr_sam", handle: "sam", role: "owner" },
      ],
    });
    await screen.findByText(/@sam is an owner/);
    await press("Continue");
    await question("Where are you based?");
    const said = screen.getByRole("list", { name: "Your wedding so far" });
    expect(said.textContent).toContain("Sam is an owner too");
    expect(said.textContent).toContain("About 140 guests");
    expect(said.textContent).toContain("$40,000 budget");
  });

  it("moves nothing for somebody who wants less motion: the old arrangement fades off", async () => {
    await lessMotion();
    open("partner");
    await question("Planning together?");
    await press("Skip for now");
    await question("Where are you based?");
    const travels = document
      .getAnimations()
      .filter((run) => (run.effect as KeyframeEffect | null)?.target?.closest(".sc-scene"))
      .filter((run) => Number(run.effect?.getComputedTiming().duration) > 1)
      .flatMap((run) => (run.effect as KeyframeEffect).getKeyframes())
      .filter((frameOf) => "transform" in frameOf || "translate" in frameOf);
    expect(travels).toEqual([]);
    const { transform } = getComputedStyle(part("sc-card"));
    await new Promise((resolve) =>
      part("sc-card").ownerDocument.defaultView!.requestAnimationFrame(resolve),
    );
    expect(getComputedStyle(part("sc-card")).transform).toBe(transform);
  });
});

describe("the month tiles", () => {
  const cloth = () => frame().style.getPropertyValue("--cloth");
  const tile = async (name: string) =>
    (await screen.findByRole("radio", { name })).closest<HTMLElement>("label")!;

  it("light the desk as they are pointed at, and give the light back", async () => {
    open("month", { country: "GB", weddingMonth: `${YEAR}-06` });
    const january = await tile("January");
    await waitFor(() => expect(cloth()).not.toBe(""));
    const june = cloth();
    await userEvent.hover(january);
    await waitFor(() => expect(cloth()).not.toBe(june));
    expect(cloth()).toBe(january.style.getPropertyValue("--cloth"));
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "June" }).checked).toBe(true);
    await userEvent.hover(await question("When is it?"));
    await waitFor(() => expect(cloth()).toBe(june));
  });

  it("move by the arrow keys, and the desk follows", async () => {
    open("month", { country: "GB", weddingMonth: `${YEAR}-06` });
    (await screen.findByRole("radio", { name: "June" })).focus();
    await userEvent.keyboard("{ArrowRight}");
    const july = screen.getByRole<HTMLInputElement>("radio", { name: "July" });
    expect(july.checked).toBe(true);
    expect(document.activeElement).toBe(july);
    await waitFor(async () =>
      expect(cloth()).toBe((await tile("July")).style.getPropertyValue("--cloth")),
    );
    expect(part("sc-month").textContent).toBe(`July ${YEAR}`);
  });
});

describe("a window with little height", () => {
  it("keeps the field typed in in sight while a keyboard is up", async () => {
    await page.viewport(390, 844);
    const seen = Object.assign(new EventTarget(), {
      height: 844,
      offsetTop: 0,
      scale: 1,
    });
    vi.spyOn(window, "visualViewport", "get").mockReturnValue(seen as unknown as VisualViewport);
    onTestFinished(() => void vi.restoreAllMocks());
    open("size");
    const budget = await screen.findByRole("spinbutton", { name: /Budget/ });
    await userEvent.click(budget);
    Object.assign(seen, { height: 380, offsetTop: 40 });
    seen.dispatchEvent(new Event("resize"));
    await waitFor(() => expect(box(frame()).height).toBeCloseTo(380, 0));
    expect(box(frame()).top).toBeCloseTo(40, 0);
    await waitFor(() => {
      expect(box(budget).top).toBeGreaterThanOrEqual(box(part("sc-stage")).bottom);
      expect(box(budget).bottom).toBeLessThanOrEqual(box(button("Continue")).top);
    });
    Object.assign(seen, { height: 844, offsetTop: 0 });
    seen.dispatchEvent(new Event("resize"));
    await waitFor(() => expect(box(frame()).height).toBeCloseTo(844, 0));
  });

  it("leaves the way out where it can be pressed, whatever has scrolled under it", async () => {
    await page.viewport(1280, 560);
    open("plan");
    await screen.findByRole("radio", { name: /Crimson/ });
    for (const by of [0, 120, 240]) {
      frame().scrollTop = by;
      for (const name of ["Back", "Finish later"]) {
        const { left, top, width, height } = box(button(name));
        const under = document.elementFromPoint(left + width / 2, top + height / 2);
        expect(button(name).contains(under), `${name} at ${by}`).toBe(true);
      }
    }
  });
});

it("stops its clock and lets go of the window as it closes", async () => {
  const started = vi.spyOn(window, "setInterval");
  const stopped = vi.spyOn(window, "clearInterval");
  const seen = window.visualViewport!;
  const added = vi.spyOn(seen, "addEventListener");
  const removed = vi.spyOn(seen, "removeEventListener");
  onTestFinished(() => void vi.restoreAllMocks());
  open("month", { country: "AU" });
  await question("When is it?");
  await press("Finish later");
  await waitFor(() => expect(frame()).toBeNull());
  const clocks = started.mock.results
    .filter((_, i) => started.mock.calls[i]![1] === 30_000)
    .map((result) => result.value);
  expect(clocks.length).toBeGreaterThan(0);
  expect(stopped.mock.calls.map(([id]) => id)).toEqual(expect.arrayContaining(clocks));
  expect(added.mock.calls.length).toBeGreaterThan(0);
  expect(removed.mock.calls).toEqual(added.mock.calls);
});

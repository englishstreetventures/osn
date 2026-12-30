import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import { localDay } from "../../../src/lib/days";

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
import { BOTH_PLANS, FakeApi, inSetup, json, profile } from "../../test-support/setup-api";
import { button, openPortal, question, resetPortal } from "../../test-support/setup-portal";

const YEAR = Number(localDay(epochMilliseconds()).slice(0, 4)) + 1;

beforeAll(async () => {
  await (await import("../../../src/components/setup/load-setup")).loadSetup();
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
const lineOf = (el: Element) => Number.parseFloat(getComputedStyle(el).lineHeight);
const shown = (el: Element) => Number(getComputedStyle(el).opacity);
const onlyDrawn = (name: string) => {
  const drawn = [...frame().querySelectorAll<HTMLElement>(name)].filter(
    (el) => el.getClientRects().length > 0,
  );
  expect(drawn).toHaveLength(1);
  return drawn[0]!;
};
const canPress = (name: string) => {
  const { left, top, width, height } = box(button(name));
  const under = document.elementFromPoint(left + width / 2, top + height / 2);
  return button(name).contains(under);
};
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

it.each([390, 1280])(
  "ends the line that says a read failed with its own action, at %i wide",
  async (width) => {
    await page.viewport(width, 844);
    const api = new FakeApi({ weddings: [inSetup("size")] });
    api.next("GET", /settings/, () => json({}, 500));
    openPortal("/#/w/wed_a/setup/size", api);
    const words = (await screen.findByText(/Could not read what you have saved/)).closest(
      "[role=alert]",
    )!;
    const again = button("Try again");
    const alone = words.getClientRects().length;
    expect(box(words.parentElement!).height).toBeLessThan((alone + 1) * lineOf(words) + 1);
    expect(box(again).height).toBeLessThan(lineOf(words) + 1);
    expect(box(words.parentElement!).height % lineOf(words)).toBeCloseTo(0, 0);
    await userEvent.click(again);
    await screen.findByRole("spinbutton", { name: /Guests/ });
  },
);

it("adds nothing to scroll to from the dark, in an engine that keeps it in the frame", async () => {
  openPortal("/#/weddings/new");
  await question("Whose wedding is it?");
  frame().style.contain = "layout";
  expect(frame().scrollHeight).toBe(frame().clientHeight);
});

describe("one question giving way to the next", () => {
  it("leaves a copy where it stood, that nobody can reach or hear, and takes it away", async () => {
    await page.viewport(390, 560);
    open("size", { country: "GB" });
    const heading = await question("How big, and how much?");
    await screen.findByRole("spinbutton", { name: /Budget/ });
    frame().scrollTop = 60;
    expect(frame().scrollTop).toBe(60);
    const { top } = box(heading);
    const left = new Promise<Record<string, unknown>>((resolve) => {
      const watch = new MutationObserver(() => {
        const copy = part("sc-ask").querySelector<HTMLElement>(":scope > [inert]");
        if (!copy) return;
        watch.disconnect();
        const said = "[id], [name], [for], [form], [role], [aria-live]";
        resolve({
          top: Math.round(box(copy.querySelector("h1")!).top),
          said: copy.querySelectorAll(said).length + Number(copy.matches(said)),
          hidden: copy.getAttribute("aria-hidden"),
        });
      });
      watch.observe(part("sc-ask"), { childList: true });
    });
    button("Continue").click();
    expect(await left).toEqual({ top: Math.round(top), said: 0, hidden: "true" });
    await question("Which plan suits you?");
    await waitFor(() => expect(part("sc-ask").querySelector("[inert]")).toBeNull());
  });
});

describe("the desk", () => {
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

  it("sets a name as it is typed without asking for the page's face again", async () => {
    open("names");
    const first = await screen.findByRole("textbox", { name: "Your name" });
    await waitFor(() => expect(part("sc-names").textContent).toBe("Mia & Sam"));
    const asked = vi.spyOn(window, "getComputedStyle");
    onTestFinished(() => void vi.restoreAllMocks());
    await userEvent.type(first, "belle");
    await waitFor(() => expect(part("sc-names").textContent).toBe("Miabelle & Sam"));
    const ofPage = asked.mock.calls.filter(([el]) => el === document.documentElement);
    expect(ofPage).toEqual([]);
  });

  it("prints the country on a stamp once it is chosen, and an envelope for each guest", async () => {
    open("country");
    await userEvent.fill(await screen.findByRole("combobox", { name: /^Country/ }), "France");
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

  it("says what is answered once, clear of the step, however long the partner's name", async () => {
    await page.viewport(390, 844);
    const partner = "Wilhelmina-Alexandrina Featherstonehaugh";
    openPortal("/#/w/wed_a/setup/partner", {
      weddings: [{ ...inSetup("plan"), displayName: `Mia & ${partner}` }],
      upgrades: BOTH_PLANS,
      hosts: [
        { osnProfileId: "usr_owner", handle: "mia", role: "owner" },
        { osnProfileId: "usr_sam", handle: "sam", role: "owner" },
      ],
    });
    await screen.findByText(/@sam is an owner/);
    await press("Continue");
    const heading = await question("Where are you based?");
    expect(screen.getAllByRole("list", { name: "Your wedding so far" })).toHaveLength(1);
    const said = onlyDrawn(".sc-facts li:not(.sr-only)");
    expect(said.textContent).toBe(`${partner} is an owner too`);
    const words = document.createRange();
    words.selectNodeContents(said);
    const step = document.createRange();
    step.selectNodeContents(document.querySelector("#setup-step")!);
    await waitFor(() => {
      expect(words.getBoundingClientRect().left).toBeGreaterThan(
        step.getBoundingClientRect().right,
      );
      expect(words.getBoundingClientRect().bottom).toBeLessThanOrEqual(box(heading).top);
    });
    await page.viewport(1440, 900);
    expect(screen.getAllByRole("list", { name: "Your wedding so far" })).toHaveLength(1);
  });

  it("copies nothing as guests are typed, and no id, for somebody who wants less motion", async () => {
    await lessMotion();
    open("size", { country: "GB", guestCountEstimate: 5 });
    const guests = await screen.findByRole("spinbutton", { name: /Guests/ });
    const copied = vi.spyOn(Element.prototype, "cloneNode");
    onTestFinished(() => void vi.restoreAllMocks());
    await userEvent.type(guests, "0");
    await waitFor(() => expect(part("sc-count")).toBeTruthy());
    const ofDesk = () =>
      copied.mock.contexts.filter((el) => (el as Element).classList.contains("sc-world"));
    expect(ofDesk()).toHaveLength(0);
    const doubled = new Promise<string[]>((resolve) => {
      const watch = new MutationObserver(() => {
        if (frame().querySelectorAll(".sc-world").length < 2) return;
        watch.disconnect();
        const ids = [...frame().querySelectorAll(".sc-scene [id]")].map(({ id }) => id);
        resolve(ids.filter((id, i) => ids.indexOf(id) !== i));
      });
      watch.observe(part("sc-scene"), { childList: true });
    });
    await press("Continue");
    expect(await doubled).toEqual([]);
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

  it("answer the pointer at a hover's pace, and turn to the chosen look at the choice's", async () => {
    open("month", { country: "GB", weddingMonth: `${YEAR}-06` });
    const paces = (name: string) => {
      const probe = document.createElement("i");
      probe.style.cssText = `transition: opacity ${name}`;
      frame().append(probe);
      const { transitionDuration, transitionTimingFunction } = getComputedStyle(probe);
      probe.remove();
      return [transitionDuration, transitionTimingFunction];
    };
    const of = (el: Element) => {
      const { transitionDuration, transitionTimingFunction } = getComputedStyle(el);
      const once = (list: string, apart: RegExp) => [...new Set(list.split(apart))].join();
      return [once(transitionDuration, /, /), once(transitionTimingFunction, /(?<=\)), /)];
    };
    expect(of(await tile("January"))).toEqual(paces("var(--dur-fast) var(--ease-out)"));
    expect(of(await tile("June"))).toEqual(paces("var(--dur-base) var(--ease-in-out)"));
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

it("shows the month chosen, and the one focused, in a contrast theme", async () => {
  onTestFinished(() => commands.emulateMedia({ forcedColors: "none" }));
  await commands.emulateMedia({ forcedColors: "active" });
  open("month", { weddingMonth: `${YEAR}-06` });
  await screen.findByRole("radio", { name: "June" });
  const outlined = () =>
    [...frame().querySelectorAll<HTMLElement>(".sc-mo")]
      .filter((el) => getComputedStyle(el).outlineStyle !== "none")
      .map((el) => el.textContent);
  expect(outlined()).toEqual(["Jun"]);
  await userEvent.click(screen.getByText("We haven’t decided"));
  await waitFor(() => expect(outlined()).toEqual(["We haven’t decided"]));
  await userEvent.keyboard("{ArrowRight}");
  await waitFor(() => expect(outlined()).toEqual(["Jan"]));
  const chosen = frame().querySelector(".sc-mo input:checked + span")!;
  expect(getComputedStyle(chosen, "::after").outlineStyle).toBe("solid");
});

it("keeps the picture's own colours in a contrast theme, and runs it out into the page", async () => {
  onTestFinished(() => commands.emulateMedia({ forcedColors: "none" }));
  await commands.emulateMedia({ forcedColors: "active" });
  open("month", { country: "GB", weddingMonth: `${YEAR}-06` });
  await question("When is it?");
  expect(getComputedStyle(part("sc-scene")).forcedColorAdjust).toBe("none");
  expect(getComputedStyle(frame()).getPropertyValue("--page")).toBe("Canvas");
});

const keyboardOver = () => {
  const seen = Object.assign(new EventTarget(), {
    height: innerHeight,
    offsetTop: 0,
    scale: 1,
  });
  vi.spyOn(window, "visualViewport", "get").mockReturnValue(seen as unknown as VisualViewport);
  onTestFinished(() => void vi.restoreAllMocks());
  return (height: number, offsetTop = 0) => {
    Object.assign(seen, { height, offsetTop });
    seen.dispatchEvent(new Event("resize"));
  };
};

const canHear = (list: HTMLElement) =>
  [...list.querySelectorAll("li")].filter((el) => el.checkVisibility()).map((el) => el.textContent);

it("has every answer in words on a phone, where only a co-owner's line is printed", async () => {
  await page.viewport(390, 844);
  openPortal("/#/w/wed_a/setup/plan", {
    weddings: [inSetup("plan")],
    upgrades: BOTH_PLANS,
    profile: profile({ guestCountEstimate: 140, budgetTotalMinor: 4_000_000 }),
  });
  await question("Which plan suits you?");
  await screen.findByRole("radio", { name: /Crimson/ });
  const list = () => screen.getByRole("list", { name: "Your wedding so far" });
  await waitFor(() => expect(canHear(list()).join()).toContain("$40,000 budget"));
  expect(canHear(list()).join()).toContain("About 140 guests");
  const printed = [...list().querySelectorAll("li")].filter(
    (el) => el.checkVisibility() && el.getBoundingClientRect().width > 1,
  );
  expect(printed).toEqual([]);
  expect(list().getBoundingClientRect().height).toBeLessThan(2);
  const phone = canHear(list());
  await page.viewport(1440, 900);
  await waitFor(() => expect(canHear(list())).toEqual(phone));
});

describe("a window with little height", () => {
  it.each([
    [844, 340],
    [853, 450],
    [640, 330],
    [320, 256],
  ])("leaves room for the question at %i × %i, and its bar in reach", async (width, height) => {
    await page.viewport(width, height);
    open("size");
    const budget = await screen.findByRole("spinbutton", { name: /Budget/ });
    for (const by of [0, 150]) {
      frame().scrollTop = by;
      expect(canPress("Back"), `Back at ${by}`).toBe(true);
      expect(canPress("Finish later"), `Finish later at ${by}`).toBe(true);
    }
    const top = Math.max(box(part("sc-stage")).bottom, box(part("sc-head")).bottom);
    const foot = frame().querySelector("[data-setup-foot]")!;
    const bottom =
      getComputedStyle(foot).position === "sticky" ? height - box(foot).height : height;
    expect(bottom - top).toBeGreaterThanOrEqual(120);
    const veil = getComputedStyle(part("sc-head"), "::before");
    expect(parseFloat(veil.height)).toBeLessThanOrEqual(box(part("sc-stage")).height);
    expect(veil.maskImage).toMatch(/^linear-gradient\(.* 55%, rgba\(0, 0, 0, 0\)\)$/);
    budget.focus();
    expect(box(budget).top).toBeGreaterThanOrEqual(top);
    expect(box(budget).bottom).toBeLessThanOrEqual(bottom);
  });

  it.each([
    [853, 450],
    [800, 540],
  ])("takes a press of Continue from a field at %i × %i", async (width, height) => {
    await page.viewport(width, height);
    open("size");
    await userEvent.click(await screen.findByRole("spinbutton", { name: /Guests/ }));
    await userEvent.keyboard("90");
    const picture = box(part("sc-stage")).height;
    await press("Continue");
    await question("Which plan suits you?");
    expect(box(part("sc-stage")).height).toBe(picture);
  });

  it("keeps the field typed in in sight while a keyboard is up", async () => {
    await page.viewport(390, 844);
    const leaveInSight = keyboardOver();
    open("size");
    const budget = await screen.findByRole("spinbutton", { name: /Budget/ });
    await userEvent.click(budget);
    leaveInSight(380, 40);
    await waitFor(() => expect(box(frame()).height).toBeCloseTo(380, 0));
    expect(box(frame()).top).toBeCloseTo(40, 0);
    await waitFor(() => {
      expect(box(budget).top).toBeGreaterThanOrEqual(box(part("sc-stage")).bottom);
      expect(box(budget).bottom).toBeLessThanOrEqual(box(button("Continue")).top);
    });
    leaveInSight(844);
    await waitFor(() => expect(box(frame()).height).toBeCloseTo(844, 0));
    const { style } = frame();
    expect([style.height, style.top, style.getPropertyValue("--frame-h")]).toEqual(["", "", ""]);
  });

  it.each([
    [844, 390],
    [932, 430],
  ])("gives the question what a keyboard leaves of a phone on its side, %i × %i", async (w, h) => {
    await page.viewport(w, h);
    const leaveInSight = keyboardOver();
    open("size");
    const budget = await screen.findByRole("spinbutton", { name: /Budget/ });
    await userEvent.click(budget);
    leaveInSight(150);
    await waitFor(() => expect(box(frame()).height).toBeCloseTo(150, 0));
    const foot = frame().querySelector("[data-setup-foot]")!;
    expect(getComputedStyle(foot).position).toBe("static");
    await waitFor(() => {
      expect(box(budget).top).toBeGreaterThanOrEqual(box(part("sc-head")).bottom);
      expect(box(budget).bottom).toBeLessThanOrEqual(150);
    });
    expect(canPress("Back")).toBe(true);
    leaveInSight(h);
    await waitFor(() => expect(getComputedStyle(foot).position).toBe("sticky"));
  });

  it("draws no line over a plan's foot that scrolls with the page", async () => {
    await page.viewport(390, 844);
    const leaveInSight = keyboardOver();
    open("plan");
    await screen.findByRole("radio", { name: /Crimson/ });
    const line = () => getComputedStyle(frame().querySelector("[data-setup-foot]")!).boxShadow;
    expect(line()).not.toBe("none");
    leaveInSight(300);
    await waitFor(() => expect(line()).toBe("none"));
  });

  it("leaves the way out where it can be pressed, whatever has scrolled under it", async () => {
    await page.viewport(1280, 560);
    open("plan");
    await screen.findByRole("radio", { name: /Crimson/ });
    for (const by of [0, 120, 240]) {
      frame().scrollTop = by;
      for (const name of ["Back", "Finish later"]) {
        expect(canPress(name), `${name} at ${by}`).toBe(true);
      }
    }
  });
});

it("stops its clock and lets go of the window as it closes", async () => {
  const started = vi.spyOn(window, "setInterval");
  const heard = [window, document].map((target) => ({
    added: vi.spyOn(target, "addEventListener"),
    removed: vi.spyOn(target, "removeEventListener"),
  }));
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
  const looks = new Set(
    started.mock.calls.filter(([, ms]) => ms === 30_000).map(([look]) => look as unknown),
  );
  const ofClock = (calls: unknown[][]) =>
    calls.filter(([, handler]) => looks.has(handler)).map(([name]) => name);
  const [onWindow, onDocument] = heard;
  expect(new Set(ofClock(onWindow!.added.mock.calls))).toEqual(new Set(["focus"]));
  expect(new Set(ofClock(onDocument!.added.mock.calls))).toEqual(new Set(["visibilitychange"]));
  for (const one of heard) {
    expect(ofClock(one.removed.mock.calls)).toEqual(ofClock(one.added.mock.calls));
  }
  expect(added.mock.calls.length).toBeGreaterThan(0);
  expect(removed.mock.calls).toEqual(added.mock.calls);
});

it("lets go of the keys and presses it waits for, closed while still dark", async () => {
  const added = vi.spyOn(window, "addEventListener");
  const removed = vi.spyOn(window, "removeEventListener");
  vi.spyOn(window, "requestAnimationFrame").mockReturnValue(0);
  onTestFinished(() => void vi.restoreAllMocks());
  openPortal("/#/weddings/new");
  await question("Whose wedding is it?");
  expect(opening()).toBe("dark");
  const ends = ["pointerdown", "keydown", "input"];
  const input = added.mock.calls.find(([name]) => name === "input");
  const ofOpening = (calls: unknown[][]) =>
    calls.filter(([, handler]) => handler === input?.[1]).map(([name]) => name);
  expect(ofOpening(added.mock.calls)).toEqual(ends);
  cleanup();
  expect(ofOpening(removed.mock.calls)).toEqual(ends);
});

it("gives way in a short window that has the phone's layout, whatever the font size", async () => {
  onTestFinished(() => void document.documentElement.style.removeProperty("font-size"));
  document.documentElement.style.fontSize = "125%";
  await page.viewport(1000, 450);
  open("size");
  const heading = await question("How big, and how much?");
  expect(box(part("sc-stage")).bottom).toBeLessThanOrEqual(box(heading).top);
  expect(frame().hasAttribute("data-tight")).toBe(true);
  await page.viewport(1200, 450);
  await waitFor(() => expect(frame().hasAttribute("data-tight")).toBe(false));
});

const isOnTop = (el: Element) => {
  const { left, top, width, height } = box(el);
  return el.contains(document.elementFromPoint(left + 20, top + height / 2)) && width > 0;
};

it.each([390, 1280])("lays the people found over the page's foot at %i px", async (width) => {
  await page.viewport(width, 844);
  const api = new FakeApi({ weddings: [inSetup("partner")] });
  const profiles = ["al", "ali", "alina"].map((handle) => ({
    profileId: `usr_${handle}`,
    handle,
    displayName: "Alina Osei",
  }));
  api.next("GET", /handle-search/, () => json({ profiles }));
  openPortal("/#/w/wed_a/setup/partner", api);
  await question("Planning together?");
  await userEvent.click(await screen.findByRole("combobox", { name: /Musubi handle/ }));
  const rows = await screen.findAllByRole("option");
  const foot = box(frame().querySelector("[data-setup-foot]")!);
  expect(rows.some((row) => box(row).bottom > foot.top && box(row).top < foot.bottom)).toBe(true);
  await waitFor(() => expect(rows.filter((row) => !isOnTop(row))).toEqual([]));
  await userEvent.click(rows[0]!);
  await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
});

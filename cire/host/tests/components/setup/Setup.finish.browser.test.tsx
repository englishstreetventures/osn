import type { GildedOptions, GildedWave } from "@cire/waves/gilded";
import { holdGilded, releaseGilded } from "@cire/waves/gilded";
import type { SignalEvent } from "@shared/realtime/client";
import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../../src/styles/global.css";

const code = vi.hoisted(() => ({
  arrives: null as (() => Promise<void>) | null,
  asked: 0,
  reads: [] as Promise<unknown>[],
  waves: [] as unknown[],
  breaks: null as "made" | "placed" | "run" | null,
  breaksRun: () => {},
  ends: null as Promise<void> | null,
}));
const ticks = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/touch-feedback", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/touch-feedback")>()),
  haptic: ticks,
}));
vi.mock("../../../src/lib/gilded-loader", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../src/lib/gilded-loader")>();
  return {
    loadGilded: async () => {
      code.asked += 1;
      const read = Promise.resolve(code.arrives?.()).then(() => real.loadGilded());
      code.reads.push(read.catch(() => {}));
      const module = await read;
      class Watched extends module.GildedWave {
        constructor(frame: HTMLElement) {
          if (code.breaks === "made") throw new Error("not made");
          super(frame);
          code.waves.push(this);
        }
        override update(next: GildedOptions) {
          if (code.breaks === "placed" && next.revealed) throw new Error("not placed");
          if (code.breaks === "run" && !next.revealed) code.breaksRun();
          super.update({
            ...next,
            onFinish: (revealed) => {
              if (code.ends) void code.ends.then(() => next.onFinish?.(revealed));
              else next.onFinish?.(revealed);
            },
          });
        }
      }
      return { ...module, GildedWave: Watched };
    },
  };
});
vi.mock("@shared/rp-auth/solid", async () => {
  const { signedInMock } = await import("../../test-support/setup-api");
  return signedInMock();
});
vi.mock("@shared/toast", async () => {
  const { toastsMock } = await import("../../test-support/setup-api");
  return toastsMock();
});
const topic = vi.hoisted(() => ({ onSignal: null as ((event: SignalEvent) => void) | null }));
vi.mock("@shared/realtime/solid", () => ({
  useTopic: (_url: unknown, onSignal: (event: SignalEvent) => void) => {
    topic.onSignal = onSignal;
  },
}));

import type { OnboardingStep } from "../../../src/components/setup/setup-pages";
import { openedOverSetup, setupBelow, setupDepth } from "../../../src/lib/entry-state";
import { endWave } from "../../test-support/end-wave";
import { BOTH_PLANS, FakeApi, held, inSetup, json, wedding } from "../../test-support/setup-api";
import {
  button,
  hash,
  openPortal,
  question,
  readListAgain,
  reloadPortal,
  resetPortal,
  SEALED_MS,
  setupHasHidden,
} from "../../test-support/setup-portal";
import { type Timers, watchTimers } from "../../test-support/timers";

const TITLE = "Host portal — Cire";
const GO = "Open your dashboard";
const CLOSE_MS = 540;
const PRESS_MS = 300;
const LONGER_THAN_IDLE_MS = 3_000;
const SIZE = "/#/w/wed_a/setup/size";

beforeAll(async () => {
  await (await import("../../../src/components/setup/load-setup")).loadSetup();
});

let transitions: () => number;
let timers: Timers;

beforeEach(async () => {
  await page.viewport(1280, 900);
  document.title = TITLE;
  code.arrives = null;
  code.asked = 0;
  code.reads.length = 0;
  code.waves.length = 0;
  code.breaks = null;
  code.ends = null;
  ticks.mockClear();
  const start = vi.spyOn(document, "startViewTransition");
  transitions = () => start.mock.calls.length;
  timers = watchTimers();
});

afterEach(() => {
  releaseGilded();
  cleanup();
  resetPortal();
  vi.restoreAllMocks();
});

const root = document.documentElement;
const chrome = () => document.querySelector<HTMLElement>(".chrome-scope")!;
const setup = () => document.querySelector<HTMLElement>("[data-setup]");
const pose = () => document.querySelector<HTMLElement>(".sc-world")?.dataset.pose;
const locked = () => getComputedStyle(root).overflowY === "hidden";
const overview = () => screen.findByRole("heading", { level: 2, name: "Overview" });
const press = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));
const undecided = async () => {
  await userEvent.click(await screen.findByText("We haven’t decided"));
  await press("Continue");
};
const poseIs = (one: string) => waitFor(() => expect(pose()).toBe(one), { timeout: 3_000 });

const waveMade = () =>
  waitFor(() => expect(code.waves).toHaveLength(1), { timeout: LONGER_THAN_IDLE_MS });

const midWave = () =>
  waitFor(
    () => {
      expect(root.classList.contains("cire-gilded")).toBe(true);
      expect(setup()?.hidden).toBe(true);
    },
    { timeout: 4_000 },
  );

async function atOverview(goes: "at once" | "in its own time" = "at once") {
  await setupHasHidden(SEALED_MS);
  if (goes === "at once") endWave();
  await waitFor(() => expect(hash()).toBe("#/w/wed_a"), { timeout: 4_000 });
  await waitFor(() => expect(setup()).toBeNull(), { timeout: 4_000 });
  expect(chrome().inert).toBe(false);
  expect(locked()).toBe(false);
  expect(document.title).toBe(TITLE);
  expect(document.activeElement).toBe(await overview());
}

async function readListOnASignal(api: FakeApi): Promise<void> {
  const reads = () => api.count("GET", /^\/weddings$/);
  const before = reads();
  topic.onSignal!({
    reason: "message",
    signal: { topic: "cire:wedding:wed_a", kind: "members-changed", at: 1 },
  });
  await waitFor(() => expect(reads()).toBeGreaterThan(before));
}

const frame = () => new Promise(requestAnimationFrame);

const stepped = () =>
  new Promise((resolve) => {
    window.addEventListener("popstate", resolve, { once: true });
  });

async function goBack() {
  const moved = stepped();
  history.back();
  await moved;
}

async function fromTheList(step: OnboardingStep, heading: string) {
  const api = openPortal("/#/weddings", { weddings: [inSetup(step)] });
  await userEvent.click(await screen.findByRole("button", { name: /Mia & Sam/ }));
  await question(heading);
  return api;
}

function codeHeld() {
  let arrive!: () => void;
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  code.arrives = () => arrived;
  return arrive;
}

describe("the last press", () => {
  it("shuts the envelope while the save is out, seals it once it lands, then sends the wave", async () => {
    const api = openPortal(SIZE, { weddings: [inSetup("size")] });
    const saved = held();
    api.next("PUT", /onboarding/, saved.response);
    void holdGilded(0.3);
    await press(GO);
    await poseIs("closing");
    await waitFor(() => expect(timers.ran(CLOSE_MS)).toBe(true));
    expect(pose()).toBe("closing");
    expect(chrome().inert).toBe(true);
    expect(transitions()).toBe(0);
    saved.answer(json({ setup: null }));
    await poseIs("pressed");
    expect(setup()?.hidden).toBe(false);
    expect(button("Saving…")).toBe(document.activeElement);
    await midWave();
    expect(transitions()).toBe(1);
    expect(hash()).toBe("#/w/wed_a/setup/size");
    releaseGilded();
    await atOverview();
    expect(document.querySelector("[data-gilded-fx]")).toBeNull();
  });

  it("gives the page back, its heading focused, in the turn the frame hides", async () => {
    openPortal(SIZE, { weddings: [inSetup("size")] });
    const open = await screen.findByRole("button", { name: GO });
    void holdGilded(0.3);
    const asItHides = new Promise<unknown[]>((resolve) => {
      const watch = new MutationObserver(() => {
        if (!setup()?.hidden) return;
        watch.disconnect();
        resolve([chrome().inert, locked(), document.title, document.activeElement?.textContent]);
      });
      watch.observe(setup()!, { attributes: true, attributeFilter: ["hidden"] });
    });
    await userEvent.click(open);
    expect(await asItHides).toEqual([false, false, TITLE, "Overview"]);
  });

  it("gives it back once, and leaves what changes after that", async () => {
    openPortal(SIZE, { weddings: [inSetup("size")] });
    void holdGilded(0.3);
    await press(GO);
    await midWave();
    document.title = "Changed since";
    releaseGilded();
    await waitFor(() => expect(setup()).toBeNull());
    expect(document.title).toBe("Changed since");
  });

  it("has read the wave's code before it, and leans the wave to the side pressed", async () => {
    openPortal(SIZE, { weddings: [inSetup("size")] });
    const open = await screen.findByRole("button", { name: GO });
    await waveMade();
    const box = open.getBoundingClientRect();
    void holdGilded(0.3);
    await userEvent.click(open, { position: { x: 6, y: box.height / 2 } });
    await midWave();
    const { stage } = (code.waves[0] as GildedWave).debug;
    expect(stage!.tilt).toBeLessThan(-0.2);
    expect(stage!.src[0] / stage!.dpr).toBeGreaterThan(box.left);
    expect(stage!.src[0] / stage!.dpr).toBeLessThan(box.left + box.width / 2);
    expect(stage!.src[1] / stage!.dpr).toBeCloseTo(box.top + box.height / 2, 0);
  });

  it("leans it as far when the save took longer than the wave remembers a press", async () => {
    const api = openPortal(SIZE, { weddings: [inSetup("size")] });
    const open = await screen.findByRole("button", { name: GO });
    const box = open.getBoundingClientRect();
    const saved = held();
    api.next("PUT", /onboarding/, saved.response);
    void holdGilded(0.3);
    await userEvent.click(open, { position: { x: 6, y: box.height / 2 } });
    const late = performance.now() + 2_100;
    vi.spyOn(performance, "now").mockImplementation(() => late);
    saved.answer(json({ setup: null }));
    await midWave();
    expect((code.waves[0] as GildedWave).debug.stage!.tilt).toBeLessThan(-0.2);
  });

  it("has the wave drawn once, unseen, before the last button is pressed, and lets it go with setup", async () => {
    await fromTheList("month", "When is it?");
    expect(document.querySelector("[data-gilded-fx]")).toBeNull();
    await undecided();
    const canvas = await waitFor(
      () => {
        const found = document.querySelector<HTMLElement>("[data-gilded-fx]");
        expect(found).not.toBeNull();
        return found!;
      },
      { timeout: 4_000 },
    );
    expect(canvas.style.display).toBe("none");
    await press("Finish later");
    await waitFor(() => expect(setup()).toBeNull(), { timeout: 4_000 });
    expect(document.querySelector("[data-gilded-fx]")).toBeNull();
  });

  it("sends it straight from the button for Enter in a field", async () => {
    openPortal(SIZE, { weddings: [inSetup("size")] });
    const open = await screen.findByRole("button", { name: GO });
    const box = open.getBoundingClientRect();
    void holdGilded(0.3);
    await userEvent.fill(await screen.findByRole("spinbutton", { name: /Guests/ }), "120");
    await userEvent.keyboard("{Enter}");
    await midWave();
    const { stage } = (code.waves[0] as GildedWave).debug;
    expect(stage!.tilt).toBe(0);
    expect(stage!.src[1] / stage!.dpr).toBeCloseTo(box.top + box.height / 2, 0);
  });

  it.each([
    [1280, 900, "size", GO],
    [390, 844, "plan", "Start with Ivory for free"],
  ] as const)(
    "sends it from behind the button, which stays over the gold: %s by %s, the %s page",
    async (width, height, last, name) => {
      await page.viewport(width, height);
      const api = openPortal(`/#/w/wed_a/setup/${last}`, {
        weddings: [inSetup(last)],
        upgrades: last === "plan" ? BOTH_PLANS : [],
      });
      const saved = held();
      api.next("PUT", /onboarding/, saved.response);
      void holdGilded(0.12);
      await userEvent.click(await screen.findByRole("button", { name }));
      const box = (await screen.findByRole("button", { name: "Saving…" })).getBoundingClientRect();
      saved.answer(json({ setup: null }));
      await midWave();
      const { stage } = (code.waves[0] as GildedWave).debug;
      expect(stage!.tilt).toBeCloseTo(0, 2);
      const { x, y, half, round } = stage!.pill!;
      expect([x, y, half + round, round].map((v) => v / stage!.dpr)).toEqual(
        [box.left + box.width / 2, box.top + box.height / 2, box.width / 2, box.height / 2].map(
          (v) => expect.closeTo(v, 0),
        ),
      );
      const over = "(cire-gilded-source)";
      expect(getComputedStyle(root, `::view-transition-group${over}`).zIndex).toBe("1");
      expect(getComputedStyle(root, `::view-transition-image-pair${over}`).opacity).toBe("1");
      releaseGilded();
      await atOverview();
    },
  );

  it("does nothing the second time, and nothing else can be pressed after it", async () => {
    const api = openPortal("/#/w/wed_a/setup/plan", {
      weddings: [inSetup("plan")],
      upgrades: BOTH_PLANS,
    });
    const gold = await screen.findByRole<HTMLInputElement>("radio", { name: /Gold/ });
    const saved = held();
    api.next("PUT", /onboarding/, saved.response);
    await userEvent.dblClick(button("Start with Ivory for free"));
    await poseIs("closing");
    await userEvent.click(gold);
    await userEvent.click(button("Have a code?"));
    await userEvent.click(button("Saving…"));
    expect(gold.checked).toBe(false);
    expect(button("Back").getAttribute("aria-disabled")).toBe("true");
    expect(button("Finish later").getAttribute("aria-disabled")).toBe("true");
    expect(document.querySelector("dialog[open]")).toBeNull();
    saved.answer(json({ setup: null }));
    await atOverview("in its own time");
    expect(api.count("PUT", /onboarding/)).toBe(1);
    expect(transitions()).toBe(1);
  });

  it("sends the wave from a middle page when the other owner has finished", async () => {
    const api = openPortal("/#/w/wed_a/setup/month", { weddings: [inSetup("month")] });
    await question("When is it?");
    expect(code.asked).toBe(0);
    api.change("wed_a", { setup: undefined });
    void holdGilded(0.3);
    await undecided();
    await poseIs("pressed");
    await midWave();
    expect(await overview()).toBe(document.activeElement);
    releaseGilded();
    await atOverview();
  });

  it("still sends the wave when the list is read again before it", async () => {
    const arrive = codeHeld();
    const api = openPortal(SIZE, { weddings: [inSetup("size")] });
    await press(GO);
    await poseIs("pressed");
    api.change("wed_a", { displayName: "Changed Elsewhere" });
    await readListOnASignal(api);
    await waitFor(() => expect(chrome().textContent).toContain("Changed Elsewhere"));
    expect(setup()?.hidden).toBe(false);
    expect(chrome().inert).toBe(true);
    arrive();
    await atOverview();
    expect(transitions()).toBe(1);
  });
});

describe("while the last save is out", () => {
  const sealing = async (address = SIZE, world: Parameters<typeof openPortal>[1] = {}) => {
    const api = openPortal(address, { weddings: [inSetup("size")], ...world });
    const saved = held();
    api.next("PUT", /onboarding/, saved.response);
    return { api, refuse: () => saved.answer(json({}, 500)) };
  };
  const refusal = () => within(setup()!).findByRole("alert");

  it.each(["Back", "Finish later", "Skip for now"])(
    "leaves focus on %s, dimmed, and after a refusal",
    async (name) => {
      const { refuse } = await sealing();
      const open = await screen.findByRole("button", { name: GO });
      const way = button(name);
      way.focus();
      open.click();
      await poseIs("closing");
      expect(document.activeElement).toBe(way);
      expect(getComputedStyle(way).opacity).toBe("0.4");
      await userEvent.keyboard("{Enter}");
      expect(pose()).toBe("closing");
      expect(hash()).toBe("#/w/wed_a/setup/size");
      refuse();
      await refusal();
      expect(document.activeElement).toBe(way);
      expect(getComputedStyle(way).opacity).toBe("1");
      expect(way.hasAttribute("aria-disabled")).toBe(false);
    },
  );

  it("changes no field by keyboard, and leaves focus in it", async () => {
    const { refuse } = await sealing();
    await screen.findByRole("button", { name: GO });
    const guests = screen.getByRole<HTMLInputElement>("spinbutton", { name: /Guests/ });
    const currency = screen.getByRole<HTMLSelectElement>("combobox", { name: /Currency/ });
    const was = currency.value;
    await userEvent.fill(guests, "120");
    await userEvent.keyboard("{Enter}");
    await poseIs("closing");
    for (const key of ["9", "{ArrowUp}", "{Backspace}"]) {
      // oxlint-disable-next-line no-await-in-loop
      await userEvent.keyboard(key);
      expect(guests.value).toBe("120");
      expect(document.activeElement).toBe(guests);
    }
    currency.focus();
    await userEvent.keyboard("n");
    await userEvent.keyboard("{ArrowDown}");
    expect(currency.value).toBe(was);
    expect(document.activeElement).toBe(currency);
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).not.toBe(currency);
    refuse();
    await refusal();
    guests.focus();
    await userEvent.keyboard("{End}9");
    expect(guests.value).toBe("1209");
  });

  it("opens no list of currencies for F4", async () => {
    const { refuse } = await sealing();
    const open = await screen.findByRole("button", { name: GO });
    const currency = screen.getByRole<HTMLSelectElement>("combobox", { name: /Currency/ });
    const passes = () =>
      currency.dispatchEvent(
        new KeyboardEvent("keydown", { key: "F4", bubbles: true, cancelable: true }),
      );
    expect(passes()).toBe(true);
    await userEvent.click(open);
    await poseIs("closing");
    expect(passes()).toBe(false);
    refuse();
    await refusal();
    expect(passes()).toBe(true);
  });

  it("takes no paste, and no press on a field's own arrows", async () => {
    await sealing();
    const open = await screen.findByRole("button", { name: GO });
    const guests = screen.getByRole<HTMLInputElement>("spinbutton", { name: /Guests/ });
    await userEvent.fill(guests, "80");
    guests.select();
    await userEvent.copy();
    await userEvent.fill(guests, "120");
    await userEvent.click(open);
    await poseIs("closing");
    const box = guests.getBoundingClientRect();
    await userEvent.click(guests, { position: { x: box.width - 18, y: box.height / 2 - 4 } });
    expect(guests.value).toBe("120");
    expect(document.activeElement).toBe(button("Saving…"));
    guests.focus();
    guests.select();
    await userEvent.paste();
    expect(guests.value).toBe("120");
  });

  it("changes no plan by keyboard", async () => {
    await sealing("/#/w/wed_a/setup/plan", { weddings: [inSetup("plan")], upgrades: BOTH_PLANS });
    await screen.findByRole("radio", { name: /Gold/ });
    const ivory = screen.getByRole<HTMLInputElement>("radio", { name: /Ivory/ });
    await userEvent.click(button("Start with Ivory for free"));
    await poseIs("closing");
    ivory.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(ivory.checked).toBe(true);
    expect(document.activeElement).toBe(ivory);
  });

  it("opens no list of countries, and takes no typing there, once another owner has finished", async () => {
    codeHeld();
    const api = openPortal("/#/w/wed_a/setup/country", { weddings: [inSetup("country")] });
    const country = await screen.findByRole<HTMLInputElement>("combobox", { name: /Country/ });
    const was = country.value;
    api.change("wed_a", { setup: undefined });
    await press("Skip for now");
    await poseIs("closing");
    country.focus();
    await userEvent.keyboard("x");
    await userEvent.keyboard("{ArrowDown}");
    expect(country.value).toBe(was);
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("keeps the plan page they pressed on until it is refused, then shows it is on Gold, with why", async () => {
    const { api, refuse } = await sealing("/#/w/wed_a/setup/plan", {
      weddings: [inSetup("plan")],
      upgrades: BOTH_PLANS,
    });
    await screen.findByRole("radio", { name: /Gold/ });
    await press("Start with Ivory for free");
    await poseIs("closing");
    api.change("wed_a", { tier: "gold", displayName: "Changed Elsewhere" });
    await readListAgain(api);
    await waitFor(() => expect(chrome().textContent).toContain("Changed Elsewhere"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Which plan suits you?");
    refuse();
    expect((await refusal()).textContent).toContain("That was not saved.");
    await question("Your wedding is on Gold");
    expect((await refusal()).textContent).toContain("That was not saved.");
    await press("Open your dashboard");
    await atOverview();
  });
});

describe("a last press that is refused", () => {
  it("opens the envelope again, says so, sends no wave, and takes the next press", async () => {
    const api = openPortal(SIZE, { weddings: [inSetup("size")] });
    const open = await screen.findByRole("button", { name: GO });
    api.next("PUT", /onboarding/, () => json({}, 500));
    await userEvent.click(open);
    await poseIs("closing");
    const alert = await within(setup()!).findByRole("alert");
    expect(alert.textContent).toContain("That was not saved.");
    expect(pose()).toBe("size");
    const world = document.querySelector(".sc-world")!;
    expect(world.hasAttribute("data-reopened")).toBe(true);
    expect(document.activeElement).toBe(button(GO));
    expect(chrome().inert).toBe(true);
    expect(locked()).toBe(true);
    expect(transitions()).toBe(0);
    await waitFor(() => expect(world.hasAttribute("data-reopened")).toBe(false), {
      timeout: 3_000,
    });
    await press(GO);
    await atOverview();
    expect(transitions()).toBe(1);
  });
});

describe("without the wave", () => {
  it.each(["made", "placed", "run"] as const)(
    "closes to the dashboard when the wave throws as it is %s",
    async (breaks) => {
      code.breaks = breaks;
      const read = window.getComputedStyle.bind(window);
      const thrown = vi.fn();
      code.breaksRun = () => {
        vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
          if (el !== setup() || !root.classList.contains("cire-gilded")) return read(el, pseudo);
          thrown();
          throw new Error("not run");
        });
      };
      openPortal(SIZE, { weddings: [inSetup("size")] });
      const open = await screen.findByRole("button", { name: GO });
      await press(GO);
      await poseIs("pressed");
      await atOverview();
      expect(thrown).toHaveBeenCalledTimes(breaks === "run" ? 1 : 0);
      expect(root.classList.contains("cire-gilded")).toBe(false);
      expect(root.getAttribute("style") ?? "").not.toContain("--cire-gilded");
      expect(open.style.viewTransitionName).toBe("");
      expect(transitions()).toBe(0);
      expect(document.querySelector("[data-gilded-fx]")).toBeNull();
    },
  );

  it.each(["/events", "/invite"])(
    "waits a second and a half for an Overview that is still reading %s, and no longer",
    async (path) => {
      const api = openPortal(SIZE, { weddings: [inSetup("size")] });
      const reading = held();
      api.next("GET", new RegExp(`${path}$`), reading.response);
      const open = await screen.findByRole("button", { name: GO });
      await waveMade();
      await waitFor(() => expect(api.count("GET", new RegExp(`${path}$`))).toBe(1));
      const saved = held();
      api.next("PUT", /onboarding/, saved.response);
      let landed = 0;
      const hidden = new Promise<number>((resolve) => {
        const watch = new MutationObserver(() => {
          if (!setup()?.hidden) return;
          watch.disconnect();
          resolve(performance.now() - landed);
        });
        watch.observe(setup()!, { attributes: true, attributeFilter: ["hidden"] });
      });
      open.click();
      await poseIs("closing");
      landed = performance.now();
      saved.answer(json({ setup: null }));
      const waited = await hidden;
      expect(waited).toBeGreaterThan(1_450);
      await atOverview();
      expect(transitions()).toBe(1);
    },
  );

  it("closes at once when its code does not load", async () => {
    code.arrives = () => Promise.reject(new Error("offline"));
    openPortal(SIZE, { weddings: [inSetup("size")] });
    await press(GO);
    await poseIs("pressed");
    await atOverview();
    expect(code.asked).toBeGreaterThan(1);
    expect(transitions()).toBe(0);
  });

  it("closes when its code takes longer than a second and a half, and ignores it after", async () => {
    const arrive = codeHeld();
    openPortal(SIZE, { weddings: [inSetup("size")] });
    await press(GO);
    await poseIs("pressed");
    await waitFor(() => expect(timers.ran(PRESS_MS)).toBe(true));
    expect(setup()?.hidden).toBe(false);
    await atOverview();
    arrive();
    await Promise.all(code.reads);
    await timers.done();
    expect(transitions()).toBe(0);
    expect(document.querySelector("[data-gilded-fx]")).toBeNull();
  });

  const fades = async () => {
    openPortal(SIZE, { weddings: [inSetup("size")] });
    await press(GO);
    const fade = await waitFor(
      () => {
        const [run] = setup()!.getAnimations();
        expect(run).toBeTruthy();
        return run!;
      },
      { timeout: 3_000, interval: 10 },
    );
    expect((fade.effect as KeyframeEffect).getKeyframes().map((key) => key.opacity)).toEqual([
      "1",
      "0",
    ]);
    await atOverview();
  };

  it("fades for less motion", async () => {
    onTestFinished(() => commands.emulateMedia({ reducedMotion: "no-preference" }));
    await commands.emulateMedia({ reducedMotion: "reduce" });
    await fades();
    expect(transitions()).toBe(0);
  });

  it("fades in a browser that has no View Transitions", async () => {
    Object.defineProperty(document, "startViewTransition", {
      value: undefined,
      configurable: true,
    });
    onTestFinished(() => {
      Reflect.deleteProperty(document, "startViewTransition");
    });
    await fades();
    expect(root.classList.contains("cire-gilded")).toBe(false);
  });

  it("has none for Finish later, and shuts no envelope", async () => {
    openPortal(SIZE, { weddings: [inSetup("size")] });
    await screen.findByRole("button", { name: GO });
    const poses: (string | undefined)[] = [];
    const watch = new MutationObserver(() => poses.push(pose()));
    watch.observe(document.querySelector(".sc-world")!, { attributes: true });
    await press("Finish later");
    await atOverview();
    watch.disconnect();
    expect(poses.filter((one) => one === "closing" || one === "pressed")).toEqual([]);
    expect(transitions()).toBe(0);
  });
});

describe("when the frame goes before the wave has run", () => {
  it("puts the page back when the portal is torn down while the save is out", async () => {
    const api = openPortal(SIZE, { weddings: [inSetup("size")] });
    api.next("PUT", /onboarding/, held().response);
    await press(GO);
    await poseIs("closing");
    cleanup();
    expect(locked()).toBe(false);
    expect(document.title).toBe(TITLE);
  });

  it("moves nothing after it is torn down while the save is out, whatever that answers", async () => {
    const go = vi.spyOn(history, "go");
    const api = await fromTheList("month", "When is it?");
    await undecided();
    const saved = held();
    api.next("PUT", /onboarding/, saved.response);
    await press(GO);
    await poseIs("closing");
    ticks.mockClear();
    cleanup();
    saved.answer(json({ setup: null }));
    await timers.done();
    expect(hash()).toBe("#/w/wed_a/setup/size");
    expect(go).not.toHaveBeenCalled();
    expect(ticks).not.toHaveBeenCalled();
  });

  it("moves nothing after it is torn down while the seal goes down", async () => {
    const go = vi.spyOn(history, "go");
    await fromTheList("month", "When is it?");
    await undecided();
    const down = new Promise<void>((resolve) => {
      const watch = new MutationObserver(() => {
        if (pose() !== "pressed") return;
        watch.disconnect();
        cleanup();
        resolve();
      });
      watch.observe(document.querySelector(".sc-world")!, { attributes: true });
    });
    ticks.mockClear();
    await press(GO);
    await down;
    await timers.done();
    expect(hash()).toBe("#/w/wed_a/setup/size");
    expect(go).not.toHaveBeenCalled();
    expect(ticks).not.toHaveBeenCalled();
  });

  it("focuses the list when the wedding is gone mid-wave", async () => {
    const api = openPortal(SIZE, { weddings: [inSetup("size"), wedding({ id: "wed_b" })] });
    void holdGilded(0.3);
    await press(GO);
    await midWave();
    expect(document.activeElement).toBe(await overview());
    api.world.weddings = [wedding({ id: "wed_b" })];
    await readListAgain(api);
    await waitFor(() => expect(setup()).toBeNull());
    expect(hash()).toBe("#/weddings");
    expect(document.activeElement).not.toBe(document.body);
    expect(chrome().querySelector("main")!.contains(document.activeElement)).toBe(true);
  });

  it("goes to the list with no wave when the wedding is gone by then", async () => {
    const arrive = codeHeld();
    const api = openPortal(SIZE, { weddings: [inSetup("size"), wedding({ id: "wed_b" })] });
    await press(GO);
    await poseIs("pressed");
    api.world.weddings = [wedding({ id: "wed_b" })];
    await readListOnASignal(api);
    await setupHasHidden(SEALED_MS);
    expect(hash()).toBe("#/weddings");
    expect(chrome().inert).toBe(false);
    expect(locked()).toBe(false);
    arrive();
    await timers.done();
    expect(hash()).toBe("#/weddings");
    expect(transitions()).toBe(0);
  });

  it("puts the page back, and leaves nothing of the wave, when it is torn down mid-wave", async () => {
    openPortal(SIZE, { weddings: [inSetup("size")] });
    void holdGilded(0.3);
    await press(GO);
    await midWave();
    cleanup();
    expect(root.classList.contains("cire-gilded")).toBe(false);
    expect(root.getAttribute("style") ?? "").not.toContain("--cire-gilded");
    expect(document.querySelector("[data-gilded-fx]")).toBeNull();
    expect(locked()).toBe(false);
    expect(document.title).toBe(TITLE);
  });
});

describe("Back around the wave", () => {
  const toTheList = async () => {
    await goBack();
    await waitFor(() => expect(hash()).toBe("#/weddings"));
    expect(await screen.findByRole("button", { name: "Plan another wedding" })).toBeTruthy();
    expect(setup()).toBeNull();
  };

  it("mid-wave, over a page of setup, ends at the dashboard, and the next one at the list", async () => {
    await fromTheList("month", "When is it?");
    await undecided();
    void holdGilded(0.3);
    await press(GO);
    await midWave();
    await goBack();
    expect(hash()).toBe("#/w/wed_a/setup/month");
    releaseGilded();
    await atOverview();
    await toTheList();
  });

  it("mid-wave, over the list, ends at the dashboard, its heading focused", async () => {
    openPortal("/#/weddings", { weddings: [inSetup("size")] });
    await userEvent.click(await screen.findByRole("button", { name: /Mia & Sam/ }));
    void holdGilded(0.3);
    await press(GO);
    await midWave();
    await goBack();
    await waitFor(() => expect(hash()).toBe("#/w/wed_a/setup/size"));
    await overview();
    expect(root.classList.contains("cire-gilded")).toBe(true);
    releaseGilded();
    await atOverview();
    await toTheList();
  });

  it("leaves a module opened by keyboard mid-wave where it is, with Overview and the list below it", async () => {
    await fromTheList("month", "When is it?");
    await undecided();
    void holdGilded(0.3);
    await press(GO);
    await midWave();
    const module = within(chrome()).getAllByRole("button", { name: /^Guests/ })[0]!;
    module.focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(hash()).toMatch(/^#\/w\/wed_a\/guests/));
    const opened = hash();
    const heading = await screen.findByRole("heading", { level: 2, name: "Guests" });
    const back = stepped();
    releaseGilded();
    await waitFor(() => expect(setup()).toBeNull(), { timeout: 4_000 });
    await back;
    await timers.done();
    expect(hash()).toBe(opened);
    expect(screen.getByRole("heading", { level: 2, name: "Guests" })).toBe(heading);
    await goBack();
    expect(hash()).toBe("#/w/wed_a");
    await toTheList();
  });

  it("keeps each module opened mid-wave, in order, with Overview and the list below them", async () => {
    await fromTheList("month", "When is it?");
    await undecided();
    void holdGilded(0.3);
    await press(GO);
    await midWave();
    for (const [name, at] of [
      [/^Guests/, "#/w/wed_a/guests"],
      [/^Events/, "#/w/wed_a/events"],
    ] as const) {
      within(chrome()).getAllByRole("button", { name })[0]!.focus();
      await userEvent.keyboard("{Enter}");
      await waitFor(() => expect(hash().startsWith(at)).toBe(true));
    }
    const back = stepped();
    releaseGilded();
    await waitFor(() => expect(setup()).toBeNull(), { timeout: 4_000 });
    await back;
    await waitFor(() => expect(hash()).toMatch(/^#\/w\/wed_a\/events/));
    await goBack();
    expect(hash()).toMatch(/^#\/w\/wed_a\/guests/);
    await goBack();
    expect(hash()).toBe("#/w/wed_a");
    await toTheList();
  });

  const setupGoes = () => waitFor(() => expect(setup()).toBeNull());
  const byKeyboard = async (menu: string | RegExp, item: RegExp) => {
    within(chrome()).getByRole("button", { name: menu }).focus();
    await userEvent.keyboard("{Enter}");
    const way = await screen.findByRole("menuitem", { name: item });
    way.focus();
    await userEvent.keyboard("{Enter}");
  };

  it.each([
    ["All weddings", /switch wedding$/, /All weddings/, "#/weddings", {}, setupGoes],
    ["another wedding", /switch wedding$/, /Ana & Bo/, "#/w/wed_b", {}, setupGoes],
    [
      "another wedding that is being set up",
      /switch wedding$/,
      /Ana & Bo/,
      "#/w/wed_b/setup/country",
      { setup: { step: "country" } },
      () => question("Where are you based?"),
    ],
    ["Security", "Account menu", /Security/, "#/security", {}, setupGoes],
  ] as const)(
    "leaves %s, opened by keyboard mid-wave, where it is, with Overview and the list below it",
    async (_name, menu, item, at, other, ends) => {
      openPortal("/#/weddings", {
        weddings: [inSetup("month"), wedding({ id: "wed_b", displayName: "Ana & Bo", ...other })],
      });
      await userEvent.click(await screen.findByRole("button", { name: /Mia & Sam/ }));
      await question("When is it?");
      await undecided();
      void holdGilded(0.3);
      await press(GO);
      await midWave();
      await byKeyboard(menu, item);
      await waitFor(() => expect(hash()).toBe(at));
      await timers.done();
      expect(hash()).toBe(at);
      const back = stepped();
      releaseGilded();
      await back;
      await timers.done();
      expect(hash()).toBe(at);
      expect(openedOverSetup()).toEqual([]);
      expect(setupBelow()).toBe(0);
      await ends();
      await goBack();
      await waitFor(() => expect(hash()).toBe("#/w/wed_a"));
      await waitFor(() => expect(setup()).toBeNull());
      await toTheList();
    },
  );

  it("counts nothing under a page opened mid-wave once the portal is reloaded, on any entry", async () => {
    const openByKeyboard = async (name: RegExp) => {
      within(chrome()).getAllByRole("button", { name })[0]!.focus();
      await userEvent.keyboard("{Enter}");
    };
    await fromTheList("month", "When is it?");
    await undecided();
    void holdGilded(0.3);
    await press(GO);
    await midWave();
    await openByKeyboard(/^Guests/);
    await waitFor(() => expect(hash()).toMatch(/guests/));
    await openByKeyboard(/^Events/);
    await waitFor(() => expect(hash()).toMatch(/events/));
    expect(setupBelow()).toBeGreaterThan(0);
    reloadPortal();
    await screen.findAllByRole("heading", { level: 2, name: "Events" });
    expect([setupBelow(), openedOverSetup()]).toEqual([0, []]);
    await goBack();
    await waitFor(() => expect(hash()).toMatch(/guests/));
    expect([setupBelow(), openedOverSetup()]).toEqual([0, []]);
    await openByKeyboard(/^Events/);
    await waitFor(() => expect(hash()).toMatch(/events/));
    expect(history.state).toBeNull();
  });

  it("counts nothing under a page opened from setup's address before setup is up", async () => {
    history.replaceState(null, "", "/#/weddings");
    const list = held();
    const api = new FakeApi({ weddings: [inSetup("size")] });
    api.next("GET", /^\/weddings$/, list.response);
    openPortal(SIZE, api);
    await byKeyboard("Account menu", /Security/);
    await waitFor(() => expect(hash()).toBe("#/security"));
    expect(history.state).toBeNull();
  });

  it("goes past setup at once when the portal was reloaded mid-wave, from three pages in", async () => {
    await fromTheList("country", "Where are you based?");
    await press("Skip for now");
    await question("When is it?");
    await undecided();
    void holdGilded(0.3);
    await press(GO);
    await midWave();
    expect(hash()).toBe("#/w/wed_a/setup/size");
    cleanup();
    await frame();
    expect([hash(), setupDepth()]).toEqual(["#/w/wed_a/setup/size", 2]);
    reloadPortal();
    await overview();
    await waitFor(() => expect(hash()).toBe("#/w/wed_a"));
    await toTheList();
  });

  it("then Forward before the gold has gone, from three pages in, ends at the dashboard", async () => {
    let end!: () => void;
    code.ends = new Promise((resolve) => {
      end = resolve;
    });
    await fromTheList("country", "Where are you based?");
    await press("Skip for now");
    await question("When is it?");
    await undecided();
    const back = stepped();
    await press(GO);
    await setupHasHidden(SEALED_MS);
    endWave();
    await back;
    await waitFor(() => expect(hash()).toBe("#/w/wed_a"));
    expect(setup()).not.toBeNull();
    const forward = stepped();
    history.forward();
    await forward;
    expect(hash()).toBe("#/w/wed_a/setup/month");
    end();
    await waitFor(() => expect(setup()).toBeNull(), { timeout: 4_000 });
    await waitFor(() => expect(hash()).toBe("#/w/wed_a"));
    expect(await overview()).toBeTruthy();
  });

  it("while the seal goes down does not stop the wave, and the next one goes to the list", async () => {
    await fromTheList("month", "When is it?");
    await undecided();
    void holdGilded(0.3);
    await press(GO);
    await poseIs("pressed");
    await goBack();
    await midWave();
    releaseGilded();
    await atOverview();
    expect(transitions()).toBe(1);
    await toTheList();
  });
});

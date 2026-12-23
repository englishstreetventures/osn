import type { GildedWave } from "@cire/waves/gilded";
import { holdGilded, releaseGilded } from "@cire/waves/gilded";
import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../../src/styles/global.css";

const code = vi.hoisted(() => ({
  arrives: null as (() => Promise<void>) | null,
  asked: 0,
  waves: [] as unknown[],
}));
vi.mock("../../../src/lib/gilded-loader", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../src/lib/gilded-loader")>();
  return {
    loadGilded: async () => {
      code.asked += 1;
      await code.arrives?.();
      const module = await real.loadGilded();
      class Watched extends module.GildedWave {
        constructor(frame: HTMLElement) {
          super(frame);
          code.waves.push(this);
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
vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));

import {
  BOTH_PLANS,
  type FakeApi,
  held,
  inSetup,
  json,
  wedding,
} from "../../test-support/setup-api";
import {
  button,
  hash,
  openPortal,
  question,
  resetPortal,
  setupIsGone,
} from "../../test-support/setup-portal";

const TITLE = "Host portal — Cire";
const GO = "Open your dashboard";
const SIZE = "/#/w/wed_a/setup/size";

beforeAll(async () => {
  await import("../../../src/components/setup/Setup");
});

let transitions: () => number;

beforeEach(async () => {
  await page.viewport(1280, 900);
  document.title = TITLE;
  code.arrives = null;
  code.asked = 0;
  code.waves.length = 0;
  const start = vi.spyOn(document, "startViewTransition");
  transitions = () => start.mock.calls.length;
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
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const press = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));
const undecided = async () => {
  await userEvent.click(await screen.findByText("We haven’t decided"));
  await press("Continue");
};
const poseIs = (one: string) => waitFor(() => expect(pose()).toBe(one), { timeout: 3_000 });

const midWave = () =>
  waitFor(
    () => {
      expect(root.classList.contains("cire-gilded")).toBe(true);
      expect(setup()?.hidden).toBe(true);
    },
    { timeout: 4_000 },
  );

async function atOverview() {
  await setupIsGone();
  await waitFor(() => expect(hash()).toBe("#/w/wed_a"), { timeout: 4_000 });
  await waitFor(() => expect(setup()).toBeNull(), { timeout: 4_000 });
  expect(chrome().inert).toBe(false);
  expect(locked()).toBe(false);
  expect(document.title).toBe(TITLE);
  expect(document.activeElement).toBe(await overview());
}

async function goBack() {
  const moved = new Promise((resolve) => {
    window.addEventListener("popstate", resolve, { once: true });
  });
  history.back();
  await moved;
}

async function readListAgain(api: FakeApi) {
  const before = api.count("GET", /^\/weddings$/);
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => expect(api.count("GET", /^\/weddings$/)).toBeGreaterThan(before));
  now.mockRestore();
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
    await wait(900);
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
    await waitFor(() => expect(code.waves).toHaveLength(1));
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
    expect(button("Back").matches(":disabled")).toBe(true);
    expect(button("Finish later").matches(":disabled")).toBe(true);
    expect(document.querySelector("dialog[open]")).toBeNull();
    saved.answer(json({ setup: null }));
    await atOverview();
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
    await readListAgain(api);
    await waitFor(() => expect(chrome().textContent).toContain("Changed Elsewhere"));
    expect(setup()?.hidden).toBe(false);
    expect(chrome().inert).toBe(true);
    arrive();
    await atOverview();
    expect(transitions()).toBe(1);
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
    await wait(600);
    expect(setup()?.hidden).toBe(false);
    await atOverview();
    arrive();
    await wait(100);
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

  it("goes to the list with no wave when the wedding is gone by then", async () => {
    const arrive = codeHeld();
    const api = openPortal(SIZE, { weddings: [inSetup("size"), wedding({ id: "wed_b" })] });
    await press(GO);
    await poseIs("pressed");
    api.world.weddings = [wedding({ id: "wed_b" })];
    await readListAgain(api);
    await setupIsGone();
    expect(hash()).toBe("#/weddings");
    expect(chrome().inert).toBe(false);
    expect(locked()).toBe(false);
    arrive();
    await wait(1_600);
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
  const fromTheList = async () => {
    openPortal("/#/weddings", { weddings: [inSetup("month")] });
    await userEvent.click(await screen.findByRole("button", { name: /Mia & Sam/ }));
    await question("When is it?");
  };
  const toTheList = async () => {
    await goBack();
    await waitFor(() => expect(hash()).toBe("#/weddings"));
    expect(await screen.findByRole("button", { name: "Plan another wedding" })).toBeTruthy();
    expect(setup()).toBeNull();
  };

  it("mid-wave, over a page of setup, ends at the dashboard, and the next one at the list", async () => {
    await fromTheList();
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

  it("while the seal goes down does not stop the wave, and the next one goes to the list", async () => {
    await fromTheList();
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

import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { signedInMock } = await import("../../test-support/setup-portal");
  return signedInMock();
});
vi.mock("@shared/toast", async () => {
  const { toastsMock } = await import("../../test-support/setup-portal");
  return toastsMock();
});
vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));

import { eyebrowOver } from "../../test-support/eyebrow-over";
import {
  BOTH_PLANS,
  button,
  type FakeApi,
  hash,
  inSetup,
  json,
  openPortal,
  question,
  resetPortal,
  setupIsGone,
  wedding,
} from "../../test-support/setup-portal";

const TITLE = "Host portal — Cire";

beforeAll(async () => {
  await import("../../../src/components/setup/Setup");
});

beforeEach(async () => {
  await page.viewport(1280, 900);
  document.title = TITLE;
});

afterEach(() => {
  cleanup();
  resetPortal();
});

const chrome = () => document.querySelector<HTMLElement>(".chrome-scope")!;
const beneath = () => document.querySelector<HTMLElement>(".chrome-scope main")!;
const overview = () => screen.findByRole("heading", { level: 2, name: "Overview" });
const locked = () => getComputedStyle(document.documentElement).overflowY === "hidden";
const depth = () => (history.state as { setupDepth?: number } | null)?.setupDepth;
const field = (name: string | RegExp) => screen.findByRole<HTMLInputElement>("textbox", { name });
const guests = () => screen.findByRole("spinbutton", { name: /Guests expected/ });

async function painted() {
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
}

async function focused(words: string) {
  const heading = await question(words);
  await waitFor(() => expect(document.activeElement).toBe(heading));
  return heading;
}

async function pageGivenBack() {
  await setupIsGone();
  expect(chrome().inert).toBe(false);
  expect(locked()).toBe(false);
  expect(document.title).toBe(TITLE);
}

const at = (address: string, world: Parameters<typeof openPortal>[1]) => openPortal(address, world);
const wed = (page_: string) => `/#/w/wed_a/setup/${page_}`;

describe("going through setup", () => {
  it("creates the wedding and moves to its partner page, over an entry for its names", async () => {
    at("/#/weddings/new", {});
    await focused("Whose wedding is it?");
    expect(document.title).toBe("Whose wedding is it?");
    await userEvent.fill(await field("Your partner’s name"), "Sam");
    await userEvent.keyboard("{Enter}");
    await focused("Planning together?");
    expect(document.title).toBe("Planning together?");
    expect(hash()).toBe("#/w/wed_new/setup/partner");
    expect(depth()).toBe(1);
    history.back();
    await focused("Whose wedding is it?");
    expect(hash()).toBe("#/w/wed_new/setup/names");
  });

  it("saves the answers, then the step, and focuses the next question", async () => {
    const api = at(wed("country"), { weddings: [inSetup("country")] });
    await focused("Where are you based?");
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Country" }), "GB");
    await userEvent.click(button("Continue"));
    await focused("When is it?");
    expect(api.writes()).toEqual([
      'PUT /weddings/wed_a/settings {"country":"GB","currency":"GBP"}',
      'PUT /weddings/wed_a/onboarding {"step":"month"}',
    ]);
  });

  it("stays when the second write fails, with focus on the button, and repeats both", async () => {
    const api = at(wed("size"), { weddings: [inSetup("size")], upgrades: BOTH_PLANS });
    api.next("PUT", /onboarding/, () => json({}, 500));
    await userEvent.fill(await guests(), "120");
    await userEvent.click(button("Continue"));
    expect((await screen.findByRole("alert")).textContent).toContain("That was not saved.");
    expect(document.activeElement).toBe(button("Continue"));
    expect((await guests()).matches(":valid")).toBe(true);
    await userEvent.click(button("Continue"));
    await focused("Which plan suits you?");
    expect(api.count("PUT", /settings/)).toBe(2);
    expect(api.world.profile.guestCountEstimate).toBe(120);
  });

  it("skips a page with no answer written", async () => {
    const api = at(wed("size"), { weddings: [inSetup("size")], upgrades: BOTH_PLANS });
    await userEvent.fill(await guests(), "120");
    await userEvent.click(button("Skip for now"));
    await focused("Which plan suits you?");
    expect(api.writes()).toEqual(['PUT /weddings/wed_a/onboarding {"step":"plan"}']);
  });

  it("goes back by its button and by the browser, step unchanged, and keeps what was typed", async () => {
    const api = at(wed("month"), { weddings: [inSetup("month")] });
    await focused("When is it?");
    await userEvent.click(button("We haven’t decided"));
    await focused("How big, and how much?");
    await userEvent.fill(await guests(), "120");
    await userEvent.click(button("Back"));
    await focused("When is it?");
    history.forward();
    await focused("How big, and how much?");
    expect(((await guests()) as HTMLInputElement).value).toBe("120");
    history.back();
    await focused("When is it?");
    await userEvent.click(button("Back"));
    await focused("Where are you based?");
    expect(hash()).toBe("#/w/wed_a/setup/country");
    expect(depth()).toBe(0);
    expect(api.world.weddings[0]?.setup).toEqual({ step: "size" });
  });

  it("stays on the page gone back to when a save lands late", async () => {
    let answer!: (res: Response) => void;
    const api = at(wed("month"), { weddings: [inSetup("month")] });
    await focused("When is it?");
    api.next("PUT", /onboarding/, () => new Promise((resolve) => (answer = resolve)));
    await userEvent.click(button("We haven’t decided"));
    await waitFor(() => expect(api.count("PUT", /onboarding/)).toBe(1));
    await userEvent.click(button("Back"));
    await focused("Where are you based?");
    answer(json({ setup: { step: "size" } }));
    await painted();
    expect(hash()).toBe("#/w/wed_a/setup/country");
  });

  it("has no eyebrow over a question, and fits a 320px window", async () => {
    await page.viewport(320, 640);
    at(wed("plan"), { weddings: [inSetup("plan")], upgrades: BOTH_PLANS });
    const heading = await focused("Which plan suits you?");
    expect(eyebrowOver(heading)).toBe("");
    const frame = heading.closest<HTMLElement>("[data-setup]")!;
    expect(frame.scrollWidth).toBeLessThanOrEqual(frame.clientWidth);
  });
});

describe("while setup shows", () => {
  it("covers the window, and nothing beneath can be reached, scrolled or opened", async () => {
    at(wed("month"), { weddings: [inSetup("month")] });
    const heading = await focused("When is it?");
    const box = heading.closest("[data-setup]")!.getBoundingClientRect();
    expect([box.left, box.top, box.height]).toEqual([0, 0, window.innerHeight]);
    expect(box.width).toBe(document.documentElement.clientWidth);
    expect(chrome().inert).toBe(true);
    expect(locked()).toBe(true);
    await import("../../../src/components/CommandPalette");
    await userEvent.keyboard("{Meta>}k{/Meta}");
    await painted();
    expect(document.querySelector("dialog[open]")).toBeNull();
    for (let i = 0; i < 12; i += 1) {
      // oxlint-disable-next-line no-await-in-loop
      await userEvent.keyboard("{Tab}");
      expect(chrome().contains(document.activeElement)).toBe(false);
    }
  });

  it("is not moved by a new read of the list, nor is what they are typing", async () => {
    const api = at(wed("size"), { weddings: [inSetup("size")], upgrades: BOTH_PLANS });
    const box = await guests();
    await userEvent.fill(box, "120");
    api.change("wed_a", { displayName: "Changed Elsewhere" });
    await readListAgain(api);
    await waitFor(() => expect(beneathText()).toContain("Changed Elsewhere"));
    expect(document.activeElement).toBe(box);
    expect((box as HTMLInputElement).value).toBe("120");
  });

  it("stays open when that read says a co-owner finished, and finishes on the next press", async () => {
    const api = at(wed("month"), { weddings: [inSetup("month")] });
    await focused("When is it?");
    api.change("wed_a", { setup: undefined, displayName: "Changed Elsewhere" });
    await readListAgain(api);
    await waitFor(() => expect(beneathText()).toContain("Changed Elsewhere"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("When is it?");
    await userEvent.click(button("We haven’t decided"));
    await pageGivenBack();
    expect(document.activeElement).toBe(await overview());
    expect(hash()).toBe("#/w/wed_a");
  });

  it("closes to the list when the wedding is gone", async () => {
    const api = at(wed("month"), { weddings: [inSetup("month"), wedding({ id: "wed_b" })] });
    await focused("When is it?");
    api.world.weddings = [wedding({ id: "wed_b" })];
    await readListAgain(api);
    await pageGivenBack();
    expect(hash()).toBe("#/weddings");
    expect(document.activeElement).toBe(button("Plan another wedding"));
  });

  it("gives the page back when the portal itself is torn down", async () => {
    at(wed("month"), { weddings: [inSetup("month")] });
    await focused("When is it?");
    cleanup();
    expect(locked()).toBe(false);
    expect(document.title).toBe(TITLE);
  });
});

const beneathText = () => chrome().textContent;

async function readListAgain(api: FakeApi) {
  const before = api.count("GET", /^\/weddings$/);
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => expect(api.count("GET", /^\/weddings$/)).toBeGreaterThan(before));
  now.mockRestore();
}

describe("finishing", () => {
  it("leaves Overview, focused, over a history with none of setup's pages in it", async () => {
    const api = at("/#/weddings", { weddings: [inSetup("month")] });
    await userEvent.click(await screen.findByRole("button", { name: /Mia & Sam/ }));
    await focused("When is it?");
    await userEvent.click(button("We haven’t decided"));
    await focused("How big, and how much?");
    await userEvent.click(await screen.findByRole("button", { name: "Open your dashboard" }));
    await pageGivenBack();
    expect(document.activeElement).toBe(await overview());
    await waitFor(() => expect(hash()).toBe("#/w/wed_a"));
    expect(api.world.weddings[0]?.setup).toBeUndefined();
    expect(screen.queryByRole("link", { name: "Finish setting up" })).toBeNull();
    history.back();
    await waitFor(() => expect(hash()).toBe("#/weddings"));
    expect(await screen.findByRole("button", { name: "Plan another wedding" })).toBeTruthy();
  });

  it("stays open and says so when it is refused, with focus on the button", async () => {
    const api = at(wed("size"), { weddings: [inSetup("size")] });
    const open = await screen.findByRole("button", { name: "Open your dashboard" });
    api.next("PUT", /onboarding/, () => json({}, 500));
    await userEvent.click(open);
    expect((await screen.findByRole("alert")).textContent).toContain("That was not saved.");
    expect(document.activeElement).toBe(button("Open your dashboard"));
    expect(chrome().inert).toBe(true);
    expect(hash()).toBe("#/w/wed_a/setup/size");
    await userEvent.click(button("Open your dashboard"));
    await pageGivenBack();
  });

  it("does not close for a Back pressed while the last save is out", async () => {
    let answer!: (res: Response) => void;
    const api = at("/#/weddings", { weddings: [inSetup("size")] });
    await userEvent.click(await screen.findByRole("button", { name: /Mia & Sam/ }));
    const open = await screen.findByRole("button", { name: "Open your dashboard" });
    api.next("PUT", /onboarding/, () => new Promise((resolve) => (answer = resolve)));
    await userEvent.click(open);
    await waitFor(() => expect(api.count("PUT", /onboarding/)).toBe(1));
    const moved = new Promise((resolve) => {
      window.addEventListener("popstate", resolve, { once: true });
    });
    history.back();
    await moved;
    await painted();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("How big, and how much?");
    answer(json({ setup: null }));
    await pageGivenBack();
    await waitFor(() => expect(hash()).toBe("#/w/wed_a"));
    expect(document.activeElement).toBe(await overview());
  });
});

describe("leaving for later", () => {
  it("goes to Overview with a way back in, the step unchanged", async () => {
    const api = at(wed("month"), { weddings: [inSetup("size")] });
    await focused("When is it?");
    await userEvent.click(button("Finish later"));
    await pageGivenBack();
    expect(hash()).toBe("#/w/wed_a");
    expect(document.activeElement).toBe(await overview());
    expect(api.writes()).toEqual([]);
    await userEvent.click(screen.getByRole("link", { name: "Finish setting up" }));
    await focused("How big, and how much?");
    expect(chrome().inert).toBe(true);
  });

  it("goes from the names to the list, and makes no wedding", async () => {
    const api = at("/#/weddings/new", { weddings: [wedding()] });
    await focused("Whose wedding is it?");
    await userEvent.click(button("Not now"));
    await pageGivenBack();
    expect(hash()).toBe("#/weddings");
    expect(document.activeElement).toBe(button("Plan another wedding"));
    expect(beneath().textContent).toContain("Mia & Sam");
    expect(api.writes()).toEqual([]);
  });

  it("closes for the browser's Back, and opens again for Forward", async () => {
    at("/#/weddings", { weddings: [wedding()] });
    await userEvent.click(await screen.findByRole("button", { name: "Plan another wedding" }));
    await focused("Whose wedding is it?");
    history.back();
    await pageGivenBack();
    expect(hash()).toBe("#/weddings");
    history.forward();
    await focused("Whose wedding is it?");
    expect(hash()).toBe("#/weddings/new");
  });
});

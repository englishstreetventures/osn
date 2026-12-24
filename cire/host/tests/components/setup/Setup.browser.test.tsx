import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

import "../../../src/styles/global.css";

const place = vi.hoisted(() => ({ zone: "Australia/Sydney" }));
vi.mock("../../../src/lib/timezones", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/timezones")>()),
  browserTimeZone: () => place.zone,
}));
vi.mock("@shared/rp-auth/solid", async () => {
  const { signedInMock } = await import("../../test-support/setup-api");
  return signedInMock();
});
vi.mock("@shared/toast", async () => {
  const { toastsMock } = await import("../../test-support/setup-api");
  return toastsMock();
});
vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));

import { eyebrowOver } from "../../test-support/eyebrow-over";
import {
  BOTH_PLANS,
  FakeApi,
  held,
  inSetup,
  json,
  profile,
  said,
  wedding,
} from "../../test-support/setup-api";
import {
  button,
  hash,
  openPortal,
  question,
  reloadPortal,
  resetPortal,
  SEALED_MS,
  setupHasHidden,
} from "../../test-support/setup-portal";
import { visibleWaitingWords } from "../../test-support/waiting-words";

const TITLE = "Host portal — Cire";

beforeAll(async () => {
  await import("../../../src/components/setup/Setup");
});

beforeEach(async () => {
  await page.viewport(1280, 900);
  document.title = TITLE;
  place.zone = "Australia/Sydney";
});

afterEach(() => {
  cleanup();
  resetPortal();
});

async function notDecided() {
  await userEvent.click(await screen.findByText("We haven’t decided"));
  await press("Continue");
}

const chrome = () => document.querySelector<HTMLElement>(".chrome-scope")!;
const beneath = () => document.querySelector<HTMLElement>(".chrome-scope main")!;
const overview = () => screen.findByRole("heading", { level: 2, name: "Overview" });
const locked = () => getComputedStyle(document.documentElement).overflowY === "hidden";
const depth = () => (history.state as { setupDepth?: number } | null)?.setupDepth;
const field = (name: string | RegExp) => screen.findByRole<HTMLInputElement>("textbox", { name });
const guests = () => screen.findByRole("spinbutton", { name: /Guests expected/ });

const frame = () => within(document.querySelector<HTMLElement>("[data-setup]")!);

const press = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));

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
  await setupHasHidden(SEALED_MS);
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
    await userEvent.fill(await screen.findByRole("combobox", { name: "Country" }), "uk");
    await userEvent.keyboard("{Enter}");
    await press("Continue");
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
    await press("Continue");
    expect((await frame().findByRole("alert")).textContent).toContain("That was not saved.");
    expect(document.activeElement).toBe(button("Continue"));
    expect((await guests()).matches(":valid")).toBe(true);
    await press("Continue");
    await focused("Which plan suits you?");
    expect(api.count("PUT", /settings/)).toBe(2);
    expect(api.world.profile.guestCountEstimate).toBe(120);
  });

  it("skips a page with no answer written", async () => {
    const api = at(wed("size"), { weddings: [inSetup("size")], upgrades: BOTH_PLANS });
    await userEvent.fill(await guests(), "120");
    await press("Skip for now");
    await focused("Which plan suits you?");
    expect(api.writes()).toEqual(['PUT /weddings/wed_a/onboarding {"step":"plan"}']);
  });

  it("goes back by its button and by the browser, step unchanged, and keeps what was typed", async () => {
    const api = at(wed("month"), { weddings: [inSetup("month")] });
    await focused("When is it?");
    await notDecided();
    await focused("How big, and how much?");
    await userEvent.fill(await guests(), "120");
    await press("Back");
    await focused("When is it?");
    history.forward();
    await focused("How big, and how much?");
    expect(((await guests()) as HTMLInputElement).value).toBe("120");
    history.back();
    await focused("When is it?");
    await press("Back");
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
    await notDecided();
    await waitFor(() => expect(api.count("PUT", /onboarding/)).toBe(1));
    await press("Back");
    await focused("Where are you based?");
    answer(json({ setup: { step: "size" } }));
    await painted();
    expect(hash()).toBe("#/w/wed_a/setup/country");
  });

  const addSam = async () => {
    await userEvent.fill(
      await screen.findByRole("combobox", { name: "Sam’s Musubi handle" }),
      "sam",
    );
    await press("Add Sam");
    await press("Yes, add them as an owner");
  };

  it("stays on the names gone back to, with what is typed there, when the partner's seat lands late", async () => {
    const seat = held();
    const api = at(wed("partner"), { weddings: [inSetup("partner")] });
    await focused("Planning together?");
    api.next("POST", /hosts/, seat.response);
    await addSam();
    await waitFor(() => expect(api.count("POST", /hosts/)).toBe(1));
    await press("Back");
    await focused("Whose wedding is it?");
    await userEvent.fill(await field("Your partner’s name"), "Samuel");
    seat.answer(json({ host: {} }, 201));
    await waitFor(() => expect(api.count("PUT", /onboarding/)).toBe(1));
    await painted();
    expect(hash()).toBe("#/w/wed_a/setup/names");
    expect((await field("Your partner’s name")).value).toBe("Samuel");
  });

  it("does not finish setup when the seat lands on the plan page gone forward to", async () => {
    const seat = held();
    const api = at(wed("partner"), { weddings: [inSetup("plan")], upgrades: BOTH_PLANS });
    await focused("Planning together?");
    window.location.hash = "#/w/wed_a/setup/plan";
    await focused("Which plan suits you?");
    history.back();
    await focused("Planning together?");
    api.next("POST", /hosts/, seat.response);
    await addSam();
    await waitFor(() => expect(api.count("POST", /hosts/)).toBe(1));
    history.forward();
    await focused("Which plan suits you?");
    seat.answer(json({ host: {} }, 201));
    await waitFor(() => expect(api.count("PUT", /onboarding/)).toBe(1));
    await painted();
    expect(api.writes().join()).not.toContain("completed");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Which plan suits you?");
  });

  it("keeps what is typed on another page when a late save finds setup finished", async () => {
    const late = held();
    const api = at(wed("partner"), { weddings: [inSetup("partner")] });
    await focused("Planning together?");
    api.next("PUT", /onboarding/, late.response);
    await press("Skip for now");
    await waitFor(() => expect(api.count("PUT", /onboarding/)).toBe(1));
    await press("Back");
    await focused("Whose wedding is it?");
    await userEvent.fill(await field("Your partner’s name"), "Samuel");
    late.answer(json({ setup: null }));
    await painted();
    expect((await field("Your partner’s name")).value).toBe("Samuel");
  });

  it("saves the country a name typed and left means", async () => {
    const api = at(wed("country"), { weddings: [inSetup("country")] });
    await focused("Where are you based?");
    await userEvent.fill(await screen.findByRole("combobox", { name: "Country" }), "England");
    button("Continue").focus();
    await userEvent.keyboard("{Enter}");
    await focused("When is it?");
    expect(api.world.profile).toMatchObject({ country: "GB", currency: "GBP" });
  });

  it.each(["atlantis", "congo"])(
    "sends nothing for %s, says so at the field, and takes a country put right",
    async (typed) => {
      const api = at(wed("country"), {
        weddings: [inSetup("size")],
        profile: profile({ country: "AU" }),
      });
      await focused("Where are you based?");
      const country = await screen.findByRole<HTMLInputElement>("combobox", { name: "Country" });
      await userEvent.fill(country, typed);
      await press("Continue");
      const alert = await frame().findByRole("alert");
      expect(alert.textContent).toBe("Choose a country from the list.");
      expect(country.getAttribute("aria-describedby")!.split(" ")).toContain(alert.id);
      expect(country.getAttribute("aria-invalid")).toBe("true");
      expect(country.value).toBe(typed);
      expect(document.activeElement).toBe(country);
      expect(frame().getByText(/Your budget will be in Australian dollars/)).toBeTruthy();
      expect(hash()).toBe("#/w/wed_a/setup/country");
      expect(api.writes()).toEqual([]);
      await userEvent.fill(country, "uk");
      await waitFor(() => expect(frame().queryByRole("alert")).toBeNull());
      await press("Continue");
      await focused("When is it?");
      expect(api.world.profile.country).toBe("GB");
    },
  );

  it("skips past text that names no country", async () => {
    const api = at(wed("country"), {
      weddings: [inSetup("size")],
      profile: profile({ country: "AU" }),
    });
    await focused("Where are you based?");
    await userEvent.fill(await screen.findByRole("combobox", { name: "Country" }), "atlantis");
    await press("Skip for now");
    await focused("When is it?");
    expect(api.writes()).toEqual(['PUT /weddings/wed_a/onboarding {"step":"month"}']);
  });

  it("puts the country back on Escape after a refusal, and stays", async () => {
    at(wed("country"), { weddings: [inSetup("size")], profile: profile({ country: "AU" }) });
    await focused("Where are you based?");
    const country = await screen.findByRole<HTMLInputElement>("combobox", { name: "Country" });
    await userEvent.fill(country, "atlantis");
    await press("Continue");
    await frame().findByRole("alert");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(country.value).toBe("Australia"));
    expect(frame().queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(country);
    expect(hash()).toBe("#/w/wed_a/setup/country");
    await press("Continue");
    await focused("When is it?");
  });

  it("closes the list of countries on Escape and stays", async () => {
    at(wed("country"), { weddings: [inSetup("country")] });
    await focused("Where are you based?");
    const country = await screen.findByRole("combobox", { name: "Country" });
    await userEvent.fill(country, "ire");
    await screen.findByRole("option", { name: "Ireland" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(document.activeElement).toBe(country);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Where are you based?");
  });

  it("draws no focus ring on a question it moved focus to, and says the step above it", async () => {
    at(wed("month"), { weddings: [inSetup("month")] });
    await focused("When is it?");
    await userEvent.keyboard("{Tab}{Tab}{Tab}");
    await notDecided();
    const heading = await focused("How big, and how much?");
    expect(getComputedStyle(heading).outlineStyle).toBe("none");
    const step = document.getElementById(heading.getAttribute("aria-describedby")!)!;
    expect(step.textContent).toMatch(/^Step 5/);
    expect(step.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      heading.getBoundingClientRect().top,
    );
  });

  it.each(["names", "partner", "country", "month", "size", "plan"])(
    "fits the %s page in a 320px window",
    async (page_) => {
      await page.viewport(320, 640);
      at(wed(page_), { weddings: [inSetup("plan")], upgrades: BOTH_PLANS });
      const heading = await screen.findByRole("heading", { level: 1 });
      await screen.findByRole("button", {
        name: /^(Continue|Add Sam|Start with Ivory for free)$/,
      });
      const all = heading.closest<HTMLElement>("[data-setup]")!;
      expect(all.scrollWidth).toBeLessThanOrEqual(all.clientWidth);
    },
  );

  it("has no eyebrow over a question, and fits a 320px window", async () => {
    await page.viewport(320, 640);
    at(wed("plan"), { weddings: [inSetup("plan")], upgrades: BOTH_PLANS });
    const heading = await focused("Which plan suits you?");
    expect(eyebrowOver(heading)).toBe("");
    const all = heading.closest<HTMLElement>("[data-setup]")!;
    expect(all.scrollWidth).toBeLessThanOrEqual(all.clientWidth);
  });
});

describe("the button under the country", () => {
  type Kind = "mouse" | "touch";

  async function pressLow(el: Element, kind: Kind) {
    const box = el.getBoundingClientRect();
    const spot = { x: box.left + box.width / 2, y: box.bottom - 4 };
    const mouse = (type: "mousePressed" | "mouseReleased") =>
      cdp().send("Input.dispatchMouseEvent", { type, ...spot, button: "left", clickCount: 1 });
    await (kind === "mouse"
      ? mouse("mousePressed")
      : cdp().send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [spot] }));
    await painted();
    expect(Math.abs(el.getBoundingClientRect().top - box.top)).toBeLessThan(1);
    await (kind === "mouse"
      ? mouse("mouseReleased")
      : cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }));
  }

  it.each<[number, Kind, string]>([
    [390, "mouse", "Australia/Sydney"],
    [390, "touch", "Australia/Sydney"],
    [320, "mouse", "Australia/Sydney"],
    [320, "mouse", "Europe/Sarajevo"],
    [320, "touch", "Africa/Freetown"],
    [390, "mouse", "Africa/Freetown"],
  ])(
    "at %i px takes a %s press near its edge, as a guess of %s gives way to what was typed",
    async (width, kind, zone) => {
      place.zone = zone;
      await page.viewport(width, 844);
      const api = at(wed("country"), { weddings: [inSetup("country")] });
      await focused("Where are you based?");
      expect(await screen.findByText(/We guessed from your device/)).toBeTruthy();
      await userEvent.fill(await screen.findByRole("combobox", { name: "Country" }), "uk");
      await screen.findByRole("option", { name: "United Kingdom" });
      await pressLow(button("Continue"), kind);
      await focused("When is it?");
      expect(api.world.profile.country).toBe("GB");
    },
  );

  it.each([320, 390, 1280])("stands still at %i px whatever country is chosen", async (width) => {
    await page.viewport(width, 844);
    at(wed("country"), { weddings: [inSetup("country")] });
    await focused("Where are you based?");
    const country = await screen.findByRole("combobox", { name: "Country" });
    const { top } = button("Continue").getBoundingClientRect();
    for (const name of ["Sierra Leone", "Bosnia & Herzegovina", "United Kingdom", "Uganda"]) {
      // oxlint-disable-next-line no-await-in-loop
      await userEvent.fill(country, name);
      // oxlint-disable-next-line no-await-in-loop
      await userEvent.keyboard("{Enter}");
      // oxlint-disable-next-line no-await-in-loop
      await painted();
      expect(button("Continue").getBoundingClientRect().top).toBeCloseTo(top, 0);
    }
    await userEvent.clear(country);
    await painted();
    expect(button("Continue").getBoundingClientRect().top).toBeCloseTo(top, 0);
  });
});

describe("the plan cards", () => {
  const cards = () =>
    screen.getAllByRole("radio").map((radio) => radio.closest<HTMLElement>("[data-plan]")!);
  const boxes = () => cards().map((card) => card.getBoundingClientRect());

  async function open(width: number, height: number) {
    await page.viewport(width, height);
    at(wed("plan"), { weddings: [inSetup("plan")], upgrades: BOTH_PLANS });
    await focused("Which plan suits you?");
    await screen.findByRole("radio", { name: /Crimson/ });
  }

  it("stand side by side in a wide window, their lists level, and one above another in a phone's", async () => {
    await open(1280, 900);
    const [ivory, gold, crimson] = boxes();
    expect([gold!.top, crimson!.top]).toEqual([ivory!.top, ivory!.top]);
    expect([gold!.bottom, crimson!.bottom]).toEqual([ivory!.bottom, ivory!.bottom]);
    expect(gold!.left).toBeGreaterThan(ivory!.right);
    expect(crimson!.left).toBeGreaterThan(gold!.right);
    const lists = cards().map((card) => card.querySelector("ul")!.getBoundingClientRect().top);
    expect(new Set(lists).size).toBe(1);

    await page.viewport(390, 844);
    await painted();
    const [first, second, third] = boxes();
    expect([second!.left, third!.left]).toEqual([first!.left, first!.left]);
    expect(second!.top).toBeGreaterThan(first!.bottom);
    expect(third!.top).toBeGreaterThan(second!.bottom);
  });

  it.each([
    [1280, null],
    [1280, 140],
    [700, null],
    [390, null],
    [390, 140],
  ])(
    "are drawn hollow where they land at %i px while their prices are read, for %s guests",
    async (width, guestCountEstimate) => {
      await page.viewport(width, 900);
      const api = at(wed("plan"), {
        weddings: [inSetup("plan")],
        upgrades: BOTH_PLANS,
        profile: profile({ guestCountEstimate }),
      });
      const prices = held();
      api.next("GET", /catalogue/, prices.response);
      await focused("Which plan suits you?");
      const places = () =>
        [...document.querySelectorAll("[data-plan], [data-plan-holds]")].map((one) =>
          one.getBoundingClientRect(),
        );
      await waitFor(() => expect(places()).toHaveLength(6));
      const hollow = places();
      expect(screen.getAllByRole("radio")).toHaveLength(1);
      expect(visibleWaitingWords()).toEqual([]);
      prices.answer(json({ tier: "ivory", upgrades: BOTH_PLANS }));
      await screen.findByRole("radio", { name: /Crimson/ });
      const landed = places();
      for (const [index, box] of hollow.entries()) {
        for (const side of ["top", "left", "width", "height"] as const) {
          expect(Math.abs(box[side] - landed[index]![side]), `${index} ${side}`).toBeLessThan(2);
        }
      }
    },
  );

  it("are chosen by a press anywhere on them, and mark the choice in gold", async () => {
    await open(1280, 900);
    const gold = cards()[1]!;
    const { width, height } = gold.getBoundingClientRect();
    await userEvent.click(gold, { position: { x: width - 6, y: height - 6 } });
    const radio = screen.getByRole<HTMLInputElement>("radio", { name: /Gold/ });
    expect(radio.checked).toBe(true);
    expect(await screen.findByRole("button", { name: "Continue to payment" })).toBeTruthy();
  });

  it.each([
    ["dark", "light"],
    ["light", "dark"],
    ["nothing", "dark"],
    ["nothing", "light"],
  ] as const)(
    "draw the chosen radio in the gold of a mark, set to %s on a %s system",
    async (theme, system) => {
      await commands.emulateMedia({ colorScheme: system });
      onTestFinished(() => {
        delete document.documentElement.dataset.theme;
        return commands.emulateMedia({ colorScheme: "no-preference" });
      });
      await open(1280, 900);
      if (theme === "nothing") delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = theme;
      const radio = screen.getByRole<HTMLInputElement>("radio", { name: /Ivory/ });
      expect(radio.checked).toBe(true);
      const mark = document.createElement("span");
      mark.style.color = "var(--gold-mark)";
      radio.parentElement!.append(mark);
      expect(getComputedStyle(radio).accentColor).toBe(getComputedStyle(mark).color);
    },
  );

  it("scroll under their button, which stays in sight", async () => {
    await open(390, 700);
    const go = button("Start with Ivory for free");
    const inSight = () => {
      const { top, bottom } = go.getBoundingClientRect();
      return top >= 0 && bottom <= window.innerHeight;
    };
    expect(inSight()).toBe(true);
    const scroller = document.querySelector<HTMLElement>("[data-setup]")!;
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
    screen.getByRole("radio", { name: /Crimson/ }).focus();
    await userEvent.keyboard("{ArrowUp}{ArrowDown}");
    await painted();
    expect(inSight()).toBe(true);
    const chosen = document.activeElement!.getBoundingClientRect();
    expect(chosen.bottom).toBeLessThan(go.getBoundingClientRect().top);
  });
});

describe("on a phone", () => {
  it("draws every field and button at a size a thumb can hit, in type iOS does not zoom", async () => {
    await page.viewport(390, 844);
    at(wed("size"), { weddings: [inSetup("size")], upgrades: BOTH_PLANS });
    await focused("How big, and how much?");
    const fields = [
      await guests(),
      screen.getByRole("spinbutton", { name: /Budget/ }),
      screen.getByRole("combobox", { name: "Currency" }),
    ];
    for (const one of fields) {
      expect(one.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      expect(Number.parseFloat(getComputedStyle(one).fontSize)).toBeGreaterThanOrEqual(16);
    }
    for (const name of ["Continue", "Skip for now"]) {
      expect(button(name).getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    }
    const [budget, currency] = [fields[1]!, fields[2]!].map((one) => one.getBoundingClientRect());
    expect(currency!.top).toBeCloseTo(budget!.top, 0);
    expect(currency!.left).toBeGreaterThan(budget!.right);
  });

  it("draws a country's row, and a suggested person's, at the same size", async () => {
    await page.viewport(390, 844);
    const api = new FakeApi({ weddings: [inSetup("country")] });
    api.next("GET", /handle-search/, () =>
      json({ profiles: [{ profileId: "usr_al", handle: "al", displayName: null }] }),
    );
    at(wed("country"), api);
    await focused("Where are you based?");
    const country = await screen.findByRole("combobox", { name: /^Country/ });
    expect(country.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await userEvent.fill(country, "united");
    const low = (rows: HTMLElement[]) =>
      rows.map((row) => row.offsetHeight).filter((height) => height < 44);
    const countries = await screen.findAllByRole("option");
    expect(countries.length).toBeGreaterThan(1);
    expect(low(countries)).toEqual([]);
    await userEvent.keyboard("{Escape}");
    window.location.hash = wed("partner").slice(1);
    await focused("Planning together?");
    await userEvent.click(screen.getByRole("combobox", { name: /Musubi handle/ }));
    expect(low([await screen.findByRole("option", { name: "@al" })])).toEqual([]);
  });
});

describe("while setup shows", () => {
  it("keeps the bar at a phone's foot out of reach until it goes", async () => {
    await page.viewport(390, 844);
    at(wed("plan"), { weddings: [inSetup("plan")], upgrades: BOTH_PLANS });
    await focused("Which plan suits you?");
    const bar = await waitFor(() => {
      const found = document.querySelector("nav[data-tab-bar]");
      expect(found).toBeTruthy();
      return found!;
    });
    const reached: Element[] = [];
    for (let i = 0; i < 12; i += 1) {
      // oxlint-disable-next-line no-await-in-loop
      await userEvent.keyboard("{Tab}");
      reached.push(document.activeElement!);
    }
    expect(reached.filter((one) => bar.contains(one))).toEqual([]);
    await press("Finish later");
    await pageGivenBack();
    expect(screen.getByRole("navigation", { name: "Main modules" })).toBe(bar);
  });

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

  it("covers a page that had scrolled, in an engine that pins it to the box it is in", async () => {
    at("/#/weddings", { weddings: [inSetup("month")] });
    await screen.findByRole("button", { name: "Plan another wedding" });
    const wrapper = chrome().parentElement!;
    wrapper.style.cssText = "contain:layout;height:300px";
    const below = document.createElement("div");
    below.style.height = "3000px";
    document.body.append(below);
    onTestFinished(() => below.remove());
    window.scrollTo(0, 500);
    expect(window.scrollY).toBe(500);
    window.location.hash = "#/w/wed_a/setup/month";
    const heading = await focused("When is it?");
    const { left, top, width, height } = heading.closest("[data-setup]")!.getBoundingClientRect();
    expect([left, top, width, height]).toEqual([0, 0, innerWidth, innerHeight]);
  });

  it("takes the scrollbar's room with it, and gives it back as it goes", async () => {
    const gutter = () => getComputedStyle(document.documentElement).scrollbarGutter;
    at(wed("month"), { weddings: [inSetup("month")] });
    await focused("When is it?");
    expect(gutter()).toBe("auto");
    const asItGoes = new Promise<string>((resolve) => {
      const watch = new MutationObserver(() => {
        if (chrome().inert) return;
        watch.disconnect();
        resolve(gutter());
      });
      watch.observe(document.body, { attributes: true, childList: true, subtree: true });
    });
    await press("Finish later");
    expect(await asItGoes).toBe("stable");
    await pageGivenBack();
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
    await notDecided();
    await pageGivenBack();
    expect(document.activeElement).toBe(await overview());
    await waitFor(() => expect(hash()).toBe("#/w/wed_a"), { timeout: 3_000 });
  });

  it("closes the palette as it opens, and leaves a page that scrolls", async () => {
    await import("../../../src/components/CommandPalette");
    at("/#/weddings", { weddings: [inSetup("month")] });
    await screen.findByRole("button", { name: "Plan another wedding" });
    await userEvent.keyboard("{Meta>}k{/Meta}");
    await screen.findByRole("dialog", { name: "Command palette" });
    window.location.hash = "#/w/wed_a/setup/month";
    await focused("When is it?");
    await waitFor(() => expect(document.querySelector("dialog[open]")).toBeNull());
    expect(locked()).toBe(true);
    await press("Finish later");
    await pageGivenBack();
    await painted();
    expect(locked()).toBe(false);
  });

  async function paletteFromAButton() {
    await import("../../../src/components/CommandPalette");
    openPortal("/#/weddings", { weddings: [inSetup("month"), wedding({ id: "wed_b" })] });
    (await screen.findByRole("button", { name: "Plan another wedding" })).focus();
    await userEvent.keyboard("{Meta>}k{/Meta}");
    const palette = await screen.findByRole("dialog", { name: "Command palette" });
    await waitFor(() => expect(palette.contains(document.activeElement)).toBe(true));
    return palette;
  }

  async function headingOnceSettled() {
    const heading = await question("When is it?");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await painted();
    return heading;
  }

  it.each([1, 2, 3, 4, 5, 6])(
    "keeps focus on the question when the palette opens setup, run %i",
    async () => {
      await paletteFromAButton();
      await userEvent.keyboard("Mia{Enter}");
      const heading = await headingOnceSettled();
      expect(document.activeElement).toBe(heading);
      await userEvent.keyboard("{Enter}");
      await painted();
      expect(hash()).toBe("#/w/wed_a/setup/month");
    },
  );

  it.each([1, 2, 3, 4, 5, 6])(
    "keeps focus on the question when the address opens setup under the palette, run %i",
    async () => {
      await paletteFromAButton();
      window.location.hash = "#/w/wed_a/setup/month";
      const heading = await headingOnceSettled();
      expect(document.activeElement).toBe(heading);
    },
  );

  const NOT_AN_OWNER = [{ tone: "info", text: "Only owners can finish setting up this wedding." }];

  it("closes to the dashboard, saying why, when they are no longer an owner", async () => {
    const api = at(wed("month"), { weddings: [inSetup("month")] });
    await focused("When is it?");
    api.change("wed_a", { role: "editor" });
    await readListAgain(api);
    await pageGivenBack();
    await waitFor(() => expect(hash()).toBe("#/w/wed_a"));
    expect(document.activeElement).toBe(await overview());
    expect(said).toEqual(NOT_AN_OWNER);
  });

  it("focuses the page of a helper, whose run sheet has no heading that takes focus", async () => {
    const api = at(wed("month"), { weddings: [inSetup("month")] });
    await focused("When is it?");
    api.change("wed_a", { role: "helper" });
    await readListAgain(api);
    await pageGivenBack();
    await screen.findByTestId("run-sheet-seat");
    expect(document.activeElement).toBe(beneath());
    expect(getComputedStyle(beneath()).outlineStyle).toBe("none");
    expect(said).toEqual(NOT_AN_OWNER);
  });

  it("closes the same way when the finishing save is what finds it out", async () => {
    const api = at(wed("size"), { weddings: [inSetup("size")] });
    const open = await screen.findByRole("button", { name: "Open your dashboard" });
    api.next("PUT", /onboarding/, () => {
      api.change("wed_a", { role: "editor" });
      return json({ error: "forbidden" }, 403);
    });
    await userEvent.click(open);
    await pageGivenBack();
    await waitFor(() => expect(hash()).toBe("#/w/wed_a"));
    expect(said).toEqual(NOT_AN_OWNER);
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
    await notDecided();
    await focused("How big, and how much?");
    await userEvent.click(await screen.findByRole("button", { name: "Open your dashboard" }));
    await pageGivenBack();
    expect(document.activeElement).toBe(await overview());
    await waitFor(() => expect(hash()).toBe("#/w/wed_a"), { timeout: 3_000 });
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
    expect((await frame().findByRole("alert")).textContent).toContain("That was not saved.");
    expect(document.activeElement).toBe(button("Open your dashboard"));
    expect(chrome().inert).toBe(true);
    expect(hash()).toBe("#/w/wed_a/setup/size");
    await press("Open your dashboard");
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
    await waitFor(() => expect(hash()).toBe("#/w/wed_a"), { timeout: 3_000 });
    expect(document.activeElement).toBe(await overview());
  });
});

describe("leaving for later", () => {
  it("goes to Overview with a way back in, the step unchanged", async () => {
    const api = at(wed("month"), { weddings: [inSetup("size")] });
    await focused("When is it?");
    await press("Finish later");
    await pageGivenBack();
    expect(hash()).toBe("#/w/wed_a");
    expect(document.activeElement).toBe(await overview());
    expect(api.writes()).toEqual([]);
    await userEvent.click(screen.getByRole("link", { name: "Finish setting up" }));
    await focused("How big, and how much?");
    expect(chrome().inert).toBe(true);
  });

  it("leaves none of setup's pages behind it, so Back goes to the list", async () => {
    at("/#/weddings", { weddings: [inSetup("month")] });
    await userEvent.click(await screen.findByRole("button", { name: /Mia & Sam/ }));
    await focused("When is it?");
    await notDecided();
    await focused("How big, and how much?");
    await press("Finish later");
    await pageGivenBack();
    await waitFor(() => expect(hash()).toBe("#/w/wed_a"));
    expect(document.activeElement).toBe(await overview());
    await painted();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.getByRole("link", { name: "Finish setting up" })).toBeTruthy();
    history.back();
    await waitFor(() => expect(hash()).toBe("#/weddings"));
    expect(await screen.findByRole("button", { name: "Plan another wedding" })).toBeTruthy();
  });

  it("goes from the names to the list, and makes no wedding", async () => {
    const api = at("/#/weddings/new", { weddings: [wedding()] });
    await focused("Whose wedding is it?");
    await press("Not now");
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

describe("back from Stripe", () => {
  const READS = /purchases\/upg_1/;
  const soon = { timeout: 5_000 };

  async function comeBack() {
    history.pushState(null, "", "/#/weddings");
    const api = at("/?w=wed_a&m=setup&upgrade=upg_1", {
      weddings: [inSetup("plan")],
      upgrades: BOTH_PLANS,
    });
    await focused("Confirming your payment");
    expect(window.location.search).toBe("");
    return api;
  }

  const paid = (api: FakeApi) => {
    api.world.purchase.status = "succeeded";
  };

  const heading = async (words: string) => {
    const found = await screen.findByRole("heading", { level: 1, name: words }, soon);
    await waitFor(() => expect(document.activeElement).toBe(found));
  };

  async function backAndOnWhileConfirming(api: FakeApi) {
    await press("Back");
    await focused("How big, and how much?");
    await press("Continue");
    await focused("Confirming your payment");
    paid(api);
    await heading("Your wedding is on Gold");
  }

  it("focuses each question as it changes, and leaves nothing for a reload to say", async () => {
    const api = await comeBack();
    paid(api);
    await heading("Your wedding is on Gold");
    const asked = api.count("GET", READS);
    reloadPortal();
    await focused("Your wedding is on Gold");
    await painted();
    expect(api.count("GET", READS)).toBe(asked);
  });

  it("is said once by a toast after Finish later, whatever entry is come to next", async () => {
    const api = await comeBack();
    await press("Finish later");
    await pageGivenBack();
    expect(hash()).toBe("#/w/wed_a");
    paid(api);
    await waitFor(() => expect(said).toHaveLength(1), soon);
    const asked = api.count("GET", READS);
    history.back();
    expect(await screen.findByRole("button", { name: "Plan another wedding" })).toBeTruthy();
    expect(hash()).toBe("#/weddings");
    reloadPortal();
    await screen.findByRole("button", { name: "Plan another wedding" });
    history.forward();
    await overview();
    await painted();
    expect(said).toHaveLength(1);
    expect(api.count("GET", READS)).toBe(asked);
  });

  it("lets Back work after it was said on a page gone on to", async () => {
    const api = await comeBack();
    await backAndOnWhileConfirming(api);
    const asked = api.count("GET", READS);
    history.back();
    await focused("How big, and how much?");
    await press("Back");
    await focused("When is it?");
    reloadPortal();
    await focused("When is it?");
    await painted();
    expect(said).toEqual([]);
    expect(api.count("GET", READS)).toBe(asked);
  });

  it("leaves the dashboard, and a reload that says nothing, after it was said", async () => {
    const api = await comeBack();
    await backAndOnWhileConfirming(api);
    const asked = api.count("GET", READS);
    const steppedBack = new Promise((resolve) => {
      window.addEventListener("popstate", resolve, { once: true });
    });
    await press("Open your dashboard");
    await pageGivenBack();
    await steppedBack;
    await waitFor(() => expect(hash()).toBe("#/w/wed_a"), { timeout: 3_000 });
    reloadPortal();
    await overview();
    await painted();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(said).toEqual([]);
    expect(api.count("GET", READS)).toBe(asked);
  });

  it.each([
    ["a reload", () => {}, 1],
    ["signing in again", () => history.pushState(null, "", wed("plan")), 2],
  ])("is not said again after %s, on the entry it came back on", async (_after, begin, steps) => {
    const api = await comeBack();
    await backAndOnWhileConfirming(api);
    const asked = api.count("GET", READS);
    begin();
    reloadPortal();
    await focused("Your wedding is on Gold");
    history.go(-steps);
    await focused("How big, and how much?");
    await painted();
    expect(said).toEqual([]);
    expect(api.count("GET", READS)).toBe(asked);
    expect(JSON.stringify(history.state)).not.toContain("upg_1");
  });

  it("asks again after a reload while it is being confirmed", async () => {
    const api = await comeBack();
    paid(api);
    reloadPortal();
    await heading("Your wedding is on Gold");
    expect(said).toEqual([]);
  });

  it("is still said when the page is reloaded on an entry that does not hold it", async () => {
    const api = await comeBack();
    await press("Back");
    await focused("How big, and how much?");
    await press("Continue");
    await focused("Confirming your payment");
    reloadPortal();
    await focused("Which plan suits you?");
    paid(api);
    history.back();
    await waitFor(() => expect(said).toHaveLength(1), soon);
  });

  it("reads the route on Back where the queries differ", async () => {
    history.pushState(null, "", "/?keep=1#/weddings");
    at("/#/w/wed_b", { weddings: [wedding({ id: "wed_b" })] });
    await overview();
    history.back();
    expect(await screen.findByRole("button", { name: "Plan another wedding" })).toBeTruthy();
  });
});

describe("a checkout", () => {
  it("that is refused leaves focus on the button", async () => {
    const api = at(wed("plan"), { weddings: [inSetup("plan")], upgrades: BOTH_PLANS });
    await userEvent.click(await screen.findByRole("radio", { name: /Gold/ }));
    api.next("POST", /upgrade\/session/, () => json({}, 502));
    await press("Continue to payment");
    expect((await frame().findByRole("alert")).textContent).toContain("Could not start checkout.");
    expect(document.activeElement).toBe(button("Continue to payment"));
  });
});

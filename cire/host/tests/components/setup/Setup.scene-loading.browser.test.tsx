import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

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

import { yearOf } from "../../../src/components/setup/scene/calendar";
import { type Placed, type Scatter, SCATTERS } from "../../../src/components/setup/scene/catalogue";
import { lightsOf } from "../../../src/components/setup/scene/seasons";
import { localDay } from "../../../src/lib/days";
import { inSetup, profile } from "../../test-support/setup-api";
import { openPortal, question, resetPortal } from "../../test-support/setup-portal";

const YEAR = Number(localDay(epochMilliseconds()).slice(0, 4)) + 1;

beforeAll(async () => {
  await (await import("../../../src/components/setup/load-setup")).loadSetup();
});

beforeEach(async () => {
  await page.viewport(1440, 900);
  performance.clearResourceTimings();
});

afterEach(() => {
  cleanup();
  resetPortal();
});

const read = () => [
  ...new Set(
    performance
      .getEntriesByType("resource")
      .map(({ name }) => /pictures\/([\w-]+)\.webp/.exec(name)?.[1])
      .filter((name) => name !== undefined),
  ),
];
const lightsRead = () => read().filter((name) => name.startsWith("light-"));
const thingsRead = () => [
  ...new Set(
    read()
      .map((name) => /^(.+)-\d+(-shade)?$/.exec(name)?.[1])
      .filter((name) => name !== undefined),
  ),
];
const file = (loose: string) => loose.replaceAll(" ", "-");
const pick = async (name: string) =>
  userEvent.click((await screen.findByRole("radio", { name })).closest("label")!);
const cloth = () => document.querySelector<HTMLElement>(".sc-on-desk")!;

it("is a plain cloth when no picture arrives, and setup goes on", async () => {
  const lost = vi.fn();
  window.addEventListener("unhandledrejection", lost);
  await cdp().send("Network.enable");
  await cdp().send("Network.setBlockedURLs", { urls: ["*.webp*"] });
  try {
    openPortal("/#/w/wed_a/setup/month", {
      weddings: [inSetup("month")],
      profile: profile({ country: "GB", weddingMonth: `${YEAR}-06` }),
    });
    await question("When is it?");
    await waitFor(() => expect(read()).toContain("light-full"));
    expect(getComputedStyle(cloth().firstElementChild!).backgroundImage).toContain("gradient");
    expect(getComputedStyle(document.querySelector(".sc-fall")!).opacity).toBe("0");
    await waitFor(() => expect(document.querySelector(".sc-scatter")).toBeTruthy());
    await userEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await question("How big, and how much?");
    expect(lost).not.toHaveBeenCalled();
  } finally {
    cleanup();
    await cdp().send("Network.setBlockedURLs", { urls: [] });
    window.removeEventListener("unhandledrejection", lost);
  }
});

it("reads each picture only once it is needed, and never another country's year", async () => {
  openPortal("/#/w/wed_a/setup/names", {
    weddings: [inSetup("month")],
    profile: profile({ country: "AU", weddingMonth: `${YEAR}-01` }),
  });
  await question("Whose wedding is it?");
  await waitFor(() => expect(read().toSorted()).toEqual(["folds", "grain", "light-full", "weave"]));

  const year = lightsOf(yearOf("AU"));
  window.location.hash = "#/w/wed_a/setup/month";
  await question("When is it?");
  const kinds = [...new Set(year.map(({ leaves }) => `light-${leaves}`))].toSorted();
  await waitFor(() => expect(lightsRead().toSorted()).toEqual(kinds));
  await waitFor(() => expect(thingsRead()).toEqual([file(year[0]!.loose!)]));

  await userEvent.hover((await screen.findByRole("radio", { name: "June" })).closest("label")!);
  await waitFor(() =>
    expect(thingsRead().toSorted()).toEqual(
      [year[0]!, year[5]!].map(({ loose }) => file(loose!)).toSorted(),
    ),
  );
  expect(lightsRead().toSorted()).toEqual(kinds);
});

it("reads a month's things again when one of them did not arrive", async () => {
  const june = lightsOf(yearOf("GB"))[5]!;
  const pieces = () => document.querySelectorAll(".sc-scatter:last-child .sc-piece").length;
  const all = SCATTERS[june.loose!].filter(({ far }) => !far).length;
  await cdp().send("Network.enable");
  await cdp().send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp().send("Network.setBlockedURLs", { urls: [`*/${file(june.loose!)}-0.webp*`] });
  try {
    openPortal("/#/w/wed_a/setup/month", {
      weddings: [inSetup("month")],
      profile: profile({ country: "GB", weddingMonth: `${YEAR}-06` }),
    });
    await question("When is it?");
    await waitFor(() => expect(pieces()).toBe(all - 1));
    await cdp().send("Network.setBlockedURLs", { urls: [] });
    await pick("January");
    await waitFor(() => expect(pieces()).not.toBe(all - 1));
    await pick("June");
    await waitFor(() => expect(pieces()).toBe(all));
  } finally {
    await cdp().send("Network.setBlockedURLs", { urls: [] });
    await cdp().send("Network.setCacheDisabled", { cacheDisabled: false });
  }
});

it("asks again for a month's light when the last month that shares it lost it", async () => {
  const year = lightsOf(yearOf("IN"));
  const [january, , , april, may] = year.map(({ leaves }) => leaves);
  expect([january, april, may]).toEqual(["full", "palm", "palm"]);
  const last = () => document.querySelector(".sc-leaves img:last-child");
  await cdp().send("Network.enable");
  await cdp().send("Network.setBlockedURLs", { urls: ["*/light-palm*.webp*"] });
  try {
    openPortal("/#/w/wed_a/setup/month", {
      weddings: [inSetup("month")],
      profile: profile({ country: "IN", weddingMonth: `${YEAR}-01` }),
    });
    await question("When is it?");
    await waitFor(() => expect(last()).toBeTruthy());
    const full = last();
    await pick("April");
    await waitFor(() => expect(lightsRead()).toContain("light-palm"));
    expect(last()).toBe(full);
    await cdp().send("Network.setBlockedURLs", { urls: [] });
    await pick("May");
    await waitFor(() => expect(last()).not.toBe(full));
  } finally {
    await cdp().send("Network.setBlockedURLs", { urls: [] });
  }
});

const opened = (country: string, month: string) =>
  openPortal("/#/w/wed_a/setup/month", {
    weddings: [inSetup("month")],
    profile: profile({ country, weddingMonth: `${YEAR}-${month}` }),
  });
const inSight = () =>
  [...document.querySelectorAll<HTMLElement>(".sc-scatter:last-child .sc-piece")]
    .filter((el) => el.checkVisibility())
    .map((el) => Number(el.dataset.at));
const watchPieces = (scatter: Scatter) => {
  const decoded = vi.spyOn(HTMLImageElement.prototype, "decode");
  onTestFinished(() => void vi.restoreAllMocks());
  return () =>
    decoded.mock.contexts
      .map((img) =>
        new RegExp(`/${file(scatter)}-(\\d+)\\.webp`).exec((img as Element & { src: string }).src),
      )
      .filter((found) => found !== null)
      .map(([, at]) => Number(at))
      .toSorted((a, b) => a - b);
};
const lying = (scatter: Scatter, shows: (piece: Placed) => boolean) =>
  SCATTERS[scatter].flatMap((piece, at) => (shows(piece) ? [at] : []));
const onPhone = ({ y }: Placed) => y <= 44;
const atDesk = ({ far }: Placed) => !far;

it.each([
  ["a phone", 390, onPhone],
  ["a desk", 1440, atDesk],
] as const)("reads the pieces that lie on %s's cloth and no others", async (_, width, shows) => {
  await page.viewport(width, 844);
  const year = lightsOf(yearOf("GB"));
  const split = year.findIndex(
    ({ loose }) => loose && !SCATTERS[loose].every((piece) => shows(piece)),
  );
  const scatter = year[split]!.loose!;
  const piecesRead = watchPieces(scatter);
  opened("GB", String(split + 1).padStart(2, "0"));
  await question("When is it?");
  const wanted = lying(scatter, shows);
  expect(wanted.length).toBeGreaterThan(0);
  await waitFor(() => expect(inSight()).toEqual(wanted));
  expect(piecesRead()).toEqual(wanted);
});

it("reads what it lacks when the window turns wide, once, and leaves what lies there", async () => {
  await page.viewport(390, 844);
  const year = lightsOf(yearOf("GB"));
  const split = year.findIndex(
    ({ loose }) =>
      loose && SCATTERS[loose].some((p) => !onPhone(p)) && SCATTERS[loose].some((p) => p.far),
  );
  expect(split).toBeGreaterThan(-1);
  const scatter = year[split]!.loose!;
  const piecesRead = watchPieces(scatter);
  opened("GB", String(split + 1).padStart(2, "0"));
  await question("When is it?");
  await waitFor(() => expect(inSight()).toEqual(lying(scatter, onPhone)));
  const before = [...document.querySelectorAll(".sc-scatter:last-child .sc-piece")];
  await page.viewport(1440, 900);
  await waitFor(() => expect(inSight()).toEqual(lying(scatter, atDesk)));
  expect(before.every((el) => el.isConnected)).toBe(true);
  const all = lying(scatter, (piece) => onPhone(piece) || atDesk(piece));
  expect(piecesRead()).toEqual(all);
  await page.viewport(390, 844);
  await waitFor(() => expect(inSight()).toEqual(lying(scatter, onPhone)));
  await page.viewport(1440, 900);
  await waitFor(() => expect(inSight()).toEqual(lying(scatter, atDesk)));
  expect(piecesRead()).toEqual(all);
});

it("draws its pictures for itself each time it opens", async () => {
  opened("GB", "06");
  await question("When is it?");
  const light = () => document.querySelector(".sc-leaves > :last-child");
  await waitFor(() => expect(light()).toBeTruthy());
  const first = light();
  await userEvent.click(await screen.findByRole("button", { name: "Finish later" }));
  await waitFor(() => expect(document.querySelector("[data-setup]")).toBeNull());
  window.location.hash = "#/w/wed_a/setup/month";
  await question("When is it?");
  await waitFor(() => expect(light()).toBeTruthy());
  expect(light()).not.toBe(first);
});

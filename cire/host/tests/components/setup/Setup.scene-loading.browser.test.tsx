import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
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
import { SCATTERS } from "../../../src/components/setup/scene/catalogue";
import { lightsOf } from "../../../src/components/setup/scene/seasons";
import { inSetup, profile } from "../../test-support/setup-api";
import { openPortal, question, resetPortal } from "../../test-support/setup-portal";

const YEAR = new Date().getFullYear() + 1;

beforeAll(async () => {
  await import("../../../src/components/setup/Setup");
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
  await waitFor(() => expect(read().toSorted()).toEqual(["folds", "light-full", "weave"]));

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
  const all = SCATTERS[june.loose!].length;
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
  const last = () => document.querySelector(".sc-leaves canvas:last-child");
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

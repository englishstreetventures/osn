import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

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

// WARNING: keep this the only test in its file. Chromium records a picture's read once a page.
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

  // WARNING: a page's first hover reports no movement, and the tiles ignore a still pointer.
  await userEvent.hover(screen.getByRole("heading", { name: "When is it?" }));
  await userEvent.hover((await screen.findByRole("radio", { name: "June" })).closest("label")!);
  await waitFor(() =>
    expect(thingsRead().toSorted()).toEqual(
      [year[0]!, year[5]!].map(({ loose }) => file(loose!)).toSorted(),
    ),
  );
  expect(lightsRead().toSorted()).toEqual(kinds);
});

import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, fireEvent, screen } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { signedInMock } = await import("../../test-support/setup-api");
  return signedInMock();
});
vi.mock("@shared/toast", async () => {
  const { toastsMock } = await import("../../test-support/setup-api");
  return toastsMock();
});
vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));
vi.mock("../../../src/components/ModuleShell", () => ({
  warmPanel: () => {},
  default: (props: { weddingId: string }) => (
    <h2 tabindex="-1" data-testid="dashboard">
      {props.weddingId}
    </h2>
  ),
}));

import { inSetup, json, profile } from "../../test-support/setup-api";
import { button, openPortal, question, resetPortal } from "../../test-support/setup-portal";

beforeAll(async () => {
  await (await import("../../../src/components/setup/load-setup")).loadSetup();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(isoToEpochMilliseconds(`${YEAR}-06-10T00:00:00`));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetPortal();
});

const YEAR = 2027;
const NEXT = String(YEAR + 1);
const GO_ON = 'PUT /weddings/wed_a/onboarding {"step":"size"}';
const NOT_DECIDED = "We haven’t decided";
const year = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Year" });
const months = () => screen.getAllByRole<HTMLInputElement>("radio");
const tile = (name: string) => screen.getByRole<HTMLInputElement>("radio", { name });
const chosen = () => months().filter((one) => one.checked);
const pickYear = (to: string) => fireEvent.change(year(), { target: { value: to } });
const pick = (name: string) => fireEvent.click(tile(name));

async function open(weddingMonth: string | null = null, country: string | null = null) {
  const api = openPortal("/#/w/wed_a/setup/month", {
    weddings: [inSetup("month")],
    profile: profile({ weddingMonth, country }),
  });
  await question("When is it?");
  await screen.findByRole("group", { name: "Wedding month" });
  return api;
}

async function wrongMonth(name: string) {
  const words = await screen.findByText("That month has passed. Choose a later one.");
  const month = tile(name);
  expect(month.checked).toBe(true);
  for (const control of [month, year()]) {
    expect(control.getAttribute("aria-invalid")).toBe("true");
    const described = control.getAttribute("aria-describedby")!.split(" ");
    expect(described.map((id) => document.getElementById(id)?.textContent)).toContain(
      words.textContent,
    );
  }
  expect(words.closest('[role="alert"]')).toBeTruthy();
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(document.activeElement).toBe(month);
}

describe("the month page", () => {
  it("saves the month and goes on", async () => {
    const api = await open();
    pickYear(NEXT);
    pick("October");
    fireEvent.click(button("Continue"));
    await question("How big, and how much?");
    expect(api.writes()).toEqual([
      `PUT /weddings/wed_a/settings {"weddingMonth":"${NEXT}-10"}`,
      GO_ON,
    ]);
  });

  it("takes the month chosen along when the year changes", async () => {
    const api = await open(`${NEXT}-10`);
    pickYear(String(YEAR + 2));
    expect(tile("October").checked).toBe(true);
    fireEvent.click(button("Continue"));
    await question("How big, and how much?");
    expect(api.writes()[0]).toBe(`PUT /weddings/wed_a/settings {"weddingMonth":"${YEAR + 2}-10"}`);
  });

  it("shows a saved month that has passed, and keeps it", async () => {
    const api = await open("2024-03");
    expect([chosen().map((one) => one.value), year().value]).toEqual([["03"], "2024"]);
    fireEvent.click(button("Continue"));
    await question("How big, and how much?");
    expect(api.writes()).toEqual([GO_ON]);
  });

  it("offers no other month that has passed, and says which have", async () => {
    await open("2024-03");
    const offered = months().filter((one) => !one.disabled);
    expect(offered.map((one) => one.value)).toEqual(["03", ""]);
    expect(tile("April, has passed").disabled).toBe(true);
    expect(document.querySelector("[title]")).toBeNull();
    pickYear(NEXT);
    expect(months().every((one) => !one.disabled)).toBe(true);
  });

  it("lets go of a month whose year is moved to one it has passed in, and says so", async () => {
    const api = await open("2028-03");
    pickYear("2027");
    expect(chosen()).toEqual([tile(NOT_DECIDED)]);
    expect(
      await screen.findByText("March 2027 has passed, so no month is chosen now."),
    ).toBeTruthy();
    fireEvent.click(button("Continue"));
    await question("How big, and how much?");
    expect(api.writes()).toEqual(['PUT /weddings/wed_a/settings {"weddingMonth":null}', GO_ON]);
  });

  it("says the season a month falls in where they are based, and none nobody has checked", async () => {
    vi.setSystemTime(isoToEpochMilliseconds("2027-01-10T00:00:00"));
    await open("2027-07", "AU");
    expect(await screen.findByText("Winter in Australia, 6 months to go.")).toBeTruthy();
    cleanup();
    resetPortal();
    await open("2027-07", "KE");
    expect(await screen.findByText("July 2027, 6 months to go.")).toBeTruthy();
  });

  it("sends no month that passes while the page is open, and says so", async () => {
    vi.setSystemTime(isoToEpochMilliseconds("2027-05-31T23:00:00"));
    const api = await open();
    pick("May");
    vi.setSystemTime(isoToEpochMilliseconds("2027-06-01T01:00:00"));
    fireEvent.click(button("Continue"));
    await wrongMonth("May");
    fireEvent(window, new Event("focus"));
    await wrongMonth("May");
    expect(screen.queryByText(/You can keep it/)).toBeNull();
    expect(api.writes()).toEqual([]);
  });

  it("says a month the server's clock has passed", async () => {
    const api = await open();
    api.next("PUT", /settings/, () => json({ error: "wedding_month_in_past" }, 400));
    pickYear(NEXT);
    pick("October");
    fireEvent.click(button("Continue"));
    await wrongMonth("October");
    pick("November");
    expect(tile("November").getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("takes a month back when it was saved and the step was not", async () => {
    const api = await open();
    api.next("PUT", /onboarding/, () => json({}, 500));
    pickYear(NEXT);
    pick("October");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    expect(api.world.profile.weddingMonth).toMatch(/-10$/);
    pick(NOT_DECIDED);
    fireEvent.click(button("Continue"));
    await question("How big, and how much?");
    expect(api.world.profile.weddingMonth).toBeNull();
  });

  it("takes this month back once it has passed, when it was saved and the step was not", async () => {
    const api = await open();
    api.next("PUT", /onboarding/, () => json({}, 500));
    pick("June");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    expect(api.world.profile.weddingMonth).toBe(`${YEAR}-06`);
    vi.setSystemTime(isoToEpochMilliseconds(`${YEAR}-07-01T01:00:00`));
    fireEvent.click(button("Continue"));
    await question("How big, and how much?");
    expect(screen.queryByText("That month has passed. Choose a later one.")).toBeNull();
  });

  it("takes not decided as an answer", async () => {
    const api = await open(`${NEXT}-10`);
    pick(NOT_DECIDED);
    fireEvent.click(button("Continue"));
    await question("How big, and how much?");
    expect(api.writes()).toEqual(['PUT /weddings/wed_a/settings {"weddingMonth":null}', GO_ON]);
  });
});

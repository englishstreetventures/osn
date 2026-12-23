import { cleanup, fireEvent, screen } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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
  default: (props: { weddingId: string }) => (
    <h2 tabindex="-1" data-testid="dashboard">
      {props.weddingId}
    </h2>
  ),
}));

import { inSetup, json, profile } from "../../test-support/setup-api";
import { button, openPortal, question, resetPortal } from "../../test-support/setup-portal";

beforeAll(async () => {
  await import("../../../src/components/setup/Setup");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetPortal();
});

const YEAR = new Date().getFullYear();
const GO_ON = 'PUT /weddings/wed_a/onboarding {"step":"size"}';
const select = (name: string) => screen.getByRole<HTMLSelectElement>("combobox", { name });
const pick = (name: string, value: string) => fireEvent.change(select(name), { target: { value } });

async function open(weddingMonth: string | null = null) {
  const api = openPortal("/#/w/wed_a/setup/month", {
    weddings: [inSetup("month")],
    profile: profile({ weddingMonth }),
  });
  await question("When is it?");
  await screen.findByRole("combobox", { name: "Month" });
  return api;
}

async function wrongMonth() {
  const words = await screen.findByText("That month has passed. Choose a later one.");
  const month = select("Month");
  expect(month.getAttribute("aria-invalid")).toBe("true");
  expect(select("Year").getAttribute("aria-invalid")).toBe("true");
  const described = month.getAttribute("aria-describedby")!.split(" ");
  expect(described.map((id) => document.getElementById(id)?.textContent)).toContain(
    words.textContent,
  );
  expect(words.closest('[role="alert"]')).toBeTruthy();
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(document.activeElement).toBe(month);
}

describe("the month page", () => {
  it("saves the month and goes on", async () => {
    const api = await open();
    pick("Month", "10");
    pick("Year", String(YEAR + 1));
    fireEvent.click(button("Continue"));
    await question("How big, and how much?");
    expect(api.writes()).toEqual([
      `PUT /weddings/wed_a/settings {"weddingMonth":"${YEAR + 1}-10"}`,
      GO_ON,
    ]);
  });

  it("shows a saved month that has passed, and keeps it", async () => {
    const api = await open("2024-03");
    expect([select("Month").value, select("Year").value]).toEqual(["03", "2024"]);
    fireEvent.click(button("Continue"));
    await question("How big, and how much?");
    expect(api.writes()).toEqual([GO_ON]);
  });

  it("offers no other month that has passed", async () => {
    await open("2024-03");
    const offered = [...select("Month").options].map((option) => option.value);
    expect(offered).toEqual(["", "03"]);
  });

  it("sends no month that passes while the page is open, and says so", async () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(new Date(2027, 4, 31, 23));
    const api = await open();
    pick("Month", "05");
    vi.setSystemTime(new Date(2027, 5, 1, 1));
    fireEvent.click(button("Continue"));
    await wrongMonth();
    expect(api.writes()).toEqual([]);
  });

  it("says a month the server's clock has passed", async () => {
    const api = await open();
    api.next("PUT", /settings/, () => json({ error: "wedding_month_in_past" }, 400));
    pick("Month", "10");
    fireEvent.click(button("Continue"));
    await wrongMonth();
    expect(select("Month").value).toBe("10");
    pick("Month", "11");
    expect(select("Month").getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("takes a month back when it was saved and the step was not", async () => {
    const api = await open();
    api.next("PUT", /onboarding/, () => json({}, 500));
    pick("Month", "10");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    expect(api.world.profile.weddingMonth).toMatch(/-10$/);
    fireEvent.click(button("We haven’t decided"));
    await question("How big, and how much?");
    expect(api.world.profile.weddingMonth).toBeNull();
  });

  it("takes not decided as an answer", async () => {
    const api = await open(`${YEAR + 1}-10`);
    fireEvent.click(button("We haven’t decided"));
    await question("How big, and how much?");
    expect(api.writes()).toEqual(['PUT /weddings/wed_a/settings {"weddingMonth":null}', GO_ON]);
  });
});

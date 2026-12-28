import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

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
const chunk = vi.hoisted(() => {
  let arrive!: () => void;
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  return { arrive: () => arrive(), arrived };
});
vi.mock("../../../src/components/setup/load-setup", () => ({
  loadSetup: () => chunk.arrived.then(() => import("../../../src/components/setup/Setup")),
  warmSetup: () => {},
}));

import { BOTH_PLANS, inSetup, said } from "../../test-support/setup-api";
import { hash, openPortal, question, resetPortal } from "../../test-support/setup-portal";
import { visibleWaitingWords } from "../../test-support/waiting-words";

beforeAll(async () => {
  await import("../../../src/components/setup/Setup");
});

afterEach(() => {
  cleanup();
  resetPortal();
});

it("opens the wedding the address names once its code arrives, and a toast says the other's payment", async () => {
  const api = openPortal("/?w=wed_a&m=setup&upgrade=upg_1", {
    weddings: [
      inSetup("plan"),
      inSetup("size", { id: "wed_b", slug: "b-c", displayName: "Bo & Cy" }),
    ],
    upgrades: BOTH_PLANS,
  });
  await screen.findByText("Opening setup…");
  expect(visibleWaitingWords()).toEqual([]);
  api.world.purchase.status = "succeeded";
  window.location.hash = "#/w/wed_b/setup/plan";
  await waitFor(() => expect(api.count("GET", /purchases\/upg_1/)).toBeGreaterThan(0));
  chunk.arrive();
  const heading = await question("How big, and how much?");
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(hash()).toBe("#/w/wed_b/setup/size");
  await waitFor(() => expect(said).toHaveLength(1));
  expect(api.count("GET", /wed_b\/settings/)).toBe(1);
  expect(api.count("GET", /wed_a\/settings/)).toBe(0);
});

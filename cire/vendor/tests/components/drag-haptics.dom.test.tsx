import { cleanup, render, screen } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { aPackage, api, photo, resetApi, stored } from "../test-support/listing-api";

const vibrate = vi.hoisted(() => {
  const spy = vi.fn(() => true);
  Object.defineProperty(navigator, "vibrate", { configurable: true, value: spy });
  return spy;
});

vi.mock("@shared/rp-auth/solid", async () => {
  const { listingFetch: authFetch } = await import("../test-support/listing-api");
  return { useAuth: () => ({ authFetch }) };
});
vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import ListingEditor from "../../src/components/ListingEditor";
import { setHapticsEnabled } from "../../src/lib/preferences";
import { resetHaptics } from "../../src/lib/touch-feedback";
import { dragTo } from "../test-support/drag";

beforeEach(() => {
  resetApi();
  api.listing = stored({
    photos: [photo("a"), photo("b"), photo("c")],
    packages: [aPackage({ name: "Barn" }), aPackage({ name: "Dinner" }), aPackage()],
  });
});
afterEach(() => {
  cleanup();
  resetHaptics();
  setHapticsEnabled(true);
  flush();
  localStorage.clear();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe.each([
  ["photo", /^Reorder photo 1,/],
  ["package", /^Reorder Barn,/],
])("a %s dragged with the phone in the hand", (_what, grip) => {
  it.each([
    ["buzzes as it is picked up, passes a place and lands", true, 3],
    ["is silent throughout with the haptics switch off", false, 0],
  ])("%s", async (_does, on, times) => {
    setHapticsEnabled(on);
    flush();
    render(() => <ListingEditor orgId="o1" orgName="Rosewood" orgHandle="rosewood" />);
    dragTo(await screen.findByRole("button", { name: grip }), 1);
    flush();
    expect(vibrate).toHaveBeenCalledTimes(times);
  });
});

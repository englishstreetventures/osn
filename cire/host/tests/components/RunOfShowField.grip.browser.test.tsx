import { cleanup, render } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

import RunOfShowField from "../../src/components/RunOfShowField";
import { createGuestEventDraft } from "../../src/lib/guest-event-draft";
import { eventRow } from "../test-support/event-server";

const MINIMUM_TARGET = 24;

afterEach(() => cleanup());

it.each([
  ["a roomy form", "26rem", "Doors"],
  ["a form that squeezes it, beside a greedy name", "11rem", "A long name ".repeat(8).trim()],
])("the grip meets the 24px minimum target in both axes, in %s", (_name, width, label) => {
  const store = createGuestEventDraft({
    events: [eventRow({ id: "evt_1", runOfShow: [{ time: "15:30", label }] })],
    guests: [],
    households: [],
    revision: "rev_1",
  });
  const { container } = render(() => (
    <div style={{ width }}>
      <RunOfShowField event={store.draft.events[0]!} errors={[]} onPatch={() => {}} />
    </div>
  ));
  const grip = container.querySelector<HTMLElement>("[data-ros-grip]")!;
  const { width: across, height } = grip.getBoundingClientRect();
  expect(across).toBeGreaterThanOrEqual(MINIMUM_TARGET);
  expect(height).toBeGreaterThanOrEqual(MINIMUM_TARGET);
  expect(getComputedStyle(grip).touchAction).toBe("none");
});

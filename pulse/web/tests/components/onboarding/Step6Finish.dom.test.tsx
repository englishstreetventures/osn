import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Step6Finish } from "../../../src/components/onboarding/Step6Finish";

describe("Step6Finish", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("falls back to the generic headline when displayName is null", () => {
    const { container } = render(() => (
      <Step6Finish
        displayName={null}
        totalSteps={6}
        busy={false}
        onPrimary={vi.fn()}
        onBack={vi.fn()}
      />
    ));
    const headline = container.querySelector(".onb-headline");
    expect(headline).toBeTruthy();
    expect(headline?.textContent).not.toMatch(/, \./);
  });

  it("primary button reads 'Saving…' and is disabled when busy", () => {
    const { getByText } = render(() => (
      <Step6Finish
        displayName={null}
        totalSteps={6}
        busy={true}
        onPrimary={vi.fn()}
        onBack={vi.fn()}
      />
    ));
    const btn = getByText(/Saving/) as HTMLButtonElement;
    expect(btn).toBeTruthy();
    expect(btn.disabled).toBe(true);
  });

  it("renders a date stamp containing today's day-of-month", () => {
    vi.useFakeTimers({
      toFake: ["Date", "Temporal"],
      now: isoToEpochMilliseconds("2030-06-05T12:00"),
    });
    const { container } = render(() => (
      <Step6Finish
        displayName={null}
        totalSteps={6}
        busy={false}
        onPrimary={vi.fn()}
        onBack={vi.fn()}
      />
    ));
    const svg = container.querySelector("svg");
    expect([...svg!.querySelectorAll("text")].map((t) => t.textContent?.trim())).toEqual([
      "WED",
      "5",
      "June",
    ]);
  });
});

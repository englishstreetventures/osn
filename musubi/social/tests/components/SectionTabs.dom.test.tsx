import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";

import { SectionTabs } from "../../src/components/SectionTabs";

const TABS = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
] as const;

describe("SectionTabs", () => {
  afterEach(cleanup);

  it("marks exactly the current tab, and marks it with `aria-current`", () => {
    const { getByText } = render(() => (
      <SectionTabs label="Settings sections" tabs={TABS} current="pending" onSelect={() => {}} />
    ));
    expect(getByText("Pending").getAttribute("aria-current")).toBe("page");
    expect(getByText("All").getAttribute("aria-current")).toBeNull();
  });

  it("keeps a 44px touch target below the breakpoint the bar is tapped at", () => {
    const { getByText } = render(() => (
      <SectionTabs label="Settings sections" tabs={TABS} current="all" onSelect={() => {}} />
    ));
    expect(getByText("All").className).toContain("max-md:min-h-11");
  });
});

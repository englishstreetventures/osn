import { render, cleanup, fireEvent, screen } from "@tools/solid-testing";
import { describe, it, expect, afterEach, vi } from "vitest";

import {
  DiscoveryFilters,
  emptyFilters,
  hasActiveFilters,
  type DiscoveryFilterValues,
} from "../../src/explore/DiscoveryFilters";

describe("hasActiveFilters", () => {
  it("returns false for the empty value", () => {
    expect(hasActiveFilters(emptyFilters())).toBe(false);
  });

  it("returns true when any field is set", () => {
    const cases: Partial<DiscoveryFilterValues>[] = [
      { from: "2026-04-30T00:00" },
      { to: "2026-04-30T00:00" },
      { radiusKm: 25 },
      { priceMin: 10 },
      { priceMax: 50 },
      { friendsOnly: true },
    ];
    for (const c of cases) {
      expect(hasActiveFilters({ ...emptyFilters(), ...c })).toBe(true);
    }
  });

  it("ignores `coords` alone (without a radius the location filter is inert)", () => {
    expect(hasActiveFilters({ ...emptyFilters(), coords: { lat: 51, lng: 0 } })).toBe(false);
  });
});

describe("DiscoveryFilters component", () => {
  afterEach(cleanup);

  it("hides the friends-only checkbox when signedIn=false", () => {
    render(() => (
      <DiscoveryFilters
        open
        onOpenChange={() => {}}
        signedIn={false}
        value={emptyFilters()}
        onApply={() => {}}
      />
    ));
    expect(document.body.textContent).not.toContain("Only events hosted by or RSVPed by friends");
  });

  it("shows the friends-only checkbox when signedIn=true", () => {
    render(() => (
      <DiscoveryFilters
        open
        onOpenChange={() => {}}
        signedIn
        value={emptyFilters()}
        onApply={() => {}}
      />
    ));
    expect(screen.getByText(/Only events hosted by or RSVPed by friends/)).toBeTruthy();
  });

  it("applies the friends-only box once it is ticked", () => {
    const onApply = vi.fn();
    render(() => (
      <DiscoveryFilters
        open
        onOpenChange={() => {}}
        signedIn
        value={emptyFilters()}
        onApply={onApply}
      />
    ));
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Only events hosted by or RSVPed by friends/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ friendsOnly: true }));
  });

  it("location explainer reflects the granted state when coords are set", () => {
    render(() => (
      <DiscoveryFilters
        open
        onOpenChange={() => {}}
        signedIn={false}
        value={{ ...emptyFilters(), coords: { lat: 51, lng: 0 } }}
        onApply={() => {}}
      />
    ));
    expect(document.body.textContent).toContain("Using your location");
    expect(document.body.textContent).toContain("Update location");
  });

  it("location explainer prompts before consent when coords are null", () => {
    render(() => (
      <DiscoveryFilters
        open
        onOpenChange={() => {}}
        signedIn={false}
        value={emptyFilters()}
        onApply={() => {}}
      />
    ));
    expect(document.body.textContent).toContain("Click 'Use my location' to enable");
    expect(document.body.textContent).toContain("Use my location");
  });
});

import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import DietaryPresetsPopover from "../src/dietary-presets-popover";

function mockViewport(wide: boolean) {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: wide,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
    addListener: () => {},
    removeListener: () => {},
  })) as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
}

function Harness(props: { initial?: readonly string[] }) {
  const [value, setValue] = createSignal<readonly string[]>(props.initial ?? []);
  return <DietaryPresetsPopover value={value()} onChange={setValue} label="Dietary requirements" />;
}

let restoreViewport = () => {};
afterEach(() => {
  restoreViewport();
  restoreViewport = () => {};
  cleanup();
});

describe("DietaryPresetsPopover", () => {
  beforeEach(() => {
    restoreViewport = mockViewport(true);
  });

  it("collapses to a trigger rather than sixteen pills across the form", () => {
    render(() => <Harness />);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.getByRole("button", { name: /add dietary requirements/i })).toBeTruthy();
  });

  it("names a key this build does not know rather than leaving a blank", () => {
    render(() => <Harness initial={["future_key"]} />);
    expect(screen.getByRole("button", { name: /^future key/i })).toBeTruthy();
  });

  it("reads known keys first, the same order as the organiser's table cell", () => {
    render(() => <Harness initial={["future_key", "vegan"]} />);
    expect(screen.getByRole("button", { name: /^vegan, future key/i })).toBeTruthy();
  });

  it("counts an unknown key in the overflow", () => {
    render(() => <Harness initial={["vegetarian", "nuts", "future_key"]} />);
    expect(screen.getByRole("button", { name: /vegetarian, nuts \+1/i })).toBeTruthy();
  });

  it("disables the trigger when the form is locked", () => {
    render(() => <DietaryPresetsPopover value={[]} onChange={() => {}} disabled />);
    expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("falls back to the fields inline on a narrow viewport", () => {
    restoreViewport();
    restoreViewport = mockViewport(false);
    render(() => <Harness />);
    expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /add dietary requirements/i })).toBeNull();
  });
});

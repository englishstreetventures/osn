import "@testing-library/jest-dom/vitest";
// @vitest-environment happy-dom
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import DietaryPresetsPopover from "../src/dietary-presets-popover";

/*
 * The popover shell: the same fields, collapsed behind a trigger.
 *
 * happy-dom answers `matchMedia` from a 1024px window, so the default here is
 * already the wide shell — but which shell renders is a real fork, so
 * {@link mockViewport} states it either way rather than relying on that.
 *
 * The popover's own behaviour — placement, dismiss, focus return — is Kobalte's
 * and is tested in `@shared/ui`. What matters here is that the trigger names the
 * selection, and that a narrow viewport falls back to the fields inline.
 */

/**
 * Pin the viewport the shell asks about.
 *
 * A whole `MediaQueryList` rather than `{ matches }` alone: the shell subscribes
 * with `addEventListener`, and a stub without one throws at mount.
 */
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
    // The organiser's portal can be a build older than the API, and the stored
    // answer can then carry a key missing from this build's vocabulary.
    render(() => <Harness initial={["future_key"]} />);
    expect(screen.getByRole("button", { name: /^future key/i })).toBeTruthy();
  });

  it("reads known keys first, the same order as the organiser's table cell", () => {
    // The server stores keys in its own canonical order, where a new key can sit
    // among the known ones. The summary follows `presetLabels`, as the cell does,
    // so one row never reads in two orders on the same screen.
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
    // Below the breakpoint there is no trigger to press: answering is a tap, and
    // a control you must open first is a tap spent before you can start.
    restoreViewport();
    restoreViewport = mockViewport(false);
    render(() => <Harness />);
    expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /add dietary requirements/i })).toBeNull();
  });

  it("mounts the fields inline where there is no matchMedia, as in jsdom", () => {
    // Every consumer's unit suite mounts this through a form.
    restoreViewport();
    const original = window.matchMedia;
    (window as { matchMedia?: unknown }).matchMedia = undefined;
    restoreViewport = () => {
      window.matchMedia = original;
    };
    expect(() => render(() => <Harness />)).not.toThrow();
    expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0);
  });

  it("changes shell when the window is resized across the breakpoint", () => {
    // Seeded from `.matches` alone, a window widened past the breakpoint would
    // keep the inline fields, and one narrowed would keep a trigger.
    restoreViewport();
    const original = window.matchMedia;
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: (_: string, fn: (event: MediaQueryListEvent) => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: (event: MediaQueryListEvent) => void) =>
        listeners.delete(fn),
    })) as unknown as typeof window.matchMedia;
    restoreViewport = () => {
      window.matchMedia = original;
    };
    const cross = (matches: boolean) => {
      for (const fn of listeners) fn({ matches } as MediaQueryListEvent);
      flush();
    };

    render(() => <Harness />);
    expect(screen.queryByRole("button", { name: /add dietary requirements/i })).toBeNull();
    cross(true);
    expect(screen.getByRole("button", { name: /add dietary requirements/i })).toBeTruthy();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    cross(false);
    expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  arrangeableDevice,
  FLOOR_FIRST_MIN_PX,
  seatingOpensOnFloor,
} from "../../src/lib/seating-device";

afterEach(() => {
  vi.unstubAllGlobals();
});

function device(options: { fine: boolean; screen: [number, number]; width: number }) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({ matches: query === "(any-pointer: fine)" && options.fine })),
  );
  vi.stubGlobal("screen", { width: options.screen[0], height: options.screen[1] });
  vi.stubGlobal("innerWidth", options.width);
}

describe("P15 where Seating opens", () => {
  it("opens on Floor with a mouse from 720 px wide, and on List one pixel narrower", () => {
    device({ fine: true, screen: [1440, 900], width: FLOOR_FIRST_MIN_PX });
    expect(seatingOpensOnFloor()).toBe(true);
    device({ fine: true, screen: [1440, 900], width: FLOOR_FIRST_MIN_PX - 1 });
    expect(seatingOpensOnFloor()).toBe(false);
  });

  it("opens on List on a phone, and on Floor on a wide tablet that can arrange", () => {
    device({ fine: false, screen: [390, 844], width: 844 });
    expect(arrangeableDevice()).toBe(false);
    expect(seatingOpensOnFloor()).toBe(false);
    device({ fine: false, screen: [820, 1180], width: 1180 });
    expect(seatingOpensOnFloor()).toBe(true);
  });

  it("opens on List where the window cannot say what pointer it has", () => {
    vi.stubGlobal("matchMedia", undefined);
    vi.stubGlobal("innerWidth", 1440);
    expect(seatingOpensOnFloor()).toBe(false);
  });
});

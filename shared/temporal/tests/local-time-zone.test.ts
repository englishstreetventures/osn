import { localTimeZone, Temporal } from "@shared/temporal";
import { Temporal as Polyfill } from "temporal-polyfill/implementation";
import { afterEach, describe, expect, test, vi } from "vitest";

const GLOBAL = Object.getOwnPropertyDescriptor(globalThis, "Temporal");

afterEach(() => {
  vi.restoreAllMocks();
  if (GLOBAL !== undefined) Object.defineProperty(globalThis, "Temporal", GLOBAL);
  vi.unstubAllEnvs();
});

describe("localTimeZone", () => {
  test.each(["native", "polyfill"])("names the reader's zone on the %s Temporal", (which) => {
    if (which === "polyfill") Reflect.deleteProperty(globalThis, "Temporal");
    vi.stubEnv("TZ", "Pacific/Auckland");
    expect(localTimeZone()).toBe("Pacific/Auckland");
  });

  test("is UTC where the browser cannot name its zone, since the polyfill refuses its answer", () => {
    Reflect.deleteProperty(globalThis, "Temporal");
    vi.spyOn(Polyfill.Now, "timeZoneId").mockReturnValue("Etc/Unknown");
    expect(() => Temporal.Now.plainDateISO("Etc/Unknown")).toThrow(RangeError);
    expect(localTimeZone()).toBe("UTC");
    expect(() => Temporal.Now.plainDateISO(localTimeZone())).not.toThrow();
  });
});

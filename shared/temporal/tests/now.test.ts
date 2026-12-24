import { readFileSync } from "node:fs";
import { join } from "node:path";

import { epochMilliseconds } from "@shared/temporal/now";
import { afterEach, describe, expect, test, vi } from "vitest";

const PACKAGE = join(import.meta.dirname, "..");
const GLOBAL = Object.getOwnPropertyDescriptor(globalThis, "Temporal");
const FAKE_NOW = 1_767_225_600_000;
const LATER = FAKE_NOW + 90_061_001;

const restoreGlobal = (): void => {
  if (GLOBAL === undefined) Reflect.deleteProperty(globalThis, "Temporal");
  else Object.defineProperty(globalThis, "Temporal", GLOBAL);
};

async function withoutGlobal<T>(run: () => T | Promise<T>): Promise<T> {
  Reflect.deleteProperty(globalThis, "Temporal");
  try {
    return await run();
  } finally {
    restoreGlobal();
  }
}

afterEach(() => {
  vi.useRealTimers();
  restoreGlobal();
});

describe("epochMilliseconds, as browsers, Node, Bun and Vitest resolve @shared/temporal/now", () => {
  test("follows fake clocks installed after its first read", () => {
    expect(epochMilliseconds()).toBeGreaterThan(FAKE_NOW);
    vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: FAKE_NOW });
    expect(epochMilliseconds()).toBe(FAKE_NOW);
    vi.setSystemTime(LATER);
    expect(epochMilliseconds()).toBe(LATER);
  });

  test("reads the runtime's own Temporal.Now where it has one, not Date", () => {
    vi.useFakeTimers({ toFake: ["Temporal"], now: FAKE_NOW });
    expect(epochMilliseconds()).toBe(FAKE_NOW);
  });

  test("reads Date.now() where the runtime has no Temporal", async () => {
    vi.setSystemTime(FAKE_NOW);
    expect(await withoutGlobal(() => epochMilliseconds())).toBe(FAKE_NOW);
  });

  test.each([{}, { Now: {} }, { Now: { instant: "2026-12-17T00:00:00Z" } }])(
    "reads Date.now() when the global has no callable Now.instant (%o)",
    (stranger) => {
      vi.setSystemTime(FAKE_NOW);
      Object.defineProperty(globalThis, "Temporal", {
        value: stranger,
        configurable: true,
        writable: true,
      });
      expect(epochMilliseconds()).toBe(FAKE_NOW);
    },
  );
});

describe("the workerd module", () => {
  const load = async (): Promise<typeof import("../src/now/workerd")> => {
    vi.resetModules();
    return import("../src/now/workerd");
  };

  test("refuses to load in a Worker without the temporal compatibility flag", async () => {
    await expect(withoutGlobal(load)).rejects.toThrow(/`temporal` compatibility flag/);
  });

  test("reads workerd's own Temporal.Now on every call", async () => {
    const { epochMilliseconds: workerdRead } = await load();
    vi.useFakeTimers({ toFake: ["Temporal"], now: FAKE_NOW });
    expect(workerdRead()).toBe(FAKE_NOW);
  });
});

describe("what a bundle of @shared/temporal/now holds", () => {
  const ENTRY = join(PACKAGE, "tests", "clock-read.ts");
  const inputsOf = async (
    source: string,
    options: Pick<Bun.BuildConfig, "target" | "conditions">,
  ): Promise<string[]> => {
    const built = await Bun.build({
      ...options,
      entrypoints: [ENTRY],
      files: { [ENTRY]: source },
      minify: true,
      metafile: true,
    });
    expect(built.success).toBe(true);
    return Object.keys(built.metafile?.inputs ?? {}).toSorted();
  };
  const NOW =
    'import { epochMilliseconds } from "@shared/temporal/now"; export const read = epochMilliseconds;';
  const MAIN =
    'import { Temporal } from "@shared/temporal"; export const read = () => Temporal.Now.instant();';

  test.each<[string, Pick<Bun.BuildConfig, "target" | "conditions">]>([
    ["a browser build", { target: "browser", conditions: ["production"] }],
    ["a Node build", { target: "node" }],
    ["a Bun build", { target: "bun" }],
  ])("%s takes the default module and no polyfill", async (_name, options) => {
    expect(await inputsOf(NOW, options)).toEqual(["src/now/default.ts", "tests/clock-read.ts"]);
  });

  test("a Worker build takes the workerd module and no polyfill", async () => {
    expect(await inputsOf(NOW, { target: "browser", conditions: ["workerd", "worker"] })).toEqual([
      "src/implementation/workerd.ts",
      "src/now/default.ts",
      "src/now/workerd.ts",
      "tests/clock-read.ts",
    ]);
  });

  test("a browser build of the package's main entry holds the polyfill, which ./now leaves out", async () => {
    const inputs = await inputsOf(MAIN, { target: "browser", conditions: ["production"] });
    expect(inputs.some((input) => input.includes("/temporal-polyfill/"))).toBe(true);
  });

  test("the manifest routes ./now to workerd first, then everything else to default", () => {
    const manifest = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as {
      readonly exports: Readonly<Record<string, unknown>>;
    };
    expect(Object.entries(manifest.exports["./now"] ?? {})).toEqual([
      ["workerd", "./src/now/workerd.ts"],
      ["default", "./src/now/default.ts"],
    ]);
  });
});

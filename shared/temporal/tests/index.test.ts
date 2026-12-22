import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { DateTimeFormat, Temporal } from "@shared/temporal";
import { Intl as PolyfillIntl, Temporal as Polyfill } from "temporal-polyfill/implementation";
import { afterEach, describe, expect, test, vi } from "vitest";

import { ALIAS_CHECKS } from "./type-aliases";

type Namespace = typeof Polyfill;

const PACKAGE = join(import.meta.dirname, "..");
const host = globalThis as { Temporal?: Namespace };
const GLOBAL = Object.getOwnPropertyDescriptor(globalThis, "Temporal");
const NATIVE = host.Temporal;

const restoreGlobal = (): void => {
  if (GLOBAL === undefined) Reflect.deleteProperty(globalThis, "Temporal");
  else Object.defineProperty(globalThis, "Temporal", GLOBAL);
};

function withoutGlobal<T>(run: () => T): T {
  Reflect.deleteProperty(globalThis, "Temporal");
  try {
    return run();
  } finally {
    restoreGlobal();
  }
}

afterEach(() => {
  vi.useRealTimers();
  restoreGlobal();
});

describe("Temporal, as Vitest resolves @shared/temporal", () => {
  test("is the runtime's own Temporal when it has one", () => {
    expect(NATIVE).toBeDefined();
    expect(Temporal.Instant).toBe(NATIVE?.Instant);
    const now: Temporal.Instant = Temporal.Now.instant();
    expect(now).toBeInstanceOf(NATIVE?.Instant);
  });

  test("is the polyfill when the runtime has none", () => {
    withoutGlobal(() => {
      expect(Temporal.Instant).toBe(Polyfill.Instant);
      expect(Temporal.PlainDate.from("2026-12-17").add({ months: 1 }).toString()).toBe(
        "2027-01-17",
      );
    });
  });

  test.each([{}, { Now: {} }, { Now: { instant: "2026-12-17T00:00:00Z" } }])(
    "is the polyfill when the global has no callable Now.instant (%o)",
    (stranger) => {
      Object.defineProperty(globalThis, "Temporal", {
        value: stranger,
        configurable: true,
        writable: true,
      });
      expect(Temporal.Instant).toBe(Polyfill.Instant);
      expect(new DateTimeFormat("en-GB")).toBeInstanceOf(PolyfillIntl.DateTimeFormat);
      expect(
        new DateTimeFormat("en-GB", { dateStyle: "long" }).format(
          Temporal.PlainDate.from("2026-12-17"),
        ),
      ).toBe("17 December 2026");
    },
  );

  test("follows a global replaced after its first read, as Vitest's fake timers replace it", () => {
    expect(Temporal.Now.instant().epochMilliseconds).toBeGreaterThan(0);
    vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: 1_767_225_600_000 });
    expect(Temporal.Now.instant().toString()).toBe("2026-01-01T00:00:00Z");
  });

  test("lists the namespace's own keys, so `in` and Object.keys see what the native one has", () => {
    expect("Instant" in Temporal).toBe(true);
    const keys = (namespace: object): string[] => Reflect.ownKeys(namespace).map(String).toSorted();
    expect(keys(Temporal)).toEqual(keys(Polyfill));
  });
});

describe("the default entry, which browsers and Node take", () => {
  const load = async (): Promise<typeof import("../src/implementation/default")> => {
    vi.resetModules();
    return import("../src/implementation/default");
  };
  const longDate = (entry: Awaited<ReturnType<typeof load>>): string =>
    new entry.DateTimeFormat("en-GB", { dateStyle: "long" }).format(
      entry.Temporal.PlainDate.from("2026-12-17"),
    );

  test("keeps the polyfill it chose without a global, and formats its values, when a global appears later", async () => {
    Reflect.deleteProperty(globalThis, "Temporal");
    const once = await load();
    expect(once.Temporal.Instant).toBe(Polyfill.Instant);
    restoreGlobal();
    expect(host.Temporal).toBe(NATIVE);
    expect(once.Temporal).toBe(Polyfill);
    expect(once.DateTimeFormat).toBe(PolyfillIntl.DateTimeFormat);
    expect(longDate(once)).toBe("17 December 2026");
  });

  test("chooses the runtime's own Temporal when it has one, and keeps it when the global goes", async () => {
    const once = await load();
    expect(NATIVE).toBeDefined();
    expect(once.Temporal.Instant).toBe(NATIVE?.Instant);
    withoutGlobal(() => {
      expect(once.Temporal).toBe(NATIVE);
      expect(once.DateTimeFormat).toBe(Intl.DateTimeFormat);
      expect(longDate(once)).toBe("17 December 2026");
    });
  });
});

describe("DateTimeFormat", () => {
  test("formats the polyfill's PlainDate and Instant, which native Intl.DateTimeFormat refuses", () => {
    withoutGlobal(() => {
      const date = Temporal.PlainDate.from("2026-12-17");
      const instant = Temporal.Instant.from("2026-12-17T10:00:00Z");
      expect(() => new Intl.DateTimeFormat("en-GB").format(date as never)).toThrow(TypeError);
      expect(new DateTimeFormat("en-GB", { dateStyle: "long" }).format(date)).toBe(
        "17 December 2026",
      );
      expect(
        new DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(instant),
      ).toBe("17 December 2026");
    });
  });

  test("formats the runtime's own Temporal values when it has them", () => {
    expect(
      new DateTimeFormat("en-GB", { dateStyle: "long" }).format(
        Temporal.PlainDate.from("2026-12-17"),
      ),
    ).toBe("17 December 2026");
  });
});

describe("the package's entries", () => {
  const manifest = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as {
    readonly exports: Readonly<Record<string, unknown>>;
    readonly imports: Readonly<Record<string, Readonly<Record<string, string>>>>;
  };
  const importsOf = (file: string): string[] =>
    new Bun.Transpiler({ loader: "ts" })
      .scanImports(readFileSync(join(PACKAGE, file), "utf8"))
      .map((entry) => entry.path)
      .toSorted();

  test("route workerd first, then development, then everything else", () => {
    expect(Object.keys(manifest.exports)).toEqual([".", "./iso", "./now"]);
    expect(manifest.exports["."]).toBe("./src/index.ts");
    expect(manifest.exports["./iso"]).toBe("./src/iso.ts");
    expect(Object.entries(manifest.imports["#implementation"] ?? {})).toEqual([
      ["workerd", "./src/implementation/workerd.ts"],
      ["development", "./src/implementation/development.ts"],
      ["default", "./src/implementation/default.ts"],
    ]);
  });

  test("the workerd entry imports nothing, so no polyfill reaches a Worker bundle", () => {
    expect(importsOf("src/implementation/workerd.ts")).toEqual([]);
  });

  test("the iso entry imports nothing, so a screen that labels a time carries no polyfill", () => {
    expect(importsOf("src/iso.ts")).toEqual([]);
  });

  test("the other entries reach the polyfill only through its side-effect-free implementation module", () => {
    expect(importsOf("src/index.ts")).toEqual(["#implementation"]);
    expect(importsOf("src/implementation/development.ts")).toEqual(["./select"]);
    expect(importsOf("src/implementation/default.ts")).toEqual(["./select"]);
    expect(importsOf("src/implementation/select.ts")).toEqual(["temporal-polyfill/implementation"]);
  });
});

describe("Temporal's types", () => {
  test("alias every type temporal-spec declares in its Temporal namespace", () => {
    const require = createRequire(join(PACKAGE, "package.json"));
    const spec = readFileSync(
      join(dirname(require.resolve("temporal-spec")), "index.d.ts"),
      "utf8",
    );
    const namespaceOf = (source: string, opening: string): string => {
      const start = source.indexOf(opening);
      return source.slice(start, source.indexOf("\n}\n", start));
    };
    const declared = (source: string, pattern: RegExp): string[] =>
      [...source.matchAll(pattern)].map((match) => match[1] ?? "").toSorted();
    const specTypes = declared(
      namespaceOf(spec, "export namespace Temporal {"),
      /^ {2}(?:type|interface) (\w+)/gm,
    );
    const aliases = declared(
      namespaceOf(
        readFileSync(join(PACKAGE, "src/index.ts"), "utf8"),
        "export declare namespace Temporal {",
      ),
      /^ {2}type (\w+)/gm,
    );
    expect(specTypes.length).toBeGreaterThan(50);
    expect(aliases).toEqual(specTypes);
  });

  test("check every alias against the spec member of its name, at compile time in type-aliases.ts", () => {
    const aliases = [
      ...readFileSync(join(PACKAGE, "src/index.ts"), "utf8").matchAll(/^ {2}type (\w+)/gm),
    ].map((match) => match[1] ?? "");
    expect(Object.keys(ALIAS_CHECKS).toSorted()).toEqual(aliases.toSorted());
  });
});

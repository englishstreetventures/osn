import { render } from "@solidjs/web";
import { beforeAll, describe, expect, it } from "vitest";

import type { Registry } from "../src/lab/registry.ts";
import { loadRegistry, storyFileCount } from "../src/lab/registry.ts";

describe("the story registry", () => {
  let registry: Registry;

  beforeAll(async () => {
    registry = await loadRegistry();
  }, 120_000);

  it("imports every story file without throwing", () => {
    expect(registry.failures.map((f) => `${f.file}: ${f.error}`)).toEqual([]);
  });

  it("gives every entry a usable shape", () => {
    const { entries } = registry;
    expect(entries.length).toBeGreaterThan(0);

    for (const entry of entries) {
      expect(entry.id, `${entry.file} has an empty id`).not.toBe("");
      expect(entry.title, `${entry.id} has an empty title`).not.toBe("");
      expect(entry.name, `${entry.id} has an empty name`).not.toBe("");
      expect(
        entry.id.startsWith(entry.title),
        `${entry.id} does not start with its own title`,
      ).toBe(true);
      expect(["centered", "padded", "fullscreen"]).toContain(entry.layout);
      expect(typeof entry.story.render, `${entry.id} has no render function`).toBe("function");
      expect(typeof entry.headless, `${entry.id} has no headless flag`).toBe("boolean");
    }
  });

  it("gives every entry a unique id", () => {
    const ids = registry.entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("finds no story that imports a stylesheet", () => {
    const sources = import.meta.glob<string>(
      [
        "../src/stories/**/*.story.tsx",
        "../../../osn/*/src/**/*.story.tsx",
        "../../../pulse/*/src/**/*.story.tsx",
        "../../../cire/*/src/**/*.story.tsx",
        "../../../zap/*/src/**/*.story.tsx",
        "../../../shared/*/src/**/*.story.tsx",
      ],
      { query: "?raw", import: "default", eager: true },
    );
    expect(Object.keys(sources).length).toBe(storyFileCount);
    const offenders = Object.entries(sources)
      .filter(([, source]) =>
        /^\s*import\s+(?:[^"';]+\s+from\s+)?["'][^"']+\.css(?:\?[^"']*)?["']/m.test(source),
      )
      .map(([file]) => file);
    expect(offenders).toEqual([]);
  });

  it("renders every story that claims to work headless", { timeout: 30_000 }, () => {
    const headless = registry.entries.filter((e) => e.headless);
    expect(headless.length).toBeGreaterThan(0);

    for (const entry of headless) {
      const host = document.createElement("div");
      document.body.append(host);
      let dispose: (() => void) | undefined;
      try {
        dispose = render(() => entry.story.render(entry.story.args ?? {}), host);
      } catch (error) {
        throw new Error(
          `${entry.id} (${entry.file}) threw while rendering. Set \`headless: false\` in its ` +
            "`meta` if it genuinely needs a real browser.",
          { cause: error },
        );
      } finally {
        dispose?.();
        host.remove();
      }
    }
  });
});

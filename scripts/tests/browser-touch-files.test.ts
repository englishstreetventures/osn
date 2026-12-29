import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const host = join(import.meta.dir, "..", "..", "cire", "host");
const config = readFileSync(join(host, "vitest.config.ts"), "utf8");
const TOUCH = /const TOUCH = "([^"]+)";/.exec(config)?.[1];

const files = spawnSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "--", "tests"],
  { cwd: host, encoding: "utf8" },
)
  .stdout.split("\n")
  .filter((path) => /\.[cm]?[jt]sx?$/.test(path));
const emulating = files.filter((path) =>
  readFileSync(join(host, path), "utf8").includes("Emulation.setTouchEmulationEnabled"),
);

describe("cire/host's browser projects all run, and touch emulation only in browser-touch", () => {
  test("vitest.config.ts gives the touch glob to browser-touch and keeps it out of browser", () => {
    const calls = (config.match(/browserProject\(\s*"[^)]*\)/g) ?? []).map((call) =>
      call
        .replace(/\(\s+/, "(")
        .replace(/,?\s*\)$/, ")")
        .replace(/\s+/g, " "),
    );
    expect(TOUCH).toBeDefined();
    expect(calls).toEqual([
      'browserProject("browser", ["tests/**/*.browser.test.{ts,tsx}"], [TOUCH, WEBMCP])',
      'browserProject("browser-touch", [TOUCH])',
      'browserProject("browser-webmcp", [WEBMCP], [], ["--enable-features=WebMCP"])',
    ]);
  });

  test("test:browser runs every browser project the config defines", () => {
    const { scripts } = JSON.parse(readFileSync(join(host, "package.json"), "utf8"));
    const defined = [...config.matchAll(/browserProject\(\s*"([^"]+)"/g)].map(([, name]) => name);
    const run = [...scripts["test:browser"].matchAll(/--project (\S+)/g)].map(([, name]) => name);
    expect(defined.length).toBeGreaterThan(0);
    expect(run.toSorted()).toEqual(defined.toSorted());
  });

  test("some test turns touch emulation on, so browser-touch never runs empty", () => {
    expect(emulating.length).toBeGreaterThan(0);
  });

  test("every file that turns touch emulation on matches the touch glob", () => {
    const glob = new Bun.Glob(TOUCH ?? "");
    expect(emulating.filter((path) => !glob.match(path))).toEqual([]);
  });
});

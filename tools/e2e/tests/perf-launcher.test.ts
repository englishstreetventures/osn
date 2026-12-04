import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "../src/config";
import { OUT_DIR_VAR, PERF_OUT_DIR, perfSpecs } from "../src/perf-launcher";
import { appSpecs } from "../src/stack";

// The guests-speed run times the portal as it ships: built, and served from
// the build, never the dev server, whose unbundled modules would be timed.
describe("perfSpecs", () => {
  const specs = perfSpecs(appSpecs());
  const host = specs.find((spec) => spec.name === "cireHost")!;
  const devHost = appSpecs().find((spec) => spec.name === "cireHost")!;

  test("the portal is built into its own directory, checked as every build is, then previewed on its port", () => {
    expect(host.build?.join(" ")).toContain("astro build");
    expect(host.build?.join(" ")).toContain(`check-astro-fonts.ts ${PERF_OUT_DIR}`);
    expect(host.command).toEqual([
      "bunx",
      "--bun",
      "astro",
      "preview",
      "--port",
      devHost.env["PORT"]!,
      "--ignore-lock",
    ]);
    expect(host.env[OUT_DIR_VAR]).toBe(PERF_OUT_DIR);
    expect(host.env["PUBLIC_CIRE_API_URL"]).toBe(devHost.env["PUBLIC_CIRE_API_URL"]!);
  });

  test("a failed build says it needs the network for the fonts", () => {
    expect(host.build?.join(" ")).toContain("needs the network");
  });

  test("every other app boots as the suite boots it", () => {
    for (const spec of specs.filter((s) => s.name !== "cireHost")) {
      expect(spec).toEqual(appSpecs().find((s) => s.name === spec.name)!);
    }
  });

  test("refuses a portal with no port to serve the build on", () => {
    const { PORT: _, ...env } = devHost.env;
    expect(() => perfSpecs([{ ...devHost, env }])).toThrow("no PORT to serve the build on");
  });

  test("the portal's Astro config reads the build's directory from the variable", () => {
    const code = readFileSync(join(REPO_ROOT, "cire/host/astro.config.mjs"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1");
    expect(new RegExp(`\\bprocess\\.env\\.${OUT_DIR_VAR}\\b`).test(code)).toBe(true);
  });
});

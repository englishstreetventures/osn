import type { LaunchOptions } from "./launcher";
import type { AppSpec } from "./stack";

const APPS = ["osnApi", "cireApi", "billing", "cireHost"] as const;

const CLOCK_SLACK_MS = 5_000;

/** Where the portal's production build goes, inside `cire/host`, and the variable that says so. */
export const PERF_OUT_DIR = "dist-perf";
export const OUT_DIR_VAR = "CIRE_HOST_OUT_DIR";

const say = (line: string): void => {
  process.stderr.write(`e2e: ${line}\n`);
};

/**
 * The stack with the portal built and served as it ships. `astro preview` has
 * no flag for the build's directory, so both read it from `OUT_DIR_VAR`
 * (`cire/host/astro.config.mjs`). One shell line builds and checks: the font
 * check is what every portal build runs after `astro build`, here on this
 * build's directory.
 */
export function perfSpecs(specs: AppSpec[]): AppSpec[] {
  return specs.map((spec) => {
    if (spec.name !== "cireHost") return spec;
    const port = spec.env["PORT"];
    if (port === undefined) throw new Error("cireHost: no PORT to serve the build on");
    return {
      ...spec,
      build: [
        "sh",
        "-c",
        `bunx --bun astro build && bun run ../../scripts/check-astro-fonts.ts ${PERF_OUT_DIR} || { echo "cireHost: the production build failed (its log is above). If it failed fetching the portal's fonts from Google Fonts, the build needs the network." >&2; exit 1; }`,
      ],
      command: ["bunx", "--bun", "astro", "preview", "--port", port, "--ignore-lock"],
      env: { ...spec.env, [OUT_DIR_VAR]: PERF_OUT_DIR },
    };
  });
}

async function run(args: readonly string[]): Promise<number> {
  const realStart = Date.now();
  process.env["E2E_REAL_CLOCK_T0"] = String(realStart);
  const config = await import("./config");
  if (Math.abs(config.CLOCK_T0 - Date.now()) > CLOCK_SLACK_MS) {
    say(
      "the suite clock did not start at the real now; config.ts was loaded before the clock was set",
    );
    return 1;
  }
  const { launch } = await import("./launcher");
  const options: LaunchOptions = {
    realStart,
    playwrightArgs: ["--config", "playwright.perf.config.ts", ...args],
    apps: new Set(APPS),
    specs: perfSpecs,
  };
  return launch(options);
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2));
}

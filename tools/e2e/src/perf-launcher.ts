/**
 * `bun run test:e2e:perf`: how long the Guests views take to draw, timed from
 * a Chrome trace against a production build of the organiser portal — the
 * nightly `E2E perf` workflow's run (`.github/workflows/e2e-perf.yml`), and a
 * local run before and after a change to how the views draw.
 *
 *  1. The suite clock starts at the real now: `E2E_REAL_CLOCK_T0` is set before
 *     `config.ts` first loads, and the run refuses to go on unless the loaded
 *     clock agrees. The flow's page keeps the real clock, since a faked one
 *     changes what is timed, and the servers must agree with it: a session
 *     cookie the API sets on the suite's fixed date has expired by the real one.
 *  2. `launch` boots osn-api (the organiser's sign-in), cire-api and the portal.
 *     The portal is built first (`astro build` into `cire/host/dist-perf`, so a
 *     developer's `dist` is left alone, then the font check every portal build
 *     runs) and served by `astro preview`: a dev server's unbundled modules and
 *     its client would be what the run timed. The build fetches the portal's
 *     fonts from Google Fonts, so it needs the network.
 *  3. Playwright runs `tests/perf/` alone (`playwright.perf.config.ts`), which
 *     writes `e2e-artifacts/perf/timings.json` and the median run's trace of
 *     each step beside it.
 *
 * `PERF_GATE=0` records the timings without failing on them; every other
 * check still fails the run. The nightly job sets it: a shared runner's
 * timings move from night to night.
 *
 * Its imports up front are node built-ins and types alone: anything that
 * reaches `config.ts` would fix the clock before step 1.
 */

import type { LaunchOptions } from "./launcher";
import type { AppSpec } from "./stack";

/** The apps the flow needs: the organiser's sign-in, cire-api and the portal. */
const APPS = ["osnApi", "cireApi", "cireHost"] as const;

/** How far the loaded suite clock may sit from the real now. */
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

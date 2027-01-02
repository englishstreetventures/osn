import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { resolve } from "node:path";

import { subscribe } from "./billing";
import {
  ARTIFACT_DIR,
  BILLING_ACTIVE_AT_BOOT,
  CLOCK_T0,
  DB_FILES,
  LOG_DIR,
  PORTS,
  SCREENSHOT_DIR,
  STATE_DIR,
  STRIPE_CONNECT_WEBHOOK_SECRET,
  TRACE_DIR,
  type AppName,
} from "./config";
import { startIssuerServer, type IssuerServer } from "./issuer";
import { startMailServer, type MailServer } from "./mail";
import { answeringAt, networkAddress, takenPorts } from "./ports";
import {
  httpAnswers,
  startProcess,
  stopAll,
  stopOnSignal,
  waitUntilReady,
  type Started,
} from "./processes";
import { generateCireArcKey, seedOsn, seedPulse } from "./seed";
import {
  API_COMMAND,
  appDir,
  appSpecs,
  type AppSpec,
  baseEnv,
  type StripeTestModeSettings,
} from "./stack";
import { startStripeServer, type StripeServer } from "./stripe";
import { startZapServer, type ZapServer } from "./zap";

const PACKAGE_DIR = resolve(import.meta.dirname, "..");
const READY_TIMEOUT_MS = 120_000;

const say = (line: string): void => {
  process.stderr.write(`e2e: ${line}\n`);
};

const CLOCK_PROBE = [
  "const d = new Date();",
  "const T = globalThis.Temporal;",
  "process.stdout.write(JSON.stringify({",
  "now: Date.now(), constructed: d.getTime(), called: Date.parse(Date()),",
  "isDate: d instanceof Date, explicit: new Date(0).getTime(),",
  "temporal: T === undefined ? null : { instantClass: typeof T.Instant === 'function',",
  "instant: T.Now.instant().epochMilliseconds,",
  "zoned: T.Now.zonedDateTimeISO('UTC').epochMilliseconds,",
  "plain: T.Now.plainDateTimeISO('UTC').toZonedDateTime('UTC').epochMilliseconds } }));",
].join(" ");

interface ClockReport {
  readonly now: number;
  readonly constructed: number;
  readonly called: number;
  readonly isDate: boolean;
  readonly explicit: number;
  readonly temporal: {
    readonly instantClass: boolean;
    readonly instant: number;
    readonly zoned: number;
    readonly plain: number;
  } | null;
}

const onSuiteClock = (ms: number): boolean => ms >= CLOCK_T0 - 1000 && ms < CLOCK_T0 + 60_000;

/**
 * Runs the probe the way the stack runs its children — Bun with the API flags,
 * Node with the children's `NODE_OPTIONS` — and names every trap that did not
 * hold, `Temporal.Now` included. Bun must have `Temporal`; Node 24 has none,
 * and the polyfill there reads the shifted `Date.now()`. A clock that fails to
 * load otherwise shows up only as a closed RSVP or a "start time is in the
 * past", and only once the real date moves on.
 */
export function clockReaches(env: Record<string, string>): string[] {
  const failures: string[] = [];
  for (const [runtime, args] of [
    ["bun", [...API_COMMAND.slice(1, -1), "-e", CLOCK_PROBE]],
    ["node", ["-e", CLOCK_PROBE]],
  ] as const) {
    const out = spawnSync(runtime, args, { env, encoding: "utf8" });
    let report: ClockReport;
    try {
      report = JSON.parse(out.stdout) as ClockReport;
    } catch {
      failures.push(`${runtime}: no clock report (${out.stderr.trim()})`);
      continue;
    }
    if (!onSuiteClock(report.now)) failures.push(`${runtime}: Date.now() is ${report.now}`);
    if (!onSuiteClock(report.constructed)) {
      failures.push(`${runtime}: new Date() is ${report.constructed}`);
    }
    if (!onSuiteClock(report.called)) failures.push(`${runtime}: Date() is ${report.called}`);
    if (!report.isDate) failures.push(`${runtime}: new Date() is not instanceof Date`);
    if (report.explicit !== 0) failures.push(`${runtime}: new Date(0) is ${report.explicit}`);
    const { temporal } = report;
    if (temporal === null) {
      if (runtime === "bun") failures.push("bun: Temporal is missing");
      continue;
    }
    if (!temporal.instantClass) failures.push(`${runtime}: Temporal.Instant is missing`);
    if (!onSuiteClock(temporal.instant)) {
      failures.push(`${runtime}: Temporal.Now.instant() is ${temporal.instant}`);
    }
    if (!onSuiteClock(temporal.zoned)) {
      failures.push(`${runtime}: Temporal.Now.zonedDateTimeISO() is ${temporal.zoned}`);
    }
    if (!onSuiteClock(temporal.plain)) {
      failures.push(`${runtime}: Temporal.Now.plainDateTimeISO() is ${temporal.plain}`);
    }
  }
  return failures;
}

/**
 * Checks the ports, then clears the artifact directory — in that order, so a
 * refused run leaves the previous run's traces and logs (usually the reason
 * the ports are still held) and never unlinks a live run's databases.
 * Returns the ports in use; empty means the directory is fresh.
 */
export async function prepareRun(
  ports: Readonly<Record<string, number>>,
  artifactDir: string,
  subdirs: readonly string[],
): Promise<Array<{ name: string; port: number }>> {
  const taken = await takenPorts(ports);
  if (taken.length > 0) return taken;
  rmSync(artifactDir, { recursive: true, force: true });
  for (const dir of subdirs) mkdirSync(dir, { recursive: true });
  return [];
}

const PULSE_API_KEYS = 2;

function pulseKeyCount(dbPath: string): number {
  const sqlite = new Database(dbPath, { readonly: true });
  try {
    const row = sqlite
      .query("SELECT count(*) AS n FROM service_account_keys WHERE service_id = 'pulse-api'")
      .get() as { n: number };
    return row.n;
  } finally {
    sqlite.close();
  }
}

/** True once both of pulse-api's boot keys are in osn-api's database at `dbPath`. */
export function pulseKeysRegistered(dbPath: string): boolean {
  return pulseKeyCount(dbPath) >= PULSE_API_KEYS;
}

async function pulseKeysReady(proc: Started): Promise<void> {
  try {
    await waitUntilReady(proc, async () => pulseKeysRegistered(DB_FILES.osn), READY_TIMEOUT_MS);
  } catch (error) {
    let count: string;
    try {
      count = String(pulseKeyCount(DB_FILES.osn));
    } catch {
      count = "an unknown number";
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${reason} (${count} of ${PULSE_API_KEYS} pulse-api keys in osn-api's database)`,
      { cause: error },
    );
  }
}

/** How one run boots and what it runs. `bun run test:e2e` gives only `playwrightArgs`. */
export interface LaunchOptions {
  /** The real instant the suite clock reads `CLOCK_T0` at. Defaults to now. */
  readonly realStart?: number;
  /** Everything after `playwright test`. */
  readonly playwrightArgs: readonly string[];
  /** The apps to boot; every app when absent. osn-api must be among them. */
  readonly apps?: ReadonlySet<AppName>;
  /**
   * Runs after the clock check and the seeds, before any app starts. Its
   * process joins the ones the run stops, and its settings replace cire-api's
   * Stripe ones (`appSpecs`). The run against Stripe's test mode starts
   * `stripe listen` here.
   */
  readonly beforeApps?: (procs: Started[]) => Promise<StripeTestModeSettings>;
  /**
   * Rewrites the stack's specs before `apps` picks from them: how an app is
   * built, started or told its settings. The guests-speed run serves the
   * organiser portal from a production build here.
   */
  readonly specs?: (specs: AppSpec[]) => AppSpec[];
}

/** The specs one run boots: the stack's, through `options.specs`, then the apps it asks for. */
export function stackSpecs(
  cireArc: Parameters<typeof appSpecs>[0],
  stripeTestMode: StripeTestModeSettings | undefined,
  options: Pick<LaunchOptions, "apps" | "specs">,
): AppSpec[] {
  const all = appSpecs(cireArc, stripeTestMode);
  return (options.specs ? options.specs(all) : all).filter(
    (spec) => options.apps === undefined || options.apps.has(spec.name),
  );
}

async function bootStack(
  realStart: number,
  procs: Started[],
  options: Pick<LaunchOptions, "apps" | "beforeApps" | "specs">,
): Promise<void> {
  const env = baseEnv(process.env, realStart);

  const clockFailures = clockReaches(env);
  if (clockFailures.length > 0) throw new Error(`clock preload: ${clockFailures.join("; ")}`);

  const cireArc = await generateCireArcKey();
  seedOsn(DB_FILES.osn, cireArc);
  seedOsn(DB_FILES.osnEvt);
  seedPulse(DB_FILES.pulse);

  const stripeTestMode = options.beforeApps ? await options.beforeApps(procs) : undefined;
  const specs = stackSpecs(cireArc, stripeTestMode, options);
  const start = (spec: (typeof specs)[number]): Started => {
    say(`starting ${spec.name}`);
    const proc = startProcess({
      name: spec.name,
      command: spec.command,
      cwd: appDir(spec),
      env: { ...env, ...spec.env },
      logPath: resolve(LOG_DIR, `${spec.name}.log`),
    });
    procs.push(proc);
    return proc;
  };
  const ready = (spec: (typeof specs)[number], proc: Started) =>
    waitUntilReady(proc, () => httpAnswers(spec.readyUrl), READY_TIMEOUT_MS);
  const built = async (spec: (typeof specs)[number]): Promise<void> => {
    if (!spec.build) return;
    say(`building ${spec.name}`);
    const proc = startProcess({
      name: `${spec.name} build`,
      command: spec.build,
      cwd: appDir(spec),
      env: { ...env, ...spec.env },
      logPath: resolve(LOG_DIR, `${spec.name}.log`),
    });
    procs.push(proc);
    const code = await proc.exited;
    if (code !== 0) {
      throw new Error(`${spec.name}: build exited ${code}; see ${proc.logPath ?? "its output"}`);
    }
  };

  const [osn, pulse] = [
    specs.find((s) => s.name === "osnApi"),
    specs.find((s) => s.name === "pulseApi"),
  ];
  if (!osn) throw new Error("stack: osnApi must be defined");
  const identityChain = async (): Promise<void> => {
    await ready(osn, start(osn));
    if (!pulse) return;
    const pulseProc = start(pulse);
    await ready(pulse, pulseProc);
    await pulseKeysReady(pulseProc);
  };
  await Promise.all([
    identityChain(),
    ...specs
      .filter((s) => s !== osn && s !== pulse)
      .map(async (spec) => {
        await built(spec);
        await ready(spec, start(spec));
        if (spec.name !== "billing") return;
        await Promise.all(
          BILLING_ACTIVE_AT_BOOT.map(async (ref) => {
            const status = await subscribe(ref);
            if (status !== "trialing") throw new Error(`billing: ${ref} is "${status}" at boot`);
          }),
        );
      }),
  ]);
}

const WORKERS: ReadonlySet<string> = new Set(["billing", "support"]);

async function apisOnLoopbackAlone(): Promise<void> {
  const address = networkAddress(networkInterfaces());
  if (address === null) {
    say(
      "no network address on this machine; skipped the check that the APIs listen on loopback alone",
    );
    return;
  }
  const apis = Object.fromEntries(
    appSpecs()
      .filter((spec) => spec.command === API_COMMAND || WORKERS.has(spec.name))
      .map((spec) => [spec.name, PORTS[spec.name]]),
  );
  const open = await answeringAt(address, apis);
  if (open.length > 0) {
    const named = open.map(({ name, port }) => `${name} (port ${port})`).join(", ");
    throw new Error(`listening beyond loopback, at this machine's network address: ${named}`);
  }
  say(`all ${Object.keys(apis).length} APIs refuse a connection at this machine's network address`);
}

/** One run: steps 1 to 8 above. Resolves with the exit code. */
export async function launch(options: LaunchOptions): Promise<number> {
  const realStart = options.realStart ?? Date.now();
  const taken = await prepareRun(PORTS, ARTIFACT_DIR, [
    STATE_DIR,
    LOG_DIR,
    SCREENSHOT_DIR,
    TRACE_DIR,
  ]);
  if (taken.length > 0) {
    for (const { name, port } of taken) say(`port ${port} (${name}) is already in use`);
    say("stop whatever holds it (a dev server, another run) and try again");
    return 1;
  }

  const procs: Started[] = [];
  let mail: MailServer | null = null;
  let stripe: StripeServer | null = null;
  let issuer: IssuerServer | null = null;
  let zap: ZapServer | null = null;
  const stopMail = async (): Promise<void> => {
    await mail?.stop();
    await stripe?.stop();
    await issuer?.stop();
    await zap?.stop();
  };
  stopOnSignal(procs, stopMail);

  try {
    mail = startMailServer(PORTS.mail);
    stripe = startStripeServer(PORTS.stripe, {
      connectWebhookSecret: STRIPE_CONNECT_WEBHOOK_SECRET,
      now: () => CLOCK_T0 + (Date.now() - realStart),
    });
    issuer = await startIssuerServer(PORTS.issuer, () => CLOCK_T0 + (Date.now() - realStart));
    zap = startZapServer(
      PORTS.zap,
      () => CLOCK_T0 + (Date.now() - realStart),
      CLOCK_T0 - 24 * 60 * 60 * 1000,
    );
    await bootStack(realStart, procs, options);
    await apisOnLoopbackAlone();
    say("stack ready; running flows");
    const runner = startProcess({
      name: "playwright",
      command: ["bunx", "playwright", "test", ...options.playwrightArgs],
      cwd: PACKAGE_DIR,
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            (entry): entry is [string, string] => entry[1] !== undefined,
          ),
        ),
        E2E_CLOCK_R0: String(realStart),
        NODE_OPTIONS: "",
      },
    });
    procs.push(runner);
    return await runner.exited;
  } catch (error) {
    say(error instanceof Error ? error.message : String(error));
    return 1;
  } finally {
    await stopAll(procs);
    await stopMail();
    say(`artifacts in ${ARTIFACT_DIR}`);
  }
}

if (import.meta.main) {
  process.exitCode = await launch({ playwrightArgs: process.argv.slice(2) });
}

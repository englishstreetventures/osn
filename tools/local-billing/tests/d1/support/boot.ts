import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildBillingBundle } from "../../../src/bundle";
import { readConfig, REPO_ROOT } from "../../../src/config";
import { startLocalBilling, type LocalBilling } from "../../../src/runner";

export const VENDOR_ORIGIN = "https://vendor.cire.example.test";
export const HOST_ORIGIN = "https://host.cire.example.test";

const BUNDLE_DIR = join(REPO_ROOT, ".local-billing", "test-bundle");

let building: Promise<string> | undefined;

/** The billing Worker's bundle, built once per test process. */
export function sharedBundle(): Promise<string> {
  building ??= (async () => {
    mkdirSync(BUNDLE_DIR, { recursive: true });
    await buildBillingBundle(BUNDLE_DIR);
    return BUNDLE_DIR;
  })();
  return building;
}

const stateDirs: string[] = [];

export const freshStateDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "local-billing-state-"));
  stateDirs.push(dir);
  return dir;
};

/** Removes every state dir {@link freshStateDir} made; each test file calls it once it is done. */
export function removeStateDirs(): void {
  for (const dir of stateDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}

/** The environment a test run starts the runner with: any free port, no cron, a temp state dir. */
export async function testEnv(
  env: Readonly<Record<string, string>> = {},
): Promise<Record<string, string>> {
  return {
    BILLING_LOCAL_PORT: "0",
    BILLING_LOCAL_CRON: "off",
    BILLING_LOCAL_STATE: freshStateDir(),
    BILLING_LOCAL_BUNDLE_DIR: await sharedBundle(),
    BILLING_RETURN_ORIGINS: VENDOR_ORIGIN,
    BILLING_PURCHASE_RETURN_ORIGINS: HOST_ORIGIN,
    ...env,
  };
}

/** Starts the local billing Worker on {@link testEnv} with `env` over it. */
export async function bootLocalBilling(
  env: Readonly<Record<string, string>> = {},
): Promise<LocalBilling> {
  return startLocalBilling(readConfig(await testEnv(env)));
}

/** Polls `read` every `stepMs` until `done` holds of its answer, or fails after `capMs`. */
export async function pollUntil<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  { stepMs = 200, capMs = 20_000 }: { readonly stepMs?: number; readonly capMs?: number } = {},
): Promise<T> {
  const deadline = Date.now() + capMs;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() >= deadline) {
      throw new Error(`gave up after ${capMs} ms; last read ${JSON.stringify(value)}`);
    }
    await Bun.sleep(stepMs);
  }
}

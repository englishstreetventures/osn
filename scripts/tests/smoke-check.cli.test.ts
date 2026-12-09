import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  heldHost,
  PRODUCTION_SITE_MODES,
  SITE_SURFACES,
} from "../../shared/infra/src/production-sites";

const root = join(import.meta.dir, "..", "..");

const home = mkdtempSync(join(tmpdir(), "smoke-check-cli-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));

async function run(args: string[], env: Record<string, string> = {}) {
  const proc = Bun.spawn(["bun", "run", "scripts/smoke-check.ts", ...args], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env.PATH ?? "",
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      CLOUDFLARE_API_TOKEN: "smoke-check-cli-test-not-a-token",
      CLOUDFLARE_ACCOUNT_ID: "00000000000000000000000000000000",
      ...env,
    },
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, exitCode };
}

test("a call with no tier exits 2 with an annotation", async () => {
  const result = await run(["osn_api"]);
  expect(result.exitCode).toBe(2);
  expect(result.stdout).toContain("::error::smoke-check: usage");
});

const unheld = SITE_SURFACES.find(
  (site) => PRODUCTION_SITE_MODES[site] === "worker" && heldHost(site) === undefined,
);

test.skipIf(unheld === undefined)(
  "a production site check with no SMOKE_ORIGIN exits 2 before asking anything",
  async () => {
    const result = await run([unheld ?? "", "production"], { SMOKE_DEPLOYMENT: "unchanged" });
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toContain("SMOKE_ORIGIN is not set");
  },
);

test("a dev check with no SMOKE_ORIGIN exits 2 before asking anything", async () => {
  const result = await run(["cire_invites", "dev"], { SMOKE_DEPLOYMENT: "unchanged" });
  expect(result.exitCode).toBe(2);
  expect(result.stdout).toContain("SMOKE_ORIGIN");
});

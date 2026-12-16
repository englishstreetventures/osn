import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readConfig } from "../src/config";
import { startLocalBilling } from "../src/runner";

const made: string[] = [];
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
};

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

describe("the runner", () => {
  test("refuses a BILLING_LOCAL_BUNDLE_DIR that holds no bundle.json, and writes nothing into it", async () => {
    const bundleDir = tempDir("local-billing-bundle-");
    const config = readConfig({
      BILLING_LOCAL_BUNDLE_DIR: bundleDir,
      BILLING_LOCAL_STATE: tempDir("local-billing-state-"),
      BILLING_LOCAL_CRON: "off",
      BILLING_LOCAL_PORT: "0",
    });
    const failure = await startLocalBilling(config).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(
      "BILLING_LOCAL_BUNDLE_DIR holds no bundle.json; unset it to build one",
    );
    expect(readdirSync(bundleDir)).toEqual([]);
  });
});

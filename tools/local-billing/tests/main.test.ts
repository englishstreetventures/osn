import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const PACKAGE_DIR = fileURLToPath(new URL("../", import.meta.url));

describe("bun run start", () => {
  test("refuses a listen host that is not loopback before it builds or boots anything: exit 1, naming the variable", async () => {
    const child = Bun.spawn(["bun", "run", "start"], {
      cwd: PACKAGE_DIR,
      env: { ...process.env, BILLING_LOCAL_HOST: "0.0.0.0", BILLING_LOCAL_CRON: "off" },
      stdout: "ignore",
      stderr: "pipe",
    });
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    expect(code).toBe(1);
    expect(stderr).toContain("local-billing: refused to start: BILLING_LOCAL_HOST");
    expect(stderr).not.toContain("0.0.0.0");
  });
});

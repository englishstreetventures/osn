import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const GUARD = join(import.meta.dir, "..", "check-jest-dom-markers.sh");

let root = "";

async function config(pkg: string, body: string) {
  await mkdir(join(root, pkg), { recursive: true });
  await writeFile(join(root, pkg, "vitest.config.ts"), body);
}

function run() {
  return Bun.spawnSync(["bash", GUARD, root], { stdout: "pipe", stderr: "pipe" });
}

const SOLID_SUPPRESSED = `import solid from "@solidjs/vite-plugin";
export default { plugins: [solid()], test: { setupFiles: ["../../shared/test-config/no-jest-dom.ts"] } };
`;

const SOLID_BARE = `import solid from "@solidjs/vite-plugin";
export default { plugins: [solid()], test: { environment: "node" } };
`;

const NO_SOLID = `export default { test: { environment: "node" } };
`;

const SOLID_IN_A_COMMENT = `// Deliberately without \`@solidjs/vite-plugin\`, which would inject a jest-dom
// setup file this package has no dependency for.
export default { test: { environment: "node" } };
`;

describe("check-jest-dom-markers", () => {
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "jest-dom-guard-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("passes when every Solid config names jest-dom", async () => {
    await config("a", SOLID_SUPPRESSED);
    await config("b", SOLID_SUPPRESSED);
    const result = run();
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain("2 Solid vitest configs checked");
  });

  it("fails when a Solid config drops the marker", async () => {
    await config("a", SOLID_SUPPRESSED);
    await config("b", SOLID_BARE);
    const result = run();
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("b/vitest.config.ts");
  });

  it("does not count configs that do not load @solidjs/vite-plugin", async () => {
    await config("a", SOLID_SUPPRESSED);
    await config("b", NO_SOLID);
    const result = run();
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain("1 Solid vitest configs checked");
  });

  it("does not count a config that mentions the plugin only in a comment", async () => {
    await config("a", SOLID_SUPPRESSED);
    await config("b", SOLID_IN_A_COMMENT);
    const result = run();
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain("1 Solid vitest configs checked");
  });

  it("fails when it checks no config at all", async () => {
    await config("a", NO_SOLID);
    await config("b", SOLID_IN_A_COMMENT);
    const result = run();
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("0 Solid vitest configs");
  });

  it("skips node_modules", async () => {
    await config("a", SOLID_SUPPRESSED);
    await config("node_modules/some-dep", SOLID_BARE);
    const result = run();
    expect(result.exitCode).toBe(0);
  });
});

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const BUN_TEST_FILE = /(?:^|\/)(?:[^/]+[._](?:test|spec)|(?:test|spec))\.[jt]sx?$/i;

/**
 * Explicit file groups split out of `bun test ./scripts/` onto their own CI
 * runners. Any test file under `scripts/` not listed here runs in the `rest`
 * leg so newly added tests can never be dropped silently.
 */
export const NAMED_SCRIPT_TEST_LEGS = {
  "merge-desk-turns": [
    "scripts/tests/merge-desk-turns.cli.test.ts",
    "scripts/tests/merge-desk-mod.cli.test.ts",
    "scripts/tests/merge-desk.cli.test.ts",
  ],
  "merge-desk-ci": [
    "scripts/tests/merge-desk-takeover.cli.test.ts",
    "scripts/tests/merge-desk-red-ci.cli.test.ts",
  ],
} as const satisfies Record<string, readonly string[]>;

/** Every leg name accepted by `test-scripts-leg.ts`. */
export const SCRIPT_TEST_LEGS: readonly string[] = ["rest", ...Object.keys(NAMED_SCRIPT_TEST_LEGS)];

/** Returns the repo-relative test files that `bun test ./scripts/` discovers. */
export function discoverScriptTestFiles(repoRoot: string): string[] {
  return Array.from(new Bun.Glob("scripts/**/*").scanSync({ cwd: repoRoot }))
    .filter((file) => BUN_TEST_FILE.test(file))
    .toSorted();
}

const isNamedLeg = (leg: string): leg is keyof typeof NAMED_SCRIPT_TEST_LEGS =>
  Object.hasOwn(NAMED_SCRIPT_TEST_LEGS, leg);

/** Returns the repo-relative test files owned by one `script-tests` matrix leg. */
export function filesForScriptTestLeg(leg: string, repoRoot: string): string[] {
  if (leg !== "rest" && !isNamedLeg(leg)) {
    throw new Error(
      `Unknown scripts leg "${leg}". Expected one of: ${SCRIPT_TEST_LEGS.join(", ")}`,
    );
  }
  if (isNamedLeg(leg)) {
    const owned = NAMED_SCRIPT_TEST_LEGS[leg];
    for (const file of owned) {
      if (!existsSync(join(repoRoot, file))) {
        throw new Error(`Scripts leg "${leg}" lists missing test file: ${file}`);
      }
    }
    return [...owned];
  }
  const claimed = new Set<string>(Object.values(NAMED_SCRIPT_TEST_LEGS).flat());
  return discoverScriptTestFiles(repoRoot).filter((file) => !claimed.has(file));
}

if (import.meta.main) {
  const leg = process.argv[2];
  if (leg === undefined || leg === "") {
    process.stderr.write(
      `usage: bun run scripts/test-scripts-leg.ts <${SCRIPT_TEST_LEGS.join("|")}>\n`,
    );
    process.exit(2);
  }
  const repoRoot = resolve(import.meta.dir, "..");
  const files = filesForScriptTestLeg(leg, repoRoot);
  if (files.length === 0) {
    process.stderr.write(`scripts leg "${leg}" matched no test files\n`);
    process.exit(1);
  }
  const proc = Bun.spawnSync(["bun", "test", ...files.map((file) => `./${file}`)], {
    cwd: repoRoot,
    stdio: ["inherit", "inherit", "inherit"],
  });
  process.exit(proc.exitCode ?? 1);
}

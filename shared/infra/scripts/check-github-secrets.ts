#!/usr/bin/env bun
import { spawnSync } from "node:child_process";

import { checkGithub, githubSecretNamesArgs } from "../src/secrets/check";
import { parseTierArgument } from "../src/secrets/compare";
import type { Tier } from "../src/stage";

let tier: Tier;
try {
  tier = parseTierArgument(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(2);
}

const outcome = await checkGithub(tier, () => {
  const run = spawnSync("gh", githubSecretNamesArgs(tier), { encoding: "utf8" });
  return Promise.resolve(
    run.error === undefined && run.status !== null
      ? { status: run.status, stdout: run.stdout ?? "", stderr: run.stderr ?? "" }
      : {
          status: null,
          stdout: "",
          stderr: "",
          startError: run.error?.message ?? `killed by ${run.signal ?? "a signal"}`,
        },
  );
});
process.stdout.write(outcome.stdout);
process.stderr.write(outcome.stderr);
process.exit(outcome.exitCode);

import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "../src/cli.ts");
const PACKAGE = join(import.meta.dir, "../../../cire/dietary");

let dir = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stryker-cli-"));
  mkdirSync(join(dir, "bin"));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function cli(bash: string) {
  writeFileSync(join(dir, "bin/bash"), `#!/bin/sh\n${bash}\n`);
  chmodSync(join(dir, "bin/bash"), 0o755);
  const { OSN_MUTATION_TURN: _turn, ...env } = Bun.env;
  return Bun.spawn([process.execPath, CLI, "--mutate", "src/index.ts:1-2"], {
    cwd: PACKAGE,
    env: { ...env, PATH: `${join(dir, "bin")}:${Bun.env.PATH}` },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "inherit",
  });
}

test("S4: the real command queues itself, and passes on the queue's exit code", async () => {
  const proc = cli('echo "$@"; exit 9');
  expect(await new Response(proc.stdout).text()).toMatch(
    /scripts\/heavy\.sh --low env OSN_MUTATION_TURN=1 bun .*cli\.ts --mutate src\/index\.ts:1-2\n$/,
  );
  expect(await proc.exited).toBe(9);
});

test("S5: a stop signal reaches what it started, and it ends only once that has", async () => {
  const proc = cli(
    `trap 'echo stopped; exit 5' TERM; echo up; while [ -d '${dir}' ]; do sleep 0.02; done`,
  );
  const said = proc.stdout.pipeThrough(new TextDecoderStream()).getReader();
  expect((await said.read()).value).toBe("up\n");
  proc.kill("SIGTERM");
  expect((await said.read()).value).toBe("stopped\n");
  expect(await proc.exited).toBe(5);
});

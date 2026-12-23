#!/usr/bin/env bun

import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { run } from "@stricli/core";

import { app } from "./app.ts";

const repoRoot = resolve(import.meta.dir, "../../..");

await run(app, process.argv.slice(2), {
  process,
  cwd: process.cwd(),
  repoRoot,
  args: process.argv.slice(2),
  turn: Boolean(process.env.OSN_MUTATION_TURN),
  exists: existsSync,
  git: (args) => {
    const proc = Bun.spawnSync(["git", ...args], { cwd: repoRoot, stderr: "inherit" });
    return proc.exitCode === 0 ? proc.stdout.toString() : undefined;
  },
  spawn: (cmd, cwd) => {
    const child = Bun.spawn([...cmd], { cwd, stdio: ["inherit", "inherit", "inherit"] });
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
      process.on(signal, () => child.kill(signal));
    }
    return child.exited;
  },
});

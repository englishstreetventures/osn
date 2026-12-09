#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { buildDevEnv, resolveSelfId } from "./app-env";

function packageName(): string | undefined {
  try {
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf-8")) as {
      name?: string;
    };
    return pkg.name;
  } catch {
    return undefined;
  }
}

const command = process.argv.slice(2);
if (command.length === 0) {
  console.error("usage: dev-env <command> [args...]");
  process.exit(64);
}

let overrides: Record<string, string>;
let self: string;
try {
  const id = resolveSelfId(packageName());
  self = id;
  overrides = buildDevEnv(id);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(78);
}

if (Object.keys(overrides).length > 0) {
  console.error(`dev-env: ${self} -> ${process.env.PORTLESS_URL}`);
}

const env: Record<string, string> = {};
for (const [key, value] of Object.entries(process.env)) {
  if (value !== undefined) env[key] = value;
}
Object.assign(env, overrides);

const binary = Bun.which(command[0]!);
if (!binary) {
  console.error(`dev-env: ${command[0]} not found`);
  process.exit(127);
}

if (process.execve && !process.env.DEV_ENV_NO_EXECVE) {
  process.execve(binary, command, env);
}

const SIGNAL_NUMBERS = {
  SIGHUP: 1,
  SIGINT: 2,
  SIGQUIT: 3,
  SIGTERM: 15,
} satisfies Partial<Record<NodeJS.Signals, number>>;

type Known = keyof typeof SIGNAL_NUMBERS;

const child = spawn(binary, command.slice(1), { stdio: "inherit", env });

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => child.kill(signal));
}

child.on("error", (error) => {
  console.error(`dev-env: could not run ${command.join(" ")}:`, error.message);
  process.exit(127);
});
child.on("exit", (code, signal) => {
  const number = signal && signal in SIGNAL_NUMBERS ? SIGNAL_NUMBERS[signal as Known] : 0;
  process.exit(signal ? 128 + number : (code ?? 0));
});

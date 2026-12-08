import { cireStryker } from "../../../tools/stryker/src/options.mjs";

const { pkg, options } = cireStryker(import.meta.dirname);

export default {
  ...options,
  ignorePatterns: options.ignorePatterns.filter(
    (pattern) => pattern !== "musubi" && pattern !== "osn",
  ),
  testRunner: "command",
  commandRunner: { command: `cd ${pkg} && bunx --bun vitest run` },
  concurrency: 4,
  timeoutMS: 60_000,
};

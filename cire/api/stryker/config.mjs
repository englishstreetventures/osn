import { cireStryker } from "../../../tools/stryker/src/options.mjs";

const { pkg, options } = cireStryker(import.meta.dirname);

const tests = process.env.STRYKER_TESTS;
if (!tests) {
  throw new Error(
    "Set STRYKER_TESTS to the test files covering the mutated code (cire/api/stryker/config.mjs)",
  );
}

export default {
  ...options,
  concurrency: 3,
  timeoutMS: 60_000,
  testRunner: "command",
  commandRunner: {
    command: `cd ${pkg} && CIRE_MUTATION_RUN=1 exec bun test --preload ./tests/test-helpers/metrics-harness.ts ${tests}`,
  },
};

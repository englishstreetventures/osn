import { cireStryker } from "../../../tools/stryker/src/options.mjs";

const { pkg, options } = cireStryker(import.meta.dirname);

export default {
  ...options,
  testRunner: "command",
  commandRunner: { command: `cd ${pkg} && bun test --path-ignore-patterns='tests/data/**'` },
};

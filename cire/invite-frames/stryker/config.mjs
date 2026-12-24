import { cireStryker } from "../../../tools/stryker/src/options.mjs";

const { pkg, options } = cireStryker(import.meta.dirname);

export default {
  ...options,
  plugins: ["@stryker-mutator/vitest-runner"],
  testRunner: "vitest",
  vitest: { configFile: `${pkg}/stryker/vitest.config.ts` },
};

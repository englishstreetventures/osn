import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

/**
 * The test files that read files outside this package: the link page's
 * lockout rule against osn-api's constants. They run as the `repo` project
 * (`test:repo`, which turbo reruns when those files change, `turbo.json`
 * here); every other file runs as the `package` project, or `unit-dom` for a
 * `*.dom.test.tsx` file, both under `test` and cached on the package's own
 * files.
 */
export const READS_REPO = ["tests/link-lockout.contract.test.ts"];

const BUILD_OUTPUT = ["**/node_modules/**", "**/dist/**"];
const ENVIRONMENT_SUFFIXES = ["dom", "jsdom", "node", "browser"] as const;
const testsWithSuffix = (suffix: (typeof ENVIRONMENT_SUFFIXES)[number]) =>
  `tests/**/*.${suffix}.test.{ts,tsx}`;
const testsWithOtherSuffixes = (own?: (typeof ENVIRONMENT_SUFFIXES)[number]) =>
  ENVIRONMENT_SUFFIXES.filter((suffix) => suffix !== own).map(testsWithSuffix);

export default defineConfig({
  plugins: [solid()],
  test: {
    // WARNING: "node" here makes @solidjs/vite-plugin compile Solid for the server, where effects never re-run.
    environment: "happy-dom",
    server: { deps: { inline: [/[\\/]node_modules[\\/]@solid-primitives[\\/]/] } },
    exclude: BUILD_OUTPUT,
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
    projects: [
      {
        extends: true,
        test: {
          name: "package",
          include: ["tests/**/*.test.{ts,tsx}"],
          exclude: [...BUILD_OUTPUT, ...READS_REPO, ...testsWithOtherSuffixes()],
        },
      },
      {
        extends: true,
        test: {
          name: "unit-dom",
          environment: "happy-dom",
          include: [testsWithSuffix("dom")],
          exclude: [...BUILD_OUTPUT, ...READS_REPO, ...testsWithOtherSuffixes("dom")],
        },
      },
      { extends: true, test: { name: "repo", include: READS_REPO } },
    ],
  },
});

import solidPlugin from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

/**
 * The test files that read files outside this package: cire-api's tiers, enquiry
 * limit and slug rule, the organiser portal's name cap, @cire/ui's plans, the
 * guest site's brand tokens.
 * They run as the `repo` project (`test:repo`, which turbo reruns when those
 * files change, `turbo.json` here); every other file runs as the `package`
 * project (`test`), cached on the package's own files.
 */
export const READS_REPO = [
  "tests/lib/plans.test.ts",
  "tests/lib/slug-preview.test.ts",
  "tests/styles/design-token-contract.test.ts",
];

export default defineConfig({
  plugins: [solidPlugin()],
  test: {
    environment: "happy-dom",
    transformMode: { web: [/\.[jt]sx?$/] },
    passWithNoTests: true,
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
    projects: [
      {
        extends: true,
        test: {
          name: "package",
          include: ["tests/**/*.test.{ts,tsx}"],
          exclude: [...READS_REPO, "**/*.node.test.{ts,tsx}"],
        },
      },
      {
        extends: true,
        test: {
          name: "unit-node",
          environment: "node",
          include: ["tests/**/*.node.test.{ts,tsx}"],
          exclude: READS_REPO,
        },
      },
      { extends: true, test: { name: "repo", include: READS_REPO } },
    ],
  },
});

import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

/**
 * The test files that read files outside this package: the organisations
 * client's, the account-deletion calls' and the display-name bound's
 * contracts with `shared/openapi/osn.json`; the token grant's with that spec
 * and with osn-api's grant-failure text; and the security-event kinds' with
 * the list `@shared/observability` declares. They run as the `repo` project (`test:repo`,
 * which turbo reruns when those files change, `turbo.json` here); every other
 * file runs as the `package` project (`test`), cached on the package's own
 * files.
 */
export const READS_REPO = [
  "tests/account-deletion-contract.test.ts",
  "tests/organisations-contract.test.ts",
  "tests/profile-contract.test.ts",
  "tests/security-event-kinds-contract.test.ts",
  "tests/token-grant-contract.test.ts",
];

export default defineConfig({
  plugins: [solid()],
  test: {
    // WARNING: "node" here makes @solidjs/vite-plugin compile Solid for the server, where effects never re-run.
    environment: "happy-dom",
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
    projects: [
      {
        extends: true,
        test: {
          name: "package",
          include: ["tests/**/*.test.{ts,tsx}"],
          exclude: [...READS_REPO, "tests/**/*.node.test.{ts,tsx}"],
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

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
    // Not "node": `@solidjs/vite-plugin` compiles a "node" project for
    // the server, where Solid's effects never re-run. A file with no Solid in
    // it can name node on its first line, as the cold-start token tests do:
    // they fail under happy-dom.
    environment: "happy-dom",
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
    // `include` lives in each project: vitest joins a root `include` onto every
    // project's, which would put the whole suite in `repo` as well.
    projects: [
      {
        extends: true,
        test: {
          name: "package",
          include: ["tests/**/*.test.{ts,tsx}"],
          exclude: READS_REPO,
        },
      },
      { extends: true, test: { name: "repo", include: READS_REPO } },
    ],
  },
});

import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

/**
 * The test files that read files outside this package: the link page's
 * lockout rule against osn-api's constants. They run as the `repo` project
 * (`test:repo`, which turbo reruns when those files change, `turbo.json`
 * here); every other file runs as the `package` project (`test`), cached on
 * the package's own files.
 */
export const READS_REPO = ["tests/link-lockout.contract.test.ts"];

export default defineConfig({
  plugins: [solid()],
  test: {
    // Not "node": `@solidjs/vite-plugin` compiles a "node" project for
    // the server, where Solid's effects never re-run.
    environment: "happy-dom",
    // `@solidjs/vite-plugin` leaves Kobalte's `@solid-primitives/*` packages
    // to Node, which loads them against `@solidjs/web`'s server build: there
    // `isServer` holds and they attach nothing (Escape, the focus trap, the
    // scroll lock). Vite takes them in with the rest of Solid.
    server: { deps: { inline: [/[\\/]node_modules[\\/]@solid-primitives[\\/]/] } },
    exclude: ["**/node_modules/**", "**/dist/**"],
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
    // `include` lives in each project: vitest joins a root `include` onto every
    // project's, which would put the whole suite in `repo` as well.
    projects: [
      {
        extends: true,
        test: {
          name: "package",
          include: ["tests/**/*.test.{ts,tsx}"],
          exclude: ["**/node_modules/**", "**/dist/**", ...READS_REPO],
        },
      },
      { extends: true, test: { name: "repo", include: READS_REPO } },
    ],
  },
});

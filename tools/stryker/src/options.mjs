import { basename, dirname, relative } from "node:path";

/** @param {string} configDir the package's `stryker/` directory, `import.meta.dirname` of its config */
export function cireStryker(configDir) {
  const pkgDir = dirname(configDir);
  const pkg = relative(process.cwd(), pkgDir);
  return {
    pkg,
    options: {
      mutate: [
        `${pkg}/src/**/*.{ts,tsx}`,
        `!${pkg}/src/**/*.d.ts`,
        `!${pkg}/src/**/*.{test,spec}.{ts,tsx}`,
      ],
      tsconfigFile: "stryker-no-tsconfig.json",
      tempDirName: `.stryker-tmp-cire-${basename(pkgDir)}`,
      cleanTempDir: "always",
      ignorePatterns: [
        ".claude",
        "wiki",
        "osn",
        "pulse",
        "musubi",
        "zap",
        "docs",
        "tools/*",
        "!tools/stryker",
        ".agents",
        ".changeset",
        "**/coverage",
        ".stryker-tmp-*",
        "**/dist",
        "**/.astro",
        "**/.turbo",
        "**/.wrangler",
        "**/reports",
        "e2e-artifacts",
        "**/.env",
        "**/.env.*",
        "**/.dev.vars",
        "**/.dev.vars.*",
        "**/*.pem",
        "**/*.key",
      ],
      incrementalFile: `${pkg}/reports/mutation/stryker-incremental.json`,
      concurrency: 4,
      timeoutMS: 30_000,
      reporters: ["clear-text", "progress", "html"],
      htmlReporter: { fileName: `${pkg}/reports/mutation/mutation.html` },
    },
  };
}

#!/usr/bin/env bun

import { join, relative } from "node:path";

import {
  checkAstro,
  checkCss,
  formatLiterals,
  MOTION_ADVICE,
  themeEasingsFor,
} from "./lib/motion-literals";

const PRODUCTS = ["osn", "musubi", "pulse", "cire", "shared", "zap"] as const;

function sourceFiles(root: string): string[] {
  const glob = new Bun.Glob(`{${PRODUCTS.join(",")}}/*/src/**/*.{css,astro}`);
  return [...glob.scanSync({ cwd: root, onlyFiles: true })]
    .filter((path) => !path.split("/").includes("node_modules"))
    .toSorted();
}

if (import.meta.main) {
  const root = Bun.env.MOTION_LITERALS_ROOT || join(import.meta.dir, "..");
  const files = sourceFiles(root);

  if (files.length === 0) {
    process.stderr.write(
      `::error::check-motion-literals: no .css or .astro file under any of ${PRODUCTS.map((p) => `${p}/*/src/`).join(", ")} in ${root}. Checking nothing and printing success would be a pass that proves nothing.\n`,
    );
    process.exit(1);
  }

  const texts = await Promise.all(files.map((path) => Bun.file(join(root, path)).text()));

  let failed = false;
  for (const [i, path] of files.entries()) {
    const text = texts[i] ?? "";
    const easings = themeEasingsFor(path);
    const findings = path.endsWith(".astro") ? checkAstro(text, easings) : checkCss(text, easings);
    for (const finding of findings) {
      failed = true;
      const rel = relative(root, join(root, path));
      process.stderr.write(
        `::error file=${rel},line=${finding.line}::\`${finding.text}\` writes ${formatLiterals(finding.literals)}. ${MOTION_ADVICE}\n`,
      );
    }
  }

  if (failed) process.exit(1);
  process.stdout.write(
    `check-motion-literals: no literal motion in ${files.length} stylesheets and Astro files.\n`,
  );
}

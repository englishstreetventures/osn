#!/usr/bin/env bun

import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import { Glob } from "bun";

export type Finding = {
  readonly problem: string;
};

async function hasAnyFile(dir: string): Promise<boolean> {
  try {
    const entries = await readdir(dir, { recursive: true, withFileTypes: true });
    return entries.some((entry) => entry.isFile());
  } catch {
    return false;
  }
}

/**
 * The `name:` of every family in an Astro config's `fonts` array.
 *
 * Read out of the config's TEXT rather than by importing it: importing pulls
 * in Astro's whole toolchain to answer a question a regex answers, and this
 * guard runs at the end of every build in three packages.
 *
 * A parse that finds nothing is reported as a finding by the caller, never
 * silently treated as "no families to check" — a guard that quietly stops
 * guarding when its input changes shape is worse than no guard.
 */
export function familyNamesFromAstroConfig(configText: string): readonly string[] {
  const fontsBlock = /\bfonts\s*:\s*\[/.exec(configText);
  if (!fontsBlock) return [];
  const names: string[] = [];
  const namePattern = /\bname\s*:\s*["'`]([^"'`]+)["'`]/g;
  for (const match of configText.slice(fontsBlock.index).matchAll(namePattern)) {
    const name = match[1];
    if (name !== undefined && !names.includes(name)) names.push(name);
  }
  return names;
}

async function readBuiltText(distDir: string): Promise<string> {
  const glob = new Glob("**/*.{css,html}");
  const parts: string[] = [];
  try {
    for await (const relativePath of glob.scan({ cwd: distDir, dot: true })) {
      parts.push(await Bun.file(join(distDir, relativePath)).text());
    }
  } catch {
    return "";
  }
  return parts.join("\n");
}

export async function checkAstroFonts(
  distDir: string,
  configText?: string,
): Promise<readonly Finding[]> {
  const findings: Finding[] = [];

  const fontsDir = join(distDir, "_astro", "fonts");
  if (!(await hasAnyFile(fontsDir))) {
    findings.push({
      problem: `${fontsDir} is missing or empty — no font files were emitted by the build`,
    });
  }

  const built = await readBuiltText(distDir);
  if (!built.includes("@font-face")) {
    findings.push({
      problem: `no "@font-face" rule found in any .css or .html file under ${distDir}`,
    });
  }

  if (configText !== undefined) {
    const families = familyNamesFromAstroConfig(configText);
    if (families.length === 0) {
      findings.push({
        problem:
          "could not read any font family name out of the astro config — this guard cannot " +
          "check per-family coverage, and is failing rather than passing on an unknown shape",
      });
    }
    for (const family of families) {
      if (!built.includes(family)) {
        findings.push({
          problem: `font family "${family}" is declared in the astro config but appears nowhere in the built CSS or HTML — its metadata fetch failed and Astro dropped it`,
        });
      }
    }
  }

  return findings;
}

if (import.meta.main) {
  const distArg = process.argv[2];

  if (!distArg) {
    console.error("❌ check-astro-fonts: usage: bun run check-astro-fonts.ts <dist-dir>");
    process.exit(1);
  }

  const distDir = resolve(process.cwd(), distArg);

  let packageName = process.cwd();
  try {
    const pkg = (await Bun.file(join(process.cwd(), "package.json")).json()) as {
      readonly name?: string;
    };
    if (typeof pkg.name === "string" && pkg.name.length > 0) packageName = pkg.name;
  } catch {}

  let configText: string | undefined;
  try {
    configText = await Bun.file(join(process.cwd(), "astro.config.mjs")).text();
  } catch {}

  const findings = await checkAstroFonts(distDir, configText);

  if (findings.length > 0) {
    console.error(`❌ check-astro-fonts: ${packageName} shipped a fontless build.`);
    for (const { problem } of findings) console.error(`   ${problem}`);
    console.error("");
    console.error("   This is the silent-degradation failure mode this guard exists to catch:");
    console.error("   Google Fonts fetch failed and every layer between unifont and astro build");
    console.error(
      "   swallowed the error, so the build still exited 0 with no fonts in it. Re-run",
    );
    console.error("   the build with network access to fonts.google.com, or investigate why the");
    console.error("   fetch failed before shipping this artefact.");
    process.exit(1);
  }

  console.log(`✅ check-astro-fonts: ${packageName} shipped a real font build.`);
}

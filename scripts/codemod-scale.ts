#!/usr/bin/env bun

import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { SCALE_MIGRATION } from "../shared/design-tokens/src/index";

const SCALES = ["text", "tracking", "leading"] as const;
type Scale = (typeof SCALES)[number];

const COMPUTED = /var\(|calc\(|clamp\(|min\(|max\(|gradient/;

const ARBITRARY = new RegExp(String.raw`(?<![\w-])(${SCALES.join("|")})-\[([^\]]+)\]`, "g");

export interface Rewrite {
  readonly from: string;
  readonly to: string;
}

export interface SkippedValue {
  readonly value: string;
  readonly why: "computed" | "unmapped";
}

export interface FileResult {
  readonly source: string;
  readonly rewrites: readonly Rewrite[];
  readonly skipped: readonly SkippedValue[];
}

/** Apply the table to one file's contents. Pure — the CLI below does the I/O. */
export function rewriteScales(source: string): FileResult {
  const rewrites: Rewrite[] = [];
  const skipped: SkippedValue[] = [];

  const out = source.replace(ARBITRARY, (whole, scale: string, value: string) => {
    const original = `${scale}-[${value}]`;
    if (COMPUTED.test(value)) {
      skipped.push({ value: original, why: "computed" });
      return whole;
    }
    const step = SCALE_MIGRATION[scale as Scale][value as never] as string | undefined;
    if (!step) {
      skipped.push({ value: original, why: "unmapped" });
      return whole;
    }
    const replacement = `${scale}-ui-${step}`;
    rewrites.push({ from: original, to: replacement });
    return replacement;
  });

  return { source: out, rewrites, skipped };
}

function targets(path: string): string[] {
  const stat = statSync(path);
  if (!stat.isDirectory()) return /\.(tsx|astro)$/.test(path) ? [path] : [];
  const out: string[] = [];
  for (const entry of readdirSync(path)) {
    if (entry === "node_modules" || entry === "dist" || entry.startsWith(".")) continue;
    out.push(...targets(join(path, entry)));
  }
  return out;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const dry = argv.includes("--dry");
  const paths = argv.filter((a) => a !== "--dry");

  if (paths.length === 0) {
    console.error("usage: codemod-scale.ts [--dry] <path>...");
    process.exit(2);
  }

  let changed = 0;
  let rewritten = 0;
  const skipTally = new Map<string, { count: number; why: string }>();

  for (const path of paths) {
    for (const file of targets(path)) {
      const before = readFileSync(file, "utf8");
      const result = rewriteScales(before);
      for (const s of result.skipped) {
        const seen = skipTally.get(s.value) ?? { count: 0, why: s.why };
        skipTally.set(s.value, { count: seen.count + 1, why: s.why });
      }
      if (result.source === before) continue;
      changed++;
      rewritten += result.rewrites.length;
      if (!dry) writeFileSync(file, result.source);
      console.log(`${dry ? "would rewrite" : "rewrote"} ${file} — ${result.rewrites.length}`);
    }
  }

  console.log(`\n${rewritten} value(s) across ${changed} file(s)`);

  if (skipTally.size > 0) {
    const computed = [...skipTally].filter(([, v]) => v.why === "computed");
    const unmapped = [...skipTally].filter(([, v]) => v.why === "unmapped");
    const total = (xs: typeof computed) => xs.reduce((n, [, v]) => n + v.count, 0);
    console.log(`\nleft alone — ${total(computed)} computed, ${total(unmapped)} unmapped:`);
    for (const [value, { count, why }] of [...computed, ...unmapped]) {
      console.log(`  ${why.padEnd(8)} ${value}${count > 1 ? ` ×${count}` : ""}`);
    }
  }
}

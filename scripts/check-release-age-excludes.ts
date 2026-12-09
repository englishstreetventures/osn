#!/usr/bin/env bun

const MARKER = /^#\s*DROP AFTER\s+(\S+)\s+(\d{4}-\d{2}-\d{2})\s*$/;

const MIN_RELEASE_AGE_SECONDS = 259200;

const MAX_EXCLUDE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export type Finding = {
  readonly name: string;
  readonly problem: string;
};

type BunfigInstall = {
  readonly minimumReleaseAge?: unknown;
  readonly minimumReleaseAgeExcludes?: readonly unknown[];
};
type Bunfig = { readonly install?: BunfigInstall };

function isValidCalendarDate(date: string): boolean {
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function markers(toml: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();

  for (const rawLine of toml.split("\n")) {
    const match = MARKER.exec(rawLine.trim());
    if (match) found.set(match[1]!, match[2]!);
  }

  return found;
}

export function checkReleaseAgeExcludes(toml: string, now: Date = new Date()): readonly Finding[] {
  const parsed = Bun.TOML.parse(toml) as Bunfig;
  const install = parsed.install ?? {};
  const excludes = install.minimumReleaseAgeExcludes ?? [];
  const marked = markers(toml);
  const today = now.toISOString().slice(0, 10);
  const findings: Finding[] = [];

  const { minimumReleaseAge } = install;
  if (typeof minimumReleaseAge !== "number" || minimumReleaseAge < MIN_RELEASE_AGE_SECONDS) {
    findings.push({
      name: "minimumReleaseAge",
      problem: `install.minimumReleaseAge must be a number >= ${MIN_RELEASE_AGE_SECONDS} (3 days); found ${JSON.stringify(minimumReleaseAge)}`,
    });
  }

  for (const entry of excludes) {
    if (typeof entry !== "string") continue;

    const dropDate = marked.get(entry);

    if (dropDate === undefined) {
      findings.push({
        name: entry,
        problem: `no "# DROP AFTER ${entry} <YYYY-MM-DD>" marker comment found`,
      });
      continue;
    }

    if (!isValidCalendarDate(dropDate)) {
      findings.push({
        name: entry,
        problem: `"DROP AFTER ${entry} ${dropDate}" is not a real calendar date (want YYYY-MM-DD)`,
      });
      continue;
    }

    if (dropDate < today) {
      findings.push({
        name: entry,
        problem: `drop-trigger "DROP AFTER ${entry} ${dropDate}" has passed (today is ${today})`,
      });
      continue;
    }

    const daysOut = Math.round(
      (Date.parse(`${dropDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS,
    );
    if (daysOut > MAX_EXCLUDE_DAYS) {
      findings.push({
        name: entry,
        problem: `drop-trigger "DROP AFTER ${entry} ${dropDate}" is ${daysOut} days out, more than the ${MAX_EXCLUDE_DAYS}-day maximum — renew it closer to the date instead`,
      });
    }
  }

  return findings;
}

/**
 * The repo has exactly one `bunfig.toml`, at the root, and the CLI below reads
 * that one file — `new URL("../bunfig.toml", import.meta.url)`. Bun does not.
 * It reads `bunfig.toml` relative to the working directory, and the deploy
 * workflows and several package scripts run with `--cwd`, so a second file further down
 * the tree would set the install policy for those runs while this guard went
 * on passing against the root one. Rather than glob for every copy and merge
 * the results, refuse the second file outright: the repo has never wanted one,
 * and a change that adds one is a decision that belongs in a reviewed PR.
 */
export function findStrayBunfigs(trackedPaths: readonly string[]): readonly string[] {
  return trackedPaths.filter((path) => path.endsWith("/bunfig.toml"));
}

if (import.meta.main) {
  const path = "bunfig.toml";
  const file = Bun.file(new URL(`../${path}`, import.meta.url));

  if (!(await file.exists())) {
    console.error(`❌ check-release-age-excludes: ${path} not found`);
    process.exit(1);
  }

  const findings = checkReleaseAgeExcludes(await file.text());

  if (findings.length > 0) {
    console.error(`❌ check-release-age-excludes: ${path} failed the release-age guard.`);
    for (const { name, problem } of findings) console.error(`   ${name} — ${problem}`);
    console.error("");
    console.error("   For an exclude: remove the name from minimumReleaseAgeExcludes (renewing or");
    console.error('   adding a "# DROP AFTER <name> <YYYY-MM-DD>" marker, dated no more than');
    console.error(
      `   ${MAX_EXCLUDE_DAYS} days out, if the exception is still live), and record why in the`,
    );
    console.error(
      "   comment block above it. For minimumReleaseAge itself: restore it to at least",
    );
    console.error(
      `   ${MIN_RELEASE_AGE_SECONDS} (3 days) — lowering the soak window is a decision that belongs in a`,
    );
    console.error("   reviewed PR, not a silent edit.");
    process.exit(1);
  }

  const root = new URL("../", import.meta.url).pathname;
  const tracked = Bun.spawnSync(["git", "ls-files", "--", "*bunfig.toml"], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });

  if (tracked.success) {
    const strays = findStrayBunfigs(tracked.stdout.toString().split("\n").filter(Boolean));

    if (strays.length > 0) {
      console.error(
        `❌ check-release-age-excludes: found ${strays.length > 1 ? "bunfig.toml files" : "a bunfig.toml"} outside the repository root.`,
      );
      for (const stray of strays) console.error(`   ${stray}`);
      console.error("");
      console.error("   Only the root bunfig.toml is checked by this guard, but Bun reads the one");
      console.error("   nearest the working directory — so a second file silently sets the soak");
      console.error("   policy for every command that runs with --cwd. Fold what it needs into");
      console.error("   the root file and delete it.");
      process.exit(1);
    }
  } else {
    console.log(
      "ℹ️  check-release-age-excludes: skipped the stray-bunfig.toml check — not a git checkout.",
    );
  }

  console.log(`✅ check-release-age-excludes: ${path} passes the release-age guard.`);
}

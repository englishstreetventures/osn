import { expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..", "..");
const QUERIES = join(import.meta.dir, "..", "queries.sql");
const METRICS = join(ROOT, ".claude", "metrics");

const TEMPLATE = join(METRICS, "chore-session-metrics-acted-on-rate.json");

async function duckdb(cwd: string, args: string[]) {
  const proc = Bun.spawn(["duckdb", ...args], {
    cwd,
    env: { ...process.env, DUCKDB_AGENT_MODE: "0" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);

  return { stdout, stderr, exitCode: await proc.exited };
}

test.skipIf(Bun.which("duckdb") === null)(
  "queries.sql reads a card whose keys differ only in case, and keeps both",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "pr-metrics-queries-"));
    try {
      await cp(METRICS, join(dir, ".claude", "metrics"), { recursive: true });

      const template = await Bun.file(TEMPLATE).json();
      const bucket = template.spend.by_actor.main;
      const card = {
        ...template,
        pr: { ...template.pr, branch: "test/case-pair" },
        spend: {
          ...template.spend,
          by_model: { "Claude-X": bucket, "claude-x": bucket },
          effort: { High: 1, high: 2 },
        },
        interaction: {
          ...template.interaction,
          tool_calls: { Bash: 3, bash: 1, Read: 2 },
          skills: { Retro: 1, retro: 4 },
          subagents: { Explore: 1, explore: 2 },
        },
      };
      await writeFile(join(dir, ".claude", "metrics", "test-case-pair.json"), JSON.stringify(card));

      const { stdout, stderr, exitCode } = await duckdb(dir, [
        ":memory:",
        "-c",
        `.read ${QUERIES}`,
        "-c",
        `SELECT interaction.tool_calls['Bash'] AS upper_bash, interaction.tool_calls['bash'] AS lower_bash,
                interaction.subagents['explore'] AS lower_explore
         FROM cards WHERE pr.branch = 'test/case-pair'`,
      ]);

      expect(`${stdout}${stderr}`).not.toMatch(/Error/);
      expect(exitCode).toBe(0);
      expect(stdout.match(/┌/g)?.length).toBe(10);
      expect(stdout).toMatch(/│\s+3\s+│\s+1\s+│\s+2\s+│/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test.skipIf(Bun.which("duckdb") === null)(
  "section 9's by-line rate leaves out the findings a landed test counted",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "pr-metrics-queries-"));
    try {
      const template = await Bun.file(TEMPLATE).json();
      const review = { reports: 1, findings: 4, located: 4, paired: 4, control_changed: 1 };
      const cards = {
        "by-test.json": {
          ...review,
          acted_on: 4,
          acted_on_paired: 4,
          acted_on_by_test: 2,
          acted_on_paired_by_test: 2,
        },
        "by-line.json": { ...review, acted_on: 2, acted_on_paired: 2 },
      };
      await mkdir(join(dir, ".claude", "metrics"), { recursive: true });
      for (const [name, block] of Object.entries(cards)) {
        await writeFile(
          join(dir, ".claude", "metrics", name),
          JSON.stringify({ ...template, review: block }),
        );
      }

      const { stdout } = await duckdb(dir, ["-json", ":memory:", "-c", `.read ${QUERIES}`]);

      const row = stdout.match(/\{[^{}]*"by_line_pct"[^{}]*\}/)?.[0];
      expect(row && JSON.parse(row)).toMatchObject({
        prs: 2,
        acted_on_pct: 75,
        by_line_pct: 50,
        control_pct: 25,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test.skipIf(Bun.which("duckdb") === null)(
  "the metrics view reads corrections only from a card of schema version 4 or later",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "pr-metrics-queries-"));
    try {
      const template = await Bun.file(TEMPLATE).json();
      const fixtures: Record<string, [number, number]> = {
        "a-v3": [3, 9],
        "b-v4": [4, 9],
        "c-v4-silent": [4, 0],
      };
      await mkdir(join(dir, ".claude", "metrics"), { recursive: true });
      for (const [branch, [version, turns]] of Object.entries(fixtures)) {
        await writeFile(
          join(dir, ".claude", "metrics", `${branch}.json`),
          JSON.stringify({
            ...template,
            schema_version: version,
            pr: { ...template.pr, branch, merged_at: "2026-10-22T00:00:00.000Z" },
            interaction: { ...template.interaction, user_turns: turns, corrective_turns: 2 },
          }),
        );
      }

      const { stdout, exitCode } = await duckdb(dir, [
        "-json",
        ":memory:",
        "-c",
        `.read ${QUERIES}`,
        "-c",
        "SELECT list(corrections ORDER BY branch) AS corrections_by_branch FROM metrics",
      ]);

      expect(exitCode).toBe(0);
      expect(stdout).toMatch(/"corrections_by_branch":\s*\[\s*null,\s*2,\s*null\s*\]/);
      expect(stdout).toMatch(/"prs":\s*3,[^{}]*"v4_prs":\s*1,[^{}]*"median_corrections":\s*2/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

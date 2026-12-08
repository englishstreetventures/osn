// scripts/release-plan.ts decides what a production release ships. These drive
// it with a fake GitHub (fixture Deployment records, statuses and job names
// served through an injected `fetch`) and, where git matters, real
// repositories built in a temp directory.
//
// The case the planner exists for is the first `describe`: a surface whose
// production deploy never ran, followed by a push that touched a different
// surface. The event diff deploy.yml used to compute missed it for good.

import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  changedFiles,
  deployReason,
  PRODUCTION_STACKS,
  PRODUCTION_SURFACES,
  surface,
  type SurfaceKey,
  WORKFLOW_FILE,
} from "../deploy-surfaces";
import {
  apiAheadOfHost,
  applyDevGate,
  applyShipsAfter,
  applyStackDevGate,
  changedStacks,
  changedSurfaces,
  type DeployedCommits,
  type DeploymentReader,
  deploysTier,
  devGateWanted,
  findDeployed,
  lastDeployed,
  outputLines,
  parseRequest,
  type PlanDecision,
  type RecordKey,
  type ReleaseDecisions,
  renderSummary,
  restReader,
  runReleasePlan,
  sameContent,
  sameStackContent,
  type StackChange,
  stackPlans,
  stackRecordKey,
} from "../release-plan";
import { contentDiff } from "../version-bump";
import {
  API,
  dev,
  fakeGitHub,
  type FakeGitHub,
  type FixtureRecord,
  fullRun,
  prod,
  RECORD_RUN_OFFSET,
  REPO,
  stackJob,
  TOKEN,
} from "./fake-github";
import {
  AFTER,
  CHANGESET_PATH,
  CLSX_HASH,
  lockfile,
  merge,
  released,
  stackMerge,
  uiManifest,
  versionLockfile,
  versionPackages,
} from "./version-commits";

// ── fixtures ────────────────────────────────────────────────────────────────

function reader(github: FakeGitHub): DeploymentReader {
  return restReader({ fetch: github.fetch, token: TOKEN, repository: REPO, apiUrl: API });
}

const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };

async function git(cwd: string, ...args: string[]): Promise<string> {
  const proc = Bun.spawn(["git", "-c", "user.email=t@example.com", "-c", "user.name=T", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...GIT_ENV },
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  return stdout.trim();
}

/** Commit `files`; a null content deletes the file. */
async function commit(repo: string, files: Record<string, string | null>): Promise<string> {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) {
      await rm(join(repo, path));
      continue;
    }
    await mkdir(dirname(join(repo, path)), { recursive: true });
    await writeFile(join(repo, path), content);
  }
  await git(repo, "add", "-A");
  await git(repo, "commit", "-m", "change");
  return git(repo, "rev-parse", "HEAD");
}

async function withRepo(body: (repo: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "release-plan-"));
  try {
    await git(dir, "init", "--initial-branch=main", ".");
    await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function parseOutputs(text: string): Record<string, string> {
  return Object.fromEntries(
    text
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => line.split("=") as [string, string]),
  );
}

const env = (head: string, extra: Record<string, string> = {}) => ({
  GITHUB_SHA: head,
  GITHUB_REPOSITORY: REPO,
  GITHUB_TOKEN: TOKEN,
  GITHUB_API_URL: API,
  GITHUB_SERVER_URL: "https://github.com",
  ...extra,
});

// ── the case this exists for ────────────────────────────────────────────────

describe("a surface whose production deploy never ran", () => {
  test("ships with the next release, even when the latest push touched another surface", async () => {
    await withRepo(async (repo) => {
      // A: everything deployed. B: cire/api changes, and its production job is
      // cancelled while it waits for approval. C: a push that touches only
      // osn-api, which does reach production.
      const a = await commit(repo, {
        "cire/api/src/index.ts": "1",
        "cire/landing/src/index.astro": "1",
        "osn/api/src/index.ts": "1",
      });
      const b = await commit(repo, { "cire/api/src/index.ts": "2" });
      const c = await commit(repo, { "osn/api/src/index.ts": "2" });

      const github = fakeGitHub([
        {
          environment: "production-records",
          sha: c,
          run: RECORD_RUN_OFFSET + 3,
          job: prod("osn_api"),
          states: ["success", "waiting"],
        },
        {
          environment: "production-records",
          sha: b,
          run: RECORD_RUN_OFFSET + 2,
          job: prod("cire_api"),
          states: ["error", "waiting"],
        },
        ...fullRun("production", a, 1),
        { environment: "dev", sha: c, run: 3, job: dev("osn_api"), states: ["success"] },
        { environment: "dev", sha: b, run: 2, job: dev("cire_api"), states: ["success"] },
        ...fullRun("dev", a, 1),
      ]);

      // What deploy.yml's push diff for C saw: osn-api, nothing else.
      expect(
        deployReason(surface("cire_api"), changedFiles(b, c, repo) ?? [], "production"),
      ).toBeUndefined();

      const result = await runReleasePlan({ env: env(c), fetch: github.fetch, cwd: repo });
      const outputs = parseOutputs(result.outputs);

      expect(outputs.cire_api).toBe("true");
      expect(outputs.cire_landing).toBe("false");
      expect(outputs.osn_api).toBe("false");
      expect(outputs.zap_api).toBe("false");
      expect(outputs.any).toBe("true");
      expect(result.summary).toContain("cire/api/src/index.ts changed");
      expect(result.summary).toContain(`production already runs ${c.slice(0, 7)}`);
    });
  });

  test("a rejected release leaves nothing behind: the next one ships the same surfaces", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "osn/api/src/index.ts": "1" });
      const b = await commit(repo, { "osn/api/src/index.ts": "2" });
      const c = await commit(repo, { "README.md": "docs" });

      // The release of B was rejected at the gate: its record never succeeded.
      const github = fakeGitHub([
        {
          environment: "production-records",
          sha: b,
          run: RECORD_RUN_OFFSET + 2,
          job: prod("osn_api"),
          states: ["failure", "waiting"],
        },
        ...fullRun("production", a, 1),
        { environment: "dev", sha: b, run: 2, job: dev("osn_api"), states: ["success"] },
        ...fullRun("dev", a, 1),
      ]);

      const outputs = parseOutputs(
        (await runReleasePlan({ env: env(c), fetch: github.fetch, cwd: repo })).outputs,
      );
      expect(outputs.osn_api).toBe("true");
      expect(outputs.any).toBe("true");
    });
  });

  test("an older release planned again does not roll production back", async () => {
    await withRepo(async (repo) => {
      // Production already runs B. Re-running the whole release of A plans at
      // A, whose tree differs — shipping it would be a rollback. The dev gate
      // passes any content dev once ran, as dev ran A's, so this rule is the
      // only thing that stops it.
      const a = await commit(repo, { "zap/api/src/index.ts": "1", "osn/api/src/index.ts": "1" });
      const b = await commit(repo, { "zap/api/src/index.ts": "2", "osn/api/src/index.ts": "2" });
      const github = fakeGitHub([...fullRun("production", b, 2), ...fullRun("dev", b, 2)]);

      const result = await runReleasePlan({ env: env(a), fetch: github.fetch, cwd: repo });
      const outputs = parseOutputs(result.outputs);
      expect(outputs.zap_api).toBe("false");
      expect(outputs.osn_api).toBe("false");
      expect(outputs.any).toBe("false");
      expect(result.summary).toContain("production is newer");

      const forced = await runReleasePlan({
        env: env(a, { SURFACES: "zap_api", FORCE: "true" }),
        fetch: github.fetch,
        cwd: repo,
      });
      expect(parseOutputs(forced.outputs).zap_api).toBe("true");
    });
  });

  test("a release with nothing behind production ships nothing and asks for no approval", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "osn/api/src/index.ts": "1" });
      const b = await commit(repo, { "README.md": "docs" });
      const github = fakeGitHub([...fullRun("production", a, 9), ...fullRun("dev", a, 1)]);

      const outputs = parseOutputs(
        (await runReleasePlan({ env: env(b), fetch: github.fetch, cwd: repo })).outputs,
      );
      expect(Object.keys(outputs).toSorted()).toEqual(
        [
          ...PRODUCTION_SURFACES.map((s) => s.key),
          ...PRODUCTION_STACKS.map((s) => `stack_${s.key}`),
          "any",
          "any_stack",
        ].toSorted(),
      );
      expect(Object.values(outputs).every((value) => value === "false")).toBe(true);
      // Nothing ships, so no dev record is read.
      expect(github.calls.some((call) => call.includes("environment=dev"))).toBe(false);
    });
  });
});

// ── the dev gate ────────────────────────────────────────────────────────────

describe("dev still gates production", () => {
  test("a change dev has not deployed is held back, and ships once dev has it", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "cire/host/src/App.tsx": "1" });
      const b = await commit(repo, { "cire/host/src/App.tsx": "2" });

      // Dev's deploy of B failed; dev still runs A.
      const failed = fakeGitHub([
        ...fullRun("production", a, 9),
        {
          environment: "dev",
          sha: b,
          run: 2,
          job: dev("cire_host"),
          states: ["failure", "in_progress"],
        },
        ...fullRun("dev", a, 1),
      ]);
      const held = await runReleasePlan({ env: env(b), fetch: failed.fetch, cwd: repo });
      expect(parseOutputs(held.outputs).cire_host).toBe("false");
      expect(parseOutputs(held.outputs).any).toBe("false");
      expect(held.summary).toContain("held back");
      expect(held.summary).toContain("cire/host/src/App.tsx");

      // Dev deploys B on a later push; the next release ships it.
      const fixed = fakeGitHub([
        ...fullRun("production", a, 1),
        { environment: "dev", sha: b, run: 3, job: dev("cire_host"), states: ["success"] },
        {
          environment: "dev",
          sha: b,
          run: 2,
          job: dev("cire_host"),
          states: ["failure", "in_progress"],
        },
        ...fullRun("dev", a, 1),
      ]);
      const shipped = await runReleasePlan({ env: env(b), fetch: fixed.fetch, cwd: repo });
      expect(parseOutputs(shipped.outputs).cire_host).toBe("true");
    });
  });

  test("a release waiting behind another still ships what dev ran, after dev has moved on", async () => {
    await withRepo(async (repo) => {
      // The release commit is B. By the time its plan runs, dev has already
      // deployed C, a later change to the same surface. Dev did run B's
      // content, in an earlier record, and that is enough.
      const a = await commit(repo, { "cire/host/src/App.tsx": "1" });
      const b = await commit(repo, { "cire/host/src/App.tsx": "2" });
      const c = await commit(repo, { "cire/host/src/App.tsx": "3" });
      const github = fakeGitHub([
        ...fullRun("production", a, 1),
        { environment: "dev", sha: c, run: 3, job: dev("cire_host"), states: ["success"] },
        { environment: "dev", sha: b, run: 2, job: dev("cire_host"), states: ["success"] },
        ...fullRun("dev", a, 1),
      ]);

      const result = await runReleasePlan({ env: env(b), fetch: github.fetch, cwd: repo });
      expect(parseOutputs(result.outputs).cire_host).toBe("true");
      expect(result.summary).toContain(`dev ran this content at ${b.slice(0, 7)}`);
    });
  });

  test("dev on an older commit with the same content for the surface is enough", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "cire/host/src/App.tsx": "1", "osn/api/src/index.ts": "1" });
      const b = await commit(repo, { "cire/host/src/App.tsx": "2" });
      const c = await commit(repo, { "osn/api/src/index.ts": "2" });
      const github = fakeGitHub([
        ...fullRun("production", a, 1),
        { environment: "dev", sha: c, run: 3, job: dev("osn_api"), states: ["success"] },
        { environment: "dev", sha: b, run: 2, job: dev("cire_host"), states: ["success"] },
        ...fullRun("dev", a, 1),
      ]);

      const outputs = parseOutputs(
        (await runReleasePlan({ env: env(c), fetch: github.fetch, cwd: repo })).outputs,
      );
      expect(outputs.cire_host).toBe("true");
      expect(outputs.osn_api).toBe("true");
    });
  });

  test("zap waits for its dev deploy, as every surface does", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "zap/api/src/index.ts": "1" });
      const b = await commit(repo, { "zap/api/src/index.ts": "2" });
      const records = [...fullRun("production", a, 1), ...fullRun("dev", a, 1)];

      const held = await runReleasePlan({
        env: env(b),
        fetch: fakeGitHub(records).fetch,
        cwd: repo,
      });
      expect(parseOutputs(held.outputs).zap_api).toBe("false");
      expect(held.decisions.find((d) => d.key === "zap_api")?.status).toBe("held back");

      const shipped = await runReleasePlan({
        env: env(b),
        fetch: fakeGitHub([
          { environment: "dev", sha: b, run: 2, job: dev("zap_api"), states: ["success"] },
          ...records,
        ]).fetch,
        cwd: repo,
      });
      expect(parseOutputs(shipped.outputs).zap_api).toBe("true");
    });
  });

  test("force ships what it names, whatever production and dev run, and a stack surface's whole stack", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "cire/host/src/App.tsx": "1" });
      const github = fakeGitHub([...fullRun("production", a, 1)]);

      const result = await runReleasePlan({
        env: env(a, { SURFACES: "cire_host", FORCE: "true" }),
        fetch: github.fetch,
        cwd: repo,
      });
      const outputs = parseOutputs(result.outputs);
      expect(outputs.cire_host).toBe("true");
      expect(
        Object.entries(outputs)
          .filter(([, v]) => v === "true")
          .map(([k]) => k),
      ).toEqual([
        "cire_api",
        "cire_invites",
        "cire_host",
        "cire_vendor",
        "cire_landing",
        "stack_cire",
        "any",
        "any_stack",
      ]);
      expect(outputs).toMatchObject({ stack_cire: "true", stack_musubi: "false" });
      expect(github.calls.some((call) => call.includes("environment=dev"))).toBe(false);
    });
  });
});

// ── after a failed smoke check ──────────────────────────────────────────────
//
// scripts/smoke-check.ts fails the deploy job when the new Worker answers
// wrongly, after rolling it back. GitHub then gives the job's Deployment
// record a `failure` status where a deploy that stayed up gets `success`.
// The statuses below are the sequence such a job leaves.

describe("a surface whose smoke check failed", () => {
  const SMOKE_FAILED = ["failure", "in_progress", "queued", "waiting"];

  test("production rolled back: the next release ships the surface again, from the last good commit", async () => {
    await withRepo(async (repo) => {
      // A runs in production. The release of B deployed osn-api, its smoke
      // check failed and the Worker went back to A. C changes only docs.
      const a = await commit(repo, { "osn/api/src/index.ts": "1" });
      const b = await commit(repo, { "osn/api/src/index.ts": "2" });
      const c = await commit(repo, { "README.md": "docs" });
      const github = fakeGitHub([
        {
          environment: "production-records",
          sha: b,
          run: RECORD_RUN_OFFSET + 2,
          job: prod("osn_api"),
          states: SMOKE_FAILED,
        },
        ...fullRun("production", a, 1),
        { environment: "dev", sha: b, run: 2, job: dev("osn_api"), states: ["success"] },
        ...fullRun("dev", a, 1),
      ]);

      const result = await runReleasePlan({ env: env(c), fetch: github.fetch, cwd: repo });
      const outputs = parseOutputs(result.outputs);
      expect(outputs.osn_api).toBe("true");
      expect(outputs.any).toBe("true");
      const osn = result.decisions.find((d) => d.key === "osn_api");
      expect(osn?.production).toBe(a);
      expect(osn?.reason).toContain("osn/api/src/index.ts changed");
    });
  });

  test("dev rolled back: production holds the change back until dev deploys it and its check passes", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "cire/api/src/index.ts": "1" });
      const b = await commit(repo, { "cire/api/src/index.ts": "2" });
      const records = [
        ...fullRun("production", a, 1),
        { environment: "dev" as const, sha: b, run: 2, job: dev("cire_api"), states: SMOKE_FAILED },
        ...fullRun("dev", a, 1),
      ];

      const held = await runReleasePlan({
        env: env(b),
        fetch: fakeGitHub(records).fetch,
        cwd: repo,
      });
      expect(parseOutputs(held.outputs).cire_api).toBe("false");
      expect(held.decisions.find((d) => d.key === "cire_api")?.status).toBe("held back");

      const passed = await runReleasePlan({
        env: env(b),
        fetch: fakeGitHub([
          { environment: "dev", sha: b, run: 3, job: dev("cire_api"), states: ["success"] },
          ...records,
        ]).fetch,
        cwd: repo,
      });
      expect(parseOutputs(passed.outputs).cire_api).toBe("true");
    });
  });
});

// ── reading Deployment records ──────────────────────────────────────────────

describe("lastDeployed", () => {
  test("takes the newest record with a success status, per surface", async () => {
    const github = fakeGitHub([
      {
        environment: "production-records",
        sha: "c3",
        run: 3,
        job: prod("osn_api"),
        states: ["error"],
      },
      {
        environment: "production-records",
        sha: "b2",
        run: 2,
        job: prod("osn_api"),
        states: ["success", "waiting"],
      },
      {
        environment: "production-records",
        sha: "a1",
        run: 1,
        job: prod("osn_api"),
        states: ["success"],
      },
      {
        environment: "production-records",
        sha: "a1",
        run: 1,
        job: prod("cire_api"),
        states: ["success"],
      },
    ]);
    const found = await lastDeployed(reader(github), "production", ["osn_api", "cire_api"]);
    expect(Object.fromEntries(found)).toEqual({ osn_api: "b2", cire_api: "a1" });
  });

  test("counts a success that a later status superseded", async () => {
    const github = fakeGitHub([
      {
        environment: "production-records",
        sha: "b2",
        run: 2,
        job: prod("osn_api"),
        states: ["inactive", "success"],
      },
    ]);
    expect(
      Object.fromEntries(await lastDeployed(reader(github), "production", ["osn_api"])),
    ).toEqual({
      osn_api: "b2",
    });
  });

  test("ignores records made by jobs that deploy no surface, and jobs of the other tier", async () => {
    const github = fakeGitHub([
      {
        environment: "production",
        sha: "x9",
        run: 9,
        job: "Build + deploy osn-landing",
        states: ["success"],
      },
      {
        environment: "production",
        sha: "x8",
        run: 8,
        job: "Set OSN_PAIRWISE_SALT on production",
        states: ["success"],
      },
      { environment: "production", sha: "x7", run: 7, job: dev("osn_api"), states: ["success"] },
      {
        environment: "production-records",
        sha: "a1",
        run: 1,
        job: prod("osn_api"),
        states: ["success"],
      },
    ]);
    expect(
      Object.fromEntries(await lastDeployed(reader(github), "production", ["osn_api"])),
    ).toEqual({
      osn_api: "a1",
    });
  });

  test("ignores a record whose run is gone", async () => {
    const github = fakeGitHub(
      [
        {
          environment: "production-records",
          sha: "b2",
          run: 2,
          job: prod("osn_api"),
          states: ["success"],
        },
        {
          environment: "production-records",
          sha: "a1",
          run: 1,
          job: prod("osn_api"),
          states: ["success"],
        },
      ],
      { goneRuns: [2] },
    );
    expect(
      Object.fromEntries(await lastDeployed(reader(github), "production", ["osn_api"])),
    ).toEqual({
      osn_api: "a1",
    });
  });

  test("stops reading once every wanted surface is found", async () => {
    const records: FixtureRecord[] = [
      {
        environment: "production-records",
        sha: "b2",
        run: 2,
        job: prod("osn_api"),
        states: ["success"],
      },
      ...Array.from({ length: 150 }, (_, i) => ({
        environment: "production" as const,
        sha: `old${i}`,
        run: 100 + i,
        job: prod("osn_api"),
        states: ["success"],
      })),
    ];
    const github = fakeGitHub(records);
    await lastDeployed(reader(github), "production", ["osn_api"], { batch: 1 });
    expect(github.calls.filter((call) => call.includes("/statuses"))).toHaveLength(1);
    expect(github.calls.filter((call) => call.includes("page=2"))).toHaveLength(0);
  });

  test("gives up after maxRecords and reports the surface as not found", async () => {
    const github = fakeGitHub(
      Array.from({ length: 250 }, (_, i) => ({
        environment: "production-records" as const,
        sha: `s${i}`,
        run: i + 1,
        job: prod("osn_api"),
        states: ["error"],
      })),
    );
    const found = await lastDeployed(reader(github), "production", ["osn_api"], {
      maxRecords: 120,
    });
    expect(found.size).toBe(0);
    expect(github.calls.filter((call) => call.includes("/statuses"))).toHaveLength(120);
    expect(github.calls.filter((call) => call.includes("page=3"))).toHaveLength(0);
  });

  test("reads each run's job names once", async () => {
    const github = fakeGitHub(fullRun("production", "a1", 1));
    const found = await lastDeployed(
      reader(github),
      "production",
      PRODUCTION_SURFACES.map((s) => s.key),
    );
    expect(found.size).toBe(PRODUCTION_SURFACES.length);
    // Every surface's record is its record job's, all in one run.
    expect(github.calls.filter((call) => call.includes("/jobs"))).toHaveLength(1);
  });

  test("RP1: a surface its stack deploys, site or API, is read from production-records by its record job, never from production", async () => {
    const record = {
      sha: "b2",
      run: 7,
      job: prod("musubi_landing"),
      states: ["success"],
    } as const;
    const inProduction = fakeGitHub([{ ...record, environment: "production" }]);
    expect(
      Object.fromEntries(
        await lastDeployed(reader(inProduction), "production", ["musubi_landing"]),
      ),
    ).toEqual({});
    const inRecords = fakeGitHub([{ ...record, environment: "production-records" }]);
    expect(
      Object.fromEntries(await lastDeployed(reader(inRecords), "production", ["musubi_landing"])),
    ).toEqual({ musubi_landing: "b2" });
    expect(inRecords.calls.some((call) => call.includes("environment=production-records"))).toBe(
      true,
    );
    // An API Worker's record is its record job's there too, and never one in production.
    const api = fakeGitHub([
      { ...record, job: prod("osn_api"), environment: "production-records" },
    ]);
    expect(Object.fromEntries(await lastDeployed(reader(api), "production", ["osn_api"]))).toEqual({
      osn_api: "b2",
    });
    const apiInProduction = fakeGitHub([
      { ...record, job: prod("osn_api"), environment: "production" },
    ]);
    expect(
      Object.fromEntries(await lastDeployed(reader(apiInProduction), "production", ["osn_api"])),
    ).toEqual({});
  });

  test("RP2: a production-records record counts only from a production-release.yml run on main in this repository", async () => {
    const record = {
      environment: "production-records",
      sha: "b2",
      run: 7,
      job: prod("musubi_landing"),
      states: ["success"],
    } as const;
    for (const origin of [
      { path: WORKFLOW_FILE.dev },
      { path: ".github/workflows/other.yml" },
      { branch: "feature" },
      { headRepository: "someone/fork" },
    ]) {
      const github = fakeGitHub([record], { origins: { 7: origin } });
      expect({
        origin,
        found: Object.fromEntries(
          await lastDeployed(reader(github), "production", ["musubi_landing"]),
        ),
      }).toEqual({ origin, found: {} });
    }
  });

  test("findDeployed keeps walking past records accept refuses, and reports the newest it saw", async () => {
    const github = fakeGitHub([
      { environment: "dev", sha: "c3", run: 3, job: dev("cire_host"), states: ["success"] },
      { environment: "dev", sha: "b2", run: 2, job: dev("cire_host"), states: ["success"] },
      { environment: "dev", sha: "a1", run: 1, job: dev("cire_host"), states: ["success"] },
    ]);
    const found = await findDeployed(reader(github), "dev", ["cire_host"], {
      accept: (_, sha) => sha === "b2",
      batch: 1,
    });
    expect(Object.fromEntries(found.accepted)).toEqual({ cire_host: "b2" });
    expect(Object.fromEntries(found.newest)).toEqual({ cire_host: "c3" });
    // It stopped at b2: a1's statuses were never read.
    expect(github.calls.filter((call) => call.includes("/statuses"))).toHaveLength(2);
  });

  test("findDeployed with nothing acceptable still names the newest", async () => {
    const github = fakeGitHub([
      { environment: "dev", sha: "c3", run: 3, job: dev("cire_host"), states: ["success"] },
    ]);
    const found = await findDeployed(reader(github), "dev", ["cire_host"], { accept: () => false });
    expect(found.accepted.size).toBe(0);
    expect(found.newest.get("cire_host")).toBe("c3");
  });

  test("an empty wish list reads nothing", async () => {
    const github = fakeGitHub(fullRun("production", "a1", 1));
    expect((await lastDeployed(reader(github), "production", [])).size).toBe(0);
    expect(github.calls).toHaveLength(0);
  });
});

// ── which records count ─────────────────────────────────────────────────────

// Anyone who can write Deployments can create a record and point its status at
// any job. Each of these is a record that claims more than the run it links
// shows; each must be passed over for the older, true one.
describe("a record counts only when the run it links bears it out", () => {
  const truth: FixtureRecord = {
    environment: "production-records",
    sha: "a1",
    run: 1,
    job: prod("osn_api"),
    states: ["success"],
  };
  const claim = (overrides: Partial<FixtureRecord>): FixtureRecord => ({
    environment: "production-records",
    sha: "b2",
    run: 2,
    job: prod("osn_api"),
    states: ["success"],
    ...overrides,
  });
  const found = async (github: FakeGitHub, environment: "production" | "dev" = "production") =>
    Object.fromEntries(
      await lastDeployed(reader(github), environment, [
        environment === "production" ? "osn_api" : "cire_host",
      ]),
    );

  test("the linked job ran on another commit", async () => {
    const github = fakeGitHub([claim({ jobSha: "a1" }), truth]);
    expect(await found(github)).toEqual({ osn_api: "a1" });
  });

  test("the linked job did not succeed", async () => {
    for (const conclusion of ["failure", "cancelled", null]) {
      const github = fakeGitHub([claim({ conclusion }), truth]);
      expect(await found(github)).toEqual({ osn_api: "a1" });
    }
  });

  test("the run is another workflow's, another branch's, or a fork's", async () => {
    const origins = [
      { path: ".github/workflows/ci.yml" },
      { branch: "feature" },
      { branch: null },
      { headRepository: "someone/osn" },
      { headRepository: null },
    ];
    for (const origin of origins) {
      const github = fakeGitHub([claim({}), truth], { origins: { 2: origin } });
      expect(await found(github)).toEqual({ osn_api: "a1" });
    }
  });

  test("production takes only production-release.yml's records", async () => {
    const github = fakeGitHub([claim({}), truth], {
      origins: { 2: { path: WORKFLOW_FILE.dev } },
    });
    expect(await found(github)).toEqual({ osn_api: "a1" });
  });

  test("dev takes only deploy.yml's records", async () => {
    const devTruth = { ...truth, environment: "dev" as const, job: dev("cire_host") };
    const github = fakeGitHub([{ ...devTruth, sha: "b2", run: 2 }, devTruth], {
      origins: { 2: { path: WORKFLOW_FILE.production } },
    });
    expect(await found(github, "dev")).toEqual({ cire_host: "a1" });
  });

  test("a dev stack job's record counts only when its deploy step succeeded", async () => {
    // A dev stack job that finds its commit older than one the stack already
    // passed at succeeds without deploying; its record claims a deploy that
    // never ran.
    for (const deployStep of ["skipped", "failure", null]) {
      const github = fakeGitHub([
        {
          environment: "dev",
          sha: "b2",
          run: 2,
          job: stackJob("cire", "dev"),
          states: ["success"],
          deployStep,
        },
        {
          environment: "dev",
          sha: "a1",
          run: 1,
          job: stackJob("cire", "dev"),
          states: ["success"],
        },
      ]);
      const { accepted } = await findDeployed(reader(github), "dev", [stackRecordKey("cire")]);
      expect(Object.fromEntries(accepted)).toEqual({ stack_cire: "a1" });
    }
  });

  test("deploysTier needs the workflow, main and this repository together", () => {
    const origin = {
      path: WORKFLOW_FILE.production,
      headBranch: "main",
      headRepository: REPO,
      repository: REPO,
    };
    expect(deploysTier(origin, "production")).toBe(true);
    expect(deploysTier(origin, "dev")).toBe(false);
    expect(deploysTier({ ...origin, repository: "", headRepository: "" }, "production")).toBe(
      false,
    );
    expect(deploysTier(undefined, "production")).toBe(false);
  });

  test("a forged record cannot keep a changed surface out of a release", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "osn/api/src/index.ts": "1" });
      const b = await commit(repo, { "osn/api/src/index.ts": "2" });
      // The forged record claims production already runs B, linking a job of
      // a pull-request run made from a fork's own `main` branch.
      const github = fakeGitHub(
        [
          {
            environment: "production-records",
            sha: b,
            run: 9,
            job: prod("osn_api"),
            states: ["success"],
          },
          ...fullRun("production", a, 1),
          { environment: "dev", sha: b, run: 2, job: dev("osn_api"), states: ["success"] },
          ...fullRun("dev", a, 1),
        ],
        { origins: { 9: { headRepository: "someone/osn" } } },
      );
      const outputs = parseOutputs(
        (await runReleasePlan({ env: env(b), fetch: github.fetch, cwd: repo })).outputs,
      );
      expect(outputs.osn_api).toBe("true");
    });
  });

  test("a dev record at a commit off main, as a run from a tag named main leaves, cannot carry a change past the dev gate", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "cire/host/src/App.tsx": "1" });
      const b = await commit(repo, { "cire/host/src/App.tsx": "2" });
      await git(repo, "checkout", "-q", "-b", "side");
      const offMain = await commit(repo, { "README.md": "tagged" });
      await git(repo, "checkout", "-q", "main");
      // GitHub reports a run from a tag as on a branch of the tag's name, so
      // this record's run passes as main's; its commit builds the organiser
      // portal from B's content, but main never held it. Dev's deploy of B
      // itself failed.
      const github = fakeGitHub([
        { environment: "dev", sha: offMain, run: 3, job: dev("cire_host"), states: ["success"] },
        ...fullRun("production", a, 1),
        ...fullRun("dev", a, 1),
      ]);
      const result = await runReleasePlan({ env: env(b), fetch: github.fetch, cwd: repo });
      expect(parseOutputs(result.outputs).cire_host).toBe("false");
      expect(result.summary).toContain("held back");
    });
  });

  test("a forged dev record cannot carry a change past the dev gate", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "cire/host/src/App.tsx": "1" });
      const b = await commit(repo, { "cire/host/src/App.tsx": "2" });
      // Dev's deploy of B failed; the forged record claims it succeeded,
      // linking a job that really ran on A.
      const github = fakeGitHub([
        ...fullRun("production", a, 1),
        {
          environment: "dev",
          sha: b,
          run: 1,
          job: dev("cire_host"),
          states: ["success"],
          jobSha: a,
        },
        ...fullRun("dev", a, 1),
      ]);
      const result = await runReleasePlan({ env: env(b), fetch: github.fetch, cwd: repo });
      expect(parseOutputs(result.outputs).cire_host).toBe("false");
      expect(result.summary).toContain("held back");
    });
  });
});

describe("how far the walk reads", () => {
  test("a record made by an earlier attempt of a re-run run still counts", async () => {
    // Attempt 2 re-ran only the failed jobs; osn-api's successful deploy is in
    // attempt 1, which GitHub lists only with filter=all.
    const github = fakeGitHub([
      {
        environment: "production-records",
        sha: "b2",
        run: 5,
        attempt: 2,
        job: prod("cire_api"),
        states: ["success"],
      },
      {
        environment: "production-records",
        sha: "b2",
        run: 5,
        attempt: 1,
        job: prod("osn_api"),
        states: ["success"],
      },
      {
        environment: "production-records",
        sha: "a1",
        run: 1,
        job: prod("osn_api"),
        states: ["success"],
      },
    ]);
    expect(
      Object.fromEntries(await lastDeployed(reader(github), "production", ["osn_api"])),
    ).toEqual({ osn_api: "b2" });
  });

  test("the default cap is 300 records, three pages, then the surface is not found", async () => {
    const github = fakeGitHub([
      ...Array.from({ length: 300 }, (_, i) => ({
        environment: "production-records" as const,
        sha: `s${i}`,
        run: i + 10,
        job: prod("cire_api"),
        states: ["error"],
      })),
      {
        environment: "production-records",
        sha: "a1",
        run: 1,
        job: prod("osn_api"),
        states: ["success"],
      },
    ]);
    const found = await lastDeployed(reader(github), "production", ["osn_api"]);
    expect(found.size).toBe(0);
    const pages = github.calls.filter((call) => call.includes("/deployments?"));
    expect(pages).toHaveLength(3);
    expect(github.calls.filter((call) => call.includes("/statuses"))).toHaveLength(300);
  });

  test("a held surface does not cost a status read for every record up to the cap", async () => {
    // Dev's newest record for cire-host has other content, and so does every
    // record after it. Once the newest is known, a record `accept` refuses by
    // its commit alone is skipped without reading its statuses.
    const github = fakeGitHub([
      { environment: "dev", sha: "c3", run: 3, job: dev("cire_host"), states: ["success"] },
      ...Array.from({ length: 150 }, (_, i) => ({
        environment: "dev" as const,
        sha: `old${i}`,
        run: 100 + i,
        job: dev(i % 2 === 0 ? "cire_host" : "osn_api"),
        states: ["success"],
      })),
    ]);
    const found = await findDeployed(reader(github), "dev", ["cire_host"], {
      accept: (_, sha) => sha === "never",
      batch: 1,
    });
    expect(found.accepted.size).toBe(0);
    expect(found.newest.get("cire_host")).toBe("c3");
    expect(github.calls.filter((call) => call.includes("/statuses"))).toHaveLength(1);
    // Every page up to the cap is still listed: a matching record may be on any.
    expect(github.calls.filter((call) => call.includes("/deployments?"))).toHaveLength(2);
  });

  test("a skipped record is read after all when accept would take its commit", async () => {
    const github = fakeGitHub([
      { environment: "dev", sha: "c3", run: 3, job: dev("cire_host"), states: ["success"] },
      { environment: "dev", sha: "x0", run: 4, job: dev("cire_host"), states: ["success"] },
      { environment: "dev", sha: "b2", run: 2, job: dev("cire_host"), states: ["success"] },
    ]);
    const found = await findDeployed(reader(github), "dev", ["cire_host"], {
      accept: (_, sha) => sha === "b2",
      batch: 1,
    });
    expect(Object.fromEntries(found.accepted)).toEqual({ cire_host: "b2" });
    expect(github.calls.filter((call) => call.includes("/statuses"))).toHaveLength(2);
  });
});

describe("restReader", () => {
  test("sends the token and the API version, and names the environment", async () => {
    const seen: { url: string; headers: Headers }[] = [];
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(input), headers: new Headers(init?.headers) });
      return new Response("[]", { status: 200 });
    }) as unknown as typeof fetch;
    await restReader({ fetch: fetcher, token: "t0k", repository: REPO, apiUrl: API }).deployments(
      "production",
      2,
    );
    expect(seen[0]?.url).toBe(
      `${API}/repos/${REPO}/deployments?environment=production&per_page=100&page=2`,
    );
    expect(seen[0]?.headers.get("authorization")).toBe("Bearer t0k");
    expect(seen[0]?.headers.get("x-github-api-version")).toBe("2022-11-28");
  });

  test("throws on an error answer, naming the status", async () => {
    const fetcher = (async () => new Response("boom", { status: 502 })) as unknown as typeof fetch;
    const r = restReader({ fetch: fetcher, token: "t", repository: REPO, apiUrl: API });
    await expect(r.deployments("production", 1)).rejects.toThrow(/502/);
    await expect(r.statuses(1)).rejects.toThrow(/502/);
    await expect(r.jobs(1)).rejects.toThrow(/502/);
    await expect(r.origin(1)).rejects.toThrow(/502/);
  });

  // Each of these, read as "no records", would ship every surface with a
  // plausible reason: the fail-open the planner exists to refuse.
  test("a missing deployments list is an error, not an empty one", async () => {
    const fetcher = (async () =>
      new Response('{"message":"Not Found"}', { status: 404 })) as unknown as typeof fetch;
    const r = restReader({ fetch: fetcher, token: "t", repository: REPO, apiUrl: API });
    await expect(r.deployments("production", 1)).rejects.toThrow(/404/);
    await expect(r.statuses(1)).rejects.toThrow(/404/);
  });

  test("an answer of the wrong shape is an error", async () => {
    const answering = (body: unknown) =>
      restReader({
        fetch: (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch,
        token: "t",
        repository: REPO,
        apiUrl: API,
      });
    await expect(answering({ deployments: [] }).deployments("production", 1)).rejects.toThrow(
      /list of deployments/,
    );
    await expect(answering([{ sha: "a1" }]).deployments("production", 1)).rejects.toThrow(
      /numeric `id`/,
    );
    await expect(answering([{ log_url: "x" }]).statuses(1)).rejects.toThrow(/`state`/);
    await expect(answering({ jobs: "none" }).jobs(1)).rejects.toThrow(/list of jobs/);
    await expect(answering({ jobs: [{ id: 1, name: "j" }] }).jobs(1)).rejects.toThrow(/head_sha/);
    await expect(answering({ id: 1 }).origin(1)).rejects.toThrow(/`path`/);
  });

  test("a run that is gone has no jobs and no origin", async () => {
    const fetcher = (async () =>
      new Response('{"message":"Not Found"}', { status: 404 })) as unknown as typeof fetch;
    const r = restReader({ fetch: fetcher, token: "t", repository: REPO, apiUrl: API });
    expect((await r.jobs(1)).size).toBe(0);
    expect(await r.origin(1)).toBeUndefined();
  });

  test("reads a run's origin", async () => {
    const fetcher = (async () =>
      new Response(
        JSON.stringify({
          path: ".github/workflows/deploy.yml",
          head_branch: "main",
          head_repository: { full_name: "fork/osn" },
          repository: { full_name: REPO },
        }),
      )) as unknown as typeof fetch;
    const origin = await restReader({
      fetch: fetcher,
      token: "t",
      repository: REPO,
      apiUrl: API,
    }).origin(7);
    expect(origin).toEqual({
      path: ".github/workflows/deploy.yml",
      headBranch: "main",
      headRepository: "fork/osn",
      repository: REPO,
    });
  });

  test("reads every page of a run's jobs, every attempt", async () => {
    const seen: string[] = [];
    const jobs = Array.from({ length: 130 }, (_, i) => ({
      id: i + 1,
      name: `job ${i + 1}`,
      head_sha: "a1",
      conclusion: "success",
    }));
    const fetcher = (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      seen.push(url.search);
      const page = Number(url.searchParams.get("page"));
      return new Response(
        JSON.stringify({ total_count: 130, jobs: jobs.slice((page - 1) * 100, page * 100) }),
      );
    }) as unknown as typeof fetch;
    const names = await restReader({
      fetch: fetcher,
      token: "t",
      repository: REPO,
      apiUrl: API,
    }).jobs(7);
    expect(names.size).toBe(130);
    expect(names.get(130)).toEqual({
      name: "job 130",
      headSha: "a1",
      conclusion: "success",
      steps: [],
    });
    expect(seen.every((search) => search.includes("filter=all"))).toBe(true);
  });

  test("reads each job's steps: a step still running has no conclusion, and a queued job's list may be absent or null", async () => {
    const jobs = [
      {
        id: 1,
        name: "running",
        head_sha: "a1",
        conclusion: null,
        steps: [
          { name: "Deploy the cire stack", conclusion: "success" },
          { name: "Smoke check cire/api, rolling back on failure", conclusion: null },
        ],
      },
      { id: 2, name: "queued", head_sha: "a1", conclusion: null, steps: null },
      { id: 3, name: "older payload", head_sha: "a1", conclusion: "success" },
    ];
    const fetcher = (async () =>
      new Response(JSON.stringify({ total_count: 3, jobs }))) as unknown as typeof fetch;
    const read = await restReader({
      fetch: fetcher,
      token: "t",
      repository: REPO,
      apiUrl: API,
    }).jobs(7);
    expect(read.get(1)?.steps).toEqual([
      { name: "Deploy the cire stack", conclusion: "success" },
      { name: "Smoke check cire/api, rolling back on failure", conclusion: null },
    ]);
    expect(read.get(2)?.steps).toEqual([]);
    expect(read.get(3)?.steps).toEqual([]);
  });

  test("a job's steps of the wrong shape are an error", async () => {
    for (const steps of ["Deploy the cire stack", [{ conclusion: "success" }], [null]]) {
      const fetcher = (async () =>
        new Response(
          JSON.stringify({
            total_count: 1,
            jobs: [{ id: 1, name: "job", head_sha: "a1", conclusion: "success", steps }],
          }),
        )) as unknown as typeof fetch;
      const reading = restReader({
        fetch: fetcher,
        token: "t",
        repository: REPO,
        apiUrl: API,
      }).jobs(7);
      await expect(reading).rejects.toThrow(TypeError);
    }
  });
});

// ── the decision ────────────────────────────────────────────────────────────

describe("parseRequest", () => {
  test("empty means every surface, and force defaults off", () => {
    expect(parseRequest(undefined, undefined)).toEqual({
      surfaces: PRODUCTION_SURFACES.map((s) => s.key),
      force: false,
    });
    expect(parseRequest("", "")).toEqual({
      surfaces: PRODUCTION_SURFACES.map((s) => s.key),
      force: false,
    });
  });

  test("takes a comma or space separated list, once each, in map order", () => {
    expect(parseRequest("zap_api, zap_api", "false").surfaces).toEqual(["zap_api"]);
    expect(parseRequest("osn_api, zap_api osn_api", "false").surfaces).toEqual([
      "osn_api",
      "billing_api",
      "osn_social",
      "musubi_landing",
      "zap_api",
    ]);
  });

  test("RP5: naming a surface a production stack deploys asks for every surface that stack deploys, and nothing else", () => {
    expect(parseRequest("cire_host", "").surfaces).toEqual([
      "cire_api",
      "cire_invites",
      "cire_host",
      "cire_vendor",
      "cire_landing",
    ]);
    expect(parseRequest("musubi_landing", "").surfaces).toEqual([
      "osn_api",
      "billing_api",
      "osn_social",
      "musubi_landing",
    ]);
    expect(parseRequest("osn_api", "").surfaces).toEqual([
      "osn_api",
      "billing_api",
      "osn_social",
      "musubi_landing",
    ]);
    expect(parseRequest("billing_api", "").surfaces).toEqual([
      "osn_api",
      "billing_api",
      "osn_social",
      "musubi_landing",
    ]);
    expect(parseRequest("zap_api", "").surfaces).toEqual(["zap_api"]);
  });

  test("refuses a name that is not a surface, listing the real ones", () => {
    expect(() => parseRequest("cire-api", "")).toThrow(/cire-api.*cire_api/s);
  });

  test("force is true or false, nothing else", () => {
    expect(parseRequest("", "true").force).toBe(true);
    expect(() => parseRequest("", "yes")).toThrow(/FORCE/);
  });

  test("force with no surfaces named forces every surface, rollbacks included", () => {
    const request = parseRequest("", "true");
    expect(request.surfaces).toEqual(PRODUCTION_SURFACES.map((s) => s.key));
    const decisions = changedSurfaces({
      head,
      request,
      production: new Map(PRODUCTION_SURFACES.map((s) => [s.key, base])),
      diff: () => [],
      productionIsNewer: () => true,
    });
    expect(decisions.every((d) => d.ship && d.reason.includes("forced"))).toBe(true);
  });
});

const head = "f".repeat(40);
const base = "a".repeat(40);

function decide(
  files: readonly string[] | undefined,
  options: {
    production?: Map<SurfaceKey, string>;
    surfaces?: SurfaceKey[];
    force?: boolean;
    productionIsNewer?: boolean;
  } = {},
): PlanDecision[] {
  return changedSurfaces({
    head,
    request: {
      surfaces: options.surfaces ?? PRODUCTION_SURFACES.map((s) => s.key),
      force: options.force ?? false,
    },
    production: options.production ?? new Map(PRODUCTION_SURFACES.map((s) => [s.key, base])),
    diff: () => files,
    productionIsNewer: () => options.productionIsNewer ?? false,
  });
}

/** Each production stack's own change, with its last record at `base` unless told otherwise. */
function stacksFor(
  files: readonly string[] | undefined,
  options: {
    production?: Map<RecordKey, string>;
    surfaces?: SurfaceKey[];
    force?: boolean;
    productionIsNewer?: boolean;
  } = {},
): StackChange[] {
  return changedStacks({
    head,
    request: {
      surfaces: options.surfaces ?? PRODUCTION_SURFACES.map((s) => s.key),
      force: options.force ?? false,
    },
    production:
      options.production ?? new Map(PRODUCTION_STACKS.map((s) => [stackRecordKey(s.key), base])),
    diff: () => files,
    productionIsNewer: () => options.productionIsNewer ?? false,
  });
}

const shipping = (decisions: readonly PlanDecision[]) =>
  decisions.filter((d) => d.ship).map((d) => d.key);

describe("changedSurfaces", () => {
  test("ships what changed since each surface's production commit", () => {
    expect(shipping(decide(["osn/api/src/index.ts", "README.md"]))).toEqual(["osn_api"]);
  });

  test("a shared path ships everything", () => {
    expect(shipping(decide(["bun.lock"]))).toEqual(PRODUCTION_SURFACES.map((s) => s.key));
    expect(shipping(decide([".github/workflows/production-release.yml"]))).toEqual(
      PRODUCTION_SURFACES.map((s) => s.key),
    );
  });

  test("the dev workflow is not a production input", () => {
    expect(shipping(decide([".github/workflows/deploy.yml"]))).toEqual([]);
  });

  test("a surface with no production record ships", () => {
    const decisions = decide([], { production: new Map() });
    expect(shipping(decisions)).toEqual(PRODUCTION_SURFACES.map((s) => s.key));
    expect(decisions[0]?.reason).toContain("no successful production deployment");
  });

  test("a production commit git cannot compare ships the surface", () => {
    const decisions = decide(undefined);
    expect(shipping(decisions)).toEqual(PRODUCTION_SURFACES.map((s) => s.key));
    expect(decisions[0]?.reason).toContain("cannot compare");
  });

  test("production already on the release commit is unchanged, without a diff", () => {
    const decisions = decide(undefined, {
      production: new Map([["osn_api", head]]),
      surfaces: ["osn_api"],
    });
    expect(shipping(decisions)).toEqual([]);
    expect(decisions.find((d) => d.key === "osn_api")?.reason).toContain("production already runs");
  });

  test("production on a newer commit is not rolled back", () => {
    const decisions = decide(["osn/api/src/index.ts"], { productionIsNewer: true });
    expect(shipping(decisions)).toEqual([]);
    expect(decisions.find((d) => d.key === "osn_api")?.status).toBe("production is newer");
  });

  test("a surface left out of the request does not ship", () => {
    const decisions = decide(["bun.lock"], { surfaces: ["cire_api"] });
    expect(shipping(decisions)).toEqual(["cire_api"]);
    expect(decisions.find((d) => d.key === "osn_api")?.status).toBe("not requested");
  });

  test("force ships the request without looking at the diff, and may roll back", () => {
    expect(shipping(decide([], { force: true, surfaces: ["osn_api"] }))).toEqual(["osn_api"]);
    expect(
      shipping(decide([], { force: true, surfaces: ["osn_api"], productionIsNewer: true })),
    ).toEqual(["osn_api"]);
  });
});

describe("applyDevGate", () => {
  const files = new Map<string, readonly string[] | undefined>([
    ["same", ["README.md", ".github/workflows/deploy.yml"]],
    ["behind", ["cire/host/src/App.tsx"]],
    ["behind-shared", ["bun.lock"]],
  ]);
  const devRecords = (
    accepted: [SurfaceKey, string][],
    newest: [SurfaceKey, string][] = accepted,
  ) => ({
    accepted: new Map(accepted),
    newest: new Map(newest),
  });
  const gate = (decisions: PlanDecision[], commits: ReturnType<typeof devRecords>, force = false) =>
    applyDevGate({ decisions, dev: commits, diff: (from) => files.get(from), force });

  test("wants dev records for every shipping surface, and none when forced", () => {
    const decisions = decide(["cire/host/src/App.tsx", "zap/api/x.ts"]);
    expect(devGateWanted(decisions, false)).toEqual(["cire_host", "zap_api"]);
    expect(devGateWanted(decisions, true)).toEqual([]);
  });

  test("passes a surface with a dev deployment built from the same content", () => {
    const out = gate(decide(["cire/host/src/App.tsx"]), devRecords([["cire_host", "same"]]));
    expect(shipping(out)).toEqual(["cire_host"]);
    expect(out.find((d) => d.key === "cire_host")?.reason).toContain(
      "dev ran this content at same",
    );
  });

  test("holds a surface no dev deployment matches, naming dev's newest and the way out", () => {
    for (const newest of ["behind", "behind-shared", "unknown"]) {
      const out = gate(decide(["cire/host/src/App.tsx"]), devRecords([], [["cire_host", newest]]));
      const host = out.find((d) => d.key === "cire_host");
      expect(host?.ship).toBe(false);
      expect(host?.status).toBe("held back");
      expect(host?.reason).toContain(`dev's newest`);
      expect(host?.reason).toContain("re-run the failed dev job or dispatch Deploy");
    }
    const none = gate(decide(["cire/host/src/App.tsx"]), devRecords([]));
    expect(none.find((d) => d.key === "cire_host")?.reason).toContain(
      "no successful dev deployment",
    );
  });

  test("force skips the gate", () => {
    const out = gate(decide([], { force: true, surfaces: ["cire_host"] }), devRecords([]), true);
    expect(shipping(out)).toEqual(["cire_host"]);
  });

  test("sameContent: only the surface's own and shared paths count, and an unknown diff never matches", () => {
    expect(sameContent(surface("cire_host"), ["README.md", ".github/workflows/deploy.yml"])).toBe(
      true,
    );
    expect(sameContent(surface("cire_host"), ["cire/ui/x.tsx"])).toBe(false);
    expect(sameContent(surface("cire_host"), ["bun.lock"])).toBe(false);
    expect(sameContent(surface("cire_host"), undefined)).toBe(false);
  });
});

/** What a release decides from `decide`'s decisions: its stacks too. */
const release = (decisions: readonly PlanDecision[], force = false): ReleaseDecisions =>
  stackPlans(decisions, force);

describe("which production stacks ship", () => {
  const shippingStacks = (decisions: readonly PlanDecision[]) =>
    release(decisions)
      .stacks.filter((s) => s.ship)
      .map((s) => s.key);

  test("RP3: a surface that ships, site or API, ships its stack", () => {
    expect(shippingStacks(decide(["cire/landing/src/a.astro"]))).toEqual(["cire"]);
    expect(shippingStacks(decide(["musubi/landing/src/a.astro"]))).toEqual(["musubi"]);
    expect(shippingStacks(decide(["osn/api/src/index.ts", "cire/api/x.ts"]))).toEqual([
      "musubi",
      "cire",
    ]);
    expect(shippingStacks(decide(["zap/api/src/index.ts"]))).toEqual(["zap"]);
    const lines = outputLines(release(decide(["cire/landing/src/a.astro"])));
    expect(parseOutputs(lines)).toMatchObject({
      cire_landing: "true",
      stack_cire: "true",
      stack_musubi: "false",
      any_stack: "true",
    });
  });

  test("RP4: a site held back or newer on production holds its stack and the stack's own sites", () => {
    const musubi = decide(["musubi/landing/src/a.astro", "musubi/social/src/a.tsx"]);
    const social = musubi.findIndex((d) => d.key === "osn_social");
    musubi[social] = { ...musubi[social]!, ship: false, status: "held back" };
    const held = release(musubi);
    expect(held.stacks.find((s) => s.key === "musubi")).toMatchObject({ ship: false });
    expect(held.stacks.find((s) => s.key === "musubi")?.reason).toContain(
      "osn_social is held back",
    );
    expect(held.decisions.find((d) => d.key === "musubi_landing")).toMatchObject({
      ship: false,
      status: "held back",
    });

    // A site whose Worker serves its host waits with its stack.
    const cire = decide(["cire/landing/src/a.astro", "cire/vendor/src/App.tsx"]);
    const vendor = cire.findIndex((d) => d.key === "cire_vendor");
    cire[vendor] = { ...cire[vendor]!, ship: false, status: "production is newer" };
    const waits = release(cire);
    expect(waits.stacks.find((s) => s.key === "cire")).toMatchObject({ ship: false });
    expect(waits.decisions.find((d) => d.key === "cire_landing")).toMatchObject({
      ship: false,
      status: "held back",
    });
    expect(parseOutputs(outputLines(waits))).toMatchObject({
      cire_landing: "false",
      stack_cire: "false",
      any_stack: "false",
      stack_musubi: "false",
    });
    // Forced, nothing holds it.
    expect(release(cire, true).stacks.find((s) => s.key === "cire")?.ship).toBe(true);
  });
});

describe("what the plan job writes", () => {
  test("names exactly the surfaces production ships, never one it does not", async () => {
    const SHIPPED: SurfaceKey[] = [
      "cire_api",
      "cire_invites",
      "cire_host",
      "cire_vendor",
      "cire_landing",
      "osn_api",
      "billing_api",
      "osn_social",
      "musubi_landing",
      "zap_api",
    ];
    await withRepo(async (repo) => {
      const a = await commit(repo, { "musubi/landing/src/a.astro": "1", "bun.lock": "1" });
      const b = await commit(repo, { "musubi/landing/src/a.astro": "2", "bun.lock": "2" });
      const github = fakeGitHub([...fullRun("production", a, 1), ...fullRun("dev", b, 2)]);

      const plan = await runReleasePlan({ env: env(b), fetch: github.fetch, cwd: repo });
      expect(plan.decisions.map((d) => d.key)).toEqual(SHIPPED);
      expect(
        plan.outputs
          .trim()
          .split("\n")
          .map((line) => line.split("=")[0]),
      ).toEqual([...SHIPPED, "stack_musubi", "stack_cire", "stack_zap", "any", "any_stack"]);
      expect(plan.summary).toContain("musubi_landing");
      expect(plan.summary).not.toContain("pulse_landing");
      // Two approvals when a stack ships.
      expect(plan.summary).toContain("Alchemy plan job");
    });
    expect(parseRequest("", "").surfaces).toEqual(SHIPPED);
    expect(() => parseRequest("pulse_landing", "")).toThrow(
      "SURFACES names pulse_landing, which is not a",
    );
  });

  test("RP7: one line per surface and production stack, then any and any_stack", () => {
    const lines = outputLines(release(decide(["osn/api/x.ts"])))
      .trim()
      .split("\n");
    expect(lines).toEqual([
      ...PRODUCTION_SURFACES.map((s) => `${s.key}=${s.key === "osn_api"}`),
      "stack_musubi=true",
      "stack_cire=false",
      "stack_zap=false",
      "any=true",
      "any_stack=true",
    ]);
    expect(parseOutputs(outputLines(release(decide([]))))).toMatchObject({ any: "false" });
    // A stack-path change ships every stack on its own record, and every
    // surface each deploys on production.
    const infra = ["shared/infra/src/x.ts"];
    expect(
      parseOutputs(outputLines(stackPlans(decide(infra), false, stacksFor(infra)))),
    ).toMatchObject({
      stack_musubi: "true",
      stack_cire: "true",
      stack_zap: "true",
      any_stack: "true",
      musubi_landing: "true",
      cire_host: "true",
      cire_landing: "true",
      osn_social: "true",
      osn_api: "true",
      cire_api: "true",
      cire_invites: "true",
      zap_api: "true",
    });
  });

  test("the summary warns when cire-api and the host portal both change, since one stack run deploys them in no set order", () => {
    const context = { head, repository: REPO, serverUrl: "https://github.com" };
    expect(apiAheadOfHost(decide(["cire/dietary/x.ts"]))).toBe(true);
    expect(renderSummary(release(decide(["cire/dietary/x.ts"])), context)).toContain("[!WARNING]");
    expect(renderSummary(release(decide(["cire/dietary/x.ts"])), context)).toContain(
      "ship the portal side first",
    );
    expect(apiAheadOfHost(decide(["cire/api/x.ts"]))).toBe(false);
    expect(renderSummary(release(decide(["cire/api/x.ts"])), context)).not.toContain("[!WARNING]");
    const held = decide(["cire/dietary/x.ts"]);
    const host = held.findIndex((d) => d.key === "cire_host");
    held[host] = { ...held[host]!, ship: false, status: "held back" };
    expect(apiAheadOfHost(held)).toBe(false);
  });

  test("the summary lists every surface with its production commit and a compare link", () => {
    const summary = renderSummary(release(decide(["osn/api/x.ts"])), {
      head,
      repository: REPO,
      serverUrl: "https://github.com",
    });
    for (const s of PRODUCTION_SURFACES) expect(summary).toContain(`| \`${s.key}\``);
    expect(summary).toContain(`https://github.com/${REPO}/compare/${base}...${head}`);
    expect(summary).toContain("osn/api/x.ts changed");
  });

  // git hands the planner a file's name as written, and a name may hold a
  // `|` or a line break: in the approver's table either would draw a row the
  // planner never wrote.
  test("RP20: a file name cannot add a row or a cell to the summary's table", () => {
    const summary = renderSummary(
      release(decide(["shared/a|b\n| `zap_api` | — | unchanged | x |.ts"])),
      {
        head,
        repository: REPO,
        serverUrl: "https://github.com",
      },
    );
    const rows = summary.split("\n").filter((line) => line.startsWith("|"));
    expect(rows).toHaveLength(2 + PRODUCTION_SURFACES.length + PRODUCTION_STACKS.length);
    for (const row of rows) expect(row.split(/(?<!\\)\|/)).toHaveLength(6);
    expect(summary).toContain(
      "shared/a\\|b \\| `zap_api` \\| — \\| unchanged \\| x \\|.ts changed",
    );
  });
});

describe("runReleasePlan refuses a broken environment", () => {
  test("no token", async () => {
    const github = fakeGitHub([]);
    await expect(
      runReleasePlan({ env: { ...env(head), GITHUB_TOKEN: "" }, fetch: github.fetch, cwd: "." }),
    ).rejects.toThrow(/GITHUB_TOKEN/);
  });

  test("a repository that is not owner/name", async () => {
    const github = fakeGitHub([]);
    await expect(
      runReleasePlan({
        env: { ...env(head), GITHUB_REPOSITORY: "../x" },
        fetch: github.fetch,
        cwd: ".",
      }),
    ).rejects.toThrow(/GITHUB_REPOSITORY/);
  });

  test("a repository name that climbs out of the repos path", async () => {
    const github = fakeGitHub([]);
    await expect(
      runReleasePlan({
        env: { ...env(head), GITHUB_REPOSITORY: "owner/.." },
        fetch: github.fetch,
        cwd: ".",
      }),
    ).rejects.toThrow(/GITHUB_REPOSITORY/);
    expect(github.calls).toHaveLength(0);
  });

  test("a release commit that is not a full SHA", async () => {
    const github = fakeGitHub([]);
    for (const sha of ["main", "abc1234", `--${"f".repeat(38)}`]) {
      await expect(
        runReleasePlan({ env: env(sha), fetch: github.fetch, cwd: "." }),
      ).rejects.toThrow(/full SHA/);
    }
    expect(github.calls).toHaveLength(0);
  });

  test("with GITHUB_SHA unset, the release commit is the checkout's HEAD", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "osn/api/src/index.ts": "1" });
      const github = fakeGitHub([...fullRun("production", a, 1)]);
      const result = await runReleasePlan({
        env: { ...env(a), GITHUB_SHA: "" },
        fetch: github.fetch,
        cwd: repo,
      });
      expect(result.summary).toContain(`Production release of [\`${a.slice(0, 7)}\`]`);
    });
  });

  test("an API error fails the plan rather than shipping everything", async () => {
    const fetcher = (async () => new Response("down", { status: 503 })) as unknown as typeof fetch;
    await expect(runReleasePlan({ env: env(head), fetch: fetcher, cwd: "." })).rejects.toThrow(
      /503/,
    );
  });
});

// ── each production stack's own record ──────────────────────────────────────

describe("a production stack ships on its own record", () => {
  const CIRE_STACK = "Alchemy cire stack — production";

  test("RP11: a stack's last deploy is its stack job's newest record in production, read in the walk of the job surfaces", async () => {
    const a = "a".repeat(40);
    const b = "b".repeat(40);
    const github = fakeGitHub([
      { environment: "production-records", sha: b, job: CIRE_STACK, states: ["success"], run: 7 },
      { environment: "dev", sha: b, job: "Alchemy cire stack — dev", states: ["success"], run: 8 },
      { environment: "production", sha: a, job: CIRE_STACK, states: ["success"], run: 9 },
      {
        environment: "production-records",
        sha: a,
        job: prod("osn_api"),
        states: ["success"],
        run: 9,
      },
    ]);
    const found = await lastDeployed(reader(github), "production", [
      "osn_api",
      stackRecordKey("cire"),
    ]);
    expect(Object.fromEntries(found)).toEqual({ osn_api: a, stack_cire: a });
    expect(github.calls.filter((call) => call.includes("environment=production&"))).toHaveLength(1);
  });

  test("RP12: a stack-path change ships every stack and every surface each deploys, API Workers and sites", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "shared/infra/src/x.ts": "1" });
      const b = await commit(repo, { "shared/infra/src/x.ts": "2" });
      const github = fakeGitHub([...fullRun("production", a, 1), ...fullRun("dev", b, 2)]);
      const plan = await runReleasePlan({ env: env(b), fetch: github.fetch, cwd: repo });
      expect(parseOutputs(plan.outputs)).toMatchObject({
        stack_cire: "true",
        stack_musubi: "true",
        stack_zap: "true",
        musubi_landing: "true",
        cire_host: "true",
        cire_vendor: "true",
        cire_landing: "true",
        osn_social: "true",
        cire_api: "true",
        cire_invites: "true",
        osn_api: "true",
        zap_api: "true",
        any_stack: "true",
      });
      expect(plan.summary).toContain("shared/infra/src/x.ts changed, which the cire stack deploys");
    });
  });

  test("RP12: a stack none of whose surfaces the request names never ships", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "shared/infra/src/x.ts": "1", "zap/api/a.ts": "1" });
      const b = await commit(repo, { "shared/infra/src/x.ts": "2", "zap/api/a.ts": "2" });
      const github = fakeGitHub([...fullRun("production", a, 1), ...fullRun("dev", b, 2)]);
      const zap = await runReleasePlan({
        env: env(b, { SURFACES: "zap_api" }),
        fetch: github.fetch,
        cwd: repo,
      });
      expect(parseOutputs(zap.outputs)).toMatchObject({
        zap_api: "true",
        stack_zap: "true",
        cire_api: "false",
        stack_cire: "false",
        stack_musubi: "false",
      });
    });
  });

  test("RP17: a site with no record in production-records ships, and its stack with it", async () => {
    await withRepo(async (repo) => {
      const files = (n: string) => ({
        "cire/host/src/a.ts": n,
        "cire/vendor/src/b.ts": n,
        "cire/landing/src/c.ts": n,
      });
      const a = await commit(repo, files("1"));
      const b = await commit(repo, files("2"));
      // Host's history is a job the map does not name, and production-records
      // holds nothing of it; cire vendor has its record there.
      const github = fakeGitHub([
        {
          environment: "production",
          sha: a,
          job: "Deploy cire/host — production",
          states: ["success"],
          run: 1,
        },
        ...fullRun("production", a, 1).filter((record) => record.job !== prod("cire_host")),
        ...fullRun("dev", b, 2),
      ]);
      const plan = await runReleasePlan({
        env: env(b, { SURFACES: "cire_host" }),
        fetch: github.fetch,
        cwd: repo,
      });
      expect(parseOutputs(plan.outputs)).toMatchObject({
        stack_cire: "true",
        stack_musubi: "false",
        cire_host: "true",
      });
      expect(plan.decisions.find((d) => d.key === "cire_host")?.reason).toContain(
        "no successful production deployment found",
      );
    });
  });

  test("RP17: after one merge turns both apexes to worker, every empty release ships both stacks; a release naming one apex ships its stack alone", async () => {
    await withRepo(async (repo) => {
      const files = (n: string) => ({
        "cire/landing/src/a.astro": n,
        "musubi/social/src/b.tsx": n,
      });
      const a = await commit(repo, files("1"));
      const b = await commit(repo, files("2"));
      // Each apex's history is a job the map does not name, and
      // production-records holds nothing of either.
      const pages = (job: string) => ({
        environment: "production" as const,
        sha: a,
        job,
        states: ["success"],
        run: 1,
      });
      const before = [
        pages("Deploy cire/landing — production (apex)"),
        pages("Deploy musubi/social — production"),
        ...fullRun("production", a, 1).filter(
          (record) => record.job !== prod("cire_landing") && record.job !== prod("osn_social"),
        ),
        ...fullRun("dev", b, 2),
      ];
      const plan = (records: FixtureRecord[], extra: Record<string, string> = {}) =>
        runReleasePlan({ env: env(b, extra), fetch: fakeGitHub(records).fetch, cwd: repo });

      // The daily run, or any release with empty surfaces: both stacks ship,
      // so alchemy-plan's precheck refuses it while either apex is on Pages.
      expect(parseOutputs((await plan(before)).outputs)).toMatchObject({
        stack_musubi: "true",
        stack_cire: "true",
      });

      const first = await plan(before, { SURFACES: "cire_landing" });
      expect(parseOutputs(first.outputs)).toMatchObject({
        stack_cire: "true",
        stack_musubi: "false",
        cire_landing: "true",
        osn_social: "false",
      });
      expect(first.decisions.find((d) => d.key === "cire_landing")?.reason).toContain(
        "no successful production deployment found",
      );

      // Cire landing's release ran: its stack job and record job left records.
      const landed: FixtureRecord[] = [
        {
          environment: "production",
          sha: b,
          job: stackJob("cire", "production"),
          states: ["success"],
          run: 3,
        },
        {
          environment: "production-records",
          sha: b,
          job: prod("cire_landing"),
          states: ["success"],
          run: 3,
        },
        ...before,
      ];
      const second = await plan(landed, { SURFACES: "osn_social" });
      expect(parseOutputs(second.outputs)).toMatchObject({
        stack_musubi: "true",
        stack_cire: "false",
        osn_social: "true",
        musubi_landing: "false",
      });
      expect(second.decisions.find((d) => d.key === "osn_social")?.reason).toContain(
        "no successful production deployment found",
      );
    });
  });

  test("RP13: a stack-path change dev has not deployed holds the stack and its site; dev at the same paths passes it", () => {
    const infra = ["shared/infra/src/x.ts"];
    const own = ["cire/landing/src/a.astro", ...infra];
    const none: DeployedCommits = { newest: new Map(), accepted: new Map() };
    const held = applyStackDevGate({ changes: stacksFor(own), dev: none, force: false });
    expect(held.find((c) => c.key === "cire")).toMatchObject({ ship: false, status: "held back" });
    const plans = stackPlans(decide(own), false, held);
    expect(plans.stacks.find((s) => s.key === "cire")).toMatchObject({ ship: false });
    expect(plans.stacks.find((s) => s.key === "cire")?.reason).toContain(
      "its own change is held back",
    );
    // The site waits with its stack, its own change too.
    expect(plans.decisions.find((d) => d.key === "cire_landing")).toMatchObject({
      ship: false,
      status: "held back",
    });
    // Musubi landing, with no change of its own, waits with its stack too.
    const musubi = stackPlans(decide(infra), false, held);
    expect(musubi.stacks.find((s) => s.key === "musubi")).toMatchObject({ ship: false });
    expect(musubi.decisions.find((d) => d.key === "musubi_landing")).toMatchObject({
      ship: false,
      status: "held back",
    });
    // Dev ran the stack at the same paths: it ships.
    const ran: DeployedCommits = {
      newest: new Map([[stackRecordKey("cire"), base]]),
      accepted: new Map([[stackRecordKey("cire"), base]]),
    };
    const passed = applyStackDevGate({ changes: stacksFor(infra), dev: ran, force: false });
    expect(
      stackPlans(decide([]), false, passed).stacks.find((s) => s.key === "cire"),
    ).toMatchObject({ ship: true });
    expect(sameStackContent("cire", ["cire/infra/a.ts"])).toBe(false);
    expect(sameStackContent("cire", ["musubi/infra/a.ts"])).toBe(true);
    expect(sameStackContent("cire", undefined)).toBe(false);
    // A Bend law set beside the stack's files builds into nothing.
    expect(sameStackContent("cire", ["cire/infra/laws/x/LAWS.bend"])).toBe(true);
  });

  test("a change only inside Bend law sets ships no stack and no surface", async () => {
    await withRepo(async (repo) => {
      const sets = (n: string) => ({
        "cire/infra/laws/x/LAWS.bend": n,
        "osn/api/laws/account-deletion/LAWS.bend": n,
      });
      const a = await commit(repo, sets("1"));
      const b = await commit(repo, sets("2"));
      const github = fakeGitHub([...fullRun("production", a, 1), ...fullRun("dev", b, 2)]);
      const plan = await runReleasePlan({ env: env(b), fetch: github.fetch, cwd: repo });
      expect(parseOutputs(plan.outputs)).toMatchObject({
        stack_cire: "false",
        osn_api: "false",
        cire_api: "false",
        any_stack: "false",
      });
    });
  });

  test("RP13: the planner holds a stack whose paths dev has not deployed", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "cire/infra/x.ts": "1" });
      const b = await commit(repo, { "cire/infra/x.ts": "2" });
      const github = fakeGitHub([...fullRun("production", a, 1), ...fullRun("dev", a, 2)]);
      const plan = await runReleasePlan({ env: env(b), fetch: github.fetch, cwd: repo });
      expect(parseOutputs(plan.outputs)).toMatchObject({
        stack_cire: "false",
        stack_musubi: "false",
      });
      expect(plan.summary).toContain(
        "no recent dev deployment of the stack was built from these paths",
      );
    });
  });

  test("RP14: a stack whose own record is newer than the release waits unless forced; one with no record ships", () => {
    const infra = ["cire/infra/x.ts"];
    const newer = stacksFor(infra, { productionIsNewer: true });
    expect(newer.find((c) => c.key === "cire")).toMatchObject({
      ship: false,
      status: "production is newer",
    });
    const waits = stackPlans(decide(["cire/host/src/App.tsx"]), false, newer);
    expect(waits.stacks.find((s) => s.key === "cire")).toMatchObject({ ship: false });
    expect(waits.stacks.find((s) => s.key === "cire")?.reason).toContain(
      "production runs a newer cire stack",
    );
    expect(stackPlans(decide(["cire/host/src/App.tsx"]), true, newer).stacks[1]?.ship).toBe(true);
    const unrecorded = stacksFor(infra, { production: new Map() });
    expect(unrecorded.find((c) => c.key === "cire")).toMatchObject({ ship: true });
    expect(unrecorded.find((c) => c.key === "cire")?.reason).toContain(
      "no successful cire stack deployment found",
    );
    // Asked for nothing of the stack's: not asked.
    expect(stacksFor(infra, { surfaces: ["zap_api"] }).find((c) => c.key === "cire")).toMatchObject(
      { ship: false, status: "not requested" },
    );
  });

  test("RP15: the production walk and the production-records walk run at once", async () => {
    let askedForRecords: () => void = () => undefined;
    const recordsAsked = new Promise<void>((resolve) => {
      askedForRecords = resolve;
    });
    const waiting: DeploymentReader = {
      async deployments(environment) {
        if (environment === "production-records") askedForRecords();
        else await recordsAsked;
        return [];
      },
      statuses: async () => [],
      jobs: async () => new Map(),
      origin: async () => undefined,
    };
    const outcome = await Promise.race([
      lastDeployed(waiting, "production", ["osn_api", stackRecordKey("musubi")]).then(() => "read"),
      Bun.sleep(2_000).then(() => "stuck"),
    ]);
    expect(outcome).toBe("read");
  });
});

// ── inputs no release reads ────────────────────────────────────────────────────

describe("SA: osn-api and cire-api ship only once zap-api has a production record", () => {
  /** A full production run at `sha` with no zap-api record: zap-api's stack never passed. */
  const withoutZap = (sha: string, run: number) =>
    fullRun("production", sha, run).filter((record) => record.job !== prod("zap_api"));

  test("SA1: with no zap-api record, osn-api and cire-api wait, their stacks with them, and zap-api ships", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, {
        "osn/api/src/a.ts": "1",
        "cire/api/src/a.ts": "1",
        "zap/api/src/a.ts": "1",
      });
      const b = await commit(repo, {
        "osn/api/src/a.ts": "2",
        "cire/api/src/a.ts": "2",
        "zap/api/src/a.ts": "2",
      });
      const github = fakeGitHub([...withoutZap(a, 1), ...fullRun("dev", b, 2)]);
      const plan = await runReleasePlan({ env: env(b), fetch: github.fetch, cwd: repo });
      expect(parseOutputs(plan.outputs)).toMatchObject({
        zap_api: "true",
        stack_zap: "true",
        osn_api: "false",
        cire_api: "false",
        stack_musubi: "false",
        stack_cire: "false",
      });
      expect(plan.summary).toContain("ships once zap_api has a production record");
    });
  });

  test("SA2: a release naming cire-api alone still reads zap-api's record, and ships once it exists", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "cire/api/src/a.ts": "1" });
      const b = await commit(repo, { "cire/api/src/a.ts": "2" });
      const records = [...fullRun("production", a, 1), ...fullRun("dev", b, 2)];
      const shipped = await runReleasePlan({
        env: env(b, { SURFACES: "cire_api" }),
        fetch: fakeGitHub(records).fetch,
        cwd: repo,
      });
      expect(parseOutputs(shipped.outputs)).toMatchObject({ cire_api: "true", stack_cire: "true" });
      const held = await runReleasePlan({
        env: env(b, { SURFACES: "cire_api" }),
        fetch: fakeGitHub([...withoutZap(a, 1), ...fullRun("dev", b, 2)]).fetch,
        cwd: repo,
      });
      expect(parseOutputs(held.outputs)).toMatchObject({ cire_api: "false", stack_cire: "false" });
    });
  });

  // The hold guards secrets, which a forced upload would put at the same risk.
  test("SA3: a forced release keeps the hold; a zap-api record lifts it", async () => {
    const decisions = decide(["osn/api/x.ts"]);
    const changes: StackChange[] = [
      { key: "musubi", ship: true, status: "ships", reason: "musubi/infra changed" },
    ];
    const held = applyShipsAfter({ decisions, changes, production: new Map() });
    expect(held.decisions.find((d) => d.key === "osn_api")).toMatchObject({
      ship: false,
      status: "held back",
    });
    expect(held.changes[0]).toMatchObject({ ship: false, status: "held back" });
    const recorded = applyShipsAfter({
      decisions,
      changes,
      production: new Map<RecordKey, string>([["zap_api", "a1"]]),
    });
    expect(recorded.decisions.find((d) => d.key === "osn_api")?.ship).toBe(true);
    expect(recorded.changes[0]?.ship).toBe(true);
    await withRepo(async (repo) => {
      const a = await commit(repo, { "osn/api/src/a.ts": "1" });
      const b = await commit(repo, { "osn/api/src/a.ts": "2" });
      const forced = await runReleasePlan({
        env: env(b, { SURFACES: "osn_api", FORCE: "true" }),
        fetch: fakeGitHub([...withoutZap(a, 1)]).fetch,
        cwd: repo,
      });
      expect(parseOutputs(forced.outputs)).toMatchObject({
        osn_api: "false",
        stack_musubi: "false",
      });
    });
  });

  // A stack deploys every Worker it declares, so a change to a sibling site,
  // or to the stack's own paths, would upload the waiting API with it.
  test("SA4: with no zap-api record, a change to a cire site alone holds the cire stack, the API with it", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "cire/host/src/a.ts": "1" });
      const b = await commit(repo, { "cire/host/src/a.ts": "2" });
      const github = fakeGitHub([...withoutZap(a, 1), ...fullRun("dev", b, 2)]);
      const plan = await runReleasePlan({ env: env(b), fetch: github.fetch, cwd: repo });
      expect(parseOutputs(plan.outputs)).toMatchObject({ cire_host: "false", stack_cire: "false" });
      expect(plan.summary).toContain("ships once zap_api has a production record");
      const shipped = await runReleasePlan({
        env: env(b),
        fetch: fakeGitHub([...fullRun("production", a, 1), ...fullRun("dev", b, 2)]).fetch,
        cwd: repo,
      });
      expect(parseOutputs(shipped.outputs)).toMatchObject({
        cire_host: "true",
        stack_cire: "true",
      });
    });
  });

  test("SA5: with no zap-api record, a change to the musubi stack's own paths alone holds the stack", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "musubi/infra/src/a.ts": "1" });
      const b = await commit(repo, { "musubi/infra/src/a.ts": "2" });
      const github = fakeGitHub([...withoutZap(a, 1), ...fullRun("dev", b, 2)]);
      const plan = await runReleasePlan({ env: env(b), fetch: github.fetch, cwd: repo });
      expect(parseOutputs(plan.outputs)).toMatchObject({ stack_musubi: "false" });
      expect(plan.summary).toContain("ships once zap_api has a production record");
      const shipped = await runReleasePlan({
        env: env(b),
        fetch: fakeGitHub([...fullRun("production", a, 1), ...fullRun("dev", b, 2)]).fetch,
        cwd: repo,
      });
      expect(parseOutputs(shipped.outputs)).toMatchObject({ stack_musubi: "true" });
    });
  });

  test("SA6: a release naming a cire site alone still reads zap-api's record", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "cire/host/src/a.ts": "1" });
      const b = await commit(repo, { "cire/host/src/a.ts": "2" });
      const held = await runReleasePlan({
        env: env(b, { SURFACES: "cire_host" }),
        fetch: fakeGitHub([...withoutZap(a, 1), ...fullRun("dev", b, 2)]).fetch,
        cwd: repo,
      });
      expect(parseOutputs(held.outputs)).toMatchObject({ cire_host: "false", stack_cire: "false" });
      const shipped = await runReleasePlan({
        env: env(b, { SURFACES: "cire_host" }),
        fetch: fakeGitHub([...fullRun("production", a, 1), ...fullRun("dev", b, 2)]).fetch,
        cwd: repo,
      });
      expect(parseOutputs(shipped.outputs)).toMatchObject({
        cire_host: "true",
        stack_cire: "true",
      });
    });
  });
});

describe("retired inputs", () => {
  test("RP18: FLIP, UNFLIP and ATTACH are read by nothing: a release with them set plans as one without", async () => {
    await withRepo(async (repo) => {
      const a = await commit(repo, { "cire/vendor/src/a.ts": "1" });
      const b = await commit(repo, { "cire/vendor/src/a.ts": "2" });
      const records = [...fullRun("production", a, 1), ...fullRun("dev", b, 2)];
      const plain = await runReleasePlan({
        env: env(b, { SURFACES: "cire_vendor" }),
        fetch: fakeGitHub(records).fetch,
        cwd: repo,
      });
      const moved = await runReleasePlan({
        env: env(b, {
          SURFACES: "cire_vendor",
          FLIP: "cire_vendor",
          UNFLIP: "cire_host",
          ATTACH: "cire_landing",
        }),
        fetch: fakeGitHub(records).fetch,
        cwd: repo,
      });
      expect(moved.outputs).toBe(plain.outputs);
      expect(moved.summary).toBe(plain.summary);
      expect(Object.keys(parseOutputs(moved.outputs))).not.toContain("flip");
      expect(Object.keys(parseOutputs(moved.outputs))).not.toContain("unflip");
      expect(Object.keys(parseOutputs(moved.outputs))).not.toContain("attach");
      expect(parseOutputs(moved.outputs)).toMatchObject({
        stack_cire: "true",
        cire_vendor: "true",
      });
    });
  });
});

// ── a version commit ────────────────────────────────────────────────────────

// After each merge that carries a changeset, the Release workflow pushes two
// bot commits: `changeset version`'s (package versions, changelogs, the
// consumed changeset, the lint ceiling) and the lockfile's (each workspace's
// `version` line in bun.lock). Neither changes what a surface is built from,
// so neither may hold a surface back until dev has deployed it, nor ship one
// production already runs. Built from the real pair, 355c9c2e9 and 9689d29c9
// (./version-commits).
describe("VC: a version commit is not content", () => {
  /** P (released), M (the merge), V1 (versions), V2 (the lockfile), each a commit. */
  async function cut(
    repo: string,
    alsoV1: Record<string, string | null> = {},
    alsoV2: Record<string, string | null> = {},
    merged: Record<string, string> = merge(),
  ) {
    const p = await commit(repo, released());
    const m = await commit(repo, merged);
    const v1 = await commit(repo, { ...versionPackages(), ...alsoV1 });
    const v2 = await commit(repo, { ...versionLockfile(), ...alsoV2 });
    return { p, m, v1, v2 };
  }

  const status = (plan: { decisions: readonly PlanDecision[] }, key: SurfaceKey) =>
    plan.decisions.find((d) => d.key === key);

  test("VC1: dev has deployed the merge but not yet the version commits: every changed surface ships", async () => {
    await withRepo(async (repo) => {
      const { p, m, v2 } = await cut(repo);
      const github = fakeGitHub([
        ...fullRun("production", p, 1),
        ...fullRun("dev", m, 2),
        ...fullRun("dev", p, 1),
      ]);
      const plan = await runReleasePlan({ env: env(v2), fetch: github.fetch, cwd: repo });
      const outputs = parseOutputs(plan.outputs);
      for (const s of PRODUCTION_SURFACES) expect(outputs[s.key]).toBe("true");
      for (const s of PRODUCTION_STACKS) expect(outputs[`stack_${s.key}`]).toBe("true");
      expect(plan.summary).not.toContain("held back");
      expect(status(plan, "osn_social")?.reason).toContain(
        "shared/ui/src/ui/button.tsx changed, which every surface builds from",
      );
      expect(status(plan, "osn_social")?.reason).toContain(
        `dev ran this content at ${m.slice(0, 7)}`,
      );
    });
  });

  test("VC2: production already runs the merge: the version commits ship nothing, a stack's own version bump included", async () => {
    await withRepo(async (repo) => {
      const { m, v2 } = await cut(repo);
      // Dev has deployed every commit, the version commits too: what holds a
      // surface back here would be the production check alone.
      const github = fakeGitHub([
        ...fullRun("production", m, 2),
        ...fullRun("dev", v2, 4),
        ...fullRun("dev", m, 2),
      ]);
      const plan = await runReleasePlan({ env: env(v2), fetch: github.fetch, cwd: repo });
      const outputs = parseOutputs(plan.outputs);
      expect(Object.values(outputs).every((value) => value === "false")).toBe(true);
      expect(status(plan, "osn_social")).toMatchObject({ status: "unchanged" });
      expect(plan.stacks.find((s) => s.key === "musubi")?.reason).toBe("none of its sites ships");
      expect(github.calls.some((call) => call.includes("environment=dev"))).toBe(false);
    });
  });

  test("VC4: a stack whose own paths changed ships on dev's run of the merge, its version bump aside", async () => {
    await withRepo(async (repo) => {
      const { p, m, v2 } = await cut(repo, {}, {}, stackMerge());
      const github = fakeGitHub([
        ...fullRun("production", p, 1),
        ...fullRun("dev", m, 2),
        ...fullRun("dev", p, 1),
      ]);
      const plan = await runReleasePlan({ env: env(v2), fetch: github.fetch, cwd: repo });
      expect(parseOutputs(plan.outputs).stack_musubi).toBe("true");
      const musubi = plan.stacks.find((s) => s.key === "musubi");
      expect(musubi?.reason).toContain("musubi/infra/src/stack.ts changed");
      expect(musubi?.reason).toContain(`dev ran this stack at ${m.slice(0, 7)}`);
      expect(plan.summary).not.toContain("held back");
    });
  });

  // A version commit carries what the bot wrote and nothing else. Anything
  // more in the same diff is content, whoever wrote it, so production sees it
  // and the dev gate holds it until dev has deployed it.
  const refusals: readonly {
    readonly name: string;
    readonly v1?: Record<string, string | null>;
    readonly v2?: Record<string, string | null>;
    readonly names: string;
    /** Every file `contentDiff` keeps between the merge and the release commit. */
    readonly kept: readonly string[];
  }[] = [
    {
      name: "VR1: a dependency added beside the version bump, and its lockfile lines",
      v1: {
        "shared/ui/package.json": uiManifest(AFTER.ui, (m) => {
          (m.dependencies as Record<string, string>).nanoid = "^5.1.5";
        }),
      },
      v2: {
        "bun.lock": lockfile(AFTER, {
          uiDependencies: '\n        "nanoid": "^5.1.5",',
          packages:
            '\n    "nanoid": ["nanoid@5.1.5", "", { "bin": { "nanoid": "bin/nanoid.js" } }, "sha512-Ir/+ZpE9fDsNH0hQ3C68uyThDXzYcim2EqcZ8zn8Chtt1iylPT9xXJB0kPCnqzgcEGikO9RxSrh63MsmVCU7Fw=="],',
        }),
      },
      names: "bun.lock",
      kept: ["bun.lock", "shared/ui/package.json"],
    },
    {
      name: "VR2: a script changed beside the version bump",
      v1: {
        "shared/ui/package.json": uiManifest(AFTER.ui, (m) => {
          (m.scripts as Record<string, string>).test = "bunx --bun vitest --project unit --bail";
        }),
      },
      names: "shared/ui/package.json",
      kept: ["shared/ui/package.json"],
    },
    {
      name: "VR3: another package.json field, exports, changed beside the version bump",
      v1: {
        "shared/ui/package.json": uiManifest(AFTER.ui, (m) => {
          (m.exports as Record<string, unknown>)["./ui/button"] = "./src/ui/button-v2.tsx";
        }),
      },
      names: "shared/ui/package.json",
      kept: ["shared/ui/package.json"],
    },
    {
      name: "VR4: bun.lock edited by hand, an external package's integrity hash",
      v2: {
        "bun.lock": lockfile(AFTER).replace(CLSX_HASH, `sha512-${"A".repeat(86)}==`),
      },
      names: "bun.lock",
      kept: ["bun.lock"],
    },
    {
      name: "VR5: a package.json no parser reads",
      v1: { "shared/ui/package.json": `${uiManifest(AFTER.ui).trimEnd().slice(0, -1)},}\n` },
      names: "shared/ui/package.json",
      kept: ["shared/ui/package.json"],
    },
    {
      name: "VR6: a shared/ source change in the same diff",
      v2: { "shared/ui/src/ui/button.tsx": "export const press = 0.9;\n" },
      names: "shared/ui/src/ui/button.tsx",
      kept: ["shared/ui/src/ui/button.tsx"],
    },
  ];

  test.each(refusals)("$name: production sees it, and dev must deploy it first", async (c) => {
    await withRepo(async (repo) => {
      const { m, v2 } = await cut(repo, c.v1, c.v2);
      // The consumed changeset and the lint ceiling stay in the diff; no
      // surface's or stack's paths name either.
      expect(contentDiff(v2, repo)(m)).toEqual(
        [CHANGESET_PATH, "scripts/lint-warning-ceiling.txt", ...c.kept].toSorted(),
      );
      // Dev has deployed the merge only.
      const waiting = fakeGitHub([...fullRun("production", m, 2), ...fullRun("dev", m, 2)]);
      const held = await runReleasePlan({ env: env(v2), fetch: waiting.fetch, cwd: repo });
      expect(parseOutputs(held.outputs).any).toBe("false");
      expect(status(held, "osn_social")).toMatchObject({ status: "held back" });
      expect(status(held, "osn_social")?.reason).toContain(
        `dev's newest, ${m.slice(0, 7)}, differs in ${c.names}`,
      );

      // Once dev has deployed the release commit, it ships.
      const deployed = fakeGitHub([
        ...fullRun("production", m, 2),
        ...fullRun("dev", v2, 4),
        ...fullRun("dev", m, 2),
      ]);
      const shipped = await runReleasePlan({ env: env(v2), fetch: deployed.fetch, cwd: repo });
      expect(parseOutputs(shipped.outputs).osn_social).toBe("true");
      expect(status(shipped, "osn_social")?.reason).toContain(
        `${c.names} changed, which every surface builds from`,
      );
    });
  });
});

// production-release.yml's plan job installs nothing, and dev's stack jobs
// load the planner through scripts/dev-deploy-order.ts. Whatever it imports
// has to come with Bun or with the checkout.
describe("what the planner loads", () => {
  test("RP19: only Bun and Node built-ins, and its own files", async () => {
    const root = new URL("../..", import.meta.url).pathname;
    // A top-level `import … from`, `export … from`, bare `import "…"`, or `import("…")`.
    const SPECIFIER =
      /(?:^|\n)(?:import|export)\b[^;'"]*?\bfrom\s*["']([^"']+)["']|(?:^|\n)import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g;
    const loaded = new Set<string>();
    const outside: string[] = [];
    const visit = async (file: string): Promise<void> => {
      if (loaded.has(file)) return;
      loaded.add(file);
      const text = await Bun.file(join(root, file)).text();
      for (const match of text.matchAll(SPECIFIER)) {
        const specifier = match[1] ?? match[2] ?? match[3] ?? "";
        if (/^(node|bun):/.test(specifier)) continue;
        if (!specifier.startsWith(".")) {
          outside.push(`${file}: ${specifier}`);
          continue;
        }
        await visit(join(dirname(file), `${specifier}.ts`));
      }
    };
    await visit("scripts/release-plan.ts");
    expect(outside).toEqual([]);
    expect([...loaded].toSorted()).toEqual([
      "scripts/deploy-surfaces.ts",
      "scripts/release-plan.ts",
      "scripts/version-bump.ts",
      "shared/infra/src/production-sites.ts",
    ]);
  });
});

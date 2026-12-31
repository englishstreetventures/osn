import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import {
  githubDiff,
  githubExpectations,
  liveDiff,
  liveExpectations,
} from "../../src/secrets/compare";
import {
  DEPLOY_ENVIRONMENT,
  NoWorkerOnTierError,
  PER_RUN_WORKFLOW_SECRETS,
  SECRET_INVENTORY,
  SHARED_SECRET_VALUES,
  tierSecrets,
  WORKFLOW_SECRETS,
  type WorkerKey,
} from "../../src/secrets/inventory";
import type { Tier } from "../../src/stage";

const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const TIERS: readonly Tier[] = ["dev", "production"];

const sources = new Map<string, string>();
function sourceText(dir: string): string {
  const cached = sources.get(dir);
  if (cached !== undefined) return cached;
  const text = readdirSync(join(REPO_ROOT, dir), { recursive: true, encoding: "utf8" })
    .filter((path) => /\.(ts|tsx|astro)$/.test(path))
    .map((path) => readFileSync(join(REPO_ROOT, dir, path), "utf8"))
    .join("\n");
  sources.set(dir, text);
  return text;
}

const reads = (dir: string, name: string): boolean =>
  new RegExp(`\\b${name}\\b`).test(sourceText(dir));

const read = (path: string): string => readFileSync(join(REPO_ROOT, path), "utf8");

const OSN_API_REQUIRED_NON_LOCAL = [
  ...read("osn/api/wrangler.toml").matchAll(/^#\s+([A-Z][A-Z0-9_]+)\s.*REQUIRED non-local/gm),
].map((match) => match[1]!);

const rows = SECRET_INVENTORY.flatMap((entry) =>
  TIERS.map((tier) => ({
    worker: entry.worker,
    sourceDir: entry.sourceDir,
    tier,
    ...entry.tiers[tier],
  })),
);

describe("secret inventory", () => {
  test("a name is required, optional or forbidden, never two of them", () => {
    for (const row of rows) {
      const all = [...row.secrets, ...row.optional, ...row.forbidden];
      expect(new Set(all).size, `${row.worker} ${row.tier}`).toBe(all.length);
    }
  });

  test("a plain var on one tier is a secret on another and nothing on its own tier", () => {
    const listed = SECRET_INVENTORY.flatMap((entry) =>
      TIERS.flatMap((tier) =>
        (entry.tiers[tier].plainVars ?? []).map((name) => ({ entry, tier, name })),
      ),
    );
    expect(listed.map(({ entry, tier, name }) => `${entry.worker} ${tier} ${name}`)).toEqual([
      "cire-api dev OSN_API_URL",
    ]);
    for (const { entry, tier, name } of listed) {
      const own = entry.tiers[tier];
      expect([...own.secrets, ...own.optional, ...own.forbidden]).not.toContain(name);
      const others = TIERS.filter((other) => other !== tier).map((other) => entry.tiers[other]);
      expect(others.some((row) => row.secrets.includes(name))).toBe(true);
    }
  });

  test("a tier with no Worker declares nothing, and asking for it is refused", () => {
    for (const row of rows.filter((candidate) => candidate.scriptName === null)) {
      expect([...row.secrets, ...row.optional]).toEqual([]);
      expect(() => tierSecrets(row.worker, row.tier)).toThrow(NoWorkerOnTierError);
    }
  });

  test("every declared secret is read by its Worker's code", () => {
    for (const row of rows) {
      for (const name of [...row.secrets, ...row.optional]) {
        expect(reads(row.sourceDir, name), `${row.worker} ${row.tier} ${name}`).toBe(true);
      }
    }
  });

  test("osn-api declares every secret it fails closed without, on both tiers", () => {
    const failClosed = [...OSN_API_REQUIRED_NON_LOCAL, "OSN_PAIRWISE_SALT"];
    expect(OSN_API_REQUIRED_NON_LOCAL.length).toBeGreaterThan(0);
    for (const tier of TIERS) {
      expect(tierSecrets("osn-api", tier).secrets).toEqual(expect.arrayContaining(failClosed));
    }
  });

  test("production forbids every name a deployed Worker refuses, so a release refuses a Worker holding one", () => {
    expect(tierSecrets("osn-api", "production").forbidden).toEqual(
      expect.arrayContaining([
        "DEV_LOGIN_SECRET",
        "OSN_EMAIL_VERIFICATION_EMULATOR_URL",
        "RESEND_API_URL",
      ]),
    );
    expect(tierSecrets("cire-api", "production").forbidden).toContain("RESEND_API_URL");
  });

  test("SI1: dev takes its secrets from the dev Environment; production's stay on the Workers", () => {
    for (const entry of SECRET_INVENTORY) {
      expect({ worker: entry.worker, source: entry.tiers.dev.source }).toEqual({
        worker: entry.worker,
        source: "environment",
      });
      expect({ worker: entry.worker, source: entry.tiers.production.source }).toEqual({
        worker: entry.worker,
        source: "worker",
      });
    }
  });

  test("SI2: cire-api may hold the operator's alert address on both tiers, and needs it on neither", () => {
    for (const tier of TIERS) {
      expect(tierSecrets("cire-api", tier).optional).toContain("CIRE_OPS_EMAIL");
      expect(tierSecrets("cire-api", tier).secrets).not.toContain("CIRE_OPS_EMAIL");
    }
  });

  test("cire-api needs the Resend key on dev; production deploys without it, and keeps it once set", () => {
    expect(tierSecrets("cire-api", "dev").secrets).toContain("RESEND_API_KEY");
    expect(tierSecrets("cire-api", "production").secrets).not.toContain("RESEND_API_KEY");
    expect(tierSecrets("cire-api", "production").optional).toContain("RESEND_API_KEY");
  });

  test("cire-api may hold the E2E stack's switch for the change limits on neither tier", () => {
    for (const tier of TIERS) {
      expect(tierSecrets("cire-api", tier).forbidden).toContain("CIRE_E2E_UNMETERED_CHANGES");
    }
  });

  test("a release refuses cire-api while an operator's erasure secret is left on it, which no tier needs", () => {
    const name = "CIRE_OPERATOR_ERASURE_SECRET";
    expect(tierSecrets("cire-api", "production").forbidden).toContain(name);
    for (const tier of TIERS) {
      const row = tierSecrets("cire-api", tier);
      expect({ tier, needed: row.secrets.includes(name) || row.optional.includes(name) }).toEqual({
        tier,
        needed: false,
      });
    }
  });

  test("a release refuses cire-api production while it holds the platform webhook secret, which no tier needs and cire-api never reads", () => {
    const name = "STRIPE_PLATFORM_WEBHOOK_SECRET";
    expect(tierSecrets("cire-api", "production").forbidden).toContain(name);
    for (const tier of TIERS) {
      const row = tierSecrets("cire-api", tier);
      expect({ tier, needed: row.secrets.includes(name) || row.optional.includes(name) }).toEqual({
        tier,
        needed: false,
      });
    }
    expect(reads("cire/api/src", name)).toBe(false);
  });

  test("a release refuses cire-api while a replay's secret is left on it, which no tier needs", () => {
    const name = "CIRE_DELETION_REPLAY_SECRET";
    expect(tierSecrets("cire-api", "production").forbidden).toContain(name);
    for (const tier of TIERS) {
      const row = tierSecrets("cire-api", tier);
      expect({ tier, needed: row.secrets.includes(name) || row.optional.includes(name) }).toEqual({
        tier,
        needed: false,
      });
    }
  });

  test("the production Environment may hold a replay's per-run secret, which no check requires and cire-api's row forbids", () => {
    const name = "CIRE_DELETION_REPLAY_SECRET";
    expect(PER_RUN_WORKFLOW_SECRETS.production).toContain(name);
    expect(WORKFLOW_SECRETS.production).not.toContain(name);
    expect(githubExpectations("production")).not.toContain(name);
    expect(githubDiff("production", githubExpectations("production"))).toMatchObject({
      missing: [],
      unexpected: [],
    });
    expect(githubDiff("production", [...githubExpectations("production"), name])).toMatchObject({
      missing: [],
      unexpected: [],
      forbidden: [],
    });
    expect(githubDiff("dev", [...githubExpectations("dev"), name]).unexpected).toEqual([name]);
    expect(tierSecrets("cire-api", "production").forbidden).toContain(name);
  });

  test("neither tier may point an API at a local Musubi AI Worker", () => {
    for (const worker of ["osn-api", "cire-api"] as const) {
      for (const tier of TIERS) {
        expect(tierSecrets(worker, tier).forbidden).toContain("AI_HTTP_URL");
      }
    }
  });

  test.each(["osn-api", "cire-api"] as const)(
    "neither tier may point %s at a local Musubi support Worker",
    (worker) => {
      for (const tier of TIERS) {
        expect(tierSecrets(worker, tier).forbidden).toContain("SUPPORT_HTTP_URL");
      }
    },
  );

  test("dev forbids the local mail emulator's address, which a deployed Worker refuses", () => {
    for (const worker of ["osn-api", "cire-api"] as const) {
      expect(tierSecrets(worker, "dev").forbidden).toContain("RESEND_API_URL");
    }
  });

  test("I1: zap-api on dev forbids the GrowthBook key no zap code reads", () => {
    expect(reads("zap/api/src", "GROWTHBOOK_CLIENT_KEY")).toBe(false);
    expect(tierSecrets("zap-api", "dev").forbidden).toContain("GROWTHBOOK_CLIENT_KEY");
  });

  test("cire-api keeps its member-step exclusion list on both tiers once set, and needs it on neither", () => {
    for (const tier of TIERS) {
      const row = tierSecrets("cire-api", tier);
      const name = "CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS";
      expect({
        tier,
        optional: row.optional.includes(name),
        required: row.secrets.includes(name),
      }).toEqual({ tier, optional: true, required: false });
    }
  });

  test("osn-api and cire-api keep the organiser-session revoke secret on both tiers once set, and need it on neither", () => {
    const name = "CIRE_INTERNAL_REVOKE_SECRET";
    for (const worker of ["osn-api", "cire-api"] as const) {
      for (const tier of TIERS) {
        const row = tierSecrets(worker, tier);
        expect({
          worker,
          tier,
          optional: row.optional.includes(name),
          required: row.secrets.includes(name),
        }).toEqual({ worker, tier, optional: true, required: false });
      }
    }
  });

  test("osn-api, zap-api and cire-api need the ARC key-id secret on both tiers", () => {
    const name = "OSN_ARC_KID_SECRET";
    for (const worker of ["osn-api", "zap-api", "cire-api"] as const) {
      for (const tier of TIERS) {
        const row = tierSecrets(worker, tier);
        expect({
          worker,
          tier,
          optional: row.optional.includes(name),
          required: row.secrets.includes(name),
        }).toEqual({ worker, tier, optional: false, required: true });
      }
    }
  });

  test("cire-api needs the owner-notice mark key on both tiers, and no other Worker holds it", () => {
    const name = "CIRE_OWNER_NOTICE_MARK_SECRET";
    expect(reads("cire/api/src", name)).toBe(true);
    const entry = read("cire/api/src/worker-app.ts")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    expect(entry).toMatch(
      /ownerNoticeMarkersFor\(\s*env\.DELETION_RECORDS,\s*env\.CIRE_OWNER_NOTICE_MARK_SECRET,?\s*\)/,
    );
    expect(entry).toMatch(
      /vendorInviteSecret:\s*workerMarkSecret\(\s*env\.CIRE_OWNER_NOTICE_MARK_SECRET,?\s*\)/,
    );
    for (const tier of TIERS) {
      expect({ tier, required: tierSecrets("cire-api", tier).secrets.includes(name) }).toEqual({
        tier,
        required: true,
      });
      for (const worker of ["osn-api", "zap-api", "cire-invites"] as const) {
        const row = tierSecrets(worker, tier);
        expect({ worker, tier, held: [...row.secrets, ...row.optional].includes(name) }).toEqual({
          worker,
          tier,
          held: false,
        });
      }
    }
  });

  test("cire-api needs the guest link key on dev, keeps it on production once set, and no other Worker holds it", () => {
    const name = "CIRE_GUEST_LINK_SECRET";
    expect(reads("cire/api/src", name)).toBe(true);
    const entry = read("cire/api/src/worker-app.ts")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    expect(entry).toMatch(/guestLinkSecret:\s*env\.CIRE_GUEST_LINK_SECRET\s*\?\?\s*null/);
    for (const tier of TIERS) {
      const row = tierSecrets("cire-api", tier);
      expect({
        tier,
        optional: row.optional.includes(name),
        required: row.secrets.includes(name),
      }).toEqual({ tier, optional: tier === "production", required: tier === "dev" });
      for (const worker of ["osn-api", "zap-api", "cire-invites"] as const) {
        const other = tierSecrets(worker, tier);
        expect({
          worker,
          tier,
          held: [...other.secrets, ...other.optional].includes(name),
        }).toEqual({
          worker,
          tier,
          held: false,
        });
      }
    }
  });

  test("zap-api production forbids the GrowthBook key no zap code reads, while cire-api production keeps its own", () => {
    expect(reads("zap/api/src", "GROWTHBOOK_CLIENT_KEY")).toBe(false);
    expect(tierSecrets("zap-api", "production").forbidden).toContain("GROWTHBOOK_CLIENT_KEY");
    expect(tierSecrets("cire-api", "production").secrets).toContain("GROWTHBOOK_CLIENT_KEY");
  });

  test("the billing Worker holds its own Stripe key and webhook secret on both tiers, never cire-api's platform key; production's stay on the Worker", () => {
    for (const tier of ["dev", "production"] as const) {
      const row = tierSecrets("billing-api-cire", tier);
      expect(row.secrets).toEqual(["BILLING_STRIPE_SECRET_KEY", "STRIPE_BILLING_WEBHOOK_SECRET"]);
      expect(row.optional).toEqual([]);
      expect(row.forbidden).toContain("STRIPE_SECRET_KEY");
    }
    expect(tierSecrets("billing-api-cire", "production")).toMatchObject({
      scriptName: "billing-api-cire-production",
      source: "worker",
    });
  });

  const AI_KEY = "MUSUBI_AI_ANTHROPIC_KEY";

  const SUPPORT_SECRETS = [
    "SUPPORT_ACCESS_AUD",
    "SUPPORT_ACCESS_TEAM",
    "SUPPORT_OPERATOR_EMAIL",
  ] as const;

  test("the Musubi support Worker may hold its inbox's three settings on dev, needs none, and has no production Worker", () => {
    const row = SECRET_INVENTORY.find((entry) => entry.worker === "musubi-support");
    expect(row?.sourceDir).toBe("musubi/support/src");
    expect(row?.tiers.dev).toMatchObject({
      scriptName: "musubi-support-dev",
      source: "environment",
      secrets: [],
      optional: SUPPORT_SECRETS,
    });
    expect(row?.tiers.production).toMatchObject({
      scriptName: null,
      source: "worker",
      secrets: [],
      optional: [],
    });
  });

  test.each(
    rows
      .filter((row) => row.worker !== "musubi-support")
      .map((row) => [row.worker, row.tier, row] as const),
  )(
    "%s on %s must never hold the support inbox's settings, and its code never reads them",
    (_, __, row) => {
      for (const name of SUPPORT_SECRETS) {
        expect(row.forbidden).toContain(name);
        expect([...row.secrets, ...row.optional]).not.toContain(name);
        expect(reads(row.sourceDir, name)).toBe(false);
      }
    },
  );

  test("the Musubi AI Worker may hold its Anthropic key on dev, needs none, and has no production Worker", () => {
    const row = SECRET_INVENTORY.find((entry) => entry.worker === "musubi-ai");
    expect(row?.sourceDir).toBe("musubi/ai/src");
    expect(row?.tiers.dev).toMatchObject({
      scriptName: "musubi-ai-dev",
      secrets: [],
      optional: [AI_KEY],
    });
    expect(row?.tiers.production).toEqual({
      scriptName: null,
      source: "worker",
      secrets: [],
      optional: [],
      forbidden: [...SUPPORT_SECRETS],
    });
  });

  test.each(
    rows.filter((row) => row.worker !== "musubi-ai").map((row) => [row.worker, row.tier, row]),
  )("%s on %s must never hold the Anthropic key, and its code never reads it", (_, __, row) => {
    expect(row.forbidden).toContain(AI_KEY);
    expect([...row.secrets, ...row.optional]).not.toContain(AI_KEY);
    expect(reads(row.sourceDir, AI_KEY)).toBe(false);
  });

  test.each([
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_CUSTOM_HEADERS",
    "ANTHROPIC_LOG",
  ])("the Musubi AI Worker must never hold %s, which Anthropic's SDK reads by itself", (name) => {
    const live = liveExpectations("dev").find((entry) => entry.worker === "musubi-ai");
    if (live === undefined) throw new Error("musubi-ai has no dev expectation");
    expect(tierSecrets("musubi-ai", "dev").forbidden).toContain(name);
    expect(liveDiff(live, [name])).toMatchObject({ forbidden: [name] });
    expect(liveDiff(live, [AI_KEY])).toMatchObject({ missing: [], unexpected: [], forbidden: [] });
    expect(liveDiff(live, [])).toMatchObject({ missing: [], unexpected: [], forbidden: [] });
  });

  const AI_OPERATOR = "OSN_AI_OPERATOR_SECRET";

  test("osn-api on dev may hold the Musubi AI operator's secret for one run, and no deploy uploads or needs it", () => {
    const row = tierSecrets("osn-api", "dev");
    expect([...row.secrets, ...row.optional, ...row.forbidden]).not.toContain(AI_OPERATOR);
    expect(reads("osn/api/src", AI_OPERATOR)).toBe(true);
  });

  test.each(
    rows
      .filter((row) => row.scriptName !== null)
      .filter((row) => row.worker !== "osn-api" || row.tier === "production")
      .map((row) => [row.worker, row.tier, row] as const),
  )("%s on %s must never hold the Musubi AI operator's secret", (worker, _tier, row) => {
    expect(row.forbidden).toContain(AI_OPERATOR);
    expect([...row.secrets, ...row.optional]).not.toContain(AI_OPERATOR);
    expect(reads(row.sourceDir, AI_OPERATOR)).toBe(worker === "osn-api");
  });

  const AI_PROBE = "CIRE_AI_PROBE_SECRET";

  test("cire-api on dev may hold the Musubi AI probe's secret for one run, and no deploy uploads or needs it", () => {
    const row = tierSecrets("cire-api", "dev");
    expect([...row.secrets, ...row.optional, ...row.forbidden]).not.toContain(AI_PROBE);
    expect(reads("cire/api/src", AI_PROBE)).toBe(true);
  });

  test.each(
    rows
      .filter((row) => row.scriptName !== null)
      .filter((row) => row.worker !== "cire-api" || row.tier === "production")
      .map((row) => [row.worker, row.tier, row] as const),
  )("%s on %s must never hold the Musubi AI probe's secret", (worker, _tier, row) => {
    expect(row.forbidden).toContain(AI_PROBE);
    expect([...row.secrets, ...row.optional]).not.toContain(AI_PROBE);
    expect(reads(row.sourceDir, AI_PROBE)).toBe(worker === "cire-api");
  });

  test("no name collides with what Alchemy or the deploy job sets", () => {
    for (const row of rows) {
      const collisions = [...row.secrets, ...row.optional].filter(
        (name) =>
          name.startsWith("ALCHEMY_") ||
          name.startsWith("CLOUDFLARE_") ||
          name.startsWith("GITHUB_") ||
          DEPLOY_ENVIRONMENT.includes(name),
      );
      expect({ worker: row.worker, tier: row.tier, collisions }).toEqual({
        worker: row.worker,
        tier: row.tier,
        collisions: [],
      });
    }
  });

  test("a name feeds two Workers in one tier only when listed as a shared value", () => {
    const users = new Map<string, WorkerKey[]>();
    for (const row of rows) {
      for (const name of [...row.secrets, ...row.optional]) {
        const key = `${row.tier}:${name}`;
        users.set(key, [...(users.get(key) ?? []), row.worker]);
      }
    }
    const shared = [...users.entries()]
      .filter(([, workers]) => workers.length > 1)
      .map(([key, workers]) => `${key}=${workers.toSorted().join("+")}`)
      .toSorted();
    expect(shared).toEqual(
      SHARED_SECRET_VALUES.map(
        (entry) => `${entry.tier}:${entry.name}=${entry.workers.toSorted().join("+")}`,
      ).toSorted(),
    );
  });
});

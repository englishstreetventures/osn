import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { tierSecrets } from "@shared/infra";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  evaluateZap,
  productionEnv,
  removeEvaluations,
  resourcesOf,
  stackEnv,
  type Evaluation,
} from "./evaluate";

interface WranglerTier {
  readonly vars: Readonly<Record<string, string>>;
  readonly d1_databases: readonly { readonly binding: string }[];
  readonly r2_buckets: readonly { readonly binding: string; readonly bucket_name: string }[];
  readonly triggers?: { readonly crons: readonly string[] };
}

interface WranglerConfig {
  readonly compatibility_date: string;
  readonly compatibility_flags: readonly string[];
  readonly env: { readonly production: WranglerTier };
}

const wrangler = Bun.TOML.parse(
  readFileSync(fileURLToPath(new URL("../../../zap/api/wrangler.toml", import.meta.url)), "utf8"),
) as WranglerConfig;

/** No zap code reads a GrowthBook key; the inventory forbids it on both tiers. */
const RETIRED = "GROWTHBOOK_CLIENT_KEY";

let dev: Evaluation;

beforeAll(async () => {
  dev = await evaluateZap({ stage: "dev", env: stackEnv() });
});

afterAll(removeEvaluations);

describe("zap-api on dev against Wrangler's production config", () => {
  test("K2: binding, var and secret names are production's plus the tier marker and CORS list; the retired GrowthBook key is in neither", () => {
    const production = wrangler.env.production;
    const secrets = tierSecrets("zap-api", "production");
    const productionNames = [
      ...Object.keys(production.vars),
      ...production.d1_databases.map((database) => database.binding),
      ...production.r2_buckets.map((bucket) => bucket.binding),
      ...secrets.secrets,
      ...secrets.optional,
    ].toSorted();
    const devNames = Object.keys(resourcesOf(dev).ZapApi?.Props.env ?? {}).toSorted();

    // Dev adds exactly the tier marker and the CORS list to production's
    // names, and lacks the replay's secret: the operator replays production's
    // records alone; on dev the route answers 501 unless put by hand for a drill.
    const devOnly = new Set(["OSN_ENV", "ZAP_CORS_ORIGIN"]);
    const productionOnly = new Set(["ZAP_DELETION_REPLAY_SECRET"]);
    expect(devNames.filter((name) => !devOnly.has(name))).toEqual(
      productionNames.filter((name) => !productionOnly.has(name)),
    );
    expect(devNames).toEqual(
      [
        "DB",
        "DELETION_RECORDS",
        "INTERNAL_SERVICE_SECRET",
        "OSN_API_URL",
        "OSN_ARC_KID_SECRET",
        "OSN_ENV",
        "OSN_ISSUER_URL",
        "OSN_JWKS_URL",
        "ZAP_CORS_ORIGIN",
      ].toSorted(),
    );
    expect(devNames).not.toContain(RETIRED);
    expect(productionNames).not.toContain(RETIRED);
    expect(tierSecrets("zap-api", "dev").forbidden).toContain(RETIRED);
    expect(secrets.forbidden).toContain(RETIRED);
  });

  test("K3: compatibility date and flags equal Wrangler's plus legacy_module_registry; crons equal production's", () => {
    const props = resourcesOf(dev).ZapApi?.Props;
    expect(props?.compatibility).toEqual({
      date: wrangler.compatibility_date,
      flags: [...wrangler.compatibility_flags, "legacy_module_registry"],
    });
    expect(props?.crons).toEqual(wrangler.env.production.triggers?.crons ?? []);
  });
});

describe("PA: zap-api on production against Wrangler's production config", () => {
  let production: Evaluation;

  beforeAll(async () => {
    production = await evaluateZap({ stage: "production", env: productionEnv() });
  });

  test("PA1: zap-api's vars equal [env.production]'s exactly, it binds its database and its deletion-record bucket by name, and it uploads no secret", () => {
    const resources = resourcesOf(production);
    const env = resources.ZapApi?.Props.env ?? {};
    const vars = Object.fromEntries(
      Object.entries(env).filter(([, value]) => typeof value === "string"),
    );
    expect(vars).toEqual(wrangler.env.production.vars);
    expect(env.DB).toBe(resources.ZapDb);
    expect(resources.ZapDb?.Props.name).toBe(productionDatabase.database_name);
    const buckets = wrangler.env.production.r2_buckets;
    expect(buckets.map((bucket) => bucket.binding)).toEqual(["DELETION_RECORDS"]);
    expect(env.DELETION_RECORDS).toBe(resources.ZapDeletionRecords);
    expect(resources.ZapDeletionRecords?.Props.name).toBe(buckets[0]?.bucket_name);
    expect(Object.keys(env).toSorted()).toEqual(
      [
        ...Object.keys(wrangler.env.production.vars),
        productionDatabase.binding,
        ...buckets.map((bucket) => bucket.binding),
      ].toSorted(),
    );
  });

  test("PA3: zap-api's domain, crons and compatibility are [env.production]'s, plus legacy_module_registry; its Workers Logs stay off, as the file sets no observability.enabled", () => {
    const props = resourcesOf(production).ZapApi?.Props;
    expect(productionConfig.routes).toEqual([{ pattern: props?.domain, custom_domain: true }]);
    expect(props?.crons).toEqual(wrangler.env.production.triggers?.crons ?? []);
    expect(props?.compatibility).toEqual({
      date: wrangler.compatibility_date,
      flags: [...wrangler.compatibility_flags, "legacy_module_registry"],
    });
    expect(productionConfig.observability.enabled).toBeUndefined();
    expect(props?.observability).toMatchObject({
      enabled: false,
      redactQueryString: productionConfig.observability.redact_query_string,
      logs: { enabled: false, invocationLogs: false },
      traces: { enabled: productionConfig.observability.traces.enabled },
    });
  });
});

/** `[env.production]` with the fields the production tests read. */
const productionConfig = wrangler.env.production as unknown as {
  readonly routes: readonly { readonly pattern: string; readonly custom_domain: boolean }[];
  readonly observability: {
    readonly enabled?: boolean;
    readonly redact_query_string: boolean;
    readonly traces: { readonly enabled: boolean };
  };
};
const productionDatabase = (
  wrangler.env.production.d1_databases as unknown as readonly {
    readonly binding: string;
    readonly database_name: string;
  }[]
)[0]!;

import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { Redacted } from "effect";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { listMigrations } from "../../../scripts/migration-files";
import {
  evaluateMusubi,
  failureOf,
  generateArcPublicJwk,
  productionEnv,
  removeEvaluations,
  resourcesOf,
  stackEnv,
  type Evaluation,
} from "./evaluate";

const KEY = "MUSUBI_AI_ANTHROPIC_KEY";
const packageDir = fileURLToPath(new URL("..", import.meta.url));
const migrationChain = fileURLToPath(new URL("../../ai/migrations", import.meta.url));

let env: Readonly<Record<string, string | undefined>>;
let dev: Evaluation;
let probe: Evaluation;

beforeAll(async () => {
  env = stackEnv(await generateArcPublicJwk());
  dev = await evaluateMusubi({ stage: "dev", env });
  probe = await evaluateMusubi({ stage: "probe", env });
});

afterAll(removeEvaluations);

const boundTo = (evaluation: Evaluation, id: string): readonly string[] => {
  const resources = resourcesOf(evaluation);
  const target = resources[id];
  expect(target, `the stack declares no ${id}`).toBeDefined();
  return Object.entries(resources).flatMap(([owner, resource]) =>
    Object.entries(resource.Props.env ?? {}).flatMap(([binding, value]) =>
      value === target ? [`${owner}.${binding}`] : [],
    ),
  );
};

describe("the Musubi AI Worker on dev", () => {
  test("AI1: is musubi-ai-dev, built from @musubi/ai's entry, and nothing outside this stack reaches it: no domain, no workers.dev or preview URL and no cron", () => {
    const props = resourcesOf(dev).MusubiAi?.Props;
    expect(props?.name).toBe("musubi-ai-dev");
    expect(resourcesOf(probe).MusubiAi?.Props.name).toBe("musubi-ai-probe");
    expect(resolve(packageDir, props?.main ?? "")).toBe(
      fileURLToPath(new URL("../../ai/src/entry.ts", import.meta.url)),
    );
    expect({
      bundle: props?.bundle,
      domain: props?.domain ?? null,
      crons: props?.crons ?? [],
      workersDev: props?.workersDev,
    }).toEqual({
      bundle: true,
      domain: null,
      crons: [],
      workersDev: { enabled: false, previewsEnabled: false },
    });
  });

  test("AI2: AI is on for dev alone and the three limits are dev's; it holds its database, its limiter and its key, and nothing else", () => {
    for (const [evaluation, enabled] of [
      [dev, "true"],
      [probe, "false"],
    ] as const) {
      const resources = resourcesOf(evaluation);
      const { DB, RL_AI_PROFILE_20_60, [KEY]: key, ...vars } = resources.MusubiAi?.Props.env ?? {};
      expect(vars).toEqual({
        OSN_ENV: "dev",
        AI_ENABLED: enabled,
        AI_DAILY_CAP: "5000000",
        AI_FREE_DAILY_CAP: "1000000",
        AI_FREE_OWNER_CAP: "200000",
      });
      expect(DB).toBe(resources.MusubiAiDb);
      expect(RL_AI_PROFILE_20_60).toMatchObject({
        kind: "Cloudflare.RateLimit",
        namespaceId: "2108",
        simple: { limit: 20, period: 60 },
      });
      expect(Redacted.isRedacted(key) ? Redacted.value(key) : key).toBe(env[KEY]);
      expect(env[KEY]).toBeTruthy();
    }
  });

  test("AI3: keeps logs, invocation logs and native traces on, with query strings redacted", () => {
    expect(resourcesOf(dev).MusubiAi?.Props.observability).toEqual({
      enabled: true,
      headSamplingRate: 1,
      redactQueryString: true,
      logs: { enabled: true, invocationLogs: true },
      traces: { enabled: true, headSamplingRate: 1 },
      issues: { enabled: true },
    });
  });

  test("AI4: musubi-ai-db-dev is this Worker's alone, takes osn-db-dev's settings, and is migrated from @musubi/ai's chain with nothing imported", () => {
    const db = resourcesOf(dev).MusubiAiDb;
    expect(db?.Type).toBe("Cloudflare.D1Database");
    expect(db?.Props.name).toBe("musubi-ai-db-dev");
    expect(resourcesOf(probe).MusubiAiDb?.Props.name).toBe("musubi-ai-db-probe");
    expect(boundTo(dev, "MusubiAiDb")).toEqual(["MusubiAi.DB"]);
    expect(boundTo(dev, "OsnDb")).toEqual(["OsnApi.DB"]);
    expect(db?.Props.readReplication).toEqual({ mode: "disabled" });
    expect(db?.Props.jurisdiction).toBe("default");
    expect(db?.Props.primaryLocationHint).toBe("oc");
    expect(db?.Props.importFiles).toBeUndefined();
    const migrations = join(dev.generatedDir, "migrations", "musubi-ai-db");
    expect(db?.Props.migrations).toEqual({ dir: migrations, table: "__alchemy_migrations" });
    const chain = listMigrations(migrationChain).toSorted();
    expect(chain.length).toBeGreaterThan(0);
    expect(readdirSync(migrations).toSorted()).toEqual(chain);
  });

  test("AI5: osn-api alone binds it, as AI, to AiAccount and never to CireAi", () => {
    for (const evaluation of [dev, probe]) {
      const resources = resourcesOf(evaluation);
      const binders = Object.entries(resources).flatMap(([owner, resource]) =>
        Object.entries(resource.Props.env ?? {}).flatMap(([binding, value]) => {
          const bound = value as { readonly worker?: unknown; readonly entrypoint?: string } | null;
          return bound?.worker !== undefined && bound.worker === resources.MusubiAi
            ? [`${owner}.${binding}: ${bound.entrypoint}`]
            : [];
        }),
      );
      expect(binders).toEqual(["OsnApi.AI: AiAccount"]);
    }
  });

  test("AI9: osn-api is told to expect the Worker on every stage that binds it", () => {
    for (const evaluation of [dev, probe]) {
      expect(resourcesOf(evaluation).OsnApi?.Props.env?.AI_EXPECTED).toBe("true");
    }
  });

  test.each([
    ["unset", undefined],
    ["empty, as GitHub passes a secret nobody has added", ""],
  ])("AI6: the stack still deploys with the key %s, and the Worker holds none", async (_, key) => {
    const resources = resourcesOf(
      await evaluateMusubi({ stage: "dev", env: { ...env, [KEY]: key } }),
    );
    expect(resources.MusubiAi?.Props.name).toBe("musubi-ai-dev");
    expect(resources.MusubiAi?.Props.env).not.toHaveProperty(KEY);
    expect(resources.OsnApi?.Props.env).toHaveProperty("AI");
  });

  test("AI7: a padded key refuses the run before it writes anything, naming the key and never printing it", async () => {
    const refused = await evaluateMusubi({
      stage: "dev",
      env: { ...env, [KEY]: "placeholder-padded\n" },
    });
    const failure = failureOf(refused);
    expect(failure).toMatchObject({
      _tag: "MissingSecretsError",
      worker: "musubi-ai",
      malformed: [KEY],
    });
    expect(String((failure as { readonly message: string }).message)).not.toContain(
      "placeholder-padded",
    );
    expect(existsSync(refused.generatedDir)).toBe(false);
    expect(refused.fetches).toEqual([]);
  });
});

describe("Musubi AI on production", () => {
  test("AI8: declares no Worker, no database and no binding on osn-api, whatever the run's environment holds", async () => {
    const production = await evaluateMusubi({
      stage: "production",
      env: { ...env, ...productionEnv() },
    });
    const resources = resourcesOf(production);
    expect(Object.keys(resources).filter((id) => id.startsWith("MusubiAi"))).toEqual([]);
    expect(resources.OsnApi?.Props.env).not.toHaveProperty("AI");
    expect(resources.OsnApi?.Props.env).not.toHaveProperty("AI_EXPECTED");
    expect(existsSync(join(production.generatedDir, "migrations", "musubi-ai-db"))).toBe(false);
    expect(production.fetches).toEqual([]);
  });
});

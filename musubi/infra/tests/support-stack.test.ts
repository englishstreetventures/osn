import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { requireSecrets } from "@shared/infra";
import { Effect, Redacted } from "effect";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { listMigrations } from "../../../scripts/migration-files";
import { inboxConfigOf, type Env } from "../../support/src/env";
import { PRODUCTION_DOMAINS, PRODUCTION_RESOURCE_KINDS } from "../src/declaration";
import {
  DEV_DOMAIN,
  evaluateMusubi,
  failureOf,
  generateArcPublicJwk,
  productionEnv,
  removeEvaluations,
  resourcesOf,
  stackEnv,
  type Evaluation,
} from "./evaluate";

const SECRETS = ["SUPPORT_ACCESS_AUD", "SUPPORT_ACCESS_TEAM", "SUPPORT_OPERATOR_EMAIL"] as const;

type SupportVars = Readonly<
  Record<Exclude<keyof Env, "DB" | "EMAIL" | (typeof SECRETS)[number]>, string>
>;

const packageDir = fileURLToPath(new URL("..", import.meta.url));
const migrationChain = fileURLToPath(new URL("../../support/migrations", import.meta.url));

let env: Readonly<Record<string, string | undefined>>;
let dev: Evaluation;
let probe: Evaluation;

beforeAll(async () => {
  env = stackEnv(await generateArcPublicJwk());
  dev = await evaluateMusubi({ stage: "dev", env });
  probe = await evaluateMusubi({ stage: "probe", env });
});

afterAll(removeEvaluations);

const envOf = (evaluation: Evaluation) => resourcesOf(evaluation).MusubiSupport?.Props.env ?? {};

const plain = (value: unknown): unknown =>
  Redacted.isRedacted(value) ? Redacted.value(value) : value;

const givenOn = (evaluation: Evaluation): Env =>
  Object.fromEntries(
    Object.entries(envOf(evaluation)).map(([name, value]) => [name, plain(value)]),
  ) as Env;

const bindersOf = (evaluation: Evaluation, holds: (value: unknown) => string | null) =>
  Object.entries(resourcesOf(evaluation)).flatMap(([owner, resource]) =>
    Object.entries(resource.Props.env ?? {}).flatMap(([binding, value]) => {
      const held = holds(value);
      return held === null ? [] : [`${owner}.${binding}${held}`];
    }),
  );

describe("the Musubi support Worker on dev", () => {
  test("SU1: is musubi-support-dev, built from @musubi/support's entry, served at the inbox's host alone: no workers.dev or preview URL and no cron", () => {
    const props = resourcesOf(dev).MusubiSupport?.Props;
    expect(props?.name).toBe("musubi-support-dev");
    expect(resourcesOf(probe).MusubiSupport?.Props.name).toBe("musubi-support-probe");
    expect(resolve(packageDir, props?.main ?? "")).toBe(
      fileURLToPath(new URL("../../support/src/entry.ts", import.meta.url)),
    );
    expect({
      bundle: props?.bundle,
      domain: props?.domain,
      crons: props?.crons,
      workersDev: props?.workersDev,
    }).toEqual({
      bundle: true,
      domain: `support.musubi.${DEV_DOMAIN}`,
      crons: [],
      workersDev: { enabled: false, previewsEnabled: false },
    });
  });

  test("SU2: support is on for dev alone, and it holds its database, its mail binding, its hosts and the inbox's three settings, and nothing else", () => {
    for (const [evaluation, enabled, base] of [
      [dev, "true", DEV_DOMAIN],
      [probe, "false", `probe.${DEV_DOMAIN}`],
    ] as const) {
      const held = envOf(evaluation);
      const vars: SupportVars = {
        SUPPORT_ENABLED: enabled,
        OSN_ENV: "dev",
        SUPPORT_INBOX_ORIGIN: `https://support.musubi.${base}`,
        SUPPORT_FROM_CIRE: `support@cire.${base}`,
        SUPPORT_FROM_MUSUBI: `support@musubi.${base}`,
        SUPPORT_HOST_HELP_URL: `https://host.cire.${base}/#/help`,
        SUPPORT_VENDOR_HELP_URL: `https://vendor.cire.${base}/#/help`,
        SUPPORT_ACCOUNT_HELP_URL: `https://musubi.${base}/`,
      };
      expect(Object.keys(held).toSorted()).toEqual(
        ["DB", "EMAIL", ...Object.keys(vars), ...SECRETS].toSorted(),
      );
      expect(held).toMatchObject(vars);
      expect(held.DB).toBe(resourcesOf(evaluation).MusubiSupportDb);
      for (const name of SECRETS) {
        expect({ name, secret: Redacted.isRedacted(held[name]) }).toEqual({ name, secret: true });
        expect(plain(held[name])).toBe(env[name]);
        expect(env[name]).toBeTruthy();
      }
    }
  });

  test("SU3: the inbox opens with what the stack gives it", () => {
    expect(inboxConfigOf(givenOn(dev))).toEqual({
      team: env.SUPPORT_ACCESS_TEAM,
      audience: env.SUPPORT_ACCESS_AUD,
      operator: env.SUPPORT_OPERATOR_EMAIL,
      origin: `https://support.musubi.${DEV_DOMAIN}`,
    });
  });

  test.each([
    "placeholder.cloudflareaccess.com",
    "Placeholder.CloudflareAccess.com",
    "a.b",
    `${"a".repeat(63)}.test`,
    `${"a".repeat(64)}.test`,
    "placeholder",
    "https://placeholder.cloudflareaccess.com",
    "placeholder.cloudflareaccess.com/",
    "placeholder.cloudflareaccess.com:443",
    "placeholder.cloudflareaccess.com.",
    "-placeholder.cloudflareaccess.com",
    "place_holder.cloudflareaccess.com",
    "placeholder.cloudflareaccess.com\nplaceholder",
    "\u212Aplaceholder.cloudflareaccess.com",
  ])("SU3: a deploy takes the Access team %j exactly when the inbox opens with it", (team) => {
    const deploys = (() => {
      try {
        requireSecrets({
          worker: "musubi-support",
          stage: "dev",
          env: { SUPPORT_ACCESS_TEAM: team },
        });
        return true;
      } catch {
        return false;
      }
    })();
    expect({ deploys }).toEqual({
      deploys: inboxConfigOf({ ...givenOn(dev), SUPPORT_ACCESS_TEAM: team }) !== null,
    });
  });

  test("SU4: its mail binding sends from its two senders and no other address", async () => {
    for (const evaluation of [dev, probe]) {
      const { EMAIL, SUPPORT_FROM_CIRE, SUPPORT_FROM_MUSUBI } = envOf(evaluation);
      const senders = [SUPPORT_FROM_CIRE, SUPPORT_FROM_MUSUBI];
      expect(await Effect.runPromise(EMAIL as Effect.Effect<unknown>)).toMatchObject({
        kind: "Cloudflare.Email.SendEmail",
        name: "EMAIL",
        allowedSenderAddresses: senders,
      });
      const lowered = (evaluation.bindings.MusubiSupport ?? []).flatMap(
        (entry) =>
          (entry.data as { readonly bindings?: readonly { readonly type?: string }[] }).bindings ??
          [],
      );
      expect(lowered.filter(({ type }) => type === "send_email")).toEqual([
        expect.objectContaining({ name: "EMAIL", allowedSenderAddresses: senders }),
      ]);
    }
  });

  test("SU5: keeps its own logs and native traces, with query strings redacted, and no log of each request", () => {
    expect(resourcesOf(dev).MusubiSupport?.Props.observability).toEqual({
      enabled: true,
      headSamplingRate: 1,
      redactQueryString: true,
      logs: { enabled: true, invocationLogs: false },
      traces: { enabled: true, headSamplingRate: 1 },
      issues: { enabled: true },
    });
  });

  test("SU6: musubi-support-db-dev is this Worker's alone, takes osn-db-dev's settings, and is migrated from @musubi/support's chain with nothing imported", () => {
    const db = resourcesOf(dev).MusubiSupportDb;
    expect(db?.Type).toBe("Cloudflare.D1Database");
    expect(db?.Props.name).toBe("musubi-support-db-dev");
    expect(resourcesOf(probe).MusubiSupportDb?.Props.name).toBe("musubi-support-db-probe");
    expect(bindersOf(dev, (value) => (value === db ? "" : null))).toEqual(["MusubiSupport.DB"]);
    expect(db?.Props.readReplication).toEqual({ mode: "disabled" });
    expect(db?.Props.jurisdiction).toBe("default");
    expect(db?.Props.primaryLocationHint).toBe("oc");
    expect(db?.Props.importFiles).toBeUndefined();
    const migrations = join(dev.generatedDir, "migrations", "musubi-support-db");
    expect(db?.Props.migrations).toEqual({ dir: migrations, table: "__alchemy_migrations" });
    const chain = listMigrations(migrationChain).toSorted();
    expect(chain.length).toBeGreaterThan(0);
    expect(readdirSync(migrations).toSorted()).toEqual(chain);
  });

  test("SU7: osn-api alone binds it, as SUPPORT, to MusubiSupport and never to CireSupport", () => {
    for (const evaluation of [dev, probe]) {
      const support = resourcesOf(evaluation).MusubiSupport;
      expect(support).toBeDefined();
      expect(
        bindersOf(evaluation, (value) => {
          const bound = value as { readonly worker?: unknown; readonly entrypoint?: string } | null;
          return bound?.worker === support ? `: ${bound?.entrypoint}` : null;
        }),
      ).toEqual(["OsnApi.SUPPORT: MusubiSupport"]);
    }
  });

  test("SU11: osn-api is told to expect the Worker on every stage that binds it", () => {
    for (const evaluation of [dev, probe]) {
      expect(resourcesOf(evaluation).OsnApi?.Props.env?.SUPPORT_EXPECTED).toBe("true");
    }
  });

  test.each([
    ["unset", undefined],
    ["empty, as GitHub passes a secret nobody has added", ""],
  ])(
    "SU8: the stack still deploys with the three settings %s, and the Worker holds none",
    async (_, value) => {
      const resources = resourcesOf(
        await evaluateMusubi({
          stage: "dev",
          env: { ...env, ...Object.fromEntries(SECRETS.map((name) => [name, value])) },
        }),
      );
      expect(resources.MusubiSupport?.Props.name).toBe("musubi-support-dev");
      for (const name of SECRETS) {
        expect(resources.MusubiSupport?.Props.env).not.toHaveProperty(name);
      }
      expect(resources.OsnApi?.Props.env).toHaveProperty("SUPPORT");
    },
  );

  test.each(SECRETS)(
    "SU9: a padded %s refuses the run before it writes anything, naming the setting and never printing it",
    async (name) => {
      const refused = await evaluateMusubi({
        stage: "dev",
        env: { ...env, [name]: "placeholder-padded\n" },
      });
      const failure = failureOf(refused);
      expect(failure).toMatchObject({
        _tag: "MissingSecretsError",
        worker: "musubi-support",
        malformed: [name],
      });
      expect(String((failure as { readonly message: string }).message)).not.toContain(
        "placeholder-padded",
      );
      expect(existsSync(refused.generatedDir)).toBe(false);
      expect(refused.fetches).toEqual([]);
    },
  );
});

describe("Musubi support on production", () => {
  test("SU10: declares no Worker, database, secret, host or binding, whatever the run's environment holds", async () => {
    const production = await evaluateMusubi({
      stage: "production",
      env: { ...env, ...productionEnv() },
    });
    const resources = resourcesOf(production);
    expect(Object.keys(resources)).toContain("OsnApi");
    expect(Object.keys(resources).filter((id) => /support/i.test(id))).toEqual([]);
    expect(
      Object.values(resources).flatMap(({ LogicalId, Props }) =>
        /support/i.test(`${Props.name} ${JSON.stringify(Props.domain ?? null)}`) ? [LogicalId] : [],
      ),
    ).toEqual([]);
    expect(
      Object.entries(resources).flatMap(([id, { Props }]) =>
        Object.keys(Props.env ?? {}).flatMap((name) =>
          /support/i.test(name) || name === "EMAIL" ? [`${id}.${name}`] : [],
        ),
      ),
    ).toEqual([]);
    expect(
      Object.values(production.bindings).flatMap((entries) =>
        entries.filter((entry) => JSON.stringify(entry.data).includes("send_email")),
      ),
    ).toEqual([]);
    expect(Object.keys(PRODUCTION_RESOURCE_KINDS).filter((id) => /support/i.test(id))).toEqual([]);
    expect(Object.values(PRODUCTION_DOMAINS).filter((host) => /support/.test(host ?? ""))).toEqual(
      [],
    );
    expect(readdirSync(join(production.generatedDir, "migrations"))).toEqual(["osn-db"]);
    expect(production.fetches).toEqual([]);
  });
});

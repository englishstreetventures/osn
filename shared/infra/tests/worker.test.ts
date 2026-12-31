import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { Redacted } from "effect";
import { describe, expect, test } from "vitest";

import { aotEntryOf } from "../src/aot";
import { ProductionNotAdoptedError } from "../src/production";
import { tierSecrets } from "../src/secrets/inventory";
import { requireSecrets } from "../src/secrets/require";
import type { Tier } from "../src/stage";
import {
  AotEntryMissingError,
  apiWorkerProps,
  AotWithoutBundleError,
  BindingNameClashError,
  ProductionObservabilityError,
  ProductionPreviewUrlsError,
  ReservedBuildVarError,
  SecretAsPlainBindingError,
  siteWorkerProps,
  UndeclaredSecretsError,
  type ApiWorkerInput,
} from "../src/worker";
import { alchemyDir } from "./support/cloudflare-dir";

const cireApiSecrets = (tier: Tier): Record<string, Redacted.Redacted<string>> =>
  Object.fromEntries(
    tierSecrets("cire-api", tier).secrets.map((name) => [name, Redacted.make("not-a-real-secret")]),
  );

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
}

const cireApiDev: ApiWorkerInput = {
  worker: "cire-api",
  name: "cire-api-dev",
  stage: "dev",
  main: "tests/fixtures/api-worker/index.ts",
  bundle: true,
  assets: null,
  aot: null,
  compatibility: {
    date: "2025-03-01",
    flags: ["nodejs_compat", "nodejs_compat_populate_process_env"],
  },
  domain: "api.dev.cireweddings.com",
  crons: ["0 4 * * *"],
  workersDev: false,
  previewUrls: false,
  vars: { OSN_ENV: "dev" },
  bindings: {},
  secrets: cireApiSecrets("dev"),
  observability: {
    logs: true,
    headSamplingRate: 1,
    redactQueryString: false,
    traces: { enabled: true, headSamplingRate: 1 },
    issues: false,
  },
};

const ADOPTED: readonly string[] = ["cire-api-production", "cire-invites", "osn-api-production"];

const cireApiProduction: ApiWorkerInput = {
  ...cireApiDev,
  name: "cire-api-production",
  stage: "production",
  domain: "api.cireweddings.com",
  secrets: {},
  observability: {
    logs: true,
    headSamplingRate: 1,
    redactQueryString: true,
    traces: { enabled: false },
    issues: true,
  },
};

describe("apiWorkerProps", () => {
  test("serves workers.dev and version preview URLs only as the input says", () => {
    expect(apiWorkerProps(cireApiDev).workersDev).toEqual({
      enabled: false,
      previewsEnabled: false,
    });
    expect(apiWorkerProps({ ...cireApiDev, stage: "pr-7", previewUrls: true }).workersDev).toEqual({
      enabled: false,
      previewsEnabled: true,
    });
    expect(apiWorkerProps({ ...cireApiDev, workersDev: true }).workersDev).toEqual({
      enabled: true,
      previewsEnabled: false,
    });
  });

  test("BA1: refuses a production Worker no step has adopted, after every other production rule", () => {
    expect(apiWorkerProps(cireApiProduction).name).toBe("cire-api-production");
    expect(() => apiWorkerProps(cireApiProduction, [])).toThrow(ProductionNotAdoptedError);
    expect(() => apiWorkerProps(cireApiProduction, ["cire-api"])).toThrow(
      ProductionNotAdoptedError,
    );
    expect(apiWorkerProps(cireApiProduction, ["cire-api-production"]).name).toBe(
      "cire-api-production",
    );
    expect(() => apiWorkerProps({ ...cireApiProduction, previewUrls: true })).toThrow(
      ProductionPreviewUrlsError,
    );
    expect(apiWorkerProps(cireApiDev).name).toBe("cire-api-dev");
  });

  test.each([
    ["an optional secret", "osn-api", "production", { OSN_TOTP_ENCRYPTION_KEY_PREVIOUS: "plain" }],
    ["a forbidden name", "cire-api", "production", { RESEND_API_URL: "http://localhost:3010" }],
    ["the other tier's secret", "cire-api", "production", { STRIPE_SECRET_KEY: "plain" }],
  ] as const)(
    "refuses %s as a plain var, naming it and never its value",
    (_kind, worker, stage, vars) => {
      const error = thrown(() =>
        apiWorkerProps({
          ...cireApiProduction,
          worker,
          name: `${worker}-${stage}`,
          stage,
          secrets: {},
          vars,
        }),
      );
      expect(error).toBeInstanceOf(SecretAsPlainBindingError);
      expect(error).toMatchObject({ names: Object.keys(vars) });
      expect((error as Error).message).not.toContain(Object.values(vars)[0]);
    },
  );

  test("refuses a binding named like a secret the inventory lists", () => {
    expect(() =>
      apiWorkerProps({ ...cireApiDev, bindings: { RESEND_API_URL: {} as never } }),
    ).toThrow(SecretAsPlainBindingError);
  });

  const guestProduction: ApiWorkerInput = {
    ...cireApiProduction,
    worker: "cire-invites",
    name: "cire-invites",
    main: ".generated/invites-server/entry.mjs",
    bundle: false,
    domain: "invite.cireweddings.com",
    crons: [],
    vars: {},
    secrets: {},
    observability: {
      logs: true,
      headSamplingRate: 1,
      redactQueryString: true,
      traces: { enabled: true, headSamplingRate: 1 },
      invocationLogs: false,
      issues: true,
    },
  };

  test("O2: refuses invocation logs on the guest Worker on production", () => {
    const error = thrown(() =>
      apiWorkerProps({
        ...guestProduction,
        observability: { ...guestProduction.observability, invocationLogs: true },
      }),
    );
    expect(error).toBeInstanceOf(ProductionObservabilityError);
    expect((error as Error).message).toContain("invocation logs");
  });

  test("O3: refuses the guest Worker on production with query strings unredacted", () => {
    expect(() =>
      apiWorkerProps({
        ...guestProduction,
        observability: { ...guestProduction.observability, redactQueryString: false },
      }),
    ).toThrow(/redactQueryString/);
  });

  test("O4: every other Worker keeps native traces off on production", () => {
    const osnApi: ApiWorkerInput = {
      ...cireApiProduction,
      worker: "osn-api",
      name: "osn-api-production",
      observability: { ...cireApiProduction.observability, traces: { enabled: true } },
    };
    expect(() => apiWorkerProps(osnApi)).toThrow(/native traces/);
  });

  test("O5: cire-api keeps invocation logs off on production, since its paths name weddings", () => {
    expect(() =>
      apiWorkerProps({
        ...cireApiProduction,
        observability: { ...cireApiProduction.observability, invocationLogs: true },
      }),
    ).toThrow(/invocation logs/);
  });

  test("O6: a Worker whose paths name no wedding may keep invocation logs on production", () => {
    const osnApi: ApiWorkerInput = {
      ...cireApiProduction,
      worker: "osn-api",
      name: "osn-api-production",
      observability: { ...cireApiProduction.observability, invocationLogs: true },
    };
    expect(apiWorkerProps(osnApi, ADOPTED).observability?.logs).toEqual({
      enabled: true,
      invocationLogs: true,
    });
  });

  test("LG1: Workers Logs off uploads observability disabled, invocation logs off whatever the input says", () => {
    const off = apiWorkerProps({
      ...cireApiDev,
      observability: { ...cireApiDev.observability, logs: false, invocationLogs: true },
    });
    expect(off.observability).toMatchObject({
      enabled: false,
      logs: { enabled: false, invocationLogs: false },
    });
    expect(apiWorkerProps(cireApiDev).observability).toMatchObject({
      enabled: true,
      logs: { enabled: true },
    });
  });

  test("keeps invocation logs off unless the caller turns them on", () => {
    expect(apiWorkerProps(cireApiDev).observability).toEqual({
      enabled: true,
      headSamplingRate: 1,
      redactQueryString: false,
      logs: { enabled: true, invocationLogs: false },
      traces: { enabled: true, headSamplingRate: 1 },
      issues: { enabled: false },
    });
    const on = apiWorkerProps({
      ...cireApiDev,
      observability: { ...cireApiDev.observability, invocationLogs: true },
    });
    expect(on.observability?.logs).toEqual({ enabled: true, invocationLogs: true });
  });

  test("passes every var, binding and secret through env, secrets still redacted", () => {
    const withBinding: ApiWorkerInput = { ...cireApiDev, bindings: { CIRE_DB: {} as never } };
    const env = apiWorkerProps(withBinding).env as Record<string, unknown>;
    expect(Object.keys(env).toSorted()).toEqual(
      ["CIRE_DB", "OSN_ENV", ...tierSecrets("cire-api", "dev").secrets].toSorted(),
    );
    expect(Redacted.isRedacted(env.CIRE_OIDC_CLIENT_SECRET)).toBe(true);
  });

  test("refuses one name in two binding groups", () => {
    expect(() =>
      apiWorkerProps({ ...cireApiDev, vars: { CIRE_OIDC_CLIENT_SECRET: "plain" } }),
    ).toThrow(BindingNameClashError);
    expect(() => apiWorkerProps({ ...cireApiDev, bindings: { OSN_ENV: {} as never } })).toThrow(
      BindingNameClashError,
    );
    expect(() =>
      apiWorkerProps({ ...cireApiDev, bindings: { CIRE_OIDC_CLIENT_SECRET: {} as never } }),
    ).toThrow(BindingNameClashError);
  });

  test("refuses a name Alchemy binds itself", () => {
    expect(() => apiWorkerProps({ ...cireApiDev, vars: { ALCHEMY_STAGE: "dev" } })).toThrow(
      /ALCHEMY_STAGE/,
    );
    expect(() => apiWorkerProps({ ...cireApiDev, bindings: { ALCHEMY_X: {} as never } })).toThrow(
      /ALCHEMY_X/,
    );
  });

  test("passes an optional secret held during a rotation, still redacted", () => {
    const row = tierSecrets("osn-api", "dev");
    const optional = "OSN_TOTP_ENCRYPTION_KEY_PREVIOUS";
    expect(row.optional).toContain(optional);
    const env = Object.fromEntries(
      [...row.secrets, optional].map((name) => [name, `not-a-real-${name}`.padEnd(32, "x")]),
    );
    const props = apiWorkerProps({
      ...cireApiDev,
      worker: "osn-api",
      name: "osn-api-dev",
      main: "tests/fixtures/api-worker/index.ts",
      vars: {},
      secrets: requireSecrets({ worker: "osn-api", stage: "dev", env }),
    });
    const passed = (props.env as Record<string, unknown>)[optional];
    expect(Redacted.isRedacted(passed)).toBe(true);
  });

  test("refuses secrets that leave out a name the inventory requires, naming it", () => {
    const { CIRE_OIDC_CLIENT_SECRET: _dropped, ...secrets } = cireApiSecrets("dev");
    const error = thrown(() => apiWorkerProps({ ...cireApiDev, secrets }));
    expect(error).toBeInstanceOf(UndeclaredSecretsError);
    expect(error).toMatchObject({
      worker: "cire-api",
      tier: "dev",
      missing: ["CIRE_OIDC_CLIENT_SECRET"],
      unexpected: [],
    });
    expect((error as Error).message).not.toContain("not-a-real-secret");
  });

  test("refuses a secret the inventory does not declare for the Worker and tier, naming it", () => {
    const secrets = {
      ...cireApiSecrets("dev"),
      GROWTHBOOK_CLIENT_KEY: Redacted.make("not-a-real-secret"),
    };
    const error = thrown(() => apiWorkerProps({ ...cireApiDev, secrets }));
    expect(error).toBeInstanceOf(UndeclaredSecretsError);
    expect(error).toMatchObject({
      worker: "cire-api",
      tier: "dev",
      missing: [],
      unexpected: ["GROWTHBOOK_CLIENT_KEY"],
    });
    expect((error as Error).message).not.toContain("not-a-real-secret");
  });

  test("SW2: on production, whose secrets stay on the Workers, any secret passed is refused, naming it, and none is required", () => {
    for (const worker of ["osn-api", "billing-api-cire", "cire-api", "zap-api"] as const) {
      const row = tierSecrets(worker, "production");
      expect(row.source).toBe("worker");
      const secrets = Object.fromEntries(
        [...row.secrets, ...row.optional].map((name) => [name, Redacted.make("not-a-real-secret")]),
      );
      const input = { ...cireApiProduction, worker, name: row.scriptName, secrets };
      const error = thrown(() => apiWorkerProps(input, [row.scriptName]));
      expect(error).toBeInstanceOf(UndeclaredSecretsError);
      expect(error).toMatchObject({
        tier: "production",
        missing: [],
        unexpected: Object.keys(secrets).toSorted(),
      });
      expect((error as Error).message).toContain("stay on the Worker");
      expect((error as Error).message).not.toContain("not-a-real-secret");
      const env = apiWorkerProps({ ...input, secrets: {} }, [row.scriptName]).env;
      expect(Object.keys(env ?? {})).toEqual(Object.keys(cireApiProduction.vars));
    }
  });

  test("I3: OSN_API_URL is a var on dev and a secret on production, never both", () => {
    expect(tierSecrets("cire-api", "dev").secrets).not.toContain("OSN_API_URL");
    const asSecret = {
      ...cireApiSecrets("dev"),
      OSN_API_URL: Redacted.make("https://osn.invalid"),
    };
    const error = thrown(() => apiWorkerProps({ ...cireApiDev, secrets: asSecret }));
    expect(error).toBeInstanceOf(UndeclaredSecretsError);
    expect(error).toMatchObject({ unexpected: ["OSN_API_URL"] });
    const asVar = { ...cireApiDev.vars, OSN_API_URL: "https://id.musubi.example.test" };
    expect(apiWorkerProps({ ...cireApiDev, vars: asVar }).env).toMatchObject({
      OSN_API_URL: "https://id.musubi.example.test",
    });
    expect(() => apiWorkerProps({ ...cireApiDev, bindings: { OSN_API_URL: {} as never } })).toThrow(
      SecretAsPlainBindingError,
    );
    const withSecretName = { ...asVar, GROWTHBOOK_CLIENT_KEY: "not-a-real-key" };
    const refused = thrown(() => apiWorkerProps({ ...cireApiDev, vars: withSecretName }));
    expect(refused).toBeInstanceOf(SecretAsPlainBindingError);
    expect(refused).toMatchObject({ worker: "cire-api", names: ["GROWTHBOOK_CLIENT_KEY"] });
    expect(() =>
      apiWorkerProps({
        ...cireApiProduction,
        vars: { ...cireApiProduction.vars, OSN_API_URL: "https://osn.invalid" },
      }),
    ).toThrow(SecretAsPlainBindingError);
  });

  test("leaves zone routes unmanaged", () => {
    expect(apiWorkerProps(cireApiDev)).not.toHaveProperty("routes");
  });

  test("B8: a bundled Worker keeps Alchemy's own externals and every Bun-only module out of its bundle; a prebuilt one passes no build options", () => {
    const bundler = readFileSync(
      join(alchemyDir(), "src", "Workers", "Workerd", "Bundle.ts"),
      "utf8",
    );
    const options = bundler.slice(bundler.indexOf("const inputOptions: rolldown.InputOptions = {"));
    expect(options).toMatch(
      /^const inputOptions[^\n]*\n[^}]*?\n\s*external: \["lightningcss", "fsevents"\],\n\s*cwd,\n\s*\.\.\.overrides,\n/,
    );
    expect([...bundler.matchAll(/\bexternal: (\[[^\]]*\])/g)].map((match) => match[1])).toEqual([
      '["lightningcss", "fsevents"]',
      '["lightningcss", "fsevents"]',
    ]);

    expect(apiWorkerProps(cireApiDev).build).toEqual({
      input: { external: ["lightningcss", "fsevents", "drizzle-orm/bun-sqlite"] },
      output: { sourcemapExcludeSources: true },
    });
    expect(apiWorkerProps({ ...cireApiDev, bundle: false })).not.toHaveProperty("build");
  });

  test("B10: a Worker with an AOT entry bundles through the Elysia AOT plugin, points its capture import at nothing unless the plugin resolves it, ships with the capture constant false, and keeps rolldown's own module order, under which Elysia's validator cycle initialises", () => {
    const build = apiWorkerProps({
      ...cireApiDev,
      aot: { entry: "../../cire/api/src/aot-capture.ts" },
    }).build;
    expect(build?.input?.external).toEqual(["lightningcss", "fsevents", "drizzle-orm/bun-sqlite"]);
    expect(build?.output).toEqual({ strictExecutionOrder: false, sourcemapExcludeSources: true });
    expect(Object.keys(build?.input?.resolve?.alias ?? {})).toEqual(["./aot-capture$"]);
    expect(build?.input?.transform?.define).toEqual({
      __AOT_CAPTURE__: "false",
      __AOT_STAGE__: JSON.stringify("dev"),
      __AOT_VARS__: "{}",
      __AOT_SECRETS__: "[]",
      __AOT_BINDINGS__: "[]",
    });
    const capture = [build?.input?.plugins].flat(4).map(aotEntryOf).find(Boolean);
    expect(capture?.define.__AOT_VARS__).toBe(JSON.stringify(cireApiDev.vars));
    expect(JSON.parse(capture?.define.__AOT_SECRETS__ ?? "[]")).toEqual(
      expect.arrayContaining(Object.keys(cireApiDev.secrets)),
    );
    const plugins = [build?.input?.plugins].flat(4);
    expect(
      plugins.map((plugin) => (plugin instanceof Object && "name" in plugin ? plugin.name : null)),
    ).toEqual(["elysia-aot"]);
  });

  test("B13: a production capture compiles the routes of every secret any tier of the Worker may hold, never one production forbids, and is told every binding name", () => {
    const build = apiWorkerProps(
      { ...cireApiProduction, aot: { entry: "../../cire/api/src/aot-capture.ts" } },
      ["cire-api-production"],
    ).build;
    const capture = [build?.input?.plugins].flat(4).map(aotEntryOf).find(Boolean);
    const secrets: string[] = JSON.parse(capture?.define.__AOT_SECRETS__ ?? "[]");
    expect(tierSecrets("cire-api", "production").secrets).not.toContain("STRIPE_SECRET_KEY");
    expect(secrets).toContain("STRIPE_SECRET_KEY");
    expect(secrets).toEqual(
      expect.arrayContaining([...tierSecrets("cire-api", "production").secrets]),
    );
    for (const name of tierSecrets("cire-api", "production").forbidden)
      expect(secrets).not.toContain(name);
    expect(JSON.parse(capture?.define.__AOT_BINDINGS__ ?? "[]")).toEqual(
      Object.keys(cireApiProduction.bindings).toSorted(),
    );
  });

  test("B14: a bundled Worker whose source imports elysia is refused without an AOT entry, and built with one", () => {
    const elysiaWorker = { ...cireApiDev, main: "tests/fixtures/aot/clean-worker.ts" };
    expect(thrown(() => apiWorkerProps(elysiaWorker))).toBeInstanceOf(AotEntryMissingError);
    expect(
      apiWorkerProps({ ...elysiaWorker, aot: { entry: "tests/fixtures/aot/clean-capture.ts" } })
        .build?.output,
    ).toEqual({ strictExecutionOrder: false, sourcemapExcludeSources: true });
    expect(apiWorkerProps({ ...elysiaWorker, bundle: false })).not.toHaveProperty("build");
  });

  test("B11: no Worker var or secret may take Elysia's build marker", () => {
    expect(
      thrown(() => apiWorkerProps({ ...cireApiDev, vars: { ELYSIA_AOT_BUILD: "1" } })),
    ).toBeInstanceOf(ReservedBuildVarError);
    expect(
      thrown(() =>
        apiWorkerProps({
          ...cireApiDev,
          secrets: { ...cireApiDev.secrets, ELYSIA_AOT_BUILD: Redacted.make("not-a-real-secret") },
        }),
      ),
    ).toBeInstanceOf(ReservedBuildVarError);
  });

  test("B15: the elysia scan passes a source tree that imports no elysia, skips node_modules, and refuses an elysia import anywhere else under main's directory", () => {
    expect(existsSync(dirname(resolve(cireApiDev.main)))).toBe(true);
    expect(apiWorkerProps(cireApiDev).build?.output).not.toHaveProperty("strictExecutionOrder");
    const dir = mkdtempSync(join(tmpdir(), "api-worker-scan-"));
    try {
      writeFileSync(join(dir, "index.ts"), 'export default { fetch: () => new Response("ok") };\n');
      writeFileSync(join(dir, "client.ts"), 'export { treaty } from "@elysia/eden";\n');
      mkdirSync(join(dir, "node_modules", "dep"), { recursive: true });
      writeFileSync(
        join(dir, "node_modules", "dep", "index.ts"),
        'export { Elysia } from "elysia";\n',
      );
      const worker = { ...cireApiDev, main: join(dir, "index.ts") };
      expect(apiWorkerProps(worker).build?.output).not.toHaveProperty("strictExecutionOrder");
      mkdirSync(join(dir, "routes"));
      writeFileSync(join(dir, "routes", "app.ts"), 'import { Elysia } from "elysia";\n');
      expect(thrown(() => apiWorkerProps(worker))).toBeInstanceOf(AotEntryMissingError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("B12: an AOT entry is refused on a prebuilt Worker, whose main no plugin builds", () => {
    expect(
      thrown(() =>
        apiWorkerProps({
          ...cireApiDev,
          bundle: false,
          aot: { entry: "../../cire/api/src/aot-capture.ts" },
        }),
      ),
    ).toBeInstanceOf(AotWithoutBundleError);
  });

  test("B9: a prebuilt Worker uploads every module kind Alchemy's defaults do, plus the source maps staged beside them; a bundled one keeps its bundler's own output", () => {
    expect(apiWorkerProps({ ...cireApiDev, bundle: false }).rules).toEqual([
      { globs: ["**/*.js", "**/*.mjs"] },
      { globs: ["**/*.wasm"] },
      { globs: ["**/*.txt", "**/*.html", "**/*.sql"] },
      { globs: ["**/*.bin"] },
      { globs: ["**/*.map"] },
    ]);
    expect(apiWorkerProps(cireApiDev)).not.toHaveProperty("rules");
  });

  test("B2: maps the assets config field for field, copying the routing rules", () => {
    const runWorkerFirst = ["/_server-islands/*", "!/_astro/*"];
    const props = apiWorkerProps({
      ...cireApiDev,
      assets: {
        directory: "../../cire/invites/dist/client",
        htmlHandling: "drop-trailing-slash",
        notFoundHandling: "404-page",
        runWorkerFirst,
      },
    });
    expect(props.assets).toEqual({
      directory: "../../cire/invites/dist/client",
      htmlHandling: "drop-trailing-slash",
      notFoundHandling: "404-page",
      runWorkerFirst: ["/_server-islands/*", "!/_astro/*"],
    });
    expect((props.assets as { readonly runWorkerFirst?: unknown }).runWorkerFirst).not.toBe(
      runWorkerFirst,
    );
    const everyRequest = apiWorkerProps({
      ...cireApiDev,
      assets: {
        directory: "dist",
        htmlHandling: "none",
        notFoundHandling: "none",
        runWorkerFirst: true,
      },
    });
    expect(everyRequest.assets).toEqual({
      directory: "dist",
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: true,
    });
  });

  test("B3: a Worker with no assets declares no assets prop", () => {
    expect("assets" in apiWorkerProps(cireApiDev)).toBe(false);
  });
});

describe("siteWorkerProps", () => {
  const site = {
    name: "cire-landing",
    stage: "production",
    directory: "../../cire/landing/dist",
    domain: "cireweddings.com",
    workersDev: false,
    previewUrls: false,
    htmlHandling: "auto-trailing-slash",
    notFoundHandling: "404-page",
    issues: true,
    entry: null,
    redirectsFile: true,
  } as const;

  test("deploys assets only, with every routing choice stated", () => {
    const props = siteWorkerProps(site);
    expect(props).not.toHaveProperty("main");
    expect(props).not.toHaveProperty("env");
    expect(props.assets).toEqual({
      directory: "../../cire/landing/dist",
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "404-page",
    });
    expect(props.workersDev).toEqual({ enabled: false, previewsEnabled: false });
    expect(siteWorkerProps({ ...site, stage: "dev", previewUrls: true }).workersDev).toEqual({
      enabled: false,
      previewsEnabled: true,
    });
    expect(() => siteWorkerProps({ ...site, previewUrls: true })).toThrow(
      ProductionPreviewUrlsError,
    );
  });

  test("B4: a site with an entry runs it before the assets it names; one without has no script", () => {
    const props = siteWorkerProps({
      ...site,
      name: "pulse-landing-dev",
      stage: "dev",
      directory: "../../pulse/landing/dist",
      entry: {
        main: "../../pulse/landing/worker/index.ts",
        compatibility: { date: "2026-10-01", flags: ["nodejs_compat"] },
        runWorkerFirst: ["/api/geo"],
      },
    });
    expect(props.main).toBe("../../pulse/landing/worker/index.ts");
    expect(props.compatibility).toEqual({ date: "2026-10-01", flags: ["nodejs_compat"] });
    expect(props.assets).toEqual({
      directory: "../../pulse/landing/dist",
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "404-page",
      runWorkerFirst: ["/api/geo"],
    });
    const assetsOnly = siteWorkerProps(site);
    expect(assetsOnly).not.toHaveProperty("main");
    expect(assetsOnly).not.toHaveProperty("compatibility");
  });

  test("B7: a site that turns its _redirects file off sends empty redirects; one that keeps it sends none", () => {
    expect(siteWorkerProps({ ...site, redirectsFile: false }).assets).toEqual({
      directory: "../../cire/landing/dist",
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "404-page",
      redirects: "",
    });
    expect(siteWorkerProps(site).assets).not.toHaveProperty("redirects");
  });

  test("keeps query strings out of logs and native traces off on every stage", () => {
    for (const stage of ["dev", "production", "pr-7"]) {
      expect(siteWorkerProps({ ...site, stage }).observability).toEqual({
        enabled: true,
        redactQueryString: true,
        logs: { enabled: true, invocationLogs: false },
        traces: { enabled: false },
        issues: { enabled: true },
      });
    }
  });
});

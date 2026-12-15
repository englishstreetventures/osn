import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { getCompatibility } from "@alchemy.run/cloudflare/Workers/Compatibility";
import { WorkerBundle } from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import * as BunServices from "@effect/platform-bun/BunServices";
import { Effect } from "effect";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { evaluateCire, removeEvaluations, resourcesOf, stackEnv } from "./evaluate";

afterAll(removeEvaluations);

const packageDir = fileURLToPath(new URL("..", import.meta.url));
const cireApiWrangler = fileURLToPath(new URL("../../api/wrangler.toml", import.meta.url));

const FREE_LIMIT = 3 * 1024 * 1024;

const textOf = (content: string | Uint8Array): string =>
  typeof content === "string" ? content : new TextDecoder().decode(content);

const isHostedDurableObject = (binding: unknown): binding is { readonly className: string } =>
  typeof binding === "object" &&
  binding !== null &&
  (binding as { kind?: unknown }).kind === "Cloudflare.DurableObject" &&
  typeof (binding as { className?: unknown }).className === "string" &&
  (binding as { scriptName?: unknown }).scriptName === undefined;

describe("cire-api's bundle", () => {
  test("K10: bundled offline through Alchemy's rolldown path with the stack's build options, its main module exports every Durable Object class it binds, no module names bun:sqlite, and every file gzips to 3 MiB or less in total", async () => {
    const evaluation = await evaluateCire({ stage: "dev", env: stackEnv() });
    const props = resourcesOf(evaluation).CireApi?.Props;
    if (props?.main === undefined) throw new Error("cire-api declares no main");
    const main = props.main;
    const wrangler = Bun.TOML.parse(readFileSync(cireApiWrangler, "utf8")) as { main: string };
    expect(resolve(packageDir, main)).toBe(resolve(dirname(cireApiWrangler), wrangler.main));
    expect(props.bundle).toBe(true);

    const bundle = await Effect.runPromise(
      Effect.gen(function* () {
        const bundler = yield* WorkerBundle;
        return yield* bundler.build({
          id: "CireApi",
          main,
          compatibility: getCompatibility({ ...props, isExternal: true }),
          entry: { kind: "external" },
          stack: { name: "cire", stage: "dev" },
          extraOptions: props.build,
        });
      }).pipe(Effect.provide(BunServices.layer)),
    );

    const modules = bundle.files.filter((file) => !file.path.endsWith(".map"));
    expect(modules.length).toBeGreaterThan(0);

    const hosted = Object.values(props.env ?? {}).flatMap((binding) =>
      isHostedDurableObject(binding) ? [binding.className] : [],
    );
    expect(hosted).toEqual(["TopicHub"]);
    const [entry] = bundle.files;
    const exported = new Bun.Transpiler({ loader: "js" }).scan(textOf(entry.content)).exports;
    expect(hosted.filter((className) => !exported.includes(className))).toEqual([]);
    const naming = modules
      .filter((file) => textOf(file.content).includes("bun:sqlite"))
      .map((file) => file.path);
    expect(naming).toEqual([]);

    const gzipBytes = bundle.files.reduce(
      (sum, file) => sum + gzipSync(file.content).byteLength,
      0,
    );
    expect(gzipBytes, `${gzipBytes} bytes gzip, maps included`).toBeLessThanOrEqual(FREE_LIMIT);
  }, 60_000);
});

const buildBillingBundle = async () => {
  const evaluation = await evaluateCire({ stage: "dev", env: stackEnv() });
  const props = resourcesOf(evaluation).BillingApiCire?.Props;
  if (props?.main === undefined) throw new Error("the billing Worker declares no main");
  if (props.bundle !== true) throw new Error("the billing Worker is not bundled");
  const main = props.main;
  const bundle = await Effect.runPromise(
    Effect.gen(function* () {
      const bundler = yield* WorkerBundle;
      return yield* bundler.build({
        id: "BillingApiCire",
        main,
        compatibility: getCompatibility({ ...props, isExternal: true }),
        entry: { kind: "external" },
        stack: { name: "cire", stage: "dev" },
        extraOptions: props.build,
      });
    }).pipe(Effect.provide(BunServices.layer)),
  );
  return { props, bundle };
};

const CALLER = `
const REF = "https://id.musubi.example.test:org_vendor";
const RETURN = "https://vendor.cire.example.test/billing";
const refused = async (call) => {
  try {
    await call();
    return "served";
  } catch {
    return "refused";
  }
};
export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === "/webhook") return env.WEBHOOK.fetch(request);
    return Response.json({
      check: await env.BILLING.check("not a ref", "vendor_pro"),
      checkout: await env.BILLING.checkout({
        ref: REF,
        plan: "vendor_pro_monthly",
        currency: "EUR",
        successUrl: RETURN,
        cancelUrl: RETURN,
      }),
      forget: await env.BILLING.forget("not a ref"),
      erasureForget: await env.ERASURE.forget("not a ref"),
      erasureCheck: await refused(() => env.ERASURE.check(REF, "vendor_pro")),
      erasureStatus: await refused(() => env.ERASURE.status(REF)),
    });
  },
};
`;

const bootBillingBundle = async ({
  props,
  bundle,
}: Awaited<ReturnType<typeof buildBillingBundle>>) => {
  const dir = mkdtempSync(join(tmpdir(), "billing-bundle-"));
  const modules = bundle.files.filter((file) => !file.path.endsWith(".map"));
  for (const file of modules) {
    mkdirSync(dirname(join(dir, file.path)), { recursive: true });
    writeFileSync(join(dir, file.path), file.content);
  }
  const mf = new Miniflare({
    workers: [
      {
        name: "caller",
        modules: true,
        script: CALLER,
        compatibilityDate: props.compatibility?.date,
        serviceBindings: {
          BILLING: { name: "billing", entrypoint: "BillingService" },
          ERASURE: { name: "billing", entrypoint: "BillingErasure" },
          WEBHOOK: "billing",
        },
      },
      {
        name: "billing",
        modulesRoot: dir,
        modules: modules.map((file) => ({ type: "ESModule", path: join(dir, file.path) })),
        compatibilityDate: props.compatibility?.date,
        compatibilityFlags: props.compatibility?.flags,
        d1Databases: ["DB"],
        bindings: {
          BILLING_STRIPE_SECRET_KEY: "rk_test_billing_bundle",
          STRIPE_BILLING_WEBHOOK_SECRET: "whsec_billing_bundle",
          BILLING_RETURN_ORIGINS: "https://vendor.cire.example.test",
          BILLING_CHECKOUT_ENABLED: "true",
        },
      },
    ],
  });
  await mf.ready;
  return {
    mf,
    stop: async () => {
      await mf.dispose();
      rmSync(dir, { recursive: true, force: true });
    },
  };
};

describe("the billing Worker's bundle", () => {
  let built: Awaited<ReturnType<typeof buildBillingBundle>>;
  let booted: Awaited<ReturnType<typeof bootBillingBundle>> | undefined;

  beforeAll(async () => {
    built = await buildBillingBundle();
    booted = await bootBillingBundle(built);
  }, 60_000);

  afterAll(() => booted?.stop());

  test("KB3: bundled offline as the stack declares it, from cire/billing's entry; its main module exports BillingService, BillingErasure and a default handler, no module names bun:sqlite, and every file gzips to 3 MiB or less in total", () => {
    const { props, bundle } = built;
    expect(resolve(packageDir, props.main ?? "")).toBe(
      fileURLToPath(new URL("../../billing/src/entry.ts", import.meta.url)),
    );
    const modules = bundle.files.filter((file) => !file.path.endsWith(".map"));
    const [entry] = bundle.files;
    const exported = new Bun.Transpiler({ loader: "js" }).scan(textOf(entry.content)).exports;
    expect(exported).toEqual(
      expect.arrayContaining(["BillingService", "BillingErasure", "default"]),
    );
    expect(
      modules
        .filter((file) => textOf(file.content).includes("bun:sqlite"))
        .map((file) => file.path),
    ).toEqual([]);
    const gzipBytes = bundle.files.reduce(
      (sum, file) => sum + gzipSync(file.content).byteLength,
      0,
    );
    expect(gzipBytes, `${gzipBytes} bytes gzip, maps included`).toBeLessThanOrEqual(FREE_LIMIT);
  });

  test("KB4: in workerd, a binding to BillingService reaches every call, one to BillingErasure reaches forget alone, and the default export serves Stripe's webhook", async () => {
    if (booted === undefined) throw new Error("the billing Worker did not boot");
    const { mf } = booted;
    const answers = await (await mf.dispatchFetch("https://caller.example.test/")).json();
    expect(answers).toEqual({
      check: { ok: false, error: "invalid_ref" },
      checkout: { ok: false, error: "currency_refused" },
      forget: { ok: false, error: "invalid_ref" },
      erasureForget: { ok: false, error: "invalid_ref" },
      erasureCheck: "refused",
      erasureStatus: "refused",
    });
    const webhook = await mf.dispatchFetch("https://billing.cire.example.test/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(webhook.status).toBe(400);
    expect(await webhook.json()).toMatchObject({ outcome: "invalid_signature" });
  });
});

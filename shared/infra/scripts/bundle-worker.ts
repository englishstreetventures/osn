#!/usr/bin/env bun
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { Worker } from "@alchemy.run/cloudflare";
import { CloudflareEnvironment } from "@alchemy.run/cloudflare/CloudflareEnvironment";
import { getCompatibility } from "@alchemy.run/cloudflare/Workers/Compatibility";
import { WorkerBundle } from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import {
  LiveWorkerProvider,
  resolveWorkerDomain,
} from "@alchemy.run/cloudflare/Workers/WorkerProvider";
import * as BunServices from "@effect/platform-bun/BunServices";
import { AlchemyContextLive } from "alchemy/AlchemyContext";
import { Artifacts, provideFreshArtifactStore, scopedArtifacts } from "alchemy/Artifacts";
import { isResolved, stripEffects } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Stack } from "alchemy/Stack";
import { Effect, Layer } from "effect";

import {
  aotEntryOf,
  withoutAotPlugin,
  type BundleSource,
  type BundleSourceProps,
} from "../src/aot";

interface Arguments {
  readonly source: string;
  readonly stage: "dev" | "production";
  readonly id: string;
  readonly outdir: string;
  readonly aot: boolean;
  readonly twice: boolean;
}

function parseArguments(argv: readonly string[]): Arguments {
  const args = argv.filter((arg) => arg !== "--" && arg !== "--no-aot" && arg !== "--twice");
  const [source, stage, id, outdir] = args;
  if (
    source === undefined ||
    (stage !== "dev" && stage !== "production") ||
    id === undefined ||
    outdir === undefined
  ) {
    throw new Error(
      "usage: bundle-worker.ts <bundle source module> <dev|production> <logical id> <outdir> [--no-aot] [--twice]",
    );
  }
  return {
    source: resolve(source),
    stage,
    id,
    outdir: resolve(outdir),
    aot: !argv.includes("--no-aot"),
    twice: argv.includes("--twice"),
  };
}

interface CapturedSchema {
  readonly required?: readonly string[];
}

interface CapturedApp {
  readonly routes: readonly {
    readonly method: string;
    readonly path: string;
    readonly hooks?: { readonly body?: CapturedSchema; readonly query?: CapturedSchema };
  }[];
}

interface CapturedRoutes {
  readonly routes: readonly string[];
  readonly validated: Readonly<Record<string, readonly ("body" | "query")[]>>;
}

const NONE: CapturedRoutes = { routes: [], validated: {} };

async function routesOf(build: BundleSourceProps["build"], stage: string): Promise<CapturedRoutes> {
  const capture = [build.input?.plugins]
    .flat(4)
    .map(aotEntryOf)
    .find((found) => found !== undefined);
  if (capture === undefined) return NONE;
  const { entry, define } = capture;
  Object.assign(globalThis, {
    __AOT_CAPTURE__: true,
    __AOT_STAGE__: stage,
    __AOT_VARS__: JSON.parse(define.__AOT_VARS__),
    __AOT_SECRETS__: JSON.parse(define.__AOT_SECRETS__),
    __AOT_BINDINGS__: JSON.parse(define.__AOT_BINDINGS__),
  });
  const mod: { readonly app?: CapturedApp } = await import(pathToFileURL(entry).href);
  if (mod.app === undefined) throw new Error(`${entry} exports no captured app`);
  const validated: Record<string, ("body" | "query")[]> = {};
  for (const route of mod.app.routes) {
    const failable = [
      ...(route.hooks?.body === undefined ? [] : ["body" as const]),
      ...((route.hooks?.query?.required?.length ?? 0) > 0 ? ["query" as const] : []),
    ];
    if (failable.length > 0) validated[`${route.method} ${route.path}`] = failable;
  }
  return {
    routes: mod.app.routes.map((route) => `${route.method} ${route.path}`).toSorted(),
    validated,
  };
}

const input = parseArguments(Bun.argv.slice(2));
const loaded: { readonly bundleSource?: BundleSource } = await import(
  pathToFileURL(input.source).href
);
const source = loaded.bundleSource;
if (source === undefined) throw new Error(`${input.source} exports no bundleSource`);
process.chdir(source.dir);
const props = await source.props(input.stage, input.id);
const build = input.aot ? props.build : withoutAotPlugin(props.build);

interface Bundle {
  readonly files: readonly { readonly path: string; readonly content: string | Uint8Array }[];
}

const ACCOUNT = "0".repeat(32);

const diffBuild = (worker: NonNullable<BundleSourceProps["worker"]>) =>
  Effect.gen(function* () {
    const env = Object.fromEntries(
      Object.entries(worker.env ?? {}).filter(([, value]) => isResolved(stripEffects({ value }))),
    );
    const news = { ...worker, env, build };
    const { diff } = yield* Provider.Provider<Worker>("Cloudflare.Worker");
    if (diff === undefined) return yield* Effect.die(new Error("the Worker provider has no diff"));
    const prior = {
      accountId: ACCOUNT,
      workerId: "f".repeat(32),
      workerName: worker.name,
      hash: { bundle: "no build has this hash" },
      domain: yield* resolveWorkerDomain(worker.domain),
      crons: [...(worker.crons ?? [])],
      routes: [],
      urls: [],
      durableObjectNamespaces: {},
    };
    const request = {
      id: input.id,
      fqn: input.id,
      news,
      olds: news,
      newBindings: undefined,
      output: prior,
    };
    yield* diff(request as never);
    const cached = yield* (yield* Artifacts).get<Bundle>("build");
    if (cached === undefined)
      return yield* Effect.die(
        new Error(
          `the provider's diff of ${input.id} cached no build; its prior state no longer matches the props`,
        ),
      );
    return cached;
  }).pipe(
    Effect.provide(scopedArtifacts(input.id)),
    Effect.provide(LiveWorkerProvider()),
    Effect.provideService(CloudflareEnvironment, Effect.succeed({ accountId: ACCOUNT } as never)),
    Effect.provideService(Stack, { name: input.id, stage: input.stage } as never),
    provideFreshArtifactStore,
    Effect.provide(AlchemyContextLive.pipe(Layer.provideMerge(BunServices.layer))),
  );

const bundleBuild = () =>
  Effect.gen(function* () {
    const bundler = yield* WorkerBundle;
    return yield* bundler.build({
      id: input.id,
      main: props.main,
      compatibility: getCompatibility({
        compatibility: { date: props.compatibility.date, flags: [...props.compatibility.flags] },
        isExternal: true,
      }),
      entry: { kind: "external" },
      stack: { name: input.id, stage: input.stage },
      extraOptions: build,
    });
  }).pipe(Effect.provide(BunServices.layer));

const buildOnce = (): Promise<Bundle> =>
  Effect.runPromise(
    (props.worker === undefined ? bundleBuild() : diffBuild(props.worker)) as Effect.Effect<Bundle>,
  );

const bundle = await buildOnce();
if (input.twice) {
  const again = await buildOnce();
  const text = (files: Bundle["files"]) =>
    files.map(
      (file) =>
        `${file.path}\n${typeof file.content === "string" ? file.content : new TextDecoder().decode(file.content)}`,
    );
  if (JSON.stringify(text(again.files)) !== JSON.stringify(text(bundle.files))) {
    throw new Error("a second build in the same process gave different bytes");
  }
}

mkdirSync(input.outdir, { recursive: true });
for (const file of bundle.files) {
  const path = join(input.outdir, file.path);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, file.content);
}
const worker = {
  built: props.worker === undefined ? "bundle" : "diff",
  main: bundle.files[0]?.path,
  modules: bundle.files.map((file) => file.path),
  compatibility: { date: props.compatibility.date, flags: [...props.compatibility.flags] },
  bindings: props.bindings,
  ...(input.aot ? await routesOf(build, input.stage) : NONE),
};
writeFileSync(join(input.outdir, "worker.json"), `${JSON.stringify(worker, null, 2)}\n`);

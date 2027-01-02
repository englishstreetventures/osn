import { basename, dirname, join, resolve } from "node:path";

import { Redacted } from "effect";
import { aotFactory } from "elysia/plugin/aot/unplugin";
import { createUnplugin } from "unplugin";

/** The module whose `app` export the Elysia AOT plugin captures at build. */
export interface ApiWorkerAot {
  /** Relative to the stack's working directory, as `main` is. */
  readonly entry: string;
}

/** The Worker var name Elysia reads to tell a build from a request; no Worker may set it. */
export const ELYSIA_AOT_BUILD_VAR = "ELYSIA_AOT_BUILD";

const UNFROZEN_SLOTS = "unfrozen slots compile at runtime";
const CAPTURE_FAILED = "gets no AOT manifest";

export class AotCaptureError extends Error {
  override readonly name = "AotCaptureError";
}

type Hook = (this: unknown, ...args: never[]) => void | Promise<void>;

const hookOf = (hook: unknown): Hook | undefined => {
  if (typeof hook === "function") return hook as Hook;
  if (hook instanceof Object && "handler" in hook && typeof hook.handler === "function")
    return hook.handler as Hook;
  return undefined;
};

/**
 * What a capture module is given at build: the Worker's declared vars, the
 * secret names any tier of the Worker may hold (so a secret set by hand on
 * the Worker already has its routes compiled), and its binding names.
 */
export interface AotCapture {
  readonly stage: string;
  readonly vars: Readonly<Record<string, string>>;
  readonly secrets: readonly string[];
  readonly bindings: readonly string[];
}

const active = new Set<string[]>();
let capturing: string[] | undefined;
let turn: Promise<void> = Promise.resolve();
let installed = false;

function collectCaptureWarnings(): void {
  if (installed) return;
  installed = true;
  const original = globalThis.console.warn.bind(globalThis.console);
  globalThis.console.warn = (...parts: unknown[]) => {
    const line = parts.map(String).join(" ");
    if (line.includes(UNFROZEN_SLOTS) || line.includes(CAPTURE_FAILED)) {
      for (const seen of capturing === undefined ? active : [capturing]) seen.push(line);
    }
    original(...parts);
  };
}

/**
 * The Rolldown plugin that compiles the Worker's Elysia app at build time,
 * since workerd refuses the `new Function` Elysia 2 compiles with at runtime.
 * `strip: true` fails the build when any route still reaches the runtime
 * compiler, and a warning of an unfrozen validator slot fails it too. Elysia
 * captures one app at a time per process (its `define` turn), so the wrapped
 * `buildStart`s take turns too and a warning is charged to the build whose
 * capture is running; one logged between captures is charged to every build
 * then running.
 */
export function elysiaAotPlugin(aot: ApiWorkerAot, capture: AotCapture) {
  const define = {
    __AOT_CAPTURE__: "true",
    __AOT_STAGE__: JSON.stringify(capture.stage),
    __AOT_VARS__: JSON.stringify(capture.vars),
    __AOT_SECRETS__: JSON.stringify(capture.secrets),
    __AOT_BINDINGS__: JSON.stringify(capture.bindings),
  } satisfies AotDefine;
  const plugin = createUnplugin(aotFactory).rolldown({
    entry: resolve(aot.entry),
    target: "workerd",
    strip: true,
    define,
  });
  if (Array.isArray(plugin))
    throw new AotCaptureError("the Elysia AOT plugin is one Rolldown plugin");
  const single: Exclude<typeof plugin, readonly unknown[]> = plugin;
  const entry = resolve(aot.entry);
  const specifier = captureSpecifier(entry);
  const resolveId = hookOf(single.resolveId);
  const buildStart = hookOf(single.buildStart);
  const buildEnd = hookOf(single.buildEnd);
  collectCaptureWarnings();
  let seen: string[] = [];
  let guarded = false;
  const wrapped = {
    ...single,
    async resolveId(source: string, importer: string | undefined, ...rest: unknown[]) {
      if (source === specifier && importer !== undefined && dirname(importer) === dirname(entry)) {
        guarded = true;
        return entry;
      }
      return resolveId?.apply(this, [source, importer, ...rest] as never);
    },
    async buildStart(...args: never[]) {
      guarded = false;
      seen = [];
      active.add(seen);
      const own = seen;
      const previous = turn;
      let release = () => {};
      turn = new Promise((done) => (release = done));
      await previous;
      capturing = own;
      try {
        await buildStart?.apply(this, args);
      } finally {
        capturing = undefined;
        release();
      }
    },
    async buildEnd(...args: never[]) {
      const own = seen;
      try {
        await buildEnd?.apply(this, args);
      } finally {
        active.delete(own);
      }
      if (own.length > 0) throw new AotCaptureError(own.join("\n"));
      if (args[0] === undefined && !guarded)
        throw new AotCaptureError(
          `no module beside ${entry} imports it as "${specifier}", so a build without this plugin would not fail: the bundle's main module never imports ${specifier}`,
        );
    },
  };
  ENTRIES.set(wrapped, { entry, define, alias: `${specifier}$` });
  return wrapped;
}

const captureSpecifier = (entry: string): string =>
  `./${basename(entry).replace(/\.[cm]?[jt]sx?$/, "")}`;

const NOT_BUILT = "the-elysia-aot-plugin-did-not-run";

const ENTRIES = new WeakMap<object, AotEntry>();

/** The absolute capture module an AOT plugin evaluates, and the constants it evaluates it with. */
export interface AotEntry {
  readonly entry: string;
  readonly define: AotDefine;
  /** The `resolve.alias` key that points the capture's import at nothing unless this plugin resolved it. */
  readonly alias: string;
}

/** The capture an AOT plugin made by {@link elysiaAotPlugin} evaluates, or undefined for any other plugin. */
export function aotEntryOf(plugin: unknown): AotEntry | undefined {
  return plugin instanceof Object ? ENTRIES.get(plugin) : undefined;
}

/** The build constants an AOT entry reads, as JSON source. */
export type AotDefine = {
  readonly __AOT_CAPTURE__: "true" | "false";
  readonly __AOT_STAGE__: string;
  readonly __AOT_VARS__: string;
  readonly __AOT_SECRETS__: string;
  readonly __AOT_BINDINGS__: string;
};

/** Rolldown's `define` for the shipped bundle: the capture branch is dead code there, and reads nothing. */
export function aotBundleDefine(stage: string): AotDefine {
  return {
    __AOT_CAPTURE__: "false",
    __AOT_STAGE__: JSON.stringify(stage),
    __AOT_VARS__: "{}",
    __AOT_SECRETS__: "[]",
    __AOT_BINDINGS__: "[]",
  };
}

/**
 * The Rolldown options every bundled API Worker builds with: the externals,
 * source maps that name their sources but do not hold the text (it counts
 * toward the 3 MiB a Workers Free script may gzip to), and for one that runs Elysia the AOT plugin, the shipped constants and
 * rolldown's own module order (an AOT bundle is one module, and under strict
 * order Elysia's validator cycle initialises a subclass before its base).
 */
export function apiBundleOptions(
  aot: ApiWorkerAot | null,
  capture: AotCapture,
  external: readonly string[],
): NonNullable<import("@alchemy.run/cloudflare").WorkerProps["build"]> {
  if (aot === null)
    return { input: { external: [...external] }, output: { sourcemapExcludeSources: true } };
  const plugin = elysiaAotPlugin(aot, capture);
  const { entry, alias } = aotEntryOf(plugin) as AotEntry;
  return {
    input: {
      external: [...external],
      plugins: [plugin],
      resolve: { alias: { [alias]: join(dirname(entry), NOT_BUILT) } },
      transform: { define: aotBundleDefine(capture.stage) },
    },
    output: { strictExecutionOrder: false, sourcemapExcludeSources: true },
  };
}

/**
 * The same build options without the AOT plugin and its guard alias: the
 * comparison build that shows a route needs the plugin on workerd.
 */
export function withoutAotPlugin(
  build: NonNullable<import("@alchemy.run/cloudflare").WorkerProps["build"]>,
): NonNullable<import("@alchemy.run/cloudflare").WorkerProps["build"]> {
  const all = [build.input?.plugins].flat(4);
  const guards = new Set(all.flatMap((plugin) => aotEntryOf(plugin)?.alias ?? []));
  const alias = Object.fromEntries(
    Object.entries(build.input?.resolve?.alias ?? {}).filter(([key]) => !guards.has(key)),
  );
  return {
    ...build,
    input: {
      ...build.input,
      plugins: all.filter((plugin) => aotEntryOf(plugin) === undefined),
      resolve: { ...build.input?.resolve, alias },
    },
  };
}

/** The props a workerd test bundles a Worker from, as the stack evaluates them. */
export interface BundleSourceProps {
  readonly main: string;
  /** Every name the Worker's `env` holds, by kind: `var`, `secret`, or the binding's resource kind. */
  readonly bindings: Readonly<Record<string, string>>;
  readonly build: NonNullable<import("@alchemy.run/cloudflare").WorkerProps["build"]>;
  readonly compatibility: { readonly date: string; readonly flags: readonly string[] };
  /**
   * The stack's evaluated Worker props whole, when a stack declares the
   * Worker: the bundle is then built by the provider's own plan-time `diff`,
   * as a deploy builds the one it uploads.
   */
  readonly worker?: import("@alchemy.run/cloudflare").WorkerProps;
}

/** A product's stack, evaluated offline: its working directory and each Worker's props by logical id. */
export interface BundleSource {
  readonly dir: string;
  readonly props: (stage: "dev" | "production", id: string) => Promise<BundleSourceProps>;
}

/** Each name of a Worker's evaluated `env` by kind: `var`, `secret`, or the bound resource's type. */
export function bindingKinds(
  env: NonNullable<import("@alchemy.run/cloudflare").WorkerProps["env"]>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).map(([name, value]) => [
      name,
      typeof value === "string"
        ? "var"
        : Redacted.isRedacted(value)
          ? "secret"
          : value instanceof Object && "Type" in value && typeof value.Type === "string"
            ? value.Type
            : "binding",
    ]),
  );
}

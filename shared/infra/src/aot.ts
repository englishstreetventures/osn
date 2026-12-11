import { resolve } from "node:path";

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
 * The Rolldown plugin that compiles the Worker's Elysia app at build time,
 * since workerd refuses the `new Function` Elysia 2 compiles with at runtime.
 * `strip: true` fails the build when any route still reaches the runtime
 * compiler, and a warning of an unfrozen validator slot fails it too.
 */
export function elysiaAotPlugin(aot: ApiWorkerAot, stage: string) {
  const plugin = createUnplugin(aotFactory).rolldown({
    entry: resolve(aot.entry),
    target: "workerd",
    strip: true,
    define: { __AOT_CAPTURE__: "true", __AOT_STAGE__: JSON.stringify(stage) } satisfies AotDefine,
  });
  if (Array.isArray(plugin))
    throw new AotCaptureError("the Elysia AOT plugin is one Rolldown plugin");
  const single: Exclude<typeof plugin, readonly unknown[]> = plugin;
  const buildStart = hookOf(single.buildStart);
  const buildEnd = hookOf(single.buildEnd);
  const seen: string[] = [];
  const wrapped = {
    ...single,
    async buildStart(...args: never[]) {
      seen.length = 0;
      const original = globalThis.console.warn;
      globalThis.console.warn = (...parts: unknown[]) => {
        const line = parts.map(String).join(" ");
        if (line.includes(UNFROZEN_SLOTS) || line.includes(CAPTURE_FAILED)) seen.push(line);
        original(...parts);
      };
      try {
        await buildStart?.apply(this, args);
      } finally {
        globalThis.console.warn = original;
      }
    },
    async buildEnd(...args: never[]) {
      await buildEnd?.apply(this, args);
      if (seen.length > 0) throw new AotCaptureError(seen.join("\n"));
    },
  };
  ENTRIES.set(wrapped, resolve(aot.entry));
  return wrapped;
}

const ENTRIES = new WeakMap<object, string>();

/** The absolute capture module an AOT plugin made by {@link elysiaAotPlugin} evaluates, or undefined for any other plugin. */
export function aotEntryOf(plugin: unknown): string | undefined {
  return plugin instanceof Object ? ENTRIES.get(plugin) : undefined;
}

/** The build constants an AOT entry reads, as JSON source. */
export type AotDefine = {
  readonly __AOT_CAPTURE__: "true" | "false";
  readonly __AOT_STAGE__: string;
};

/** Rolldown's `define` for the shipped bundle: the capture branch is dead code there. */
export function aotBundleDefine(stage: string): AotDefine {
  return { __AOT_CAPTURE__: "false", __AOT_STAGE__: JSON.stringify(stage) };
}

/** The props a workerd test bundles a Worker from, as the stack evaluates them. */
export interface BundleSourceProps {
  readonly main: string;
  readonly build: NonNullable<import("@alchemy.run/cloudflare").WorkerProps["build"]>;
  readonly compatibility: { readonly date: string; readonly flags: readonly string[] };
}

/** A product's stack, evaluated offline: its working directory and each Worker's props by logical id. */
export interface BundleSource {
  readonly dir: string;
  readonly props: (stage: "dev" | "production", id: string) => Promise<BundleSourceProps>;
}

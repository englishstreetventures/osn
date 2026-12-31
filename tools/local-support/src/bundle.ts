import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { getCompatibility } from "@alchemy.run/cloudflare/Workers/Compatibility";
import { WorkerBundle } from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import * as BunServices from "@effect/platform-bun/BunServices";
import { SUPPORT_WORKER_BUILD, SUPPORT_WORKER_COMPATIBILITY } from "@musubi/infra/support-worker";
import { Effect } from "effect";

/** The checkout this package sits in. */
export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

const SUPPORT_ENTRY = join(REPO_ROOT, "musubi/support/src/entry.ts");

/** The compatibility date and flags the Worker deploys under, as Alchemy completes them. */
export const supportCompatibility = () =>
  getCompatibility({
    main: SUPPORT_ENTRY,
    bundle: true,
    compatibility: {
      date: SUPPORT_WORKER_COMPATIBILITY.date,
      flags: [...SUPPORT_WORKER_COMPATIBILITY.flags],
    },
    isExternal: true,
  });

/** The Worker's modules, the entry first, and the repository files they were built from. */
export interface SupportBundle {
  readonly modules: readonly { readonly path: string; readonly contents: string }[];
  readonly sources: readonly string[];
}

const UPS = /^(?:\.\.\/)+/;

const textOf = (content: string | Uint8Array) =>
  typeof content === "string" ? content : new TextDecoder().decode(content);

function sourcesOf(maps: readonly string[]): string[] {
  const named = maps
    .flatMap((map) => (JSON.parse(map) as { readonly sources?: readonly string[] }).sources ?? [])
    .filter((source) => !source.includes("node_modules/"));
  const entry = named
    .filter((source) => SUPPORT_ENTRY.endsWith(`/${source.replace(UPS, "")}`))
    .toSorted((a, b) => b.replace(UPS, "").length - a.replace(UPS, "").length)[0];
  if (entry === undefined) return [];
  const rest = entry.replace(UPS, "");
  const ups = (entry.length - rest.length) / 3;
  const base = join(
    SUPPORT_ENTRY.slice(0, -rest.length),
    ...Array.from({ length: ups }, () => "_"),
  );
  return [...new Set(named.map((source) => relative(REPO_ROOT, resolve(base, source))))].toSorted();
}

let built: Promise<SupportBundle> | undefined;

/**
 * The Worker bundled as the musubi stack deploys it: Alchemy's rolldown path,
 * the stack's compatibility and its build options. Built once for each
 * process, and kept in memory.
 */
export function supportBundle(): Promise<SupportBundle> {
  built ??= Effect.runPromise(
    Effect.gen(function* () {
      const bundler = yield* WorkerBundle;
      const { files } = yield* bundler.build({
        id: "MusubiSupport",
        main: SUPPORT_ENTRY,
        compatibility: supportCompatibility(),
        entry: { kind: "external" },
        stack: { name: "musubi", stage: "dev" },
        extraOptions: {
          input: { external: [...SUPPORT_WORKER_BUILD.input.external] },
          output: SUPPORT_WORKER_BUILD.output,
        },
      });
      const isMap = (file: { readonly path: string }) => file.path.endsWith(".map");
      return {
        modules: files
          .filter((file) => !isMap(file))
          .map((file) => ({ path: file.path, contents: textOf(file.content) })),
        sources: sourcesOf(files.filter(isMap).map((file) => textOf(file.content))),
      };
    }).pipe(Effect.provide(BunServices.layer)),
  );
  return built;
}

import { getCompatibility } from "@alchemy.run/cloudflare/Workers/Compatibility";

import type { EvaluatedResource } from "./evaluate-stack";

/** A Worker's compatibility date and flags. */
export interface Compatibility {
  readonly date: string;
  readonly flags: readonly string[];
}

/**
 * Every Worker in `resources` that runs code, keyed by logical id, with the
 * compatibility Alchemy's provider uploads it under (`getCompatibility` over
 * the evaluated props, as a deploy calls it). A Worker with no `main` serves
 * assets alone and runs nothing, so it is left out.
 */
export function codeWorkerCompatibilities(
  resources: Readonly<Record<string, EvaluatedResource>>,
): Readonly<Record<string, Compatibility>> {
  return Object.fromEntries(
    Object.entries(resources).flatMap(([id, resource]) =>
      resource.Type === "Cloudflare.Worker" && resource.Props.main !== undefined
        ? [[id, getCompatibility(resource.Props)]]
        : [],
    ),
  );
}

/** `compatibility` with the `temporal` flag taken out. */
export const withoutTemporal = (compatibility: Compatibility): Compatibility => ({
  date: compatibility.date,
  flags: compatibility.flags.filter((flag) => flag !== "temporal"),
});

/** The part of Miniflare the probe uses; each stack's tests pass their own `Miniflare`. */
export type ProbeRuntime = new (options: {
  modules: true;
  script: string;
  compatibilityDate: string;
  compatibilityFlags: string[];
}) => {
  dispatchFetch(url: string): Promise<{ text(): Promise<string> }>;
  dispose(): Promise<void>;
};

/**
 * What `typeof Temporal` answers in a Worker booted under each compatibility
 * in `workers`, keyed as `workers` is. One workerd at a time.
 */
export async function typeofTemporalIn(
  Runtime: ProbeRuntime,
  workers: Readonly<Record<string, Compatibility>>,
): Promise<Record<string, string>> {
  const seen: Record<string, string> = {};
  for (const [id, compatibility] of Object.entries(workers)) {
    const runtime = new Runtime({
      modules: true,
      script: "export default { fetch: () => new Response(typeof Temporal) };\n",
      compatibilityDate: compatibility.date,
      compatibilityFlags: [...compatibility.flags],
    });
    try {
      const response = await runtime.dispatchFetch("https://probe.invalid/");
      seen[id] = await response.text();
    } finally {
      await runtime.dispose();
    }
  }
  return seen;
}

/** `answer` for every Worker in `workers`. */
export const everyWorker = (
  workers: Readonly<Record<string, Compatibility>>,
  answer: string,
): Record<string, string> => Object.fromEntries(Object.keys(workers).map((id) => [id, answer]));

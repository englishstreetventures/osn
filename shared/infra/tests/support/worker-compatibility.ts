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

/** One Worker the probe boots: a name and the script's compatibility. */
interface ProbeWorker {
  name: string;
  modules: true;
  script: string;
  compatibilityDate: string;
  compatibilityFlags: string[];
}

/** The part of Miniflare the probe uses; each stack's tests pass their own `Miniflare`. */
export type ProbeRuntime = new (options: { workers: ProbeWorker[] }) => {
  getWorker(name: string): Promise<{ fetch(url: string): Promise<{ text(): Promise<string> }> }>;
  dispose(): Promise<void>;
};

/** What `typeof Temporal` answers in each Worker, keyed as the Workers are. */
export interface TemporalProbe {
  /** Under the compatibility the Worker is uploaded with. */
  readonly flagged: Record<string, string>;
  /** Under the same compatibility with `temporal` taken out. */
  readonly bare: Record<string, string>;
}

const PROBE_SCRIPT = "export default { fetch: () => new Response(typeof Temporal) };\n";

/**
 * What `typeof Temporal` answers in a Worker booted under each compatibility
 * in `workers`, with its flags and without `temporal`. One workerd for the
 * lot: each Worker and variant is a named Worker in one Miniflare, with its
 * own compatibility date and flags.
 */
export async function typeofTemporalIn(
  Runtime: ProbeRuntime,
  workers: Readonly<Record<string, Compatibility>>,
): Promise<TemporalProbe> {
  const probes = Object.entries(workers).flatMap(([id, compatibility]) => [
    { id, variant: "flagged" as const, compatibility },
    { id, variant: "bare" as const, compatibility: withoutTemporal(compatibility) },
  ]);
  const seen: TemporalProbe = { flagged: {}, bare: {} };
  if (probes.length === 0) return seen;
  const nameOf = (probe: { id: string; variant: string }): string => `${probe.variant}-${probe.id}`;
  const runtime = new Runtime({
    workers: probes.map((probe) => ({
      name: nameOf(probe),
      modules: true,
      script: PROBE_SCRIPT,
      compatibilityDate: probe.compatibility.date,
      compatibilityFlags: [...probe.compatibility.flags],
    })),
  });
  try {
    const answers = await Promise.all(
      probes.map(async (probe) => {
        const worker = await runtime.getWorker(nameOf(probe));
        const response = await worker.fetch("https://probe.invalid/");
        return { probe, answer: await response.text() };
      }),
    );
    for (const { probe, answer } of answers) seen[probe.variant][probe.id] = answer;
  } finally {
    await runtime.dispose();
  }
  return seen;
}

/** `answer` for every Worker in `workers`. */
export const everyWorker = (
  workers: Readonly<Record<string, Compatibility>>,
  answer: string,
): Record<string, string> => Object.fromEntries(Object.keys(workers).map((id) => [id, answer]));

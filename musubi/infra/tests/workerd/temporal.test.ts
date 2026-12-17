import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  codeWorkerCompatibilities,
  everyWorker,
  typeofTemporalIn,
  withoutTemporal,
  type Compatibility,
} from "../../../../shared/infra/tests/support/worker-compatibility";
import {
  evaluateMusubi,
  generateArcPublicJwk,
  productionEnv,
  removeEvaluations,
  resourcesOf,
  stackEnv,
} from "../evaluate";

afterAll(removeEvaluations);

const STAGES = [
  { stage: "dev", env: async () => stackEnv(await generateArcPublicJwk()) },
  { stage: "production", env: async () => productionEnv() },
] as const;

describe.each(STAGES)("musubi's Workers on $stage", ({ stage, env }) => {
  let workers: Readonly<Record<string, Compatibility>>;
  let flagged: Record<string, string>;
  let bare: Record<string, string>;

  beforeAll(async () => {
    workers = codeWorkerCompatibilities(
      resourcesOf(await evaluateMusubi({ stage, env: await env() })),
    );
    flagged = await typeofTemporalIn(Miniflare, workers);
    bare = await typeofTemporalIn(
      Miniflare,
      Object.fromEntries(
        Object.entries(workers).map(([id, compatibility]) => [id, withoutTemporal(compatibility)]),
      ),
    );
  }, 120_000);

  test("KT1: every Worker that runs code has Temporal under the compatibility Alchemy uploads it with", () => {
    expect(Object.keys(workers)).toEqual(expect.arrayContaining(["OsnApi"]));
    expect(flagged).toEqual(everyWorker(workers, "object"));
  });

  test("KT2: the same Workers without the temporal flag have no Temporal, so KT1 can fail", () => {
    expect(bare).toEqual(everyWorker(workers, "undefined"));
  });
});

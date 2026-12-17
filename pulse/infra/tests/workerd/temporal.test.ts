import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  codeWorkerCompatibilities,
  everyWorker,
  typeofTemporalIn,
  withoutTemporal,
  type Compatibility,
} from "../../../../shared/infra/tests/support/worker-compatibility";
import { evaluatePulse, removeEvaluations, resourcesOf, stackEnv } from "../evaluate";

afterAll(removeEvaluations);

describe("pulse's Workers on dev, the one stage the stack declares", () => {
  let workers: Readonly<Record<string, Compatibility>>;
  let flagged: Record<string, string>;
  let bare: Record<string, string>;

  beforeAll(async () => {
    workers = codeWorkerCompatibilities(
      resourcesOf(await evaluatePulse({ stage: "dev", env: stackEnv() })),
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
    expect(Object.keys(workers)).toEqual(expect.arrayContaining(["PulseLanding"]));
    expect(flagged).toEqual(everyWorker(workers, "object"));
  });

  test("KT2: the same Workers without the temporal flag have no Temporal, so KT1 can fail", () => {
    expect(bare).toEqual(everyWorker(workers, "undefined"));
  });
});

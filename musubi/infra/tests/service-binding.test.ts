import * as Cloudflare from "@alchemy.run/cloudflare";
import { CIRE_BILLING_ERASURE, serviceBinding, type ServiceTarget } from "@shared/infra";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { InMemoryService, State, type ResourceState } from "alchemy/State";
import { Effect } from "effect";
import { afterAll, describe, expect, test } from "vitest";

import {
  evaluateStack,
  offlineStackOptions,
} from "../../../shared/infra/tests/support/evaluate-stack";
import { toBindings } from "../alchemy.run";
import {
  evaluateMusubi,
  generateArcPublicJwk,
  productionEnv,
  removeEvaluations,
  resourcesOf,
  stackEnv,
} from "./evaluate";

afterAll(removeEvaluations);

interface LoweredBinding {
  readonly type?: string;
  readonly name?: string;
  readonly service?: unknown;
  readonly entrypoint?: string;
}

const consumer = (stage: string) =>
  evaluateStack({
    stage,
    sites: {},
    stack: () =>
      Alchemy.Stack(
        "musubi",
        offlineStackOptions(),
        Effect.gen(function* () {
          const billing = yield* serviceBinding(CIRE_BILLING_ERASURE);
          yield* Cloudflare.Worker("Consumer", {
            name: `consumer-${stage}`,
            main: "./consumer.ts",
            env: { BILLING: billing },
          });
        }),
      ),
  });

const loweredOf = (evaluation: Awaited<ReturnType<typeof consumer>>) =>
  (evaluation.bindings.Consumer ?? []).flatMap(
    (entry) => (entry.data as { readonly bindings?: readonly LoweredBinding[] }).bindings ?? [],
  );

const cireState = (stage: string, workerName: string) => ({
  cire: {
    [stage]: {
      [CIRE_BILLING_ERASURE.worker]: { attr: { workerName } } as unknown as ResourceState,
    },
  },
});

describe("a binding to CIRE_BILLING_ERASURE from another stack", () => {
  test("SB1: lowers to a service binding on the BillingErasure entrypoint of the Worker the cire stack's state names as BillingApiCire", async () => {
    const evaluation = await consumer("dev");
    expect(Object.keys(resourcesOf(evaluation))).toEqual(["Consumer"]);
    const lowered = loweredOf(evaluation);
    expect(lowered).toHaveLength(1);
    const [binding] = lowered;
    expect(binding).toMatchObject({
      type: "service",
      name: "BILLING",
      entrypoint: "BillingErasure",
    });
    const service = await Effect.runPromise(
      Output.evaluate(binding?.service, {}).pipe(
        Effect.provideService(State, InMemoryService(cireState("dev", "billing-api-cire-dev"))),
        Effect.provideService(Alchemy.Stage, "dev"),
      ),
    );
    expect(service).toBe("billing-api-cire-dev");
  });

  test("SB2: on a stage the cire stack has not deployed, the reference resolves to nothing and the plan stops", async () => {
    const [binding] = loweredOf(await consumer("dev"));
    const resolved = await Effect.runPromiseExit(
      Output.evaluate(binding?.service, {}).pipe(
        Effect.provideService(State, InMemoryService({})),
        Effect.provideService(Alchemy.Stage, "dev"),
      ),
    );
    expect(resolved._tag).toBe("Failure");
  });

  test("SB3: on production, the same reference resolves from the cire stack's production state", async () => {
    const [binding] = loweredOf(await consumer("production"));
    expect(binding).toMatchObject({ type: "service", entrypoint: "BillingErasure" });
    const service = await Effect.runPromise(
      Output.evaluate(binding?.service, {}).pipe(
        Effect.provideService(
          State,
          InMemoryService(cireState("production", "billing-api-cire-production")),
        ),
        Effect.provideService(Alchemy.Stage, "production"),
      ),
    );
    expect(service).toBe("billing-api-cire-production");
  });
});

const OFF_PRODUCTION = [
  { type: "service", name: "AI", entrypoint: "AiAccount" },
  { type: "service", name: "SUPPORT", entrypoint: "MusubiSupport" },
] as const;

describe("osn-api in the musubi stack", () => {
  test.each([
    ["dev", OFF_PRODUCTION],
    ["probe", OFF_PRODUCTION],
    ["production", []],
  ] as const)(
    "SB4: on %s, binds no billing Worker, and Musubi AI's AiAccount and Musubi support's MusubiSupport off production alone",
    async (stage, services) => {
      const evaluation = await evaluateMusubi({
        stage,
        env: stage === "production" ? productionEnv() : stackEnv(await generateArcPublicJwk()),
      });
      const lowered = (evaluation.bindings.OsnApi ?? []).flatMap(
        (entry) => (entry.data as { readonly bindings?: readonly LoweredBinding[] }).bindings ?? [],
      );
      expect(
        lowered
          .filter((binding) => binding.type === "service")
          .map(({ type, name, entrypoint }) => ({ type, name, entrypoint })),
      ).toEqual(services);
      expect(lowered.map((binding) => binding.name)).not.toContain("BILLING");
    },
  );
});

const STAND_IN: ServiceTarget = { stack: "musubi", worker: "StandIn", entrypoint: "StandIn" };

describe("a service binding the musubi stack cannot make in-stack", () => {
  test.each([
    ["a Worker in another stack", { ...STAND_IN, stack: "cire" as const }, true],
    ["a Worker this stack has not declared before it", STAND_IN, false],
  ])("SB5: refuses %s", (_label, target, declared) => {
    expect(() =>
      toBindings(
        { BILLING: { kind: "service", target } },
        {
          databases: {},
          buckets: {},
          workers: declared ? { [STAND_IN.worker]: {} as Cloudflare.Worker } : {},
        },
      ),
    ).toThrow(/service binding BILLING/);
  });
});

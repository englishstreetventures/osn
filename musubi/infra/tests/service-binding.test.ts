// A product's Worker reaches the billing Worker over a service binding, and
// the two live in different stacks: the binding names the billing Worker by
// its logical id in the musubi stack, never yields it, and Alchemy resolves
// its script name at plan time from the musubi stack's state. These evaluate
// both sides offline and resolve the reference against a state holding what
// the musubi stack's deploy records.
//
// osn-api reaches it too, from inside the musubi stack: its binding is made
// from the billing Worker resource itself, which needs no state, so a fresh
// stage of the musubi stack plans.
import * as Cloudflare from "@alchemy.run/cloudflare";
import { BILLING_ERASURE, BILLING_SERVICE, serviceBinding } from "@shared/infra";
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

/** A Worker in another stack, at `stage`, with one binding: `BILLING`, to BILLING_SERVICE. */
const consumer = (stage: string) =>
  evaluateStack({
    stage,
    sites: {},
    stack: () =>
      Alchemy.Stack(
        "cire",
        offlineStackOptions(),
        Effect.gen(function* () {
          const billing = yield* serviceBinding(BILLING_SERVICE);
          yield* Cloudflare.Worker("Consumer", {
            name: `consumer-${stage}`,
            main: "./consumer.ts",
            env: { BILLING: billing },
          });
        }),
      ),
  });

describe("a binding to BILLING_SERVICE from another stack", () => {
  test("SB1: lowers to a service binding on the BillingService entrypoint of the Worker the musubi stack declares as BillingApi", async () => {
    const musubi = resourcesOf(
      await evaluateMusubi({ stage: "dev", env: stackEnv(await generateArcPublicJwk()) }),
    );
    const billingName = musubi[BILLING_SERVICE.worker]?.Props.name;
    expect(billingName).toBe("billing-api-dev");

    const evaluation = await consumer("dev");
    expect(resourcesOf(evaluation).Consumer).toBeDefined();
    // Referenced, never declared: the consumer's stack deploys no billing Worker.
    expect(Object.keys(resourcesOf(evaluation))).toEqual(["Consumer"]);
    const lowered = (evaluation.bindings.Consumer ?? []).flatMap(
      (binding) =>
        (binding.data as { readonly bindings?: readonly LoweredBinding[] }).bindings ?? [],
    );
    expect(lowered).toHaveLength(1);
    const [binding] = lowered;
    expect(binding).toMatchObject({
      type: "service",
      name: "BILLING",
      entrypoint: "BillingService",
    });

    // What the musubi stack's deploy of BillingApi leaves in state: the
    // Worker provider records the script name as `workerName`.
    const state: Record<string, Record<string, Record<string, ResourceState>>> = {
      musubi: {
        dev: { BillingApi: { attr: { workerName: billingName } } as unknown as ResourceState },
      },
    };
    const service = await Effect.runPromise(
      Output.evaluate(binding?.service, {}).pipe(
        Effect.provideService(State, InMemoryService(state)),
        Effect.provideService(Alchemy.Stage, "dev"),
      ),
    );
    expect(service).toBe("billing-api-dev");
  });

  test("SB2: on a stage the musubi stack has not deployed, the reference resolves to nothing and the plan stops", async () => {
    const evaluation = await consumer("dev");
    const [binding] = (evaluation.bindings.Consumer ?? []).flatMap(
      (entry) => (entry.data as { readonly bindings?: readonly LoweredBinding[] }).bindings ?? [],
    );
    const resolved = await Effect.runPromiseExit(
      Output.evaluate(binding?.service, {}).pipe(
        Effect.provideService(State, InMemoryService({})),
        Effect.provideService(Alchemy.Stage, "dev"),
      ),
    );
    expect(resolved._tag).toBe("Failure");
  });

  test("SB3: on production, the same reference resolves to billing-api-production, which the musubi stack declares as BillingApi", async () => {
    const musubi = resourcesOf(await evaluateMusubi({ stage: "production", env: productionEnv() }));
    const billingName = musubi[BILLING_SERVICE.worker]?.Props.name;
    expect(billingName).toBe("billing-api-production");

    const evaluation = await consumer("production");
    const [binding] = (evaluation.bindings.Consumer ?? []).flatMap(
      (entry) => (entry.data as { readonly bindings?: readonly LoweredBinding[] }).bindings ?? [],
    );
    expect(binding).toMatchObject({ type: "service", entrypoint: "BillingService" });
    const state: Record<string, Record<string, Record<string, ResourceState>>> = {
      musubi: {
        production: {
          BillingApi: { attr: { workerName: billingName } } as unknown as ResourceState,
        },
      },
    };
    const service = await Effect.runPromise(
      Output.evaluate(binding?.service, {}).pipe(
        Effect.provideService(State, InMemoryService(state)),
        Effect.provideService(Alchemy.Stage, "production"),
      ),
    );
    expect(service).toBe("billing-api-production");
  });
});

/** osn-api's lowered `BILLING` binding in a musubi stack evaluation. */
const osnApiBilling = (evaluation: Awaited<ReturnType<typeof evaluateMusubi>>) =>
  (evaluation.bindings.OsnApi ?? [])
    .flatMap(
      (entry) => (entry.data as { readonly bindings?: readonly LoweredBinding[] }).bindings ?? [],
    )
    .filter((binding) => binding.name === "BILLING");

describe("osn-api's binding to BILLING_ERASURE in the musubi stack", () => {
  test.each([
    ["dev", "billing-api-dev"],
    ["probe", "billing-api-probe"],
    ["production", "billing-api-production"],
  ] as const)(
    "SB4: on %s, lowers to a service binding on the BillingErasure entrypoint of the Worker it declares, %s",
    async (stage, name) => {
      const evaluation = await evaluateMusubi({
        stage,
        env: stage === "production" ? productionEnv() : stackEnv(await generateArcPublicJwk()),
      });
      const musubi = resourcesOf(evaluation);
      expect(musubi[BILLING_ERASURE.worker]?.Props.name).toBe(name);
      const lowered = osnApiBilling(evaluation);
      expect(lowered).toHaveLength(1);
      const [binding] = lowered;
      expect(binding).toMatchObject({ type: "service", entrypoint: "BillingErasure" });
      // The name comes from the billing Worker resource this stack declares,
      // with no state to read: what the provider records for it once deployed.
      const service = await Effect.runPromise(
        Output.evaluate(binding?.service, {
          [BILLING_ERASURE.worker]: { workerName: musubi[BILLING_ERASURE.worker]?.Props.name },
        }).pipe(
          Effect.provideService(State, InMemoryService({})),
          Effect.provideService(Alchemy.Stage, stage),
        ),
      );
      expect(service).toBe(name);
    },
  );
});

describe("a service binding the musubi stack cannot make in-stack", () => {
  test.each([
    ["a Worker in another stack", { ...BILLING_ERASURE, stack: "cire" as const }, true],
    ["a Worker this stack has not declared before it", BILLING_ERASURE, false],
  ])("SB5: refuses %s", (_label, target, declared) => {
    expect(() =>
      toBindings(
        { BILLING: { kind: "service", target } },
        {
          databases: {},
          buckets: {},
          workers: declared ? { [BILLING_ERASURE.worker]: {} as Cloudflare.Worker } : {},
        },
      ),
    ).toThrow(/service binding BILLING/);
  });
});

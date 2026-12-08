// A product's Worker reaches the billing Worker over a service binding, and
// the two live in different stacks: the binding names the billing Worker by
// its logical id in the musubi stack, never yields it, and Alchemy resolves
// its script name at plan time from the musubi stack's state. These evaluate
// both sides offline and resolve the reference against a state holding what
// the musubi stack's deploy records.
import * as Cloudflare from "@alchemy.run/cloudflare";
import { BILLING_SERVICE, serviceBinding } from "@shared/infra";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { InMemoryService, State, type ResourceState } from "alchemy/State";
import { Effect } from "effect";
import { afterAll, describe, expect, test } from "vitest";

import {
  evaluateStack,
  offlineStackOptions,
} from "../../../shared/infra/tests/support/evaluate-stack";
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

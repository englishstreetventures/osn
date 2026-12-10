import type * as Cloudflare from "@alchemy.run/cloudflare";
import { CIRE_BILLING_SERVICE } from "@shared/infra";
import { InMemoryService, State } from "alchemy/State";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";

import { resolveServices, toBindings } from "../alchemy.run";

const BILLING = { BILLING: { kind: "service", target: CIRE_BILLING_SERVICE } } as const;

describe("a service binding to a Worker the cire stack declares", () => {
  test.each([
    ["it has not declared the Worker before the binding", { workers: {} }],
    ["it hands toBindings no Workers at all", {}],
  ])("SB1: refuses when %s", (_label, workers) => {
    expect(() =>
      toBindings(BILLING, { databases: {}, buckets: {}, services: {}, ...workers }),
    ).toThrow(/service binding BILLING names this stack's BillingApiCire/);
  });

  test("SB2: is never looked up in another stack's state", async () => {
    const services = await Effect.runPromise(
      resolveServices(BILLING).pipe(Effect.provideService(State, InMemoryService({}))),
    );
    expect(services).toEqual({});
  });

  test("SB3: binds the declared Worker's entrypoint", () => {
    const worker = {} as Cloudflare.Worker;
    expect(
      Object.keys(
        toBindings(BILLING, {
          databases: {},
          buckets: {},
          services: {},
          workers: { [CIRE_BILLING_SERVICE.worker]: worker },
        }),
      ),
    ).toEqual(["BILLING"]);
  });
});

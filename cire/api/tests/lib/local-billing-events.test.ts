import { describe, expect, it } from "bun:test";

import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createLocalBillingEvents } from "../../src/lib/local-billing-events";
import { CIRE_METRICS } from "../../src/metrics";
import type { SettleAnswer } from "../../src/services/upgrade-settle";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";

function events(answer: SettleAnswer = "done") {
  const settled: string[] = [];
  const handle = createLocalBillingEvents({
    settler: {
      settle: (reference) =>
        Effect.sync(() => {
          settled.push(reference);
          return { answer };
        }),
    },
    run: (effect) => Effect.runPromise(effect.pipe(Effect.provideService(DbService, {} as never))),
  });
  return { handle, settled };
}

const delivery = (
  body: unknown,
  { method = "POST", path = "/", type = "application/json" } = {},
): Request =>
  new Request(`http://127.0.0.1:8787${path}`, {
    method,
    headers: { "content-type": type },
    body: method === "GET" ? null : JSON.stringify(body),
  });

const change = (reference: unknown) => ({
  id: "msg_1",
  attempts: 1,
  body: { reference, status: "paid" },
});

describe("cire-api's route for the local billing Worker's purchase changes", () => {
  it("33. settles the purchase a change names and answers 204", async () => {
    const { handle, settled } = events("done");
    const res = await handle(delivery(change("upg_bloom")), "127.0.0.1");
    expect(res?.status).toBe(204);
    expect(settled).toEqual(["upg_bloom"]);
  });

  it("34. answers 503 when another try may finish the settle, so the Worker sends it again", async () => {
    const { handle } = events("retry");
    const res = await handle(delivery(change("upg_bloom")), "::1");
    expect(res?.status).toBe(503);
  });

  it("35. acknowledges a change with no reference, logged and counted, and settles nothing", async () => {
    for (const body of [change(42), { id: "msg_2" }, "not an object"]) {
      const { handle, settled } = events();
      const before = await counterValue(CIRE_METRICS.upgradeQueueMessages, {
        outcome: "malformed",
      });
      let res: Response | null = null;
      const logs = await captureLogs(async () => {
        res = await handle(delivery(body), "127.0.0.1");
      });
      expect((res as Response | null)?.status, JSON.stringify(body)).toBe(204);
      expect(logs).toContain("a purchase change could not be read");
      expect(settled).toEqual([]);
      expect(await counterValue(CIRE_METRICS.upgradeQueueMessages, { outcome: "malformed" })).toBe(
        before + 1,
      );
    }
  });

  it("35. acknowledges a body that is not JSON", async () => {
    const { handle, settled } = events();
    const res = await handle(
      new Request("http://127.0.0.1:8787/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not json",
      }),
      "127.0.0.1",
    );
    expect(res?.status).toBe(204);
    expect(settled).toEqual([]);
  });

  it("36. leaves any other method or path to the app", async () => {
    const { handle, settled } = events();
    expect(await handle(delivery(null, { method: "GET" }), "127.0.0.1")).toBeNull();
    expect(await handle(delivery(change("upg_bloom"), { method: "PUT" }), "127.0.0.1")).toBeNull();
    expect(await handle(delivery(change("upg_bloom"), { path: "/api/x" }), "127.0.0.1")).toBeNull();
    expect(settled).toEqual([]);
  });

  it("36b. leaves to the app a change a browser could send, or one from off this machine", async () => {
    const { handle, settled } = events();
    expect(
      await handle(delivery(change("upg_bloom"), { type: "text/plain" }), "127.0.0.1"),
    ).toBeNull();
    for (const peer of ["10.0.0.7", "192.168.1.2", "::ffff:10.0.0.7", null]) {
      expect(await handle(delivery(change("upg_bloom")), peer), String(peer)).toBeNull();
    }
    expect(settled).toEqual([]);
  });

  it("36b. takes JSON however the content type spells it", async () => {
    for (const type of [
      "application/json; charset=utf-8",
      "Application/JSON",
      "application/json ;charset=utf-8",
    ]) {
      const { handle, settled } = events();
      expect(
        (await handle(delivery(change("upg_bloom"), { type }), "127.0.0.1"))?.status,
        type,
      ).toBe(204);
      expect(settled, type).toEqual(["upg_bloom"]);
    }
  });

  it("36b. takes a loopback peer however the socket writes it", async () => {
    for (const peer of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      const { handle, settled } = events();
      expect((await handle(delivery(change("upg_bloom")), peer))?.status, peer).toBe(204);
      expect(settled).toEqual(["upg_bloom"]);
    }
  });
});

import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

import { startRelay, type RelayedCall } from "../guest-route-parity";
import { RELAY_TOKEN_HEADER } from "../guest-route-parity-reference.js";

const SLOW_ANSWER_MS = 13_000;

describe("the relay, over the time Bun's default idle timeout allows", () => {
  test(
    "PF44: a cire-api answer that takes longer than Bun's default idle timeout still reaches the Worker, and is recorded",
    async () => {
      const relayed: RelayedCall[] = [];
      const token = randomBytes(24).toString("hex");
      const relay = startRelay(
        "https://api.cire.example.test",
        token,
        async () => {
          await Bun.sleep(SLOW_ANSWER_MS);
          return Response.json({ slug: "cire-wedding" });
        },
        () => (call) => relayed.push(call),
        SLOW_ANSWER_MS + 7_000,
      );
      try {
        const response = await fetch(`http://127.0.0.1:${relay.port}/api/invite/cire-wedding`, {
          headers: { [RELAY_TOKEN_HEADER]: token },
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ slug: "cire-wedding" });
        expect(relayed).toEqual([
          {
            method: "GET",
            path: "/api/invite/cire-wedding",
            status: 200,
            workerUserAgent: "absent",
          },
        ]);
      } finally {
        relay.stop();
      }
    },
    SLOW_ANSWER_MS + 17_000,
  );
});

import { Effect, Logger } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as metrics from "../../src/metrics";
import {
  cireOrganiserRevokeConfig,
  type CireOrganiserRevokeConfig,
  DISABLED_CIRE_ORGANISER_REVOKE,
  revokeCireSessionsOfProfile,
} from "../../src/services/cire-organiser-revoke";

const CONFIGURED: CireOrganiserRevokeConfig = {
  url: "https://cire-api.test",
  secret: "r".repeat(32),
  clientId: "cid_cire",
};
const GONE = "usr_gone";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

afterEach(() => {
  vi.restoreAllMocks();
});

type Written = Parameters<typeof revokeCireSessionsOfProfile>[2];

async function tell(
  written: Written,
  config: CireOrganiserRevokeConfig = CONFIGURED,
  status = 200,
) {
  const bodies: Record<string, unknown>[] = [];
  const levels: string[] = [];
  const lines: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return Response.json({ ok: status === 200 }, { status });
  });
  const counted = vi.spyOn(metrics, "metricCireSessionRevocation");
  const logs = Logger.layer([
    Logger.map(Logger.formatStructured, (line) => {
      levels.push(line.level.toLowerCase());
      lines.push(JSON.stringify(line));
    }),
  ]);
  await Effect.runPromise(
    revokeCireSessionsOfProfile(config, GONE, written, "profile_deleted").pipe(
      Effect.provide(logs),
    ),
  );
  return { bodies, levels, lines, counted: counted.mock.calls };
}

describe("cire's client id from the environment", () => {
  it.each([
    [" cid_cire\n", "cid_cire"],
    ["  ", null],
    ["", null],
    [undefined, null],
  ])("reads %j as %j", (raw, clientId) => {
    expect(cireOrganiserRevokeConfig({ CIRE_OIDC_CLIENT_ID: raw }).clientId).toBe(clientId);
  });
});

describe("what cire is told of a deleted profile", () => {
  it.each([
    ["deleted", "delete"],
    ["unknown", "keep"],
  ] as const)(
    "a profile that is %s has its links to %s, in one request that names it alone",
    async (outcome, links) => {
      const { bodies, counted } = await tell({ outcome });

      expect(bodies).toEqual([
        { osnProfileId: GONE, links, requestId: expect.stringMatching(UUID) },
      ]);
      expect(counted).toEqual([["profile_deleted", "ok"]]);
    },
  );

  it.each([
    ["nothing is set", DISABLED_CIRE_ORGANISER_REVOKE],
    ["cire's client id alone is unset", { ...CONFIGURED, clientId: null }],
  ])("warns, and tells cire nothing, when %s", async (_, config) => {
    const { bodies, levels, counted } = await tell({ outcome: "deleted" }, config);

    expect(bodies).toEqual([]);
    expect(levels).toEqual(["warn"]);
    expect(counted).toEqual([["profile_deleted", "unconfigured"]]);
  });

  it("logs the request cire refuses, without the secret or any id", async () => {
    const { bodies, levels, lines, counted } = await tell({ outcome: "deleted" }, CONFIGURED, 401);

    expect(bodies).toHaveLength(1);
    expect(levels).toEqual(["error"]);
    for (const line of lines) {
      expect(line).toContain("cire organiser-session revoke rejected");
      expect(line).toContain("profile_deleted");
      expect(line).toContain("401");
      for (const secret of [GONE, CONFIGURED.secret!]) {
        expect(line).not.toContain(secret);
      }
    }
    expect(counted).toEqual([["profile_deleted", "rejected"]]);
  });
});

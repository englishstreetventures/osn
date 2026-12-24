import { Effect, Logger } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as metrics from "../../src/metrics";
import {
  type CireOrganiserRevokeConfig,
  DISABLED_CIRE_ORGANISER_REVOKE,
  revokeCireSessionsOfProfile,
} from "../../src/services/cire-organiser-revoke";

const CONFIGURED: CireOrganiserRevokeConfig = {
  url: "https://cire-api.test",
  secret: "r".repeat(32),
  clientId: "cid_cire",
};
const ACCOUNT = "acc_person";
const [GONE, FIRST, SECOND] = ["usr_gone", "usr_first", "usr_second"] as const;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

afterEach(() => {
  vi.restoreAllMocks();
});

type Written = Parameters<typeof revokeCireSessionsOfProfile>[3];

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
    revokeCireSessionsOfProfile(config, ACCOUNT, GONE, written, "profile_deleted").pipe(
      Effect.provide(logs),
    ),
  );
  return { bodies, levels, lines, counted: counted.mock.calls };
}

describe("what cire is told of a deleted profile", () => {
  it.each([
    ["deleted", "delete"],
    ["unknown", "keep"],
  ] as const)(
    "a profile that is %s has its links to %s, and each other one is revoked for the whole account, when cire's consent named it",
    async (outcome, links) => {
      const { bodies, counted } = await tell({
        outcome,
        consentsOf: ["cid_other_app", "cid_cire"],
        otherProfileIds: [FIRST, SECOND],
      });

      expect(bodies).toHaveLength(3);
      expect(bodies).toEqual(
        expect.arrayContaining([
          { osnProfileId: GONE, links, requestId: expect.stringMatching(UUID) },
          { osnProfileId: FIRST, osnAccountId: ACCOUNT, requestId: expect.stringMatching(UUID) },
          { osnProfileId: SECOND, osnAccountId: ACCOUNT, requestId: expect.stringMatching(UUID) },
        ]),
      );
      expect(new Set(bodies.map((body) => body.requestId)).size).toBe(3);
      expect(counted).toEqual([
        ["profile_deleted", "ok"],
        ["profile_deleted", "ok"],
        ["profile_deleted", "ok"],
      ]);
    },
  );

  it("names no other profile when cire's consent did not name it", async () => {
    const { bodies } = await tell({
      outcome: "deleted",
      consentsOf: ["cid_other_app"],
      otherProfileIds: [FIRST],
    });

    expect(bodies).toEqual([
      { osnProfileId: GONE, links: "delete", requestId: expect.stringMatching(UUID) },
    ]);
  });

  it.each([
    ["nothing is set", DISABLED_CIRE_ORGANISER_REVOKE],
    ["cire's client id alone is unset", { ...CONFIGURED, clientId: null }],
  ])("warns, and tells cire nothing, when %s", async (_, config) => {
    const { bodies, levels, counted } = await tell(
      { outcome: "deleted", consentsOf: ["cid_cire"], otherProfileIds: [FIRST] },
      config,
    );

    expect(bodies).toEqual([]);
    expect(levels).toEqual(["warn"]);
    expect(counted).toEqual([["profile_deleted", "unconfigured"]]);
  });

  it("logs each request cire refuses, without the secret or any id", async () => {
    const { bodies, levels, lines, counted } = await tell(
      { outcome: "deleted", consentsOf: ["cid_cire"], otherProfileIds: [FIRST] },
      CONFIGURED,
      401,
    );

    expect(bodies).toHaveLength(2);
    expect(levels).toEqual(["error", "error"]);
    for (const line of lines) {
      expect(line).toContain("cire organiser-session revoke rejected");
      expect(line).toContain("profile_deleted");
      expect(line).toContain("401");
      for (const secret of [GONE, FIRST, ACCOUNT, CONFIGURED.secret!]) {
        expect(line).not.toContain(secret);
      }
    }
    expect(counted).toEqual([
      ["profile_deleted", "rejected"],
      ["profile_deleted", "rejected"],
    ]);
  });
});

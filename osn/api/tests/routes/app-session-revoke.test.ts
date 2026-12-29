import { Db } from "@osn/db/service";
import { Layer, Logger } from "effect";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { withBackgroundSink } from "../../src/lib/background";
import { now as clockNow, toEpochSeconds } from "../../src/lib/clock";
import { _resetOutboundKeyForTests } from "../../src/lib/outbound-arc";
import * as metrics from "../../src/metrics";
import type { CireOrganiserRevokeConfig } from "../../src/services/cire-organiser-revoke";
import type { DeletionAppsConfig } from "../../src/services/deletion-apps";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayerWithSqlite } from "../helpers/db";
import { arcClaims } from "../helpers/deletion-apps";
import { realTick, settleOnFakeClock } from "../helpers/fake-clock";
import { recoveredResponse } from "../helpers/recovery-link";
import { registerThroughRoutes } from "../helpers/registration";
import { createAuthRoutes } from "../helpers/routes";
import {
  beginEmailChangeThroughRoutes,
  confirmLinkThroughRoutes,
  linkForRequest,
  stepUpThroughRoutes,
} from "../helpers/step-up-link";

const PULSE_URL = "https://pulse-api.test";
const NEW_EMAIL = "ada-moved@example.com";

const APPS: DeletionAppsConfig = {
  local: false,
  urls: { pulse: PULSE_URL },
  absent: new Set(["zap", "cire"]),
  arc: { kidSecret: "k".repeat(32) },
  previewTimeoutMs: 8_000,
  fanoutTimeoutMs: 10_000,
};

interface LogLine {
  readonly level: string;
  readonly message: unknown;
  readonly annotations: Record<string, unknown>;
}

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  _resetOutboundKeyForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function fakePulse(respond: () => Promise<Response> = async () => Response.json({ revoked: 1 })) {
  const calls: { url: string; authorization: string | null; body: { profileIds: string[] } }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    calls.push({
      url: String(input),
      authorization: new Headers(init?.headers).get("authorization"),
      body: JSON.parse(String(init?.body)),
    });
    return respond();
  });
  return calls;
}

function setup(cire?: CireOrganiserRevokeConfig) {
  const { db, sqlite, email } = createTestLayerWithSqlite();
  const layer = Layer.merge(Layer.succeed(Db, { db }), email.layer);
  const logs: LogLine[] = [];
  const loggerLayer = Logger.layer([
    Logger.map(Logger.formatStructured, (line) => {
      logs.push(line);
    }),
  ]);
  const app = createAuthRoutes(
    config,
    layer,
    loggerLayer,
    undefined,
    undefined,
    undefined,
    undefined,
    null,
    null,
    cire,
    APPS,
  );

  async function answered(request: Request) {
    const handed: Promise<unknown>[] = [];
    const response = await withBackgroundSink({ waitUntil: (p) => handed.push(p) }, async () =>
      app.handle(request),
    );
    return { response, background: () => settleOnFakeClock(handed) };
  }
  async function send(request: Request): Promise<Response> {
    const { response, background } = await answered(request);
    await background();
    return response;
  }

  async function register(emailAddress: string, handle: string) {
    const done = await registerThroughRoutes(app, () => email.recorded(), emailAddress, handle);
    const cookie =
      done.cookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("osn_session=")) ?? "";
    const row = sqlite
      .query<{ id: string; account_id: string }, [string]>(
        "SELECT id, account_id FROM users WHERE handle = ?",
      )
      .get(handle);
    if (!row) throw new Error(`no profile for ${handle}`);
    return {
      email: emailAddress,
      cookie,
      accessToken: done.accessToken,
      accountId: row.account_id,
      profileId: row.id,
    };
  }

  function addProfile(accountId: string, id: string, handle: string): void {
    const now = toEpochSeconds(clockNow());
    sqlite.run(
      `INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at)
       VALUES (?, ?, ?, 0, ?, ?)`,
      [id, accountId, handle, now, now],
    );
  }

  return { app, sqlite, email, logs, answered, send, register, addProfile };
}

type Harness = ReturnType<typeof setup>;
type Person = Awaited<ReturnType<Harness["register"]>>;

const signOutEverywhereElse = async (_: Harness, ada: Person) =>
  new Request("http://localhost/sessions/revoke-all-other", {
    method: "POST",
    headers: { Authorization: `Bearer ${ada.accessToken}`, Cookie: ada.cookie },
  });

async function readyEmailChange(h: Harness, ada: Person) {
  const recorded = () => h.email.recorded();
  const { body: begun } = await beginEmailChangeThroughRoutes(h.app, ada.accessToken, NEW_EMAIL);
  const link = linkForRequest(recorded(), begun.requestId);
  if (!link) throw new Error("no email-change link mailed");
  await confirmLinkThroughRoutes(h.app, begun.requestId, link.linkSecret, begun.pairingCode);
  return {
    stepUp: () => stepUpThroughRoutes(h.app, ada.accessToken, recorded, "email_change"),
    complete: (stepUpToken: string) =>
      new Request(`http://localhost/account/email/${begun.requestId}/complete`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          Authorization: `Bearer ${ada.accessToken}`,
          Cookie: ada.cookie,
        },
        body: JSON.stringify({ claimSecret: begun.claimSecret, step_up_token: stepUpToken }),
      }),
  };
}

const completeEmailChange = async (h: Harness, ada: Person) => {
  const change = await readyEmailChange(h, ada);
  return change.complete(await change.stepUp());
};

const disownWith = (token: string) =>
  new Request("http://localhost/recovery/disown", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });

const disownRecovery = async (h: Harness, ada: Person) => {
  const done = await recoveredResponse(h.app, () => h.email.recorded(), ada.email);
  expect(done.status).toBe(201);
  const notice = h.email.recorded().find((r) => r.template === "recovery-used");
  const match = /#token=([^\s"<]+)/.exec((notice?.text ?? "") + (notice?.html ?? ""));
  if (!match) throw new Error("no disown link mailed");
  return disownWith(decodeURIComponent(match[1]!));
};

const EVENTS = [
  ["signing out everywhere else", "sign_out_everywhere", 200, signOutEverywhereElse],
  ["a completed email change", "email_changed", 200, completeEmailChange],
  ["a disowned recovery", "recovery_disowned", 202, disownRecovery],
] as const;

const appWarnings = (logs: readonly LogLine[]) =>
  logs.filter((l) => /^(warn|error)/i.test(l.level) && l.annotations["app"] !== undefined);

describe("the events that end an account's sessions elsewhere", () => {
  it.each(EVENTS)(
    "%s asks Pulse once, for every profile of the account and no other's",
    async (_, trigger, status, requestOf) => {
      const h = setup();
      const ada = await h.register("ada@example.com", "ada");
      h.addProfile(ada.accountId, "usr_ada_second", "ada_second");
      await h.register("bob@example.com", "bob");
      const request = await requestOf(h, ada);
      const counted = vi.spyOn(metrics, "metricAppSessionRevocation");
      const calls = fakePulse();

      expect((await h.send(request)).status).toBe(status);

      expect(calls.map((c) => c.url)).toEqual([`${PULSE_URL}/internal/account-sessions/revoke`]);
      expect(calls[0]!.body.profileIds.toSorted()).toEqual(
        [ada.profileId, "usr_ada_second"].toSorted(),
      );
      expect(Object.keys(calls[0]!.body)).toEqual(["profileIds"]);
      expect(arcClaims(calls[0]!.authorization)).toMatchObject({
        aud: "pulse-api",
        scope: "account:sessions-revoke",
      });
      expect(counted.mock.calls).toEqual([["pulse", trigger, "ok"]]);
      expect(appWarnings(h.logs)).toEqual([]);
    },
  );

  it.each(EVENTS)(
    "%s answers the same when Pulse never takes the call, and logs and counts it once with no id",
    async (_, trigger, status, requestOf) => {
      const h = setup();
      const ada = await h.register("ada@example.com", "ada");
      const request = await requestOf(h, ada);
      const counted = vi.spyOn(metrics, "metricAppSessionRevocation");
      const calls = fakePulse(async () => {
        throw new TypeError("fetch failed");
      });

      expect((await h.send(request)).status).toBe(status);

      expect(calls).toHaveLength(3);
      expect(counted.mock.calls).toEqual([["pulse", trigger, "error"]]);
      expect(appWarnings(h.logs).map((l) => l.annotations)).toEqual([
        expect.objectContaining({ app: "pulse", trigger }),
      ]);
      const text = JSON.stringify(h.logs);
      for (const id of [ada.accountId, ada.profileId]) expect(text).not.toContain(id);
    },
  );

  it.each(EVENTS)("%s answers before Pulse does", async (_, _trigger, status, requestOf) => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    const request = await requestOf(h, ada);
    const { promise: pulseAnswers, resolve: releasePulse } = Promise.withResolvers<void>();
    const calls = fakePulse(async () => {
      await pulseAnswers;
      return Response.json({ revoked: 0 });
    });

    const { response, background } = await h.answered(request);

    expect(response.status).toBe(status);
    releasePulse();
    await background();
    expect(calls).toHaveLength(1);
  });

  it("a stored email change whose commit fails asks Pulse, and so does the retry that finds it stored", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    const change = await readyEmailChange(h, ada);
    const tokens = [await change.stepUp(), await change.stepUp()];
    h.sqlite.run(
      `CREATE TRIGGER fail_event BEFORE INSERT ON security_events
       BEGIN SELECT RAISE(ABORT, 'refused by test'); END;`,
    );
    const calls = fakePulse();

    expect((await h.send(change.complete(tokens[0]!))).status).toBe(500);
    expect(calls.splice(0).map((c) => c.body.profileIds)).toEqual([[ada.profileId]]);

    h.sqlite.run("DROP TRIGGER fail_event");
    expect((await h.send(change.complete(tokens[1]!))).status).toBe(200);
    expect(calls.map((c) => c.body.profileIds)).toEqual([[ada.profileId]]);
  });

  it("a cire that never answers does not hold up the call to Pulse", async () => {
    const h = setup({ url: "https://cire-api.test", secret: "s".repeat(32), clientId: "cid_cire" });
    const ada = await h.register("ada@example.com", "ada");
    h.sqlite.run(
      `INSERT INTO profile_apps (id, profile_id, app, scope, enabled_at)
       VALUES ('pap_cire', ?, 'cire', 'openid profile', 1000)`,
      [ada.profileId],
    );
    const asked: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const { host } = new URL(String(input));
      asked.push(host);
      return host === "cire-api.test"
        ? new Promise<Response>(() => {})
        : Response.json({ revoked: 1 });
    });

    const { background } = await h.answered(await signOutEverywhereElse(h, ada));
    for (let step = 0; step < 1_000 && asked.length < 2; step += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one tick of real time after the other
      await realTick();
    }

    expect(asked.toSorted()).toEqual(["cire-api.test", "pulse-api.test"]);
    await background();
  });

  it("a disown whose commit fails asks Pulse nothing, and the retry that goes through asks once", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    const request = await disownRecovery(h, ada);
    const retry = request.clone();
    h.sqlite.run(
      `CREATE TRIGGER refuse_revoke BEFORE DELETE ON sessions
       BEGIN SELECT RAISE(ABORT, 'refused by test'); END;`,
    );
    const calls = fakePulse();

    expect((await h.send(request)).status).toBe(500);
    expect(calls).toEqual([]);

    h.sqlite.run("DROP TRIGGER refuse_revoke");
    expect((await h.send(retry)).status).toBe(202);
    expect(calls.map((c) => c.body.profileIds)).toEqual([[ada.profileId]]);
  });
});

describe("a refused event asks Pulse nothing", () => {
  const bearer = (accessToken: string) =>
    new Request("http://localhost/sessions/revoke-all-other", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    });

  it.each([
    ["a sign-out with no bearer", 401, async () => bearer("not-a-token")],
    [
      "a sign-out whose session has ended",
      409,
      async (h: Harness, ada: Person) => {
        const out = await h.send(
          new Request("http://localhost/logout", {
            method: "POST",
            headers: { Cookie: ada.cookie },
          }),
        );
        if (out.status !== 200) throw new Error(`sign-out answered ${out.status}`);
        return bearer(ada.accessToken);
      },
    ],
    [
      "an email change whose step-up is refused",
      400,
      async (h: Harness, ada: Person) => (await readyEmailChange(h, ada)).complete("not-a-token"),
    ],
    [
      "a disown with a token nobody was sent",
      202,
      async () => disownWith(`rdt_invalid.${"a".repeat(16)}`),
    ],
  ] as const)("%s", async (_, status, requestOf) => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    const request = await requestOf(h, ada);
    const calls = fakePulse();

    expect((await h.send(request)).status).toBe(status);

    expect(calls).toEqual([]);
  });
});

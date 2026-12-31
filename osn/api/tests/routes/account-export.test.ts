import { Db } from "@osn/db/service";
import type { EmailService } from "@shared/email";
import { verifyOsnArcToken } from "@shared/osn-auth-client/arc";
import { clearJwksCache } from "@shared/osn-auth-client/jwks-cache";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Layer, ManagedRuntime } from "effect";
import { describe, it, expect, beforeAll, vi } from "vitest";

import { _resetOutboundKeyForTests } from "../../src/lib/outbound-arc";
import { createAccountExportRoutes } from "../../src/routes/account-export";
import {
  exportLines,
  type AiExportConfig,
  type SupportExportConfig,
  type ExportDownstream,
} from "../../src/services/account-export";
import { NO_AI } from "../../src/services/ai-forgets";
import { createAuthService } from "../../src/services/auth";
import { NO_DELETION_APPS, type DeletionAppsConfig } from "../../src/services/deletion-apps";
import { createOrganisationService } from "../../src/services/organisation";
import { NO_SUPPORT } from "../../src/services/support-forgets";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { capturedLogs } from "../helpers/captured-logs";
import { createTestLayer, createTestLayerWithSqlite } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { createArcJwksRoutes } from "../helpers/routes";
import { mintStepUpToken } from "../helpers/step-up-session";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

type TestLayer = Layer.Layer<Db | EmailService>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

async function seed(layer: TestLayer) {
  const auth = createAuthService(config);
  const profile = await Effect.runPromise(
    auth
      .registerProfile("exporter@example.com", "exporter", "Export Me")
      .pipe(Effect.provide(layer)),
  );
  const tokens = await Effect.runPromise(
    auth
      .issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      )
      .pipe(Effect.provide(layer)),
  );
  return { auth, profile, accessToken: tokens.accessToken };
}

const mintStepUp = (
  auth: ReturnType<typeof createAuthService>,
  accountId: string,
  layer: TestLayer,
) =>
  Effect.runPromise(
    mintStepUpToken(auth, accountId, "otp", "account_export").pipe(Effect.provide(layer)),
  );

const IP_HEADERS = { "x-forwarded-for": "1.2.3.4" };

function makeApp(
  layer: TestLayer,
  opts: {
    exportLimiter?: RateLimiterBackend;
    apps?: DeletionAppsConfig;
    ai?: AiExportConfig;
    support?: SupportExportConfig;
    logger?: Layer.Layer<never>;
  } = {},
) {
  return createAccountExportRoutes(
    config,
    { secure: false },
    opts.ai ?? NO_AI,
    opts.support ?? NO_SUPPORT,
    layer,
    opts.logger ?? Layer.empty,
    opts.exportLimiter,
    undefined,
    { trustedProxyCount: 1 },
    undefined,
    opts.apps ?? NO_DELETION_APPS,
  );
}

describe("GET /account/export — gating", () => {
  it("401 without a bearer token", async () => {
    const app = makeApp(createTestLayer());
    const res = await app.handle(
      new Request("http://localhost/account/export", { headers: IP_HEADERS }),
    );
    expect(res.status).toBe(401);
  });

  it("403 with a bearer token but no step-up token", async () => {
    const layer = createTestLayer();
    const { accessToken } = await seed(layer);
    const app = makeApp(layer);
    const res = await app.handle(
      new Request("http://localhost/account/export", {
        headers: { ...IP_HEADERS, Authorization: `Bearer ${accessToken}` },
      }),
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("step_up_required");
  });

  it("403 when the step-up token has the wrong purpose", async () => {
    const layer = createTestLayer();
    const { auth, profile, accessToken } = await seed(layer);
    const wrongPurpose = await Effect.runPromise(
      mintStepUpToken(auth, profile.accountId, "otp", "account_delete").pipe(Effect.provide(layer)),
    );
    const app = makeApp(layer);
    const res = await app.handle(
      new Request("http://localhost/account/export", {
        headers: {
          ...IP_HEADERS,
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": wrongPurpose,
        },
      }),
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; detail?: { error: string } };
    expect(body.error).toBe("step_up_required");
    expect(typeof body.detail?.error).toBe("string");
  });

  it("a database fault while the step-up token's session is checked is a 500, not a step-up refusal", async () => {
    const base = createTestLayerWithSqlite();
    const held = holdQueries(base.db);
    const layer = Layer.merge(Layer.succeed(Db, { db: held.db }), base.email.layer);
    const { auth, profile, accessToken } = await seed(layer);
    const stepUpToken = await mintStepUp(auth, profile.accountId, layer);
    const app = makeApp(layer);
    const lookup = held.hold(/"family_id" = \?/);
    const answered = app.handle(
      new Request("http://localhost/account/export", {
        headers: {
          ...IP_HEADERS,
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": stepUpToken,
        },
      }),
    );
    await Promise.race([lookup.reached, answered]);
    base.sqlite.run("DROP TABLE sessions");
    lookup.release();

    const res = await answered;
    expect({ status: res.status, body: await res.json() }).toEqual({
      status: 500,
      body: { error: "internal_error" },
    });
  });

  it("a failed step-up (403) does not consume the 1/24h allowance", async () => {
    const layer = createTestLayer();
    const { auth, profile, accessToken } = await seed(layer);
    const app = makeApp(layer);

    const denied = await app.handle(
      new Request("http://localhost/account/export", {
        headers: { ...IP_HEADERS, Authorization: `Bearer ${accessToken}` },
      }),
    );
    expect(denied.status).toBe(403);

    const ok = await app.handle(
      new Request("http://localhost/account/export", {
        headers: {
          ...IP_HEADERS,
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": await mintStepUp(auth, profile.accountId, layer),
        },
      }),
    );
    expect(ok.status).toBe(200);
    await ok.text();
  });

  it("429 on the second export within the window (1/24h per account)", async () => {
    const layer = createTestLayer();
    const { auth, profile, accessToken } = await seed(layer);
    const app = makeApp(layer);
    const first = await app.handle(
      new Request("http://localhost/account/export", {
        headers: {
          ...IP_HEADERS,
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": await mintStepUp(auth, profile.accountId, layer),
        },
      }),
    );
    expect(first.status).toBe(200);
    await first.text();

    const second = await app.handle(
      new Request("http://localhost/account/export", {
        headers: {
          ...IP_HEADERS,
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": await mintStepUp(auth, profile.accountId, layer),
        },
      }),
    );
    expect(second.status).toBe(429);
  });
});

describe("GET /account/export — download name", () => {
  async function dispositionUnder(instanceName: string): Promise<string | null> {
    const layer = createTestLayer();
    const { auth, profile, accessToken } = await seed(layer);
    const app = createAccountExportRoutes(
      { ...config, instanceName },
      { secure: false },
      NO_AI,
      NO_SUPPORT,
      layer,
      Layer.empty,
      undefined,
      undefined,
      { trustedProxyCount: 1 },
      undefined,
      NO_DELETION_APPS,
    );
    const res = await app.handle(
      new Request("http://localhost/account/export", {
        headers: {
          ...IP_HEADERS,
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": await mintStepUp(auth, profile.accountId, layer),
        },
      }),
    );
    expect(res.status).toBe(200);
    return res.headers.get("content-disposition");
  }

  it("names the file after the identity instance serving it", async () => {
    expect(await dispositionUnder("Acme Social")).toBe(
      'attachment; filename="acme-social-account-export.ndjson"',
    );
  });

  it("keeps an accented letter as its plain form rather than splitting the word", async () => {
    expect(await dispositionUnder("Müller")).toBe(
      'attachment; filename="muller-account-export.ndjson"',
    );
  });

  it("falls back to a bare name when the instance name has no ASCII letter or digit", async () => {
    expect(await dispositionUnder("結び")).toBe('attachment; filename="account-export.ndjson"');
  });
});

describe("GET /account/export — bundle", () => {
  it("streams a well-formed NDJSON envelope and never leaks the accountId", async () => {
    const layer = createTestLayer();
    const { auth, profile, accessToken } = await seed(layer);
    const app = makeApp(layer);
    const res = await app.handle(
      new Request("http://localhost/account/export", {
        headers: {
          ...IP_HEADERS,
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": await mintStepUp(auth, profile.accountId, layer),
        },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");

    const text = await res.text();
    expect(text).not.toContain(profile.accountId);

    const lines = text
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);

    expect(lines[0]).toMatchObject({ version: 1 });
    expect(Array.isArray(lines[0]!.sections)).toBe(true);
    expect(lines[0]!.sections).toEqual(
      expect.arrayContaining([
        "pulse.rsvps",
        "pulse.events_hosted",
        "pulse.close_friends",
        "pulse.enrolment",
      ]),
    );
    expect(lines[lines.length - 1]).toEqual({ end: true });

    const bySection = (name: string) =>
      lines.filter((l) => l.section === name).map((l) => l.record as Record<string, unknown>);

    const account = bySection("account");
    expect(account).toHaveLength(1);
    expect(account[0]).toMatchObject({ email: "exporter@example.com" });
    expect(account[0]).not.toHaveProperty("id");
    expect(account[0]).not.toHaveProperty("accountId");

    expect(bySection("profiles").some((p) => p.handle === "exporter")).toBe(true);
    expect(bySection("sessions").length).toBeGreaterThanOrEqual(1);
    for (const session of bySection("sessions")) {
      expect(Object.keys(session).toSorted()).toEqual([
        "createdAt",
        "lastUsedAt",
        "signedInAt",
        "uaLabel",
      ]);
    }

    const recovery = bySection("recovery_codes");
    expect(recovery).toHaveLength(1);
    expect(recovery[0]).toMatchObject({ total: expect.any(Number), used: expect.any(Number) });
  });

  it("exports each security event with its device label and IP hash", async () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const { auth, profile, accessToken } = await seed(layer);
    sqlite.run(
      `INSERT INTO security_events (id, account_id, kind, created_at, acknowledged_at, ip_hash, ua_label)
       VALUES ('sev_export', ?, 'passkey_register', 1000, 2000, ?, 'Firefox on macOS')`,
      [profile.accountId, "c".repeat(64)],
    );

    const app = makeApp(layer);
    const res = await app.handle(
      new Request("http://localhost/account/export", {
        headers: {
          ...IP_HEADERS,
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": await mintStepUp(auth, profile.accountId, layer),
        },
      }),
    );
    const events = (await res.text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l.section === "security_events")
      .map((l) => l.record as Record<string, unknown>);

    expect(events).toContainEqual({
      kind: "passkey_register",
      createdAt: 1000,
      acknowledgedAt: 2000,
      uaLabel: "Firefox on macOS",
      ipHash: "c".repeat(64),
    });
    for (const event of events) {
      expect(Object.keys(event).toSorted()).toEqual([
        "acknowledgedAt",
        "createdAt",
        "ipHash",
        "kind",
        "uaLabel",
      ]);
    }
  });

  it("includes the account's OIDC consents, a revoked one too, and the clients it registered without their secret hash", async () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const { auth, profile, accessToken } = await seed(layer);
    sqlite.run(
      `INSERT INTO oauth_clients
         (id, client_id, name, logo_url, redirect_uris, client_secret_hash,
          sector_identifier, allowed_scopes, is_first_party, owner_account_id,
          created_at, disabled_at)
       VALUES ('oc_rp', 'cid_rp', 'Relying Party', NULL, '["https://rp.example.com/cb"]',
               'deadbeef', 'rp.example.com', 'openid profile email', 0, ?, 1000, NULL)`,
      [profile.accountId],
    );
    sqlite.run(
      `INSERT INTO oauth_consents
         (id, account_id, client_id, profile_id, scope, granted_at, revoked_at)
       VALUES ('ocs_x', ?, 'cid_rp', ?, 'openid profile', 1000, NULL)`,
      [profile.accountId, profile.id],
    );
    sqlite.run(
      `INSERT INTO oauth_consents
         (id, account_id, client_id, profile_id, scope, granted_at, revoked_at)
       VALUES ('ocs_y', ?, 'cid_gone', ?, 'openid', 2000, 3000)`,
      [profile.accountId, profile.id],
    );

    const app = makeApp(layer);
    const res = await app.handle(
      new Request("http://localhost/account/export", {
        headers: {
          ...IP_HEADERS,
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": await mintStepUp(auth, profile.accountId, layer),
        },
      }),
    );
    const text = await res.text();
    expect(text).not.toContain(profile.accountId);

    const lines = text
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines[0]!.sections).toContain("oidc_consents");

    const consents = lines
      .filter((l) => l.section === "oidc_consents")
      .map((l) => l.record as Record<string, unknown>);
    expect(consents).toHaveLength(2);
    expect(consents[0]).toMatchObject({
      clientId: "cid_rp",
      clientName: "Relying Party",
      scope: "openid profile",
      grantedAt: 1000,
      revokedAt: null,
    });
    expect(consents[1]).toMatchObject({
      clientId: "cid_gone",
      clientName: null,
      revokedAt: 3000,
    });
    expect(consents[0]).not.toHaveProperty("accountId");

    const owned = lines
      .filter((l) => l.section === "oidc_clients_owned")
      .map((l) => l.record as Record<string, unknown>);
    expect(owned).toHaveLength(1);
    expect(owned[0]).toMatchObject({ clientId: "cid_rp", name: "Relying Party" });
    expect(owned[0]).not.toHaveProperty("clientSecretHash");
    expect(owned[0]).not.toHaveProperty("accountId");
    expect(text).not.toContain("deadbeef");
  });

  it("includes each app of each profile, one that is off too, and an old consent only where no profile has the app's row", async () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const { auth, profile, accessToken } = await seed(layer);
    const other = "usr_export_other";
    sqlite.run(
      `INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at)
       VALUES (?, ?, 'export_other', 0, 1, 1)`,
      [other, profile.accountId],
    );
    sqlite.run(
      `INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at)
       VALUES ('acc_export_stranger', 'stranger@example.com', 'pku_export_stranger', 1, 1)`,
    );
    sqlite.run(
      `INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at)
       VALUES ('usr_export_stranger', 'acc_export_stranger', 'export_stranger', 1, 1, 1)`,
    );
    for (const [clientId, name, isFirstParty, app] of [
      ["cid_cire", "Cire", 1, "cire"],
      ["cid_asked_again", "Asked again", 0, null],
    ] as const) {
      sqlite.run(
        `INSERT INTO oauth_clients
           (id, client_id, name, redirect_uris, sector_identifier, is_first_party, created_at, app)
         VALUES (?, ?, ?, '["https://rp.example.com/cb"]', 'rp.example.com', ?, 1000, ?)`,
        [`oc_${clientId}`, clientId, name, isFirstParty, app],
      );
    }
    for (const [id, profileId, app, scope, enabledAt, disabledAt] of [
      ["pap_a", profile.id, "cire", "openid profile", 1000, null],
      ["pap_b", other, "cid_gone", "openid", 2000, 3000],
      ["pap_c", profile.id, "pulse", null, 4000, null],
      ["pap_d", "usr_export_stranger", "cid_asked_again", "openid", 5000, null],
    ] as const) {
      sqlite.run(
        `INSERT INTO profile_apps (id, profile_id, app, scope, enabled_at, disabled_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, profileId, app, scope, enabledAt, disabledAt],
      );
    }
    for (const clientId of ["cid_cire", "cid_gone", "cid_asked_again"]) {
      sqlite.run(
        `INSERT INTO oauth_consents
           (id, account_id, client_id, profile_id, scope, granted_at, revoked_at)
         VALUES (?, ?, ?, ?, 'openid', 500, NULL)`,
        [`ocs_${clientId}`, profile.accountId, clientId, profile.id],
      );
    }

    const res = await makeApp(layer).handle(
      new Request("http://localhost/account/export", {
        headers: {
          ...IP_HEADERS,
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": await mintStepUp(auth, profile.accountId, layer),
        },
      }),
    );
    const lines = (await res.text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    const recordsOf = (section: string) =>
      lines.filter((l) => l.section === section).map((l) => l.record);

    expect(lines[0]!.sections).toContain("profile_apps");
    expect(recordsOf("profile_apps")).toEqual([
      {
        profileId: profile.id,
        app: "cire",
        clientName: "Cire",
        scope: "openid profile",
        enabledAt: 1000,
        disabledAt: null,
      },
      {
        profileId: other,
        app: "cid_gone",
        clientName: null,
        scope: "openid",
        enabledAt: 2000,
        disabledAt: 3000,
      },
      {
        profileId: profile.id,
        app: "pulse",
        clientName: null,
        scope: null,
        enabledAt: 4000,
        disabledAt: null,
      },
    ]);
    expect(recordsOf("oidc_consents")).toEqual([
      {
        clientId: "cid_asked_again",
        clientName: "Asked again",
        profileId: profile.id,
        scope: "openid",
        grantedAt: 500,
        revokedAt: null,
      },
    ]);
  });

  it("asks the Musubi AI Worker for the account's profiles, and logs the page that failed", async () => {
    const layer = createTestLayer();
    const { auth, profile, accessToken } = await seed(layer);
    const asked: unknown[] = [];
    const ai: AiExportConfig = {
      expected: true,
      binding: {
        exportRows: async (input) => {
          asked.push(input);
          return { ok: false, error: "unavailable" };
        },
      },
    };
    const logs = capturedLogs();
    const res = await makeApp(layer, { ai, logger: logs.layer }).handle(
      new Request("http://localhost/account/export", {
        headers: {
          ...IP_HEADERS,
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": await mintStepUp(auth, profile.accountId, layer),
        },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('{"degraded":"musubi_ai","reason":"refused"}\n');
    expect(asked).toEqual([{ wallet: null, profiles: [profile.id], after: null }]);
    expect(logs.lines.map(({ level, message }) => [level, message])).toEqual([
      ["ERROR", ["Musubi AI export page failed", { reason: "refused", page: 1 }]],
    ]);
  });

  it("asks the Musubi support Worker for the account's profiles, and logs the page that failed", async () => {
    const layer = createTestLayer();
    const { auth, profile, accessToken } = await seed(layer);
    const asked: unknown[] = [];
    const support: SupportExportConfig = {
      expected: true,
      binding: {
        exportRows: async (input) => {
          asked.push(input);
          return { ok: false, error: "unavailable" };
        },
      },
    };
    const logs = capturedLogs();
    const res = await makeApp(layer, { support, logger: logs.layer }).handle(
      new Request("http://localhost/account/export", {
        headers: {
          ...IP_HEADERS,
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": await mintStepUp(auth, profile.accountId, layer),
        },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('{"degraded":"musubi_support","reason":"refused"}\n');
    expect(asked).toEqual([{ profiles: [profile.id] }]);
    expect(logs.lines.map(({ level, message }) => [level, message])).toEqual([
      ["ERROR", ["Musubi support export page failed", { reason: "refused", page: 1 }]],
    ]);
  });

  it("emits a degraded line when a downstream bridge fails", async () => {
    const layer = createTestLayer();
    const { auth, profile, accessToken } = await seed(layer);
    const app = createAccountExportRoutes(
      config,
      { secure: false },
      NO_AI,
      NO_SUPPORT,
      layer,
      Layer.empty,
      undefined,
      undefined,
      { trustedProxyCount: 1 },
      undefined,
      { ...NO_DELETION_APPS, urls: { pulse: "http://127.0.0.1:0" } },
    );
    const res = await app.handle(
      new Request("http://localhost/account/export", {
        headers: {
          ...IP_HEADERS,
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": await mintStepUp(auth, profile.accountId, layer),
        },
      }),
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    const lines = text
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.some((l) => l.degraded === "pulse")).toBe(true);
    expect(lines[lines.length - 1]).toEqual({ end: true });
  });

  it("degrades (does not pipe the body) when a downstream returns a non-2xx status", async () => {
    const layer = createTestLayer();
    const runtime = ManagedRuntime.make(layer);
    const auth = createAuthService(config);
    const profile = await runtime.runPromise(
      auth.registerProfile("nak@example.com", "nak").pipe(Effect.provide(layer)),
    );
    const { db } = await runtime.runPromise(Db);

    const failingFetch = async (): Promise<Response> =>
      new Response('{"section":"pulse.rsvps","record":{"leaked":true}}\n', { status: 500 });

    let out = "";
    for await (const line of exportLines({
      db,
      accountId: profile.accountId,
      ai: NO_AI,
      support: NO_SUPPORT,
      run: Effect.runPromise,
      downstreams: [
        { namespace: "pulse", url: "http://stub/internal/account-export", audience: "pulse-api" },
      ],
      fetchStream: failingFetch,
    })) {
      out += line;
    }
    expect(out).not.toContain("leaked");
    const lines = out
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(
      lines.some((l) => l.degraded === "pulse" && String(l.reason).startsWith("http_500")),
    ).toBe(true);
    expect(lines[lines.length - 1]).toEqual({ end: true });
    await runtime.dispose();
  });

  it("pipes a downstream NDJSON sub-bundle through the outer envelope", async () => {
    const layer = createTestLayer();
    const runtime = ManagedRuntime.make(layer);
    const auth = createAuthService(config);
    const profile = await runtime.runPromise(
      auth.registerProfile("piped@example.com", "piped").pipe(Effect.provide(layer)),
    );
    const { db } = await runtime.runPromise(Db);

    const stubFetch = async (): Promise<Response> => {
      const chunks = [
        `{"section":"pulse.rsvps","record":{"eventId":"evt_1","status":"going"}}\n{"sec`,
        `tion":"pulse.events_hosted","record":{"id":"evt_2"}}\n`,
      ];
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const enc = new TextEncoder();
          for (const c of chunks) controller.enqueue(enc.encode(c));
          controller.close();
        },
      });
      return new Response(stream);
    };

    const downstreams: ExportDownstream[] = [
      { namespace: "pulse", url: "http://stub/internal/account-export", audience: "pulse-api" },
    ];
    let out = "";
    for await (const line of exportLines({
      db,
      accountId: profile.accountId,
      ai: NO_AI,
      support: NO_SUPPORT,
      run: Effect.runPromise,
      downstreams,
      fetchStream: stubFetch,
    })) {
      out += line;
    }
    const lines = out
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.some((l) => l.section === "pulse.rsvps")).toBe(true);
    expect(lines.some((l) => l.section === "pulse.events_hosted")).toBe(true);
    expect(lines[lines.length - 1]).toEqual({ end: true });
    await runtime.dispose();
  });
});

describe("GET /account/export — an app verifies osn-api's call against the published key", () => {
  const KID_SECRET = "kid-secret-kid-secret-kid-secret-kid";

  const servers = (layer: TestLayer, appSecret: string | undefined) => {
    const jwks = createArcJwksRoutes(layer);
    const issuer = Bun.serve({ port: 0, fetch: (request) => jwks.handle(request) });
    const verdicts: unknown[] = [];
    const app = Bun.serve({
      port: 0,
      async fetch(request) {
        const verdict = await verifyOsnArcToken(
          request.headers.get("authorization") ?? undefined,
          { osnIssuer: `http://localhost:${issuer.port}`, kidSecret: appSecret },
          {
            audience: "zap-api",
            scope: "account:export",
            allowedScopes: new Set(["account:export"]),
          },
        );
        verdicts.push(verdict);
        if (!verdict.ok) return new Response("refused", { status: 401 });
        return new Response(
          `${JSON.stringify({ section: "zap.chats", record: { chatId: "c1" } })}\n`,
        );
      },
    });
    return {
      appUrl: `http://localhost:${app.port}`,
      verdicts,
      stop: () => {
        void app.stop(true);
        void issuer.stop(true);
      },
    };
  };

  const exportWith = async (appSecret: string | undefined) => {
    _resetOutboundKeyForTests();
    clearJwksCache();
    const layer = createTestLayer();
    const { auth, profile, accessToken } = await seed(layer);
    const running = servers(layer, appSecret);
    try {
      const app = makeApp(layer, {
        apps: {
          ...NO_DELETION_APPS,
          urls: { zap: running.appUrl },
          arc: { kidSecret: KID_SECRET },
        },
      });
      const res = await app.handle(
        new Request("http://localhost/account/export", {
          headers: {
            ...IP_HEADERS,
            Authorization: `Bearer ${accessToken}`,
            "x-step-up-token": await mintStepUp(auth, profile.accountId, layer),
          },
        }),
      );
      expect(res.status).toBe(200);
      const lines = (await res.text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      return { lines, verdicts: running.verdicts };
    } finally {
      running.stop();
      _resetOutboundKeyForTests();
    }
  };

  it("the app's section arrives undegraded, its kid's MAC checked", async () => {
    const { lines, verdicts } = await exportWith(KID_SECRET);
    expect(verdicts).toEqual([{ ok: true }]);
    expect(lines.filter((line) => "degraded" in line)).toEqual([]);
    expect(lines).toContainEqual({ section: "zap.chats", record: { chatId: "c1" } });
  });

  it("an app holding another secret refuses the kid, and the section is degraded", async () => {
    const { lines, verdicts } = await exportWith("another-secret-also-of-32-characters");
    expect(verdicts).toEqual([{ ok: false, reason: "unknown_issuer" }]);
    expect(lines).toContainEqual({ degraded: "zap", reason: expect.any(String) });
  });
});

describe("GET /account/export — the apps a tier names", () => {
  it("names a deployed tier's app with no address as not configured, and leaves out an app it does not run", async () => {
    const layer = createTestLayer();
    const { auth, profile, accessToken } = await seed(layer);
    const fetched = vi.spyOn(globalThis, "fetch");
    try {
      const app = makeApp(layer, {
        apps: {
          ...NO_DELETION_APPS,
          local: false,
          arc: { kidSecret: "s" },
          urls: {},
          absent: new Set(["pulse"]),
        },
      });
      const res = await app.handle(
        new Request("http://localhost/account/export", {
          headers: {
            ...IP_HEADERS,
            Authorization: `Bearer ${accessToken}`,
            "x-step-up-token": await mintStepUp(auth, profile.accountId, layer),
          },
        }),
      );
      expect(res.status).toBe(200);
      const lines = (await res.text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(lines).toContainEqual({ degraded: "zap", reason: "not_configured" });
      expect(lines.some((line) => line.degraded === "pulse")).toBe(false);
      expect(
        lines.some((line) => typeof line.section === "string" && line.section.startsWith("pulse.")),
      ).toBe(false);
      expect(fetched).not.toHaveBeenCalled();
    } finally {
      fetched.mockRestore();
    }
  });
});

describe("the export's organisation_invites section", () => {
  it("lists the invites the account's profiles received and sent, naming the organisation and the other party by handle", async () => {
    const layer = createTestLayer();
    const { profile } = await seed(layer);
    const auth = createAuthService(config);
    const orgs = createOrganisationService({ heldHandleDigest: auth.heldHandleDigest });
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(layer)));
    const other = await run(auth.registerProfile("other@example.com", "other"));
    const theirs = await run(orgs.createOrganisation(other.id, "theirs", "Their Free Text"));
    const mine = await run(orgs.createOrganisation(profile.id, "mine", "My Free Text"));
    await run(orgs.inviteMember(theirs.id, other.id, profile.id, "admin"));
    await run(orgs.inviteMember(mine.id, profile.id, other.id, "member"));
    const { db } = await run(Db);

    let out = "";
    for await (const line of exportLines({
      db,
      accountId: profile.accountId,
      ai: NO_AI,
      support: NO_SUPPORT,
      run: Effect.runPromise,
      downstreams: [],
      fetchStream: async () => new Response(""),
    })) {
      out += line;
    }
    const lines = out
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines[0]!.sections).toContain("organisation_invites");
    const invites = lines
      .filter((l) => l.section === "organisation_invites")
      .map((l) => l.record as Record<string, unknown>);
    expect(invites).toEqual([
      {
        direction: "received",
        organisationHandle: "theirs",
        inviterHandle: "other",
        kind: "member",
        role: "admin",
        createdAt: expect.any(String),
        expiresAt: expect.any(Number),
      },
      {
        direction: "sent",
        organisationHandle: "mine",
        inviteeHandle: "other",
        kind: "member",
        role: "member",
        createdAt: expect.any(String),
        expiresAt: expect.any(Number),
      },
    ]);
    expect(JSON.stringify(invites)).not.toContain("other@example.com");
    expect(JSON.stringify(invites)).not.toContain("Free Text");
  });
});

import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect } from "effect";
import { beforeAll, describe, expect, it } from "vitest";

import { memoryLimiter, OSN_RATE_LIMITS } from "../../src/routes/auth/limiters";
import {
  createDefaultOrgRateLimiters,
  createOrganisationRoutes,
  type OrganisationRateLimiters,
} from "../../src/routes/organisation";
import { createAuthService } from "../../src/services/auth";
import { createGraphService } from "../../src/services/graph";
import { NO_ORGANISATION_BILLING } from "../../src/services/organisation-billing";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { settledHandle } from "../helpers/background";
import { createTestLayerWithSqlite } from "../helpers/db";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

const allow: RateLimiterBackend = { check: () => true };

function harness(limiters: OrganisationRateLimiters = createDefaultOrgRateLimiters()) {
  const { layer, sqlite, email } = createTestLayerWithSqlite();
  const auth = createAuthService(config);
  const app = createOrganisationRoutes(
    config,
    layer,
    undefined,
    limiters,
    undefined,
    NO_ORGANISATION_BILLING,
  );
  const run = <A, E>(effect: Effect.Effect<A, E, never>) => Effect.runPromise(effect);
  const on = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    run(effect.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);

  const tokenFor = async (profile: {
    id: string;
    accountId: string;
    email: string;
    handle: string;
    displayName: string | null;
  }) =>
    (
      await on(
        auth.issueTokens(
          profile.id,
          profile.accountId,
          profile.email,
          profile.handle,
          profile.displayName,
        ),
      )
    ).accessToken;

  const person = async (handle: string) => {
    const profile = await on(auth.registerProfile(`${handle}@example.com`, handle));
    return { ...profile, token: await tokenFor(profile) };
  };

  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const res = await settledHandle(
      app,
      new Request(`http://localhost/organisations${path}`, {
        method,
        headers:
          body === undefined
            ? { Authorization: `Bearer ${token}` }
            : { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  const createOrg = async (token: string, handle: string, name: string) =>
    expect((await call("POST", "", token, { handle, name })).status).toBe(201);

  const roster = async (token: string, org: string) =>
    ((await call("GET", `/${org}/members`, token)).body.members as { handle: string }[])
      .map((m) => m.handle)
      .toSorted();

  return { layer, sqlite, email, auth, on, tokenFor, person, call, createOrg, roster };
}

describe("an invite, joined and then left, over HTTP", () => {
  it("the owner invites, the invitee sees it, joins, and leaves", async () => {
    const h = harness();
    const alice = await h.person("alice");
    const bob = await h.person("bob");
    await h.createOrg(alice.token, "acme", "Uniquely Named Company");

    const invited = await h.call("POST", "/acme/invites/bob", alice.token, { role: "member" });
    expect(invited).toEqual({ status: 201, body: { ok: true } });

    const [sent] = h.email.recorded();
    expect(sent).toMatchObject({ template: "organisation-invite", to: "bob@example.com" });
    expect(sent!.text).toContain("@acme");
    expect(sent!.text).toContain("@bob");
    expect(`${sent!.subject}${sent!.text}${sent!.html}`).not.toContain("Uniquely Named Company");

    const listed = await h.call("GET", "", bob.token);
    expect(listed.status).toBe(200);
    expect(listed.body.organisations).toEqual([]);
    expect(listed.body.invites).toEqual([
      {
        kind: "member",
        role: "member",
        expiresAt: expect.any(String),
        organisation: { handle: "acme", name: "Uniquely Named Company", avatarUrl: null },
        inviter: { handle: "alice", displayName: null },
      },
    ]);
    expect((await h.call("GET", "?offset=1", bob.token)).body.invites).toEqual([]);

    expect(await h.call("POST", "/acme/invite-accept", bob.token)).toEqual({
      status: 200,
      body: { ok: true, kind: "member" },
    });
    expect(await h.roster(alice.token, "acme")).toEqual(["alice", "bob"]);
    expect((await h.call("GET", "", bob.token)).body.invites).toEqual([]);

    expect(await h.call("POST", "/acme/leave", bob.token)).toEqual({
      status: 200,
      body: { ok: true },
    });
    expect(await h.roster(alice.token, "acme")).toEqual(["alice"]);
    expect(await h.call("POST", "/acme/leave", alice.token)).toEqual({
      status: 409,
      body: { error: "owner_cannot_leave" },
    });
  });

  it("a declined or withdrawn invite answers 404 to the invitee", async () => {
    const h = harness();
    const alice = await h.person("alice");
    const bob = await h.person("bob");
    await h.createOrg(alice.token, "acme", "Acme");

    await h.call("POST", "/acme/invites/bob", alice.token, { role: "member" });
    expect((await h.call("POST", "/acme/invite-decline", bob.token)).status).toBe(200);
    expect(await h.call("POST", "/acme/invite-accept", bob.token)).toEqual({
      status: 404,
      body: { error: "Invite not found" },
    });

    await h.call("POST", "/acme/invites/bob", alice.token, { role: "member" });
    expect((await h.call("DELETE", "/acme/invites/bob", alice.token)).status).toBe(200);
    expect((await h.call("POST", "/acme/invite-decline", bob.token)).status).toBe(404);
    expect(await h.roster(alice.token, "acme")).toEqual(["alice"]);
  });
});

describe("handing an organisation over, over HTTP", () => {
  it("the owner offers, the member accepts and owns it, the old owner stays an admin and may leave", async () => {
    const h = harness();
    const alice = await h.person("alice");
    const bob = await h.person("bob");
    await h.createOrg(alice.token, "acme", "Uniquely Named Company");
    await h.call("POST", "/acme/invites/bob", alice.token, { role: "member" });
    await h.call("POST", "/acme/invite-accept", bob.token);

    expect(await h.call("POST", "/acme/ownership-offer/bob", bob.token)).toEqual({
      status: 403,
      body: { error: "not_owner" },
    });
    expect(await h.call("POST", "/acme/ownership-offer/bob", alice.token)).toEqual({
      status: 201,
      body: { ok: true },
    });
    const offer = h.email.recorded().find((e) => e.template === "organisation-ownership-offer");
    expect(offer).toMatchObject({ to: "bob@example.com" });
    expect(`${offer!.subject}${offer!.text}${offer!.html}`).not.toContain("Uniquely Named Company");

    const listed = (await h.call("GET", "", bob.token)).body.invites as { kind: string }[];
    expect(listed.map((i) => i.kind)).toEqual(["ownership"]);
    const pending = (await h.call("GET", "/acme/invites", alice.token)).body.invites as {
      kind: string;
      invitee: { handle: string };
    }[];
    expect(pending.map((i) => [i.kind, i.invitee.handle])).toEqual([["ownership", "bob"]]);

    expect(await h.call("POST", "/acme/invite-accept", bob.token)).toEqual({
      status: 200,
      body: { ok: true, kind: "ownership" },
    });
    expect((await h.call("GET", "/acme", bob.token)).body.caller).toEqual({
      role: "admin",
      owner: true,
    });
    expect((await h.call("GET", "/acme", alice.token)).body.caller).toEqual({
      role: "admin",
      owner: false,
    });
    expect((await h.call("POST", "/acme/leave", alice.token)).status).toBe(200);
    expect(await h.roster(bob.token, "acme")).toEqual(["bob"]);
  });

  it("an offer to a profile that is not a member answers 404", async () => {
    const h = harness();
    const alice = await h.person("alice");
    await h.person("bob");
    await h.createOrg(alice.token, "acme", "Acme");
    expect(await h.call("POST", "/acme/ownership-offer/bob", alice.token)).toEqual({
      status: 404,
      body: { error: "Member not found" },
    });
    expect(await h.call("POST", "/acme/ownership-offer/nobody", alice.token)).toEqual({
      status: 404,
      body: { error: "Member not found" },
    });
  });
});

describe("whom an invite may reach, over HTTP", () => {
  it("a block either way answers exactly as an unknown handle, and sends nothing", async () => {
    const h = harness();
    const alice = await h.person("alice");
    const bob = await h.person("bob");
    const carol = await h.person("carol");
    await h.createOrg(alice.token, "acme", "Acme");
    const graph = createGraphService();
    await h.on(graph.blockProfile(bob.id, alice.id));
    await h.on(graph.blockProfile(alice.id, carol.id));

    const unknown = await h.call("POST", "/acme/invites/nobody", alice.token, { role: "member" });
    expect(unknown).toEqual({ status: 404, body: { error: "Profile not found" } });
    expect(await h.call("POST", "/acme/invites/bob", alice.token, { role: "member" })).toEqual(
      unknown,
    );
    expect(await h.call("POST", "/acme/invites/carol", alice.token, { role: "member" })).toEqual(
      unknown,
    );
    expect(h.email.recorded()).toEqual([]);
    expect(h.sqlite.query("SELECT COUNT(*) AS n FROM organisation_invites").get()).toEqual({
      n: 0,
    });
  });
});

describe("who may list an organisation's invites", () => {
  it("its admins; a member or an outsider is refused 403", async () => {
    const h = harness();
    const alice = await h.person("alice");
    const bob = await h.person("bob");
    const mallory = await h.person("mallory");
    await h.person("dave");
    await h.createOrg(alice.token, "acme", "Acme");
    await h.call("POST", "/acme/invites/bob", alice.token, { role: "member" });
    await h.call("POST", "/acme/invite-accept", bob.token);
    await h.call("POST", "/acme/invites/dave", alice.token, { role: "admin" });

    const listed = await h.call("GET", "/acme/invites", alice.token);
    expect(listed.status).toBe(200);
    expect(listed.body.invites).toEqual([
      {
        kind: "member",
        role: "admin",
        expiresAt: expect.any(String),
        createdAt: expect.any(String),
        invitee: { handle: "dave", displayName: null },
        inviterHandle: "alice",
      },
    ]);
    expect(await h.call("GET", "/acme/invites", bob.token)).toEqual({
      status: 403,
      body: { error: "Forbidden" },
    });
    expect((await h.call("GET", "/acme/invites", mallory.token)).status).toBe(403);
  });
});

describe("the invite budgets", () => {
  it("the 21st invite in a minute from one account's two profiles is refused 429", async () => {
    const h = harness({
      write: allow,
      invite: memoryLimiter(OSN_RATE_LIMITS.orgInvite),
      inviteEmail: allow,
    });
    const alice = await h.person("alice");
    const alt = await h.on(
      createProfileService(h.auth).createProfile(alice.accountId, "alice_alt"),
    );
    const altToken = await h.tokenFor({ ...alt, accountId: alice.accountId, email: alice.email });
    await h.createOrg(alice.token, "acme", "Acme");
    await h.createOrg(altToken, "beta", "Beta");
    const targets: string[] = [];
    for (let n = 0; n < 11; n++) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      targets.push((await h.person(`target${n}`)).handle);
    }

    for (const handle of targets.slice(0, 10)) {
      // oxlint-disable-next-line no-await-in-loop -- one budget, spent in order
      const fromMain = await h.call("POST", `/acme/invites/${handle}`, alice.token, {
        role: "member",
      });
      // oxlint-disable-next-line no-await-in-loop -- one budget, spent in order
      const fromAlt = await h.call("POST", `/beta/invites/${handle}`, altToken, {
        role: "member",
      });
      expect([fromMain.status, fromAlt.status]).toEqual([201, 201]);
    }
    expect(
      await h.call("POST", `/acme/invites/${targets[10]}`, alice.token, { role: "member" }),
    ).toEqual({ status: 429, body: { error: "Too many requests" } });
    expect(await h.call("POST", "/beta/ownership-offer/alice", altToken)).toEqual({
      status: 429,
      body: { error: "Too many requests" },
    });
    expect((await h.call("GET", "/acme/invites", alice.token)).status).toBe(200);
  });

  it("past an account's 100 invite emails in a day, an invite is still written and no email sent", async () => {
    const inviteEmail = memoryLimiter(OSN_RATE_LIMITS.orgInviteEmail);
    const h = harness({ write: allow, invite: allow, inviteEmail });
    const alice = await h.person("alice");
    await h.person("bob");
    await h.createOrg(alice.token, "acme", "Acme");
    for (let n = 0; n < OSN_RATE_LIMITS.orgInviteEmail.maxRequests; n++) {
      // oxlint-disable-next-line no-await-in-loop -- one budget, spent in order
      expect(await inviteEmail.check(alice.accountId)).toBe(true);
    }

    expect(await h.call("POST", "/acme/invites/bob", alice.token, { role: "member" })).toEqual({
      status: 201,
      body: { ok: true },
    });
    expect(h.email.recorded()).toEqual([]);
    expect(
      h.sqlite.query("SELECT COUNT(*) AS n FROM organisation_invites WHERE kind = 'member'").get(),
    ).toEqual({ n: 1 });
  });
});

import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";

import type { D1Database as DrizzleD1 } from "@cloudflare/workers-types";
import {
  accounts,
  appEnrollments,
  connections,
  deletionJobs,
  emailChanges,
  handleHolds,
  oauthAuthorizationCodes,
  organisationInvites,
  organisationMembers,
  organisations,
  securityEvents,
  sessions,
  users,
} from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { createSchemaSql } from "@osn/db/testing";
import { createD1Db } from "@shared/db-utils";
import { type EmailService, makeLogEmailLive } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { and, eq, isNull, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { Miniflare } from "miniflare";

import { now, toEpochSeconds } from "../../src/lib/clock";
import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import {
  cancelErasure,
  requestErasure,
  runFanOutRetrySweep,
} from "../../src/services/account-erasure";
import { joinApp, leaveApp } from "../../src/services/app-enrollments";
import { createAuthService } from "../../src/services/auth";
import { createDefaultCeremonyStores } from "../../src/services/auth/stores";
import { createGraphService } from "../../src/services/graph";
import { createOrganisationService } from "../../src/services/organisation";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { settle } from "../helpers/background";
import { appStandIns } from "../helpers/deletion-apps";
import { holdQueries } from "../helpers/held-query";
import { joinOrg } from "../helpers/join-org";
import { registerWithPasskey } from "../helpers/passkey-row";
import { latestLinkTo } from "../helpers/registration";
import { confirmedEmailChange, NO_LIVE_SESSION } from "../helpers/step-up-link";
import { mintStepUpToken } from "../helpers/step-up-session";

const MF_TIMEOUT_MS = 30_000;
setDefaultTimeout(MF_TIMEOUT_MS);

let mf: Miniflare;
let db: ReturnType<typeof createD1Db>;
let hold: ReturnType<typeof holdQueries>["hold"];
let layer: Layer.Layer<Db | EmailService>;
let mail: ReturnType<typeof makeLogEmailLive>;
let auth: ReturnType<typeof createAuthService>;
const ceremonyStores = createDefaultCeremonyStores();
const graph = createGraphService();
const org = createOrganisationService({ heldHandleDigest: makeHeldHandleDigest(undefined) });

const run = <A, E>(eff: Effect.Effect<A, E, Db | EmailService>) =>
  Effect.runPromise(eff.pipe(Effect.provide(layer)));

const outcomeOf = <A, E>(eff: Effect.Effect<A, E, Db | EmailService>) =>
  Effect.runPromise(eff.pipe(Effect.result, Effect.provide(layer)));

const confirmed = (accountId: string, newEmail: string) =>
  run(confirmedEmailChange(auth, accountId, newEmail, () => mail.recorded()));

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
  });
  const d1 = (await mf.getD1Database("DB")) as unknown as DrizzleD1;
  for (const stmt of createSchemaSql()) {
    await d1.prepare(stmt).run();
  }
  db = createD1Db(d1);
  const held = holdQueries(db);
  hold = held.hold;
  mail = makeLogEmailLive();
  layer = Layer.merge(Layer.succeed(Db, { db: held.db }), mail.layer);
  auth = createAuthService({ ...(await makeTestAuthConfig()), ceremonyStores });
});

afterAll(async () => {
  await mf?.dispose();
});

describe("email change on D1", () => {
  it("commits one of two changes that each counted one on record, and refuses the other", async () => {
    const profile = await run(auth.registerProfile("ec-d1@example.com", "ecd1"));
    const nowSec = toEpochSeconds(now());
    await db.insert(emailChanges).values({
      id: "ech_d1_seed",
      accountId: profile.accountId,
      previousEmail: "seed-old@example.com",
      newEmail: "seed-new@example.com",
      completedAt: nowSec,
    });
    const tokenA = await run(mintStepUpToken(auth, profile.accountId, "otp", "email_change"));
    const tokenB = await run(mintStepUpToken(auth, profile.accountId, "otp", "email_change"));

    const codes = async () =>
      (await db.select({ id: oauthAuthorizationCodes.id }).from(oauthAuthorizationCodes)).map(
        (row) => row.id,
      );
    const mintCode = (id: string) =>
      db.insert(oauthAuthorizationCodes).values({
        id,
        clientId: "cid_d1",
        accountId: profile.accountId,
        profileId: profile.id,
        redirectUri: "https://app.test/callback",
        scope: "openid",
        codeChallenge: "challenge",
        nonce: null,
        authTime: nowSec,
        expiresAt: nowSec + 60,
        createdAt: nowSec,
      });
    const told: string[] = [];
    const tell = (change: string) => (accountId: string) =>
      Effect.sync(() => {
        told.push(`${change} ${accountId}`);
      });

    const requestA = await confirmed(profile.accountId, "ec-d1-a@example.com");
    const commitA = hold(/^update "accounts" set "email"/);
    const a = outcomeOf(
      auth.completeEmailChange(
        profile.accountId,
        profile.id,
        requestA.requestId,
        requestA.claimSecret,
        tokenA,
        NO_LIVE_SESSION,
        undefined,
        tell("a"),
      ),
    );
    await commitA.reached;

    await mintCode("code_before_b");
    const requestB = await confirmed(profile.accountId, "ec-d1-b@example.com");
    const b = await run(
      auth.completeEmailChange(
        profile.accountId,
        profile.id,
        requestB.requestId,
        requestB.claimSecret,
        tokenB,
        NO_LIVE_SESSION,
        undefined,
        tell("b"),
      ),
    );
    expect(b.email).toBe("ec-d1-b@example.com");
    expect(await codes()).toEqual([]);
    await mintCode("code_after_b");

    commitA.release();
    const outcome = await a;
    expect(outcome._tag).toBe("Failure");
    expect(await codes()).toEqual(["code_after_b"]);
    expect(told).toEqual([`b ${profile.accountId}`]);
    if (outcome._tag === "Failure")
      expect(String(outcome.failure.message)).toMatch(/limit reached/i);

    const rows = await db
      .select({ newEmail: emailChanges.newEmail })
      .from(emailChanges)
      .where(eq(emailChanges.accountId, profile.accountId));
    expect(rows.map((row) => row.newEmail).toSorted()).toEqual([
      "ec-d1-b@example.com",
      "seed-new@example.com",
    ]);
    const [account] = await db
      .select({ email: accounts.email })
      .from(accounts)
      .where(eq(accounts.id, profile.accountId));
    expect(account?.email).toBe("ec-d1-b@example.com");
    const events = await db
      .select({ id: securityEvents.id })
      .from(securityEvents)
      .where(
        and(
          eq(securityEvents.accountId, profile.accountId),
          eq(securityEvents.kind, "email_changed"),
        ),
      );
    expect(events).toHaveLength(1);
  });

  it("refuses a change whose preflight address another change has since replaced", async () => {
    const profile = await run(auth.registerProfile("ec-d1-stale@example.com", "ecd1stale"));
    const tokenA = await run(mintStepUpToken(auth, profile.accountId, "otp", "email_change"));
    const tokenB = await run(mintStepUpToken(auth, profile.accountId, "otp", "email_change"));

    const requestA = await confirmed(profile.accountId, "ec-d1-stale-a@example.com");
    const commitA = hold(/^update "accounts" set "email"/);
    const a = outcomeOf(
      settle(
        auth.completeEmailChange(
          profile.accountId,
          profile.id,
          requestA.requestId,
          requestA.claimSecret,
          tokenA,
          NO_LIVE_SESSION,
        ),
      ),
    );
    await commitA.reached;

    const requestB = await confirmed(profile.accountId, "ec-d1-stale-b@example.com");
    const b = await run(
      settle(
        auth.completeEmailChange(
          profile.accountId,
          profile.id,
          requestB.requestId,
          requestB.claimSecret,
          tokenB,
          NO_LIVE_SESSION,
        ),
      ),
    );
    expect(b.email).toBe("ec-d1-stale-b@example.com");

    commitA.release();
    const outcome = await a;
    expect(outcome._tag).toBe("Failure");

    const [account] = await db
      .select({ email: accounts.email })
      .from(accounts)
      .where(eq(accounts.id, profile.accountId));
    expect(account?.email).toBe("ec-d1-stale-b@example.com");
    const events = await db
      .select({ id: securityEvents.id })
      .from(securityEvents)
      .where(
        and(
          eq(securityEvents.accountId, profile.accountId),
          eq(securityEvents.kind, "email_changed"),
        ),
      );
    expect(events).toHaveLength(1);
    const notices = mail
      .recorded()
      .filter((e) => e.template === "email-changed" && e.to.startsWith("ec-d1-stale"));
    expect(notices.map((e) => e.to)).toEqual(["ec-d1-stale@example.com"]);
  });

  it("a batch that meets its own change already on record is answered as that change", async () => {
    const [OLD, NEW] = ["ec-d1-late@example.com", "ec-d1-late-new@example.com"] as const;
    const profile = await run(auth.registerProfile(OLD, "ecd1late"));
    const token = await run(mintStepUpToken(auth, profile.accountId, "otp", "email_change"));
    const request = await confirmed(profile.accountId, NEW);
    const commit = hold(/^update "accounts" set "email"/);
    const completing = outcomeOf(
      settle(
        auth.completeEmailChange(
          profile.accountId,
          profile.id,
          request.requestId,
          request.claimSecret,
          token,
          NO_LIVE_SESSION,
        ),
      ),
    );
    await commit.reached;
    const entry = await ceremonyStores.emailLinks.get(request.requestId);
    await db.insert(emailChanges).values({
      id: entry!.claim!.eventId!,
      accountId: profile.accountId,
      previousEmail: OLD,
      newEmail: NEW,
      completedAt: toEpochSeconds(now()),
    });
    await db.update(accounts).set({ email: NEW }).where(eq(accounts.id, profile.accountId));
    commit.release();

    expect(await completing).toMatchObject({ _tag: "Success", success: { email: NEW } });
    const notices = mail.recorded().filter((e) => e.template === "email-changed" && e.to === OLD);
    expect(notices).toHaveLength(1);
  });

  it("rolls the change back with its security event, and mails no notice", async () => {
    const profile = await run(auth.registerProfile("ec-d1-roll@example.com", "ecd1roll"));
    const token = await run(mintStepUpToken(auth, profile.accountId, "otp", "email_change"));
    const request = await confirmed(profile.accountId, "ec-d1-roll-new@example.com");
    await db.run(
      sql.raw(`CREATE TRIGGER ec_d1_event_fault BEFORE INSERT ON security_events
        BEGIN SELECT RAISE(ABORT, 'simulated failure inside the commit'); END;`),
    );
    try {
      const outcome = await outcomeOf(
        settle(
          auth.completeEmailChange(
            profile.accountId,
            profile.id,
            request.requestId,
            request.claimSecret,
            token,
            NO_LIVE_SESSION,
          ),
        ),
      );
      expect(outcome._tag).toBe("Failure");
      if (outcome._tag === "Failure") expect(outcome.failure._tag).toBe("DatabaseError");
    } finally {
      await db.run(sql.raw("DROP TRIGGER ec_d1_event_fault"));
    }

    const [account] = await db
      .select({ email: accounts.email })
      .from(accounts)
      .where(eq(accounts.id, profile.accountId));
    expect(account?.email).toBe("ec-d1-roll@example.com");
    const changes = await db
      .select({ id: emailChanges.id })
      .from(emailChanges)
      .where(eq(emailChanges.accountId, profile.accountId));
    expect(changes).toHaveLength(0);
    const notices = mail
      .recorded()
      .filter((e) => e.template === "email-changed" && e.to === "ec-d1-roll@example.com");
    expect(notices).toHaveLength(0);
  });
});

describe("security-event acknowledgements on D1", () => {
  it("reports the rows one ack and one ack-all changed", async () => {
    const profile = await run(auth.registerProfile("sev-d1-ack@example.com", "sevd1ack"));
    await run(auth.generateRecoveryCodesForAccount(profile.accountId));
    await run(auth.generateRecoveryCodesForAccount(profile.accountId));
    const { events } = await run(auth.listUnacknowledgedSecurityEvents(profile.accountId));
    expect(events).toHaveLength(2);

    const one = await run(mintStepUpToken(auth, profile.accountId, "otp", "security_event_ack"));
    const single = await run(auth.acknowledgeSecurityEvent(profile.accountId, events[0]!.id, one));
    expect(single.acknowledged).toBe(true);
    const again = await run(mintStepUpToken(auth, profile.accountId, "otp", "security_event_ack"));
    const repeat = await run(
      auth.acknowledgeSecurityEvent(profile.accountId, events[0]!.id, again),
    );
    expect(repeat.acknowledged).toBe(false);

    await db.insert(securityEvents).values({
      id: "sev_d1d1d1d1d1d1",
      accountId: profile.accountId,
      kind: "email_changed",
      createdAt: toEpochSeconds(now()) - 60,
      acknowledgedAt: null,
    });
    const rest = await run(mintStepUpToken(auth, profile.accountId, "otp", "security_event_ack"));
    const all = await run(auth.acknowledgeAllSecurityEvents(profile.accountId, rest));
    expect(all.acknowledged).toBe(1);
    const left = await run(auth.listUnacknowledgedSecurityEvents(profile.accountId));
    expect(left.events.map((e) => e.id)).toEqual(["sev_d1d1d1d1d1d1"]);
  });
});

describe("sign-up finish on D1", () => {
  const confirmedSignUp = async (address: string, handle: string) => {
    const begun = await run(settle(auth.beginRegistration(address, handle, "1990-01-01")));
    const link = latestLinkTo(mail.recorded(), address)!;
    await run(
      auth.confirmEmailLink(link.requestId, {
        linkSecret: link.linkSecret,
        pairingPick: begun.pairingCode,
      }),
    );
    return begun;
  };
  const accountRows = (address: string) =>
    db.select({ id: accounts.id }).from(accounts).where(eq(accounts.email, address));
  const profileRows = (handle: string) =>
    db.select({ id: users.id }).from(users).where(eq(users.handle, handle));

  it("writes the account and its profile, and answers complete", async () => {
    const begun = await confirmedSignUp("signup-d1@example.com", "signupd1");

    const done = await run(settle(auth.registrationStatus(begun.requestId, begun.claimSecret)));

    expect(done.status).toBe("complete");
    expect(await accountRows("signup-d1@example.com")).toHaveLength(1);
    expect(await profileRows("signupd1")).toHaveLength(1);
  });

  it("writes neither row when the handle was held after begin, and answers conflict", async () => {
    const begun = await confirmedSignUp("signup-held-d1@example.com", "signupheldd1");
    await db.insert(handleHolds).values({
      handle: auth.heldHandleDigest("signupheldd1"),
      accountId: null,
      releaseAt: toEpochSeconds(now()) + 86_400,
      createdAt: toEpochSeconds(now()),
    });

    const done = await run(settle(auth.registrationStatus(begun.requestId, begun.claimSecret)));

    expect(done).toEqual({ status: "conflict" });
    expect(await accountRows("signup-held-d1@example.com")).toEqual([]);
    expect(await profileRows("signupheldd1")).toEqual([]);
  });
});

describe("graph and organisation writes on D1", () => {
  it("each success answers ok and changes its row", async () => {
    const [alice, bob, carol] = await Promise.all(
      ["d1alice", "d1bob", "d1carol"].map((handle) =>
        run(auth.registerProfile(`${handle}@example.com`, handle)),
      ),
    );

    await run(graph.sendConnectionRequest(alice!.id, bob!.id));
    const [sent] = await db
      .select()
      .from(connections)
      .where(and(eq(connections.requesterId, alice!.id), eq(connections.addresseeId, bob!.id)));
    expect(sent?.status).toBe("pending");
    expect(sent!.createdAt.getTime()).toBeGreaterThan(now().epochMilliseconds - 60_000);
    await run(graph.acceptConnection(bob!.id, alice!.id));
    expect(await run(graph.getConnectionStatus(alice!.id, bob!.id))).toBe("connected");
    await run(graph.removeConnection(alice!.id, bob!.id));
    expect(await run(graph.getConnectionStatus(alice!.id, bob!.id))).toBe("none");
    await run(graph.sendConnectionRequest(alice!.id, bob!.id));
    await run(graph.rejectConnection(bob!.id, alice!.id));
    expect(await run(graph.getConnectionStatus(alice!.id, bob!.id))).toBe("none");
    await run(graph.sendConnectionRequest(alice!.id, bob!.id));
    await run(graph.removeConnection(alice!.id, bob!.id));
    expect(await run(graph.getConnectionStatus(alice!.id, bob!.id))).toBe("none");

    await run(graph.sendConnectionRequest(alice!.id, bob!.id));
    await run(graph.blockProfile(bob!.id, alice!.id));
    expect(await run(graph.getConnectionStatus(alice!.id, bob!.id))).toBe("none");
    await run(graph.unblockProfile(bob!.id, alice!.id));
    expect(await run(graph.isBlocked(bob!.id, alice!.id))).toBe(false);

    const organisation = await run(org.createOrganisation(alice!.id, "d1org", "D1 Org"));
    await run(joinOrg(org, organisation.id, alice!.id, bob!.id, "member"));
    await run(joinOrg(org, organisation.id, alice!.id, carol!.id, "member"));
    const [membership] = await db
      .select()
      .from(organisationMembers)
      .where(
        and(
          eq(organisationMembers.organisationId, organisation.id),
          eq(organisationMembers.profileId, bob!.id),
        ),
      );
    expect(membership?.role).toBe("member");
    expect(membership!.createdAt.getTime()).toBeGreaterThan(now().epochMilliseconds - 60_000);
    await run(org.updateMemberRole(organisation.id, alice!.id, bob!.id, "admin"));
    expect(await run(org.getMemberRole(organisation.id, bob!.id))).toBe("admin");
    await run(org.updateOrganisation(organisation.id, bob!.id, { name: "Renamed" }));
    expect((await run(org.getOrganisation(organisation.id))).name).toBe("Renamed");
    await run(org.removeMember(organisation.id, bob!.id, carol!.id));
    expect(await run(org.getMemberRole(organisation.id, carol!.id))).toBeNull();
    await run(org.removeMember(organisation.id, alice!.id, bob!.id));
    expect(await run(org.getMemberRole(organisation.id, bob!.id))).toBeNull();
  });
});

describe("organisation invites on D1", () => {
  const invitesOf = async (orgId: string) =>
    (
      await db
        .select({ profileId: organisationInvites.profileId, kind: organisationInvites.kind })
        .from(organisationInvites)
        .where(eq(organisationInvites.organisationId, orgId))
    ).map((row) => `${row.kind}:${row.profileId}`);

  it("each success answers ok and changes its row; a spent invite answers not found", async () => {
    const [alice, bob, carol, dave] = await Promise.all(
      ["d1ialice", "d1ibob", "d1icarol", "d1idave"].map((handle) =>
        run(auth.registerProfile(`${handle}@example.com`, handle)),
      ),
    );
    const organisation = await run(org.createOrganisation(alice!.id, "d1iorg", "D1 Invites"));

    const sent = await run(org.inviteMember(organisation.id, alice!.id, bob!.id, "admin"));
    expect(sent.inviteeHandle).toBe("d1ibob");
    expect(await invitesOf(organisation.id)).toEqual([`member:${bob!.id}`]);
    expect(await run(org.acceptInvite(organisation.id, bob!.id))).toEqual({ kind: "member" });
    expect(await run(org.getMemberRole(organisation.id, bob!.id))).toBe("admin");
    expect(await invitesOf(organisation.id)).toEqual([]);
    const again = await outcomeOf(org.acceptInvite(organisation.id, bob!.id));
    expect(again._tag === "Failure" && again.failure.message).toBe("Invite not found");

    await run(org.inviteMember(organisation.id, bob!.id, carol!.id, "member"));
    await run(org.declineInvite(organisation.id, carol!.id));
    expect(await invitesOf(organisation.id)).toEqual([]);
    await run(org.inviteMember(organisation.id, bob!.id, carol!.id, "member"));
    await run(org.withdrawInvite(organisation.id, bob!.id, carol!.id));
    expect(await invitesOf(organisation.id)).toEqual([]);

    await run(org.inviteMember(organisation.id, bob!.id, dave!.id, "member"));
    await run(org.leaveOrganisation(organisation.id, bob!.id));
    expect(await run(org.getMemberRole(organisation.id, bob!.id))).toBeNull();
    expect(await invitesOf(organisation.id)).toEqual([]);

    await run(joinOrg(org, organisation.id, alice!.id, carol!.id, "member"));
    expect((await run(org.offerOwnership(organisation.id, alice!.id, carol!.id))).outcome).toBe(
      "offered",
    );
    expect(await run(org.acceptInvite(organisation.id, carol!.id))).toEqual({
      kind: "ownership",
    });
    expect((await run(org.getOrganisation(organisation.id))).ownerId).toBe(carol!.id);
    expect(await run(org.getMemberRole(organisation.id, carol!.id))).toBe("admin");
    expect(await run(org.getMemberRole(organisation.id, alice!.id))).toBe("admin");
    expect(await invitesOf(organisation.id)).toEqual([]);
  });

  it("an accept whose offer was replaced while its batch was held changes no owner", async () => {
    const [alice, bob, carol] = await Promise.all(
      ["d1halice", "d1hbob", "d1hcarol"].map((handle) =>
        run(auth.registerProfile(`${handle}@example.com`, handle)),
      ),
    );
    const organisation = await run(org.createOrganisation(alice!.id, "d1horg", "D1 Hand"));
    await run(joinOrg(org, organisation.id, alice!.id, bob!.id, "member"));
    await run(joinOrg(org, organisation.id, alice!.id, carol!.id, "member"));
    await run(org.offerOwnership(organisation.id, alice!.id, bob!.id));

    const gate = hold(/^update "organisations"/);
    const accepted = outcomeOf(org.acceptInvite(organisation.id, bob!.id));
    await gate.reached;
    await run(org.withdrawInvite(organisation.id, alice!.id, bob!.id));
    gate.release();
    const answer = await accepted;

    expect(answer._tag === "Failure" && answer.failure.message).toBe("Invite not found");
    expect((await run(org.getOrganisation(organisation.id))).ownerId).toBe(alice!.id);
    expect(await run(org.getMemberRole(organisation.id, bob!.id))).toBe("member");
  });

  it("deleting an organisation, or declining it to deletion, leaves no invite of it", async () => {
    const [alice, bob] = await Promise.all(
      ["d1dalice", "d1dbob"].map((handle) =>
        run(auth.registerProfile(`${handle}@example.com`, handle)),
      ),
    );
    const deleted = await run(org.createOrganisation(alice!.id, "d1dgone", "Gone"));
    await run(org.inviteMember(deleted.id, alice!.id, bob!.id, "member"));
    await run(org.deleteOrganisation(deleted.id, alice!.id));
    expect(await run(org.getOrganisationByHandle("d1dgone"))).toBeNull();
    expect(await invitesOf(deleted.id)).toEqual([]);

    const declined = await run(org.createOrganisation(alice!.id, "d1ddecl", "Declined"));
    await run(org.inviteMember(declined.id, alice!.id, bob!.id, "member"));
    await db
      .update(organisations)
      .set({ ownerInheritedAt: toEpochSeconds(now()) })
      .where(eq(organisations.id, declined.id));
    expect((await run(org.declineOwnership("d1ddecl", alice!.id))).outcome).toBe("deleted");
    expect(await run(org.getOrganisationByHandle("d1ddecl"))).toBeNull();
    expect(await invitesOf(declined.id)).toEqual([]);
  });
});

describe("session revoke on D1", () => {
  const signIn = async (handle: string) => {
    const profile = await run(registerWithPasskey(auth, `${handle}@example.com`, handle));
    const { refreshToken } = await run(
      auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      ),
    );
    const { familyId } = await run(auth.verifyRefreshToken(refreshToken));
    return { profile, refreshToken, familyId };
  };
  const familyRows = async (familyId: string) =>
    (await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.familyId, familyId)))
      .length;

  it("a revoke that lands while a refresh's batch is held leaves no session of the device", async () => {
    const { profile, refreshToken, familyId } = await signIn("rvd1hold");

    const batch = hold(/^insert into "sessions"/);
    const refresh = outcomeOf(auth.refreshTokens(refreshToken));
    await batch.reached;
    await run(
      auth.revokeAccountSession(
        profile.accountId,
        auth.hashSessionToken(refreshToken).slice(0, 16),
        null,
      ),
    );
    batch.release();

    expect((await refresh)._tag).toBe("Failure");
    expect(await familyRows(familyId)).toBe(0);
  });

  it("a handle the device has rotated away from still revokes it, and a refresh succeeds", async () => {
    const { profile, refreshToken, familyId } = await signIn("rvd1stale");
    const handle = auth.hashSessionToken(refreshToken).slice(0, 16);

    const next = await run(auth.refreshTokens(refreshToken));
    await run(auth.verifyRefreshToken(next.refreshToken));
    expect(await familyRows(familyId)).toBe(1);

    expect(await run(auth.revokeAccountSession(profile.accountId, handle, null))).toEqual({
      revokedSelf: false,
    });
    expect(await familyRows(familyId)).toBe(0);
  });

  it("signing out everywhere else that cannot delete the codes ends no session", async () => {
    const { profile, refreshToken, familyId } = await signIn("rvd1allcodes");
    const { refreshToken: here } = await run(
      auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      ),
    );
    const at = toEpochSeconds(now());
    await db.insert(oauthAuthorizationCodes).values({
      id: "code_rvd1allcodes",
      clientId: "cid_any",
      accountId: profile.accountId,
      profileId: profile.id,
      redirectUri: "https://app.test/callback",
      scope: "openid",
      codeChallenge: "challenge",
      authTime: at,
      expiresAt: at + 60,
      createdAt: at,
    });
    const signOut = () =>
      auth.revokeAllOtherAccountSessions(profile.accountId, auth.hashSessionToken(here));
    await db.run(
      sql.raw(
        `CREATE TRIGGER refuse_code_delete BEFORE DELETE ON oauth_authorization_codes
         WHEN OLD.id = 'code_rvd1allcodes' BEGIN SELECT RAISE(ABORT, 'refused by test'); END`,
      ),
    );
    try {
      expect((await outcomeOf(signOut()))._tag).toBe("Failure");
    } finally {
      await db.run(sql.raw("DROP TRIGGER refuse_code_delete"));
    }
    expect(await familyRows(familyId)).toBe(1);
    await run(auth.verifyRefreshToken(refreshToken));

    await run(signOut());
    expect(await familyRows(familyId)).toBe(0);
    await run(auth.verifyRefreshToken(here));
  });
});

describe("erasure cancel and purge on D1", () => {
  const apps = appStandIns();
  const config = apps.config();

  afterAll(() => apps.stop());

  const purgesOf = (accountId: string) =>
    apps.calls.filter(
      (call) => call.path === "/internal/account-deleted" && call.body.accountId === accountId,
    ).length;

  const scheduled = async (handle: string) => {
    const profile = await run(auth.registerProfile(`${handle}@example.com`, handle));
    await run(joinApp(profile.accountId, "pulse"));
    await run(joinApp(profile.accountId, "zap"));
    const { scheduledFor } = await run(
      requestErasure({
        accountId: profile.accountId,
        cancel: null,
        heldHandleDigest: makeHeldHandleDigest(undefined),
      }),
    );
    return { accountId: profile.accountId, pastWindowMs: (scheduledFor + 1) * 1_000 };
  };

  const deletedAt = async (accountId: string) =>
    (await db.select().from(accounts).where(eq(accounts.id, accountId)))[0]?.deletedAt;
  const job = async (accountId: string) =>
    (await db.select().from(deletionJobs).where(eq(deletionJobs.accountId, accountId)))[0];

  it("a cancel whose batch is held while the fan-out claims and purges is refused", async () => {
    const { accountId, pastWindowMs } = await scheduled("ced1claim");

    const batch = hold(/^delete from "deletion_jobs"/);
    const cancel = outcomeOf(cancelErasure(accountId));
    await batch.reached;
    await run(
      runFanOutRetrySweep({ now: Temporal.Instant.fromEpochMilliseconds(pastWindowMs), config }),
    );
    expect(purgesOf(accountId)).toBe(3);
    batch.release();

    expect(await cancel).toMatchObject({ _tag: "Success", success: { cancelled: false } });
    expect(await deletedAt(accountId)).not.toBeNull();
    expect(await deletedAt(accountId)).toBeGreaterThan(0);
    expect((await job(accountId))?.purgeStartedAt).toBeGreaterThan(0);
  });

  it("a cancel that lands while the fan-out is held before its claim stops the purge", async () => {
    const { accountId, pastWindowMs } = await scheduled("ced1first");

    const claim = hold(/^update "deletion_jobs" set "purge_started_at"/);
    const sweep = run(
      runFanOutRetrySweep({ now: Temporal.Instant.fromEpochMilliseconds(pastWindowMs), config }),
    );
    await claim.reached;
    expect(await run(cancelErasure(accountId))).toEqual({ cancelled: true });
    claim.release();
    await sweep;

    expect(purgesOf(accountId)).toBe(0);
    expect(await deletedAt(accountId)).toBeNull();
    expect(await job(accountId)).toBeUndefined();
  });

  it("a replay hold that lands while the fan-out is held before its claim stops the purge", async () => {
    const { accountId, pastWindowMs } = await scheduled("ced1heldfirst");

    const claim = hold(/^update "deletion_jobs" set "purge_started_at"/);
    const sweep = run(
      runFanOutRetrySweep({ now: Temporal.Instant.fromEpochMilliseconds(pastWindowMs), config }),
    );
    await claim.reached;
    await db
      .update(deletionJobs)
      .set({ replayHold: "a".repeat(32), replaySince: 1 })
      .where(eq(deletionJobs.accountId, accountId));
    claim.release();
    await sweep;

    expect(purgesOf(accountId)).toBe(0);
    expect((await job(accountId))?.purgeStartedAt).toBeNull();
    expect(await deletedAt(accountId)).not.toBeNull();
  });

  it("of two cancels of one job, the second's batch writes nothing", async () => {
    const { accountId } = await scheduled("ced1twice");

    const batch = hold(/^delete from "deletion_jobs"/);
    const second = outcomeOf(cancelErasure(accountId));
    await batch.reached;
    expect(await run(cancelErasure(accountId))).toEqual({ cancelled: true });
    batch.release();

    expect(await second).toMatchObject({ _tag: "Success", success: { cancelled: false } });
    const events = await db
      .select({ id: securityEvents.id })
      .from(securityEvents)
      .where(
        and(
          eq(securityEvents.accountId, accountId),
          eq(securityEvents.kind, "account_deletion_cancelled"),
        ),
      );
    expect(events).toHaveLength(1);
  });

  it("a leave while the deletion is pending stays left after the cancel", async () => {
    const { accountId } = await scheduled("ced1leave");

    expect(await run(leaveApp(accountId, "pulse"))).toEqual({ closed: true });
    expect(await run(cancelErasure(accountId))).toEqual({ cancelled: true });

    const open = await db
      .select({ app: appEnrollments.app })
      .from(appEnrollments)
      .where(and(eq(appEnrollments.accountId, accountId), isNull(appEnrollments.leftAt)));
    expect(open).toEqual([{ app: "zap" }]);
  });
});

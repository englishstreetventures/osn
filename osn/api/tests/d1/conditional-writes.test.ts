import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";

import type { D1Database as DrizzleD1 } from "@cloudflare/workers-types";
import {
  accounts,
  appEnrollments,
  connections,
  deletionJobs,
  emailChanges,
  handleHolds,
  organisationMembers,
  securityEvents,
  sessions,
  users,
} from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { createSchemaSql } from "@osn/db/testing";
import { createD1Db } from "@shared/db-utils";
import { type EmailService, makeLogEmailLive } from "@shared/email";
import { and, eq, isNull, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { Miniflare } from "miniflare";

import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import {
  cancelErasure,
  requestErasure,
  runFanOutRetrySweep,
} from "../../src/services/account-erasure";
import { joinApp, leaveApp } from "../../src/services/app-enrollments";
import { createAuthService } from "../../src/services/auth";
import { createGraphService } from "../../src/services/graph";
import { createOrganisationService } from "../../src/services/organisation";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { settle } from "../helpers/background";
import { appStandIns } from "../helpers/deletion-apps";
import { holdQueries } from "../helpers/held-query";
import { registerWithPasskey } from "../helpers/passkey-row";
import { latestLinkTo } from "../helpers/registration";
import { confirmedEmailChange, NO_LIVE_SESSION } from "../helpers/step-up-link";
import { mintStepUpToken } from "../helpers/step-up-session";

/**
 * The writes that name the row as their request read it, on real D1. D1 takes
 * the email change's three statements as one batch and answers each
 * statement's result, so whether the commit reads its own insert's change
 * count correctly — 1 for the change that commits, 0 for the one the cap
 * refuses — is proven here, on the driver production runs. The same holds for
 * a refresh's rotation and an erasure cancel, each one batch whose results are
 * read. The graph and organisation writes answer from a single statement's
 * change count, which D1 reports under `meta.changes`; each one's success path
 * runs here, and the rows it writes are read back.
 */

const MF_TIMEOUT_MS = 30_000;
setDefaultTimeout(MF_TIMEOUT_MS);

let mf: Miniflare;
let db: ReturnType<typeof createD1Db>;
let hold: ReturnType<typeof holdQueries>["hold"];
let layer: Layer.Layer<Db | EmailService>;
let mail: ReturnType<typeof makeLogEmailLive>;
let auth: ReturnType<typeof createAuthService>;
const graph = createGraphService();
const org = createOrganisationService({ heldHandleDigest: makeHeldHandleDigest(undefined) });

const run = <A, E>(eff: Effect.Effect<A, E, Db | EmailService>) =>
  Effect.runPromise(eff.pipe(Effect.provide(layer)));

const outcomeOf = <A, E>(eff: Effect.Effect<A, E, Db | EmailService>) =>
  Effect.runPromise(eff.pipe(Effect.result, Effect.provide(layer)));

/** An email change to `newEmail`, its link confirmed, ready to complete. */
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
  auth = createAuthService(await makeTestAuthConfig());
});

afterAll(async () => {
  await mf?.dispose();
});

describe("email change on D1", () => {
  it("commits one of two changes that each counted one on record, and refuses the other", async () => {
    const profile = await run(auth.registerProfile("ec-d1@example.com", "ecd1"));
    const nowSec = Math.floor(Date.now() / 1000);
    await db.insert(emailChanges).values({
      id: "ech_d1_seed",
      accountId: profile.accountId,
      previousEmail: "seed-old@example.com",
      newEmail: "seed-new@example.com",
      completedAt: nowSec,
    });
    const tokenA = await run(mintStepUpToken(auth, profile.accountId, "otp", "email_change"));
    const tokenB = await run(mintStepUpToken(auth, profile.accountId, "otp", "email_change"));

    const requestA = await confirmed(profile.accountId, "ec-d1-a@example.com");
    // A's commit batch waits, after its claim and preflight have read one change.
    const commitA = hold(/^update "accounts" set "email"/);
    const a = outcomeOf(
      auth.completeEmailChange(
        profile.accountId,
        profile.id,
        requestA.requestId,
        requestA.claimSecret,
        tokenA,
        NO_LIVE_SESSION,
      ),
    );
    await commitA.reached;

    const requestB = await confirmed(profile.accountId, "ec-d1-b@example.com");
    const b = await run(
      auth.completeEmailChange(
        profile.accountId,
        profile.id,
        requestB.requestId,
        requestB.claimSecret,
        tokenB,
        NO_LIVE_SESSION,
      ),
    );
    expect(b.email).toBe("ec-d1-b@example.com");

    commitA.release();
    const outcome = await a;
    expect(outcome._tag).toBe("Failure");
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
    // The security event rides in the same batch, guarded on the batch's own
    // change: the refused commit writes none.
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

  // A's preflight reads the address, then its commit waits while B's whole
  // change commits. A's swap names the address A read, so it moves nothing
  // once B has moved it: the address B replaced is the one mailed, once.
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

    // One batch: the event's failure takes the swap and the audit row with it.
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
  // Each acknowledgement is one UPDATE whose RETURNING rows decide what it
  // reports, so D1 must answer those rows.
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

    // An `email_changed` row inside its 7-day hold, which ack-all leaves.
    await db.insert(securityEvents).values({
      id: "sev_d1d1d1d1d1d1",
      accountId: profile.accountId,
      kind: "email_changed",
      createdAt: Math.floor(Date.now() / 1000) - 60,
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
  /** A sign-up for `address` begun and confirmed on a free `handle`. */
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

  // The two guarded inserts are one batch, and the finish reads the profile
  // insert's change count from D1's answer.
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
      releaseAt: Math.floor(Date.now() / 1000) + 86_400,
      createdAt: Math.floor(Date.now() / 1000),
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

    // Connections: send, accept, remove; send, decline; send, cancel.
    await run(graph.sendConnectionRequest(alice!.id, bob!.id));
    const [sent] = await db
      .select()
      .from(connections)
      .where(and(eq(connections.requesterId, alice!.id), eq(connections.addresseeId, bob!.id)));
    expect(sent?.status).toBe("pending");
    expect(sent!.createdAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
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

    // Blocks: a block removes the request, an unblock removes the block.
    await run(graph.sendConnectionRequest(alice!.id, bob!.id));
    await run(graph.blockProfile(bob!.id, alice!.id));
    expect(await run(graph.getConnectionStatus(alice!.id, bob!.id))).toBe("none");
    await run(graph.unblockProfile(bob!.id, alice!.id));
    expect(await run(graph.isBlocked(bob!.id, alice!.id))).toBe(false);

    // Organisation: add, change a role, rename, remove.
    const organisation = await run(org.createOrganisation(alice!.id, "d1org", "D1 Org"));
    await run(org.addMember(organisation.id, alice!.id, bob!.id, "member"));
    await run(org.addMember(organisation.id, alice!.id, carol!.id, "member"));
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
    expect(membership!.createdAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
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
    await run(runFanOutRetrySweep({ nowMs: pastWindowMs, config }));
    // Pulse, Zap and cire, each once.
    expect(purgesOf(accountId)).toBe(3);
    batch.release();

    expect(await cancel).toMatchObject({ _tag: "Success", success: { cancelled: false } });
    expect(await deletedAt(accountId)).not.toBeNull();
    expect(await deletedAt(accountId)).toBeGreaterThan(0);
    expect((await job(accountId))?.purgeStartedAt).toBeGreaterThan(0);
  });

  it("a cancel that lands while the fan-out is held before its claim stops the purge", async () => {
    const { accountId, pastWindowMs } = await scheduled("ced1first");

    // The fan-out reads the job, then claims it: held at the claim.
    const claim = hold(/^update "deletion_jobs" set "purge_started_at"/);
    const sweep = run(runFanOutRetrySweep({ nowMs: pastWindowMs, config }));
    await claim.reached;
    expect(await run(cancelErasure(accountId))).toEqual({ cancelled: true });
    claim.release();
    await sweep;

    expect(purgesOf(accountId)).toBe(0);
    expect(await deletedAt(accountId)).toBeNull();
    expect(await job(accountId)).toBeUndefined();
  });

  // A replay after a database restore holds a job between a sweep's read and
  // its claim: the claim's own WHERE refuses it, so no app is reached.
  it("a replay hold that lands while the fan-out is held before its claim stops the purge", async () => {
    const { accountId, pastWindowMs } = await scheduled("ced1heldfirst");

    const claim = hold(/^update "deletion_jobs" set "purge_started_at"/);
    const sweep = run(runFanOutRetrySweep({ nowMs: pastWindowMs, config }));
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

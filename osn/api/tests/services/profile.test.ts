import { it, expect, describe } from "@effect/vitest";
import {
  accounts,
  blocks,
  connections as connectionRows,
  organisationMembers,
  users,
} from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { eq, or } from "drizzle-orm";
import { Effect, Fiber, Layer } from "effect";
import { beforeAll } from "vitest";

import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import { cancelErasure, requestErasure } from "../../src/services/account-erasure";
import { createAuthService } from "../../src/services/auth";
import { createGraphService } from "../../src/services/graph";
import { createOrganisationService } from "../../src/services/organisation";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayer, createTestLayerWithSqlite } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;
let auth: ReturnType<typeof createAuthService>;
let profile: ReturnType<typeof createProfileService>;
const graph = createGraphService();
const org = createOrganisationService({ heldHandleDigest: makeHeldHandleDigest(undefined) });

beforeAll(async () => {
  config = await makeTestAuthConfig();
  auth = createAuthService(config);
  profile = createProfileService(auth);
});

/** Register an account + profile, returning the profile and accountId. */
function setupAccount(email: string, handle: string, displayName?: string) {
  return Effect.gen(function* () {
    const p = yield* auth.registerProfile(email, handle, displayName);
    return { profile: p, accountId: p.accountId };
  });
}

/** Each of the account's profiles and whether it is the default. */
const defaultRows = (accountId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.promise(() =>
      db
        .select({ id: users.id, isDefault: users.isDefault })
        .from(users)
        .where(eq(users.accountId, accountId)),
    );
    return Object.fromEntries(rows.map((r) => [r.id, r.isDefault]));
  });

// ---------------------------------------------------------------------------
// createProfile
// ---------------------------------------------------------------------------

describe("createProfile", () => {
  it.effect("creates a new profile with usr_ prefix and isDefault false", () =>
    Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount("alice@test.com", "alice");
      const newProfile = yield* profile.createProfile(accountId, "alice_alt", "Alt");
      expect(newProfile.id).toMatch(/^usr_/);
      expect(newProfile.handle).toBe("alice_alt");
      expect(newProfile.displayName).toBe("Alt");
      expect(newProfile.email).toBe("alice@test.com");
      expect(yield* defaultRows(accountId)).toEqual({ [main.id]: true, [newProfile.id]: false });
    }).pipe(Effect.provide(createTestLayer())),
  );

  // This service keeps its own copy of the reserved list, so the dev-login
  // principal's two handles have to be blocked here as well as in
  // `services/auth/constants.ts` — a second profile is another way to take them.
  it.effect("rejects a reserved handle", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("reserve@test.com", "reserver");
      for (const handle of ["admin", "dev_bootstrap", "dev_bootstrap_org"]) {
        const error = yield* Effect.flip(profile.createProfile(accountId, handle));
        expect(error._tag).toBe("AuthError");
        expect(error.message).toBe("Handle is reserved");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  // A soft delete renames each profile to `deleted_` and its id's suffix,
  // and profile ids are visible to other people.
  it.effect("rejects a handle in the form a soft delete gives a profile", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("reserve@test.com", "reserver");
      const error = yield* Effect.flip(profile.createProfile(accountId, "deleted_0123456789ab"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Handle is reserved");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.live("a profile whose insert waits while the account's soft delete commits is refused", () => {
    // Red on inserting with no look at the account: the profile lands after
    // the soft delete's redaction and holds, unredacted and unheld, on an
    // account whose deletion is pending.
    const { db, email } = createTestLayerWithSqlite();
    const queries = holdQueries(db);
    const layer = Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer);
    return Effect.gen(function* () {
      const { accountId } = yield* setupAccount("race@test.com", "racer");

      const insert = queries.hold(/^insert into "users"/);
      const create = yield* Effect.forkChild(
        Effect.result(profile.createProfile(accountId, "racer_alt")),
      );
      yield* Effect.promise(() => insert.reached);
      yield* requestErasure({ accountId, cancel: null, heldHandleDigest: auth.heldHandleDigest });
      insert.release();

      expect(yield* Fiber.join(create)).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "AuthError", message: "Account not found" },
      });
      const { db: read } = yield* Db;
      const handles = yield* Effect.promise(() =>
        read.select({ handle: users.handle }).from(users).where(eq(users.accountId, accountId)),
      );
      expect(handles).toHaveLength(1);
      expect(handles[0]!.handle).toMatch(/^deleted_/);
    }).pipe(Effect.provide(layer));
  });

  it.effect("creates profile without displayName", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("bob@test.com", "bob");
      const newProfile = yield* profile.createProfile(accountId, "bob_alt");
      expect(newProfile.displayName).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("enforces maxProfiles limit", () =>
    Effect.gen(function* () {
      // Register creates account with maxProfiles=5, plus the first profile
      const { accountId } = yield* setupAccount("max@test.com", "maxuser");
      // Create 4 more to hit the limit of 5
      yield* profile.createProfile(accountId, "max_alt2");
      yield* profile.createProfile(accountId, "max_alt3");
      yield* profile.createProfile(accountId, "max_alt4");
      yield* profile.createProfile(accountId, "max_alt5");
      // 6th should fail
      const error = yield* Effect.flip(profile.createProfile(accountId, "max_alt6"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Maximum profiles reached");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("rejects invalid handle format", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("inv@test.com", "invuser");
      const error = yield* Effect.flip(profile.createProfile(accountId, "BadHandle"));
      expect(error._tag).toBe("ValidationError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("rejects duplicate handle against existing user", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("dup@test.com", "dupuser");
      const error = yield* Effect.flip(profile.createProfile(accountId, "dupuser"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Handle already taken");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("rejects empty handle", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("empty@test.com", "emptyuser");
      const error = yield* Effect.flip(profile.createProfile(accountId, ""));
      expect(error._tag).toBe("ValidationError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("accepts 30-character handle (boundary)", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("bound@test.com", "bounduser");
      const handle30 = "a".repeat(30);
      const result = yield* profile.createProfile(accountId, handle30);
      expect(result.handle).toBe(handle30);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("rejects 31-character handle (over boundary)", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("over@test.com", "overuser");
      const error = yield* Effect.flip(profile.createProfile(accountId, "a".repeat(31)));
      expect(error._tag).toBe("ValidationError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("rejects handle with special characters", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("spec@test.com", "specuser");
      const error = yield* Effect.flip(profile.createProfile(accountId, "user-name"));
      expect(error._tag).toBe("ValidationError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("rejects handle that collides with organisation handle", () =>
    Effect.gen(function* () {
      const { profile: owner, accountId } = yield* setupAccount("orgcol@test.com", "orgcoluser");
      yield* org.createOrganisation(owner.id, "myorg", "My Org");
      const error = yield* Effect.flip(profile.createProfile(accountId, "myorg"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Handle already taken");
    }).pipe(Effect.provide(createTestLayer())),
  );

  // The pre-check sees the handle free; a twin row written in between, as a
  // parallel request would, makes the insert itself hit the unique index. The
  // database's reason sits below drizzle's "Failed query" message on both
  // drivers, so this is the case that proves it is read through the cause.
  it.effect("answers a handle taken between the check and the insert as taken", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const { accountId } = yield* setupAccount("race@test.com", "raceuser");
      sqlite.run(`
        CREATE TRIGGER race_profile_handle BEFORE INSERT ON users
        WHEN NEW.id NOT LIKE '%_race'
        BEGIN
          INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at)
          VALUES (NEW.id || '_race', NEW.account_id, NEW.handle, 0, NEW.created_at, NEW.updated_at);
        END;
      `);
      const error = yield* Effect.flip(profile.createProfile(accountId, "racer"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Handle already taken");
    }).pipe(Effect.provide(layer));
  });

  it.effect("fails with nonexistent account", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(profile.createProfile("acc_nonexistent", "newhandle"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Account not found");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("does not expose accountId in the returned profile", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("noleak@test.com", "noleak");
      const newProfile = yield* profile.createProfile(accountId, "noleak_alt");
      expect(newProfile).not.toHaveProperty("accountId");
      expect(newProfile).not.toHaveProperty("createdAt");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

// ---------------------------------------------------------------------------
// deleteProfile
// ---------------------------------------------------------------------------

describe("deleteProfile", () => {
  it.effect("deletes a profile and cascades graph edges", () =>
    Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount("del@test.com", "deluser");
      const alt = yield* profile.createProfile(accountId, "del_alt");

      // Create a connection between the two profiles
      yield* graph.sendConnectionRequest(main.id, alt.id);
      yield* graph.acceptConnection(alt.id, main.id);

      // Delete the alt profile
      yield* profile.deleteProfile(accountId, alt.id);

      // Verify the profile is gone — list should show only one profile
      const { profiles } = yield* auth.listAccountProfiles(accountId);
      expect(profiles).toHaveLength(1);
      expect(profiles[0]!.id).toBe(main.id);

      // Verify connections are cleaned up — main should have no connections
      const connections = yield* graph.listConnections(main.id);
      expect(connections).toHaveLength(0);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("cascades blocks and org memberships", () =>
    Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount("casc@test.com", "cascuser");
      const alt = yield* profile.createProfile(accountId, "casc_alt");

      // Create an org owned by main, add alt as member
      const myOrg = yield* org.createOrganisation(main.id, "cascorg", "Cascade Org");
      yield* org.addMember(myOrg.id, main.id, alt.id, "member");

      // Block from another account
      const { profile: other } = yield* setupAccount("blocker@test.com", "blocker");
      yield* graph.blockProfile(other.id, alt.id);

      // Delete alt
      yield* profile.deleteProfile(accountId, alt.id);

      // Org membership should be gone
      const members = yield* org.listMembers(myOrg.id);
      expect(members.filter((m) => m.profile.id === alt.id)).toHaveLength(0);

      // And the block on it
      const { db } = yield* Db;
      const blocked = yield* Effect.promise(() =>
        db.select().from(blocks).where(eq(blocks.blockedId, alt.id)),
      );
      expect(blocked).toHaveLength(0);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("cannot delete the last profile on an account", () =>
    Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount("last@test.com", "lastuser");
      const error = yield* Effect.flip(profile.deleteProfile(accountId, main.id));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("Cannot delete the last profile");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("cannot delete profile owned by different account", () =>
    Effect.gen(function* () {
      const { accountId: rt1 } = yield* setupAccount("own1@test.com", "own1");
      const { profile: other } = yield* setupAccount("own2@test.com", "own2");
      const error = yield* Effect.flip(profile.deleteProfile(rt1, other.id));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("does not belong to this account");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("cannot delete profile that owns an organisation", () =>
    Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount("orgown@test.com", "orgowner");
      yield* profile.createProfile(accountId, "orgown_alt");
      yield* org.createOrganisation(main.id, "ownedorg", "Owned Org");
      const error = yield* Effect.flip(profile.deleteProfile(accountId, main.id));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Delete the organisations this profile owns before deleting it");
    }).pipe(Effect.provide(createTestLayer())),
  );

  // The answer names the account's default profile once the deleted one is
  // gone: the profile a client that deleted its active profile names next.

  /**
   * Sets a profile's `created_at`. It holds whole seconds, so profiles made in
   * one test tie, and only explicit values tell oldest from newest.
   */
  const setCreatedAt = (profileId: string, iso: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .update(users)
          .set({ createdAt: new Date(iso) })
          .where(eq(users.id, profileId)),
      );
    });

  it.effect(
    "deleting the default answers the oldest remaining profile and makes it the default",
    () =>
      Effect.gen(function* () {
        const { profile: main, accountId } = yield* setupAccount("prom@test.com", "promuser");
        const newer = yield* profile.createProfile(accountId, "prom_newer");
        const older = yield* profile.createProfile(accountId, "prom_older");
        yield* setCreatedAt(newer.id, "2026-02-01T00:00:00Z");
        yield* setCreatedAt(older.id, "2026-01-01T00:00:00Z");

        const result = yield* profile.deleteProfile(accountId, main.id);

        expect(result).toEqual({ defaultProfileId: older.id });
        expect(yield* defaultRows(accountId)).toEqual({ [older.id]: true, [newer.id]: false });
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "deleting another profile answers the default, unchanged, even when it is not the oldest",
    () =>
      Effect.gen(function* () {
        const { profile: main, accountId } = yield* setupAccount("keep@test.com", "keepuser");
        const oldest = yield* profile.createProfile(accountId, "keep_oldest");
        const gone = yield* profile.createProfile(accountId, "keep_gone");
        yield* setCreatedAt(oldest.id, "2020-01-01T00:00:00Z");

        const result = yield* profile.deleteProfile(accountId, gone.id);

        expect(result).toEqual({ defaultProfileId: main.id });
        expect(yield* defaultRows(accountId)).toEqual({ [main.id]: true, [oldest.id]: false });
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an account with no default profile gets the oldest remaining one as its default", () =>
    Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount("nodef@test.com", "nodefuser");
      const gone = yield* profile.createProfile(accountId, "nodef_gone");
      const oldest = yield* profile.createProfile(accountId, "nodef_oldest");
      yield* setCreatedAt(oldest.id, "2020-01-01T00:00:00Z");
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.update(users).set({ isDefault: false }).where(eq(users.accountId, accountId)),
      );

      const result = yield* profile.deleteProfile(accountId, gone.id);

      expect(result).toEqual({ defaultProfileId: oldest.id });
      expect(yield* defaultRows(accountId)).toEqual({ [oldest.id]: true, [main.id]: false });
    }).pipe(Effect.provide(createTestLayer())),
  );

  // A delete reads before its batch writes (D1 has no interactive
  // transaction), so another request can land in between. Each test holds
  // one request at its batch and runs the other to the end first.
  const heldLayer = () => {
    const { db, email } = createTestLayerWithSqlite();
    const queries = holdQueries(db);
    return { queries, layer: Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer) };
  };

  it.live("two deletes of an account's last two profiles leave one, still the default", () => {
    const { queries, layer } = heldLayer();
    return Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount("pair@test.com", "pairuser");
      const alt = yield* profile.createProfile(accountId, "pair_alt");
      // What the surviving profile owns, which the losing delete must leave.
      const { profile: stranger } = yield* setupAccount("pairs@test.com", "pairstranger");
      yield* graph.sendConnectionRequest(main.id, stranger.id);
      yield* graph.acceptConnection(stranger.id, main.id);
      // A block ends a connection, so another account blocks.
      const { profile: blocker } = yield* setupAccount("pairb@test.com", "pairblocker");
      yield* graph.blockProfile(blocker.id, main.id);
      const club = yield* org.createOrganisation(stranger.id, "pairclub", "Pair Club");
      yield* org.addMember(club.id, stranger.id, main.id, "member");

      const batch = queries.hold(/^delete from "connections"/);
      const first = yield* Effect.forkChild(
        Effect.result(profile.deleteProfile(accountId, main.id)),
      );
      yield* Effect.promise(() => batch.reached);
      expect(yield* profile.deleteProfile(accountId, alt.id)).toEqual({
        defaultProfileId: main.id,
      });
      batch.release();

      expect(yield* Fiber.join(first)).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "AuthError", message: "Cannot delete the last profile" },
      });
      expect(yield* defaultRows(accountId)).toEqual({ [main.id]: true });
      const { db } = yield* Db;
      const kept = yield* Effect.promise(() =>
        Promise.all([
          db
            .select()
            .from(connectionRows)
            .where(
              or(eq(connectionRows.requesterId, main.id), eq(connectionRows.addresseeId, main.id)),
            ),
          db.select().from(blocks).where(eq(blocks.blockedId, main.id)),
          db.select().from(organisationMembers).where(eq(organisationMembers.profileId, main.id)),
        ]),
      );
      expect(kept.map((rows) => rows.length)).toEqual([1, 1, 1]);
    }).pipe(Effect.provide(layer));
  });

  it.live(
    "a delete of the default landing after another profile is made the default keeps that one",
    () => {
      const { queries, layer } = heldLayer();
      return Effect.gen(function* () {
        const { profile: main, accountId } = yield* setupAccount("swap@test.com", "swapuser");
        const older = yield* profile.createProfile(accountId, "swap_older");
        const chosen = yield* profile.createProfile(accountId, "swap_chosen");
        yield* setCreatedAt(older.id, "2026-01-01T00:00:00Z");

        const batch = queries.hold(/^delete from "connections"/);
        const deleting = yield* Effect.forkChild(
          Effect.result(profile.deleteProfile(accountId, main.id)),
        );
        yield* Effect.promise(() => batch.reached);
        yield* profile.setDefaultProfile(accountId, chosen.id);
        batch.release();

        expect(yield* Fiber.join(deleting)).toMatchObject({
          _tag: "Success",
          success: { defaultProfileId: chosen.id },
        });
        expect(yield* defaultRows(accountId)).toEqual({ [older.id]: false, [chosen.id]: true });
      }).pipe(Effect.provide(layer));
    },
  );

  it.live(
    "making a profile the default while it is deleted leaves the old default in place",
    () => {
      const { queries, layer } = heldLayer();
      return Effect.gen(function* () {
        const { profile: main, accountId } = yield* setupAccount("gone@test.com", "goneuser");
        const gone = yield* profile.createProfile(accountId, "gone_alt");

        const clear = queries.hold(/^update "users" set "is_default"/);
        const choosing = yield* Effect.forkChild(
          Effect.result(profile.setDefaultProfile(accountId, gone.id)),
        );
        yield* Effect.promise(() => clear.reached);
        yield* profile.deleteProfile(accountId, gone.id);
        clear.release();

        expect(yield* Fiber.join(choosing)).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "AuthError", message: "Profile not found" },
        });
        expect(yield* defaultRows(accountId)).toEqual({ [main.id]: true });
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("fails with nonexistent profile", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("delnone@test.com", "delnone");
      const error = yield* Effect.flip(profile.deleteProfile(accountId, "usr_000000000000"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Profile not found");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

// ---------------------------------------------------------------------------
// setDefaultProfile
// ---------------------------------------------------------------------------

describe("setDefaultProfile", () => {
  it.effect("sets a new default profile and clears the old one", () =>
    Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount("def@test.com", "defuser");
      const alt = yield* profile.createProfile(accountId, "def_alt");

      const result = yield* profile.setDefaultProfile(accountId, alt.id);
      expect(result.id).toBe(alt.id);
      expect(result.handle).toBe("def_alt");
      expect(yield* defaultRows(accountId)).toEqual({ [main.id]: false, [alt.id]: true });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("succeeds when target is already default (idempotent)", () =>
    Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount("idem@test.com", "idemuser");
      const result = yield* profile.setDefaultProfile(accountId, main.id);
      expect(result.id).toBe(main.id);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("cannot set default for profile on different account", () =>
    Effect.gen(function* () {
      const { accountId: rt1 } = yield* setupAccount("sdef1@test.com", "sdef1");
      const { profile: other } = yield* setupAccount("sdef2@test.com", "sdef2");
      const error = yield* Effect.flip(profile.setDefaultProfile(rt1, other.id));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toContain("does not belong to this account");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("fails with nonexistent profile", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("sdefnone@test.com", "sdefnone");
      const error = yield* Effect.flip(profile.setDefaultProfile(accountId, "usr_000000000000"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Profile not found");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

// ---------------------------------------------------------------------------
// updateProfile
// ---------------------------------------------------------------------------

describe("updateProfile", () => {
  /** The profile's stored name, read past the deletion tombstone. */
  const storedName = (profileId: string) =>
    Effect.map(auth.findProfileByIdIncludingTombstoned(profileId), (p) => p?.displayName);

  // The route resolves the caller before the write; a deletion that lands in
  // between is refused by the write itself, which names the account's live
  // state in its WHERE.
  it.effect("refuses a write once the account's deletion is pending, and writes nothing", () =>
    Effect.gen(function* () {
      const { profile: p, accountId } = yield* setupAccount("upend@test.com", "upend", "Ada");
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .update(accounts)
          .set({ deletedAt: Math.floor(Date.now() / 1000) })
          .where(eq(accounts.id, accountId)),
      );
      const error = yield* Effect.flip(profile.updateProfile(accountId, p.id, "Ada King"));
      expect(error._tag).toBe("AuthError");
      expect(yield* storedName(p.id)).toBe("Ada");
    }).pipe(Effect.provide(createTestLayer())),
  );

  // A soft delete writes its job before its tombstone; on bun:sqlite a write
  // can land between the two. Red on a guard that reads the tombstone alone.
  it.effect("refuses a rename, and a new profile, while the account's deletion job stands", () =>
    Effect.gen(function* () {
      const { profile: p, accountId } = yield* setupAccount("upjob@test.com", "upjob", "Ada");
      yield* requestErasure({ accountId, cancel: null, heldHandleDigest: auth.heldHandleDigest });
      const { db } = yield* Db;
      // The job stands; the tombstone has not landed yet.
      yield* Effect.promise(() =>
        db.update(accounts).set({ deletedAt: null }).where(eq(accounts.id, accountId)),
      );
      const before = yield* storedName(p.id);

      expect((yield* Effect.flip(profile.updateProfile(accountId, p.id, "Ada King")))._tag).toBe(
        "AuthError",
      );
      expect((yield* Effect.flip(profile.createProfile(accountId, "upjob_alt")))._tag).toBe(
        "AuthError",
      );
      expect(yield* storedName(p.id)).toBe(before);
    }).pipe(Effect.provide(createTestLayer())),
  );

  // On bun:sqlite the write and the read of what it wrote are two statements.
  // A cancel landing between them makes the read match a row the write never
  // touched. Red on deciding from the read alone, which answers the old name.
  it.live(
    "a rename refused by a deletion stays refused when the cancel lands before its read",
    () => {
      const { db, email } = createTestLayerWithSqlite();
      const queries = holdQueries(db);
      const layer = Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer);
      return Effect.gen(function* () {
        const { profile: p, accountId } = yield* setupAccount(
          "upcancel@test.com",
          "upcancel",
          "Ada",
        );
        yield* requestErasure({ accountId, cancel: null, heldHandleDigest: auth.heldHandleDigest });

        const read = queries.hold(/^select .* from "users" inner join "accounts"/);
        const rename = yield* Effect.forkChild(
          Effect.result(profile.updateProfile(accountId, p.id, "Ada King")),
        );
        yield* Effect.promise(() => read.reached);
        yield* cancelErasure(accountId);
        read.release();

        expect(yield* Fiber.join(rename)).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "AuthError" },
        });
        expect(yield* storedName(p.id)).toBe("Ada");
      }).pipe(Effect.provide(layer));
    },
  );

  // On bun:sqlite a cancel's statements run one at a time. The names go back
  // before the tombstone clears, so a rename waiting for a live account cannot
  // land between them and be written over. Red on clearing the tombstone first.
  it.live(
    "a rename while a cancel puts the names back is refused, and the recorded name stands",
    () => {
      const { db, email } = createTestLayerWithSqlite();
      const queries = holdQueries(db);
      const layer = Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer);
      return Effect.gen(function* () {
        const { profile: p, accountId } = yield* setupAccount("upput@test.com", "upput", "Ada");
        yield* requestErasure({ accountId, cancel: null, heldHandleDigest: auth.heldHandleDigest });

        const putBack = queries.hold(/^update "users" set "handle"/);
        const cancel = yield* Effect.forkChild(cancelErasure(accountId));
        yield* Effect.promise(() => putBack.reached);
        const rename = yield* Effect.result(profile.updateProfile(accountId, p.id, ""));
        putBack.release();
        expect(yield* Fiber.join(cancel)).toEqual({ cancelled: true });

        expect(rename).toMatchObject({ _tag: "Failure", failure: { _tag: "AuthError" } });
        expect(yield* storedName(p.id)).toBe("Ada");
      }).pipe(Effect.provide(layer));
    },
  );

  // TypeBox refuses a long name at the route; the service holds the same
  // bound for any other caller, and its refusal never carries the name.
  it.effect("refuses a name over 100 characters without echoing it", () =>
    Effect.gen(function* () {
      const { profile: p, accountId } = yield* setupAccount("uplong@test.com", "uplong", "Ada");
      const long = "Z".repeat(101);
      const error = yield* Effect.flip(profile.updateProfile(accountId, p.id, long));
      expect(error._tag).toBe("ValidationError");
      // The schema's text rides in `cause`, which the failure log reads.
      expect(String(error.cause)).not.toContain(long.slice(0, 20));
      expect(JSON.stringify(error)).not.toContain(long.slice(0, 20));
      expect(yield* storedName(p.id)).toBe("Ada");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

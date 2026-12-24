import { it, expect, describe } from "@effect/vitest";
import {
  accounts,
  blocks,
  connections as connectionRows,
  organisationMembers,
  users,
} from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { Temporal } from "@shared/temporal";
import { eq, or } from "drizzle-orm";
import { Effect, Fiber, Layer } from "effect";
import { beforeAll } from "vitest";

import { now, toEpochSeconds, toDbDate } from "../../src/lib/clock";
import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import { cancelErasure, requestErasure } from "../../src/services/account-erasure";
import { createAuthService } from "../../src/services/auth";
import { createGraphService } from "../../src/services/graph";
import { createOrganisationService } from "../../src/services/organisation";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayer, createTestLayerWithSqlite } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { joinOrg } from "../helpers/join-org";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;
let auth: ReturnType<typeof createAuthService>;
let profile: ReturnType<typeof createProfileService>;
const graph = createGraphService();
const org = createOrganisationService({ heldHandleDigest: makeHeldHandleDigest(undefined) });

beforeAll(async () => {
  config = await makeTestAuthConfig();
  auth = createAuthService(config);
  profile = createProfileService(auth, { aiExpected: false });
});

function setupAccount(email: string, handle: string, displayName?: string) {
  return Effect.gen(function* () {
    const p = yield* auth.registerProfile(email, handle, displayName);
    return { profile: p, accountId: p.accountId };
  });
}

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

  it.effect("rejects a handle in the form a soft delete gives a profile", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("reserve@test.com", "reserver");
      const error = yield* Effect.flip(profile.createProfile(accountId, "deleted_0123456789ab"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Handle is reserved");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.live("a profile whose insert waits while the account's soft delete commits is refused", () => {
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

  it.effect("makes each new profile younger than every one the account holds", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount("young@test.com", "young");
      const ahead = toEpochSeconds(now()) + 60;
      sqlite.run("UPDATE users SET created_at = ? WHERE id = ?", [ahead, main.id]);

      const second = yield* profile.createProfile(accountId, "young_two");
      const third = yield* profile.createProfile(accountId, "young_three");

      expect(
        sqlite
          .query(
            "SELECT id, created_at AS at FROM users WHERE account_id = ? ORDER BY created_at, id",
          )
          .all(accountId),
      ).toEqual([
        { id: main.id, at: ahead },
        { id: second.id, at: ahead + 1 },
        { id: third.id, at: ahead + 2 },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("dates a new profile by the clock when that is later than the account's others", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount("clock@test.com", "clocked");
      sqlite.run("UPDATE users SET created_at = 1000 WHERE id = ?", [main.id]);
      const before = toEpochSeconds(now());

      const second = yield* profile.createProfile(accountId, "clocked_two");

      const { at } = sqlite
        .query("SELECT created_at AS at FROM users WHERE id = ?")
        .get(second.id) as { at: number };
      expect(at).toBeGreaterThanOrEqual(before);
      expect(at).toBeLessThanOrEqual(toEpochSeconds(now()));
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
      const { accountId } = yield* setupAccount("max@test.com", "maxuser");
      yield* profile.createProfile(accountId, "max_alt2");
      yield* profile.createProfile(accountId, "max_alt3");
      yield* profile.createProfile(accountId, "max_alt4");
      yield* profile.createProfile(accountId, "max_alt5");
      const error = yield* Effect.flip(profile.createProfile(accountId, "max_alt6"));
      expect(error._tag).toBe("ProfileLimitError");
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

describe("deleteProfile", () => {
  it.effect("deletes a profile and cascades graph edges", () =>
    Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount("del@test.com", "deluser");
      const alt = yield* profile.createProfile(accountId, "del_alt");

      yield* graph.sendConnectionRequest(main.id, alt.id);
      yield* graph.acceptConnection(alt.id, main.id);

      yield* profile.deleteProfile(accountId, alt.id);

      const { profiles } = yield* auth.listAccountProfiles(accountId);
      expect(profiles).toHaveLength(1);
      expect(profiles[0]!.id).toBe(main.id);

      const connections = yield* graph.listConnections(main.id);
      expect(connections).toHaveLength(0);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("cascades blocks and org memberships", () =>
    Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount("casc@test.com", "cascuser");
      const alt = yield* profile.createProfile(accountId, "casc_alt");

      const myOrg = yield* org.createOrganisation(main.id, "cascorg", "Cascade Org");
      yield* joinOrg(org, myOrg.id, main.id, alt.id, "member");

      const { profile: other } = yield* setupAccount("blocker@test.com", "blocker");
      yield* graph.blockProfile(other.id, alt.id);

      yield* profile.deleteProfile(accountId, alt.id);

      const members = yield* org.listMembers(myOrg.id);
      expect(members.filter((m) => m.profile.id === alt.id)).toHaveLength(0);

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
      expect(error.message).toBe(
        "Hand over or delete the organisations this profile owns before deleting it",
      );
    }).pipe(Effect.provide(createTestLayer())),
  );

  const setCreatedAt = (profileId: string, iso: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .update(users)
          .set({ createdAt: toDbDate(Temporal.Instant.from(iso)) })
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
      const { profile: stranger } = yield* setupAccount("pairs@test.com", "pairstranger");
      yield* graph.sendConnectionRequest(main.id, stranger.id);
      yield* graph.acceptConnection(stranger.id, main.id);
      const { profile: blocker } = yield* setupAccount("pairb@test.com", "pairblocker");
      yield* graph.blockProfile(blocker.id, main.id);
      const club = yield* org.createOrganisation(stranger.id, "pairclub", "Pair Club");
      yield* joinOrg(org, club.id, stranger.id, main.id, "member");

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

  it.effect("fails with nonexistent profile", () =>
    Effect.gen(function* () {
      const { accountId } = yield* setupAccount("delnone@test.com", "delnone");
      const error = yield* Effect.flip(profile.deleteProfile(accountId, "usr_000000000000"));
      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Profile not found");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("deleteProfile and what named the profile", () => {
  type Written = Parameters<NonNullable<Parameters<typeof profile.deleteProfile>[2]>>[0];

  const setup = () => {
    const { db, sqlite, email } = createTestLayerWithSqlite();
    const queries = holdQueries(db);
    const layer = Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer);
    const consent = (id: string, accountId: string, profileId: string, clientId: string) =>
      sqlite.run(
        `INSERT INTO oauth_consents (id, account_id, client_id, profile_id, scope, granted_at)
         VALUES (?, ?, ?, ?, 'openid', 1)`,
        [id, accountId, clientId, profileId],
      );
    const code = (id: string, accountId: string, profileId: string) =>
      sqlite.run(
        `INSERT INTO oauth_authorization_codes
           (id, client_id, account_id, profile_id, redirect_uri, scope, code_challenge,
            auth_time, expires_at, created_at)
         VALUES (?, 'cid_one', ?, ?, 'https://app.test/callback', 'openid', 'challenge', 1, 2, 1)`,
        [id, accountId, profileId],
      );
    const idsIn = (table: "oauth_consents" | "oauth_authorization_codes" | "users") =>
      sqlite
        .query<{ id: string }, []>(`SELECT id FROM ${table} ORDER BY id`)
        .all()
        .map((row) => row.id);
    const told: Written[] = [];
    const onWritten = (written: Written) =>
      Effect.sync(() => {
        told.push(written);
      });
    return { sqlite, layer, hold: queries.hold, consent, code, idsIn, told, onWritten };
  };

  const three = (h: ReturnType<typeof setup>, handle: string) =>
    Effect.gen(function* () {
      const { profile: main, accountId } = yield* setupAccount(`${handle}@test.com`, handle);
      const gone = yield* profile.createProfile(accountId, `${handle}_gone`);
      const kept = yield* profile.createProfile(accountId, `${handle}_kept`);
      const { profile: stranger } = yield* setupAccount(`${handle}s@test.com`, `${handle}s`);
      h.consent("ocs_gone_one", accountId, gone.id, "cid_one");
      h.consent("ocs_gone_two", accountId, gone.id, "cid_two");
      h.consent("ocs_kept", accountId, kept.id, "cid_three");
      h.consent("ocs_stranger", stranger.accountId, stranger.id, "cid_four");
      h.code("code_gone", accountId, gone.id);
      h.code("code_kept", accountId, kept.id);
      const sorted = (written: Written | undefined) =>
        written && {
          ...written,
          consentsOf: written.consentsOf.toSorted(),
          otherProfileIds: written.otherProfileIds.toSorted(),
        };
      const named = {
        consentsOf: ["cid_one", "cid_two"],
        otherProfileIds: [main.id, kept.id].toSorted(),
      };
      return { main, gone, kept, accountId, sorted, named };
    });

  it.effect("deletes its consents and codes alone, and reports them once it has gone", () => {
    const h = setup();
    return Effect.gen(function* () {
      const { main, gone, accountId, sorted, named } = yield* three(h, "tell");

      expect(yield* profile.deleteProfile(accountId, gone.id, h.onWritten)).toEqual({
        defaultProfileId: main.id,
      });

      expect(h.idsIn("users")).not.toContain(gone.id);
      expect(h.idsIn("oauth_consents")).toEqual(["ocs_kept", "ocs_stranger"]);
      expect(h.idsIn("oauth_authorization_codes")).toEqual(["code_kept"]);
      expect(h.told.map(sorted)).toEqual([{ outcome: "deleted", ...named }]);
    }).pipe(Effect.provide(h.layer));
  });

  it.effect("leaves them, and reports nothing, when the profile owns an organisation", () => {
    const h = setup();
    return Effect.gen(function* () {
      const { gone, accountId } = yield* three(h, "owns");
      yield* org.createOrganisation(gone.id, "ownsclub", "Owns Club");

      const error = yield* Effect.flip(profile.deleteProfile(accountId, gone.id, h.onWritten));

      expect(error._tag).toBe("AuthError");
      expect(h.idsIn("oauth_consents")).toHaveLength(4);
      expect(h.idsIn("oauth_authorization_codes")).toEqual(["code_gone", "code_kept"]);
      expect(h.told).toEqual([]);
    }).pipe(Effect.provide(h.layer));
  });

  it.each([
    ["comes to own an organisation", "owner"],
    ["becomes the account's last", "last"],
  ] as const)(
    "leaves them, and reports nothing, when the profile %s between the read and the write",
    (_, why) => {
      const h = setup();
      return Effect.runPromise(
        Effect.gen(function* () {
          const { main, gone, kept, accountId } = yield* three(h, "late");
          const batch = h.hold(/^delete from "connections"/);
          const deleting = yield* Effect.forkChild(
            Effect.result(profile.deleteProfile(accountId, gone.id, h.onWritten)),
          );
          yield* Effect.promise(() => batch.reached);
          if (why === "owner") {
            h.sqlite.run(
              `INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at)
             VALUES ('org_late', 'lateclub', 'Late', ?, 0, 0)`,
              [gone.id],
            );
          } else {
            h.sqlite.run("DELETE FROM oauth_consents WHERE profile_id = ?", [kept.id]);
            h.sqlite.run("DELETE FROM oauth_authorization_codes WHERE profile_id = ?", [kept.id]);
            h.sqlite.run("DELETE FROM users WHERE id IN (?, ?)", [main.id, kept.id]);
          }
          batch.release();

          expect(yield* Fiber.join(deleting)).toMatchObject({
            _tag: "Failure",
            failure: { _tag: "AuthError" },
          });
          expect(h.idsIn("users")).toContain(gone.id);
          expect(h.idsIn("oauth_consents")).toEqual(
            expect.arrayContaining(["ocs_gone_one", "ocs_gone_two"]),
          );
          expect(h.idsIn("oauth_authorization_codes")).toContain("code_gone");
          expect(h.told).toEqual([]);
        }).pipe(Effect.provide(h.layer)),
      );
    },
  );

  it.each([
    [
      "unknown, when the write fails and its row stands",
      `CREATE TRIGGER refuse_delete BEFORE DELETE ON users
       BEGIN SELECT RAISE(ABORT, 'refused by test'); END;`,
      "unknown",
    ],
    [
      "deleted, when the write fails after its row has gone",
      `CREATE TRIGGER fail_default BEFORE UPDATE OF is_default ON users
       BEGIN SELECT RAISE(ABORT, 'refused by test'); END;`,
      "deleted",
    ],
  ] as const)("reports the profile %s", (_, fault, outcome) => {
    const h = setup();
    return Effect.runPromise(
      Effect.gen(function* () {
        const { main, gone, accountId, sorted, named } = yield* three(h, "fault");
        h.sqlite.run("UPDATE users SET is_default = 0 WHERE id = ?", [main.id]);
        h.sqlite.run(fault);

        const error = yield* Effect.flip(profile.deleteProfile(accountId, gone.id, h.onWritten));

        expect(error._tag).toBe("DatabaseError");
        expect(h.idsIn("users").includes(gone.id)).toBe(outcome === "unknown");
        expect(h.told.map(sorted)).toEqual([{ outcome, ...named }]);
      }).pipe(Effect.provide(h.layer)),
    );
  });

  it.live("reports the profile unknown, when the write fails and its row cannot be read", () => {
    const h = setup();
    return Effect.gen(function* () {
      const { gone, accountId, sorted, named } = yield* three(h, "blind");
      const lastWrite = h.hold(/^update "users"/);
      const deleting = yield* Effect.forkChild(
        Effect.result(profile.deleteProfile(accountId, gone.id, h.onWritten)),
      );
      yield* Effect.promise(() => lastWrite.reached);
      h.sqlite.run("ALTER TABLE users RENAME COLUMN id TO away");
      lastWrite.release();

      expect(yield* Fiber.join(deleting)).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "DatabaseError" },
      });
      expect(h.told.map(sorted)).toEqual([{ outcome: "unknown", ...named }]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("reports the consents its write deleted, when one moves to another profile first", () => {
    const h = setup();
    return Effect.gen(function* () {
      const { gone, kept, accountId, sorted, named } = yield* three(h, "moveoff");
      const batch = h.hold(/^delete from "connections"/);
      const deleting = yield* Effect.forkChild(
        profile.deleteProfile(accountId, gone.id, h.onWritten),
      );
      yield* Effect.promise(() => batch.reached);
      h.sqlite.run("UPDATE oauth_consents SET profile_id = ? WHERE id = 'ocs_gone_one'", [kept.id]);
      batch.release();
      yield* Fiber.join(deleting);

      expect(h.idsIn("oauth_consents")).toEqual(["ocs_gone_one", "ocs_kept", "ocs_stranger"]);
      expect(h.told.map(sorted)).toEqual([
        { ...named, outcome: "deleted", consentsOf: ["cid_two"] },
      ]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live(
    "reports the consents its write deleted, when one comes to name the profile first",
    () => {
      const h = setup();
      return Effect.gen(function* () {
        const { gone, accountId, sorted, named } = yield* three(h, "moveon");
        const batch = h.hold(/^delete from "connections"/);
        const deleting = yield* Effect.forkChild(
          profile.deleteProfile(accountId, gone.id, h.onWritten),
        );
        yield* Effect.promise(() => batch.reached);
        h.sqlite.run("UPDATE oauth_consents SET profile_id = ? WHERE id = 'ocs_kept'", [gone.id]);
        batch.release();
        yield* Fiber.join(deleting);

        expect(h.idsIn("oauth_consents")).toEqual(["ocs_stranger"]);
        expect(h.told.map(sorted)).toEqual([
          { ...named, outcome: "deleted", consentsOf: ["cid_one", "cid_three", "cid_two"] },
        ]);
      }).pipe(Effect.provide(h.layer));
    },
  );
});

describe("updateProfile", () => {
  const storedName = (profileId: string) =>
    Effect.map(auth.findProfileByIdIncludingTombstoned(profileId), (p) => p?.displayName);

  it.effect("refuses a write once the account's deletion is pending, and writes nothing", () =>
    Effect.gen(function* () {
      const { profile: p, accountId } = yield* setupAccount("upend@test.com", "upend", "Ada");
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .update(accounts)
          .set({ deletedAt: toEpochSeconds(now()) })
          .where(eq(accounts.id, accountId)),
      );
      const error = yield* Effect.flip(profile.updateProfile(accountId, p.id, "Ada King"));
      expect(error._tag).toBe("AuthError");
      expect(yield* storedName(p.id)).toBe("Ada");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("refuses a rename, and a new profile, while the account's deletion job stands", () =>
    Effect.gen(function* () {
      const { profile: p, accountId } = yield* setupAccount("upjob@test.com", "upjob", "Ada");
      yield* requestErasure({ accountId, cancel: null, heldHandleDigest: auth.heldHandleDigest });
      const { db } = yield* Db;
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

  it.effect("refuses a name over 100 characters without echoing it", () =>
    Effect.gen(function* () {
      const { profile: p, accountId } = yield* setupAccount("uplong@test.com", "uplong", "Ada");
      const long = "Z".repeat(101);
      const error = yield* Effect.flip(profile.updateProfile(accountId, p.id, long));
      expect(error._tag).toBe("ValidationError");
      expect(String(error.cause)).not.toContain(long.slice(0, 20));
      expect(JSON.stringify(error)).not.toContain(long.slice(0, 20));
      expect(yield* storedName(p.id)).toBe("Ada");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

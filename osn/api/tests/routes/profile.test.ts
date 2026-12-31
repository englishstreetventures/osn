import { accounts, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { describe, it, expect, beforeEach, beforeAll } from "vitest";

import { now, toEpochSeconds } from "../../src/lib/clock";
import { createAuthService } from "../../src/services/auth";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayer } from "../helpers/db";
import { createProfileRoutes } from "../helpers/routes";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

describe("profile routes", () => {
  let profileApp: ReturnType<typeof createProfileRoutes>;
  let layer: ReturnType<typeof createTestLayer>;
  let auth: ReturnType<typeof createAuthService>;

  beforeEach(() => {
    layer = createTestLayer();
    profileApp = createProfileRoutes(config, layer);
    auth = createAuthService(config);
  });

  async function getAccessToken(email: string, handle: string): Promise<string> {
    const profile = await Effect.runPromise(
      auth.registerProfile(email, handle).pipe(Effect.provide(layer)),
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
    return tokens.accessToken;
  }

  describe("POST /profiles/create", () => {
    it("returns 201 on success with profile data", async () => {
      const at = await getAccessToken("pc@test.com", "pcuser");
      const res = await profileApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${at}` },
          body: JSON.stringify({ handle: "pc_alt" }),
        }),
      );
      expect(res.status).toBe(201);
      const json = (await res.json()) as { profile: { id: string; handle: string } };
      expect(json.profile.handle).toBe("pc_alt");
      expect(json.profile.id).toMatch(/^usr_/);
    });

    it("returns 400 for invalid handle", async () => {
      const at = await getAccessToken("bad@test.com", "baduser");
      const res = await profileApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${at}` },
          body: JSON.stringify({ handle: "BADHANDLE" }),
        }),
      );
      expect(res.status).toBe(400);
    });

    it("refuses a display name over 100 characters with 422 and makes no profile", async () => {
      const at = await getAccessToken("pclong@test.com", "pclong");
      const res = await profileApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${at}` },
          body: JSON.stringify({ handle: "pclong_alt", display_name: "a".repeat(101) }),
        }),
      );
      expect(res.status).toBe(422);
      const made = await Effect.runPromise(
        auth.findProfileByHandle("pclong_alt").pipe(Effect.provide(layer)),
      );
      expect(made).toBeNull();
    });

    it("refuses a display name holding a right-to-left override with 400 and makes no profile", async () => {
      const at = await getAccessToken("pchidden@test.com", "pchidden");
      const res = await profileApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${at}` },
          body: JSON.stringify({ handle: "pchidden_alt", display_name: "\u202Enimda" }),
        }),
      );
      expect(res.status).toBe(400);
      const made = await Effect.runPromise(
        auth.findProfileByHandle("pchidden_alt").pipe(Effect.provide(layer)),
      );
      expect(made).toBeNull();
    });

    it("trims the display name, and stores none for a name of spaces", async () => {
      const at = await getAccessToken("pctrim@test.com", "pctrim");
      const create = (handle: string, display_name: string) =>
        profileApp.handle(
          new Request("http://localhost/profiles/create", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${at}` },
            body: JSON.stringify({ handle, display_name }),
          }),
        );
      const trimmed = (await (await create("pctrim_a", "  Ada  ")).json()) as {
        profile: { displayName: string | null };
      };
      expect(trimmed.profile.displayName).toBe("Ada");
      const blank = (await (await create("pctrim_b", "   ")).json()) as {
        profile: { displayName: string | null };
      };
      expect(blank.profile.displayName).toBeNull();
    });

    it("returns 401 for invalid access token", async () => {
      const res = await profileApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer bad-token" },
          body: JSON.stringify({ handle: "somehandle" }),
        }),
      );
      expect(res.status).toBe(401);
    });

    const create = (at: string, handle: string) =>
      profileApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${at}` },
          body: JSON.stringify({ handle }),
        }),
      );

    it("answers a create at or past the account's cap with 400 profile_limit_reached, for a free handle and a taken one, and makes no profile", async () => {
      await getAccessToken("pcother@test.com", "pcother");
      const at = await getAccessToken("pccap@test.com", "pccap");
      expect((await create(at, "pccap_two")).status).toBe(201);

      for (const maxProfiles of [2, 1]) {
        await Effect.runPromise(
          Effect.gen(function* () {
            const { db } = yield* Db;
            yield* Effect.promise(() =>
              db.update(accounts).set({ maxProfiles }).where(eq(accounts.email, "pccap@test.com")),
            );
          }).pipe(Effect.provide(layer)),
        );
        for (const handle of ["pccap_alt", "pcother"]) {
          const res = await create(at, handle);
          expect(res.status).toBe(400);
          expect(await res.json()).toEqual({ error: "profile_limit_reached" });
        }
      }
      const made = await Effect.runPromise(
        auth.findProfileByHandle("pccap_alt").pipe(Effect.provide(layer)),
      );
      expect(made).toBeNull();
    });

    it("answers a taken handle below the cap with 400 invalid_request, as every other refusal", async () => {
      await getAccessToken("pctakenby@test.com", "pctakenby");
      const at = await getAccessToken("pctaken@test.com", "pctaken");
      const res = await create(at, "pctakenby");
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });
    });
  });

  describe("the main profile, and no delete", () => {
    async function twoProfiles(handle: string) {
      const main = await Effect.runPromise(
        auth.registerProfile(`${handle}@test.com`, handle).pipe(Effect.provide(layer)),
      );
      const other = await Effect.runPromise(
        createProfileService(auth, { aiExpected: false, supportExpected: false })
          .createProfile(main.accountId, `${handle}_alt`)
          .pipe(Effect.provide(layer)),
      );
      const { accessToken } = await Effect.runPromise(
        auth
          .issueTokens(main.id, main.accountId, main.email, main.handle, main.displayName)
          .pipe(Effect.provide(layer)),
      );
      const rows = async () => {
        const held = await Effect.runPromise(
          Effect.gen(function* () {
            const { db } = yield* Db;
            return yield* Effect.promise(() =>
              db
                .select({ id: users.id, isDefault: users.isDefault })
                .from(users)
                .where(eq(users.accountId, main.accountId)),
            );
          }).pipe(Effect.provide(layer)),
        );
        return Object.fromEntries(held.map((row) => [row.id, row.isDefault]));
      };
      return { main, other, accessToken, rows };
    }

    const remove = (profileId: string, token?: string) =>
      profileApp.handle(
        new Request("http://localhost/profiles/delete", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
          },
          body: JSON.stringify({ profile_id: profileId }),
        }),
      );

    it("refuses to delete the main profile and any other with 409, and both rows stand", async () => {
      const { main, other, accessToken, rows } = await twoProfiles("pdel");

      for (const profileId of [main.id, other.id]) {
        // oxlint-disable-next-line no-await-in-loop -- one at a time
        const res = await remove(profileId, accessToken);
        expect(res.status).toBe(409);
        // oxlint-disable-next-line no-await-in-loop -- one at a time
        expect(await res.json()).toEqual({ error: "profile_delete_unavailable" });
      }
      expect(await rows()).toEqual({ [main.id]: true, [other.id]: false });
    });

    it("answers a delete with no token, or a bad one, 401", async () => {
      const { main, other, rows } = await twoProfiles("pdelanon");

      expect((await remove(other.id)).status).toBe(401);
      expect((await remove(other.id, "bad-token")).status).toBe(401);
      expect(await rows()).toEqual({ [main.id]: true, [other.id]: false });
    });

    it("has no route that makes another profile the main one", async () => {
      const { main, other, accessToken, rows } = await twoProfiles("pmain");

      const res = await profileApp.handle(
        new Request(`http://localhost/profiles/${other.id}/default`, {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );

      expect(res.status).toBe(404);
      expect(await rows()).toEqual({ [main.id]: true, [other.id]: false });
    });
  });

  describe("PATCH /profiles/:profileId", () => {
    async function owner(email: string, handle: string, displayName?: string) {
      const p = await Effect.runPromise(
        auth.registerProfile(email, handle, displayName).pipe(Effect.provide(layer)),
      );
      const tokens = await Effect.runPromise(
        auth
          .issueTokens(p.id, p.accountId, p.email, p.handle, p.displayName)
          .pipe(Effect.provide(layer)),
      );
      const nameNow = async () =>
        (
          await Effect.runPromise(
            auth.findProfileByIdIncludingTombstoned(p.id).pipe(Effect.provide(layer)),
          )
        )?.displayName;
      return { profile: p, token: tokens.accessToken, nameNow };
    }

    const patch = (profileId: string, body: unknown, token?: string) =>
      profileApp.handle(
        new Request(`http://localhost/profiles/${profileId}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
          },
          body: JSON.stringify(body),
        }),
      );

    it("renames the caller's own profile and answers with it", async () => {
      const a = await owner("pu1@test.com", "pu1", "Ada Lovelace");
      const res = await patch(a.profile.id, { display_name: "Ada King" }, a.token);
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        profile: { id: string; handle: string; email: string; displayName: string | null };
      };
      expect(json.profile).toMatchObject({
        id: a.profile.id,
        handle: "pu1",
        email: "pu1@test.com",
        displayName: "Ada King",
      });
      expect(await a.nameNow()).toBe("Ada King");
    });

    it("trims the name, takes exactly 100 characters, and clears it for a name of spaces", async () => {
      const a = await owner("pu2@test.com", "pu2", "Ada");
      const trimmed = await patch(a.profile.id, { display_name: "  Ada King  " }, a.token);
      expect(trimmed.status).toBe(200);
      expect(await a.nameNow()).toBe("Ada King");

      const longest = "b".repeat(100);
      expect((await patch(a.profile.id, { display_name: longest }, a.token)).status).toBe(200);
      expect(await a.nameNow()).toBe(longest);

      const cleared = await patch(a.profile.id, { display_name: "   " }, a.token);
      expect(cleared.status).toBe(200);
      expect(
        ((await cleared.json()) as { profile: { displayName: null } }).profile.displayName,
      ).toBeNull();
      expect(await a.nameNow()).toBeNull();
    });

    it("refuses another account's profile with 400 invalid_request and leaves it alone", async () => {
      const a = await owner("pu3a@test.com", "pu3a", "Ada");
      const b = await owner("pu3b@test.com", "pu3b", "Bob");
      const res = await patch(a.profile.id, { display_name: "Taken over" }, b.token);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("invalid_request");
      expect(await a.nameNow()).toBe("Ada");
      expect(await b.nameNow()).toBe("Bob");
    });

    it("answers a profile that does not exist exactly as another account's", async () => {
      const b = await owner("pu4@test.com", "pu4", "Bob");
      const res = await patch("usr_000000000000", { display_name: "Ghost" }, b.token);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("invalid_request");
    });

    it("refuses a name over 100 characters with 422 and leaves the name alone", async () => {
      const a = await owner("pu5@test.com", "pu5", "Ada");
      const res = await patch(a.profile.id, { display_name: "c".repeat(101) }, a.token);
      expect(res.status).toBe(422);
      expect(await a.nameNow()).toBe("Ada");
    });

    it.each([
      ["a control character", "Ada\u0007"],
      ["a zero-width space", "\u200B"],
      ["a right-to-left override", "\u202Enimda"],
      ["a bidirectional isolate", "Ada\u2066x"],
      ["the byte order mark", "\uFEFFAda"],
      ["a tag character", "Ada\u{E0041}"],
      ["a line separator", "Ada\u2028Lovelace"],
      ["a Hangul filler", "\u3164"],
      ["the blank Braille pattern", "\u2800"],
      ["an unassigned code point", "Ada\u2065"],
      ["a lone zero-width joiner", "\u200D"],
      ["a lone combining grapheme joiner", "\u034F"],
      ["eight marks stacked on one letter", `a${"\u0301".repeat(8)}`],
      ["marks stacked past joiners", `a${("\u0301".repeat(7) + "\u200C").repeat(2)}`],
    ])("refuses a name holding %s with 400 and leaves the name alone", async (_, name) => {
      const a = await owner("puhidden@test.com", "puhidden", "Ada");
      const res = await patch(a.profile.id, { display_name: name }, a.token);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("invalid_request");
      expect(await a.nameNow()).toBe("Ada");
    });

    it.each([
      ["an emoji sequence's joiners", "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}"],
      ["Persian's zero-width non-joiner", "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645"],
      ["Mongolian's vowel separator", "\u182A\u1820\u180E\u1820"],
      ["Vietnamese with its marks apart", "Nguy\u1ec5n".normalize("NFD")],
      [
        "pointed Hebrew with cantillation",
        "\u05D1\u05B0\u05BC\u05E8\u05B5\u05D0\u05E9\u05B4\u05C1\u0596\u05D9\u05EA",
      ],
      ["a Tibetan consonant stack", "\u0F56\u0F66\u0F92\u0FB2\u0F74\u0F56\u0F66"],
      ["an ideographic variation selector", "\u845B\u{E0100}"],
    ])("takes %s", async (_, name) => {
      const a = await owner("pujoin@test.com", "pujoin", "Ada");
      expect((await patch(a.profile.id, { display_name: name }, a.token)).status).toBe(200);
      expect(await a.nameNow()).toBe(name);
    });

    it("refuses a name that is not a string, and a body with no name, with 422", async () => {
      const a = await owner("pu6@test.com", "pu6", "Ada");
      expect((await patch(a.profile.id, { display_name: 5 })).status).toBe(422);
      expect((await patch(a.profile.id, {})).status).toBe(422);
      expect((await patch(a.profile.id, { display_name: null })).status).toBe(422);
      expect(await a.nameNow()).toBe("Ada");
    });

    it("refuses a malformed profile id with 422", async () => {
      const a = await owner("pu7@test.com", "pu7", "Ada");
      expect((await patch("not-a-profile", { display_name: "x" }, a.token)).status).toBe(422);
    });

    it("refuses no token and a bad token with 401", async () => {
      const a = await owner("pu8@test.com", "pu8", "Ada");
      expect((await patch(a.profile.id, { display_name: "x" })).status).toBe(401);
      expect((await patch(a.profile.id, { display_name: "x" }, "bad-token")).status).toBe(401);
      expect(await a.nameNow()).toBe("Ada");
    });

    it("refuses a restricted recovery bearer with 401", async () => {
      const a = await owner("pu9@test.com", "pu9", "Ada");
      const restricted = await Effect.runPromise(
        auth
          .issueRecoverySession(
            a.profile.id,
            a.profile.accountId,
            a.profile.email,
            a.profile.handle,
            a.profile.displayName,
            "otp",
          )
          .pipe(Effect.provide(layer)),
      );
      const res = await patch(a.profile.id, { display_name: "x" }, restricted.accessToken);
      expect(res.status).toBe(401);
      expect(await a.nameNow()).toBe("Ada");
    });

    it("refuses an account whose deletion is pending, by its live token and by its pending one", async () => {
      const a = await owner("pu10@test.com", "pu10", "Ada");
      await Effect.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Db;
          yield* Effect.promise(() =>
            db
              .update(accounts)
              .set({ deletedAt: toEpochSeconds(now()) })
              .where(eq(accounts.id, a.profile.accountId)),
          );
        }).pipe(Effect.provide(layer)),
      );
      const pending = await Effect.runPromise(
        auth
          .issueTokens(
            a.profile.id,
            a.profile.accountId,
            a.profile.email,
            a.profile.handle,
            a.profile.displayName,
          )
          .pipe(Effect.provide(layer)),
      );
      const aud = (
        JSON.parse(Buffer.from(pending.accessToken.split(".")[1]!, "base64url").toString()) as {
          aud: string;
        }
      ).aud;
      expect(aud).toBe("osn-pending-deletion");
      expect((await patch(a.profile.id, { display_name: "x" }, a.token)).status).toBe(401);
      expect((await patch(a.profile.id, { display_name: "x" }, pending.accessToken)).status).toBe(
        401,
      );
      expect(await a.nameNow()).toBe("Ada");
    });
  });

  describe("rate limiting", () => {
    it("returns 429 after exceeding rate limit on /profiles/create", async () => {
      const freshApp = createProfileRoutes(config, layer);
      const at = await getAccessToken("rl1@test.com", "rl1user");
      for (let i = 0; i < 5; i++) {
        // eslint-disable-next-line no-await-in-loop -- sequential dispatch required for rate-limit correctness
        await freshApp.handle(
          new Request("http://localhost/profiles/create", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": "1.2.3.4",
              Authorization: `Bearer ${at}`,
            },
            body: JSON.stringify({ handle: `rl1_alt${i}` }),
          }),
        );
      }
      const blocked = await freshApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "1.2.3.4",
            Authorization: `Bearer ${at}`,
          },
          body: JSON.stringify({ handle: "rl1_blocked" }),
        }),
      );
      expect(blocked.status).toBe(429);
      const json = (await blocked.json()) as { error: string };
      expect(json.error).toBe("rate_limited");
    });

    it("returns 429 after exceeding rate limit on /profiles/delete", async () => {
      const freshApp = createProfileRoutes(config, layer);
      const at = await getAccessToken("rl2@test.com", "rl2user");
      for (let i = 0; i < 5; i++) {
        // eslint-disable-next-line no-await-in-loop -- sequential dispatch required for rate-limit correctness
        await freshApp.handle(
          new Request("http://localhost/profiles/delete", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": "2.2.2.2",
              Authorization: `Bearer ${at}`,
            },
            body: JSON.stringify({ profile_id: `usr_00000000000${i}` }),
          }),
        );
      }
      const blocked = await freshApp.handle(
        new Request("http://localhost/profiles/delete", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "2.2.2.2",
            Authorization: `Bearer ${at}`,
          },
          body: JSON.stringify({ profile_id: "usr_000000000099" }),
        }),
      );
      expect(blocked.status).toBe(429);
    });

    it("returns 429 after exceeding rate limit on PATCH /profiles/:profileId", async () => {
      const freshApp = createProfileRoutes(config, layer);
      const at = await getAccessToken("rl7@test.com", "rl7user");
      const send = () =>
        freshApp.handle(
          new Request("http://localhost/profiles/usr_000000000000", {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": "7.7.7.7",
              Authorization: `Bearer ${at}`,
            },
            body: JSON.stringify({ display_name: "x" }),
          }),
        );
      for (let i = 0; i < 10; i++) {
        // eslint-disable-next-line no-await-in-loop -- sequential dispatch required for rate-limit correctness
        expect((await send()).status).not.toBe(429);
      }
      expect((await send()).status).toBe(429);
    });

    it("rate limits are per-IP — different IPs are independent", async () => {
      const freshApp = createProfileRoutes(config, layer);
      const at = await getAccessToken("rl4@test.com", "rl4user");
      for (let i = 0; i < 5; i++) {
        // eslint-disable-next-line no-await-in-loop -- sequential dispatch required for rate-limit correctness
        await freshApp.handle(
          new Request("http://localhost/profiles/create", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": "10.0.0.1",
              Authorization: `Bearer ${at}`,
            },
            body: JSON.stringify({ handle: `rl4_a${i}` }),
          }),
        );
      }
      const blockedA = await freshApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "10.0.0.1",
            Authorization: `Bearer ${at}`,
          },
          body: JSON.stringify({ handle: "rl4_blocked" }),
        }),
      );
      expect(blockedA.status).toBe(429);
      const allowedB = await freshApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "10.0.0.2",
            Authorization: `Bearer ${at}`,
          },
          body: JSON.stringify({ handle: "rl4_b" }),
        }),
      );
      expect(allowedB.status).not.toBe(429);
    });

    it("uses injected reject-all rate limiter", async () => {
      const rejectAll: RateLimiterBackend = { check: async () => false };
      const freshApp = createProfileRoutes(config, layer, undefined, {
        profileCreate: rejectAll,
        profileDelete: rejectAll,
        profileUpdate: rejectAll,
      });
      const at = await getAccessToken("rl5@test.com", "rl5user");
      const res = await freshApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${at}` },
          body: JSON.stringify({ handle: "rl5_alt" }),
        }),
      );
      expect(res.status).toBe(429);
    });

    it("fails closed when the rate limiter backend throws", async () => {
      const brokenBackend: RateLimiterBackend = {
        check: async () => {
          throw new Error("store unreachable");
        },
      };
      const freshApp = createProfileRoutes(config, layer, undefined, {
        profileCreate: brokenBackend,
        profileDelete: brokenBackend,
        profileUpdate: brokenBackend,
      });
      const at = await getAccessToken("rl6@test.com", "rl6user");
      const res = await freshApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${at}` },
          body: JSON.stringify({ handle: "rl6_alt" }),
        }),
      );
      expect(res.status).toBe(429);
    });
  });
});

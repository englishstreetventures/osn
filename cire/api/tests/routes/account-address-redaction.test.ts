import { beforeAll, describe, expect, it } from "bun:test";

import { guests } from "@cire/db";
import { GUEST_RSVP_CONSENT } from "@cire/dietary";
import { createRateLimiter } from "@shared/rate-limit";

import { createApp } from "../../src/app";
import { effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb } from "../../src/db/setup";
import { createAssetsStub } from "../../src/services/invite-assets";
import { createR2Stub } from "../../src/services/r2-imports";
import { appRequest } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { fullWeddingCode, fullWeddingStatements } from "../test-helpers/full-wedding";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { zipTexts } from "../test-helpers/zip";

const OWNER = "usr_owner";
const W = "w1";
const PREFIX = "/api/organiser/weddings/:weddingId";
const GUEST = "Philippa";
const LINKED_ACCOUNT = /account@|acc_1|usr_guest/;

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function buildApp() {
  const db = createDb(":memory:");
  for (const statement of fullWeddingStatements(W, { owner: OWNER })) db.run(statement);
  db.update(guests).set({ firstName: GUEST }).run();
  return createApp(db, {
    osnTestKey: auth.key,
    effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
    assets: createAssetsStub(),
    r2: createR2Stub(),
    exportLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
  });
}

describe("a linked account's address, to anyone but its own sign-in", () => {
  it("is in no body a host can read of the wedding, nor in a log line of reading it", async () => {
    const app = buildApp();
    const authorization = `Bearer ${await auth.sign(OWNER)}`;
    const read = async (method: string, path: string) =>
      appRequest(app, path, { method, headers: { authorization } });
    const whole = app.routes.filter(
      (r) =>
        r.method === "GET" && r.path.startsWith(PREFIX) && !/:/.test(r.path.slice(PREFIX.length)),
    );
    expect(whole.length).toBeGreaterThan(25);

    const bodies = new Map<string, string>();
    const lines = await captureLogs(async () => {
      for (const { path } of whole) {
        const res = await read("GET", path.replace(":weddingId", W));
        expect({ path, server: res.status >= 500 }).toEqual({ path, server: false });
        bodies.set(path.slice(PREFIX.length), await res.text());
      }
      for (const path of ["/rsvp-questions", "/rsvp-answers"]) {
        const res = await read("GET", `${PREFIX.replace(":weddingId", W)}${path}?event=evt_${W}`);
        expect({ path, status: res.status }).toEqual({ path, status: 200 });
        bodies.set(path, await res.text());
      }
      const full = await read(
        "GET",
        `${PREFIX.replace(":weddingId", W)}/export/guests.csv?fidelity=full`,
      );
      bodies.set("/export/guests.csv full", await full.text());
      const archive = await read("POST", `${PREFIX.replace(":weddingId", W)}/archive`);
      const files = zipTexts(new Uint8Array(await archive.arrayBuffer()));
      bodies.set("/archive", [...files].flat().join("\n"));
    });

    for (const path of [
      "/guests",
      "/guests.csv",
      "/rsvps",
      "/rsvps.csv",
      "/rsvp-answers",
      "/rsvp-answers.csv",
      "/catering.csv",
      "/seating.csv",
      "/export/guests.csv",
      "/export/guests.csv full",
      "/archive",
    ]) {
      expect({ path, named: bodies.get(path)?.includes(GUEST) }).toEqual({ path, named: true });
    }
    expect(
      [...bodies].filter(([, text]) => LINKED_ACCOUNT.test(text)).map(([path]) => path),
    ).toEqual([]);
    expect(lines).not.toMatch(LINKED_ACCOUNT);
  });

  it("is in no body the household gets when it opens its invitation or answers a question", async () => {
    const app = buildApp();
    const claim = await appRequest(app, "/api/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ publicId: fullWeddingCode(W) }),
    });
    const cookie = claim.headers.get("set-cookie")!.split(";")[0]!;
    const session = await appRequest(app, `/api/claim/session?slug=slug-${W}`, {
      headers: { cookie },
    });
    for (const res of [claim, session]) {
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toContain(GUEST);
      expect(text).not.toMatch(LINKED_ACCOUNT);
    }
    const saved = await appRequest(app, "/api/rsvp", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        rsvps: [
          {
            guestId: `gst_${W}`,
            eventId: `evt_${W}`,
            status: "attending",
            dietaryConsent: true,
          },
        ],
        consentVersion: GUEST_RSVP_CONSENT.version,
        answers: [{ questionId: `rq_${W}`, guestId: `gst_${W}`, rev: 0, optionId: `rqo_${W}` }],
      }),
    });
    expect(saved.status).toBe(200);
    const answered = await saved.text();
    expect(answered).toContain(`rqo_${W}`);
    expect(answered).not.toMatch(LINKED_ACCOUNT);
  });
});

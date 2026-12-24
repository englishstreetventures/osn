import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, imports, weddings } from "@cire/db";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { createR2Stub } from "../../src/services/r2-imports";
import { appRequest, beforeStatement } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const CHANGES = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/changes`;
const EVENTS_CSV = ["Event Name,Start,Timezone", "Mehndi,2026-09-18T16:00,Australia/Sydney"].join(
  "\n",
);
const COMMIT = /^update "weddings" set "change_rev" = case/i;

let auth: OsnTestAuth;
let bearer: string;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
  bearer = await auth.sign("usr_dev_bootstrap_owner");
});

async function previewed() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const app = createApp(db, { r2: createR2Stub(), osnTestKey: auth.key });
  const post = (op: string, body: object) =>
    appRequest(app, `${CHANGES}/${op}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    });
  const preview = await post("preview", { eventsCsv: EVENTS_CSV });
  expect(preview.status).toBe(200);
  const { changeId } = (await preview.json()) as { changeId: string };
  const claim = () => db.select({ claim: weddings.changeClaim }).from(weddings).get()!.claim;
  return { db, post, changeId, claim };
}

describe("a change commits only with its row in the state it was read in", () => {
  it("fails an apply whose row is deleted before the commit, and frees the wedding", async () => {
    const { db, post, changeId, claim } = await previewed();
    beforeStatement(db, COMMIT, () => db.delete(imports).where(eq(imports.id, changeId)).run());
    const res = await post("apply", { changeId });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Apply failed" });
    expect(claim()).toBeNull();
  });

  it("fails a revert whose row is deleted before the commit, and frees the wedding", async () => {
    const { db, post, changeId, claim } = await previewed();
    expect((await post("apply", { changeId })).status).toBe(200);
    beforeStatement(db, COMMIT, () => db.delete(imports).where(eq(imports.id, changeId)).run());
    expect((await post("revert", { changeId })).status).toBe(500);
    expect(claim()).toBeNull();
  });

  it("fails an apply whose row left the preview state, and leaves that state", async () => {
    const { db, post, changeId } = await previewed();
    beforeStatement(db, COMMIT, () => db.update(imports).set({ status: "reverted" }).run());
    expect((await post("apply", { changeId })).status).toBe(500);
    expect(db.select().from(imports).get()!.status).toBe("reverted");
  });
});

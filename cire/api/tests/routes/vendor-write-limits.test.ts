import { afterEach, beforeAll, beforeEach, describe, expect, it, setSystemTime } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  budgetItems,
  directoryVendorCategories,
  directoryVendors,
  vendorClaims,
  vendors,
  weddingHosts,
} from "@cire/db";
import { makeLogEmailLive } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { createDirectoryService } from "../../src/services/directory";
import { appRequest, beforeStatement, jsonBody, setTier } from "../test-helpers";
import { makeOsnTestAuth, type OsnTestAuth } from "../test-helpers/osn-token";
import { VENDOR_INVITE_SECRET } from "../test-helpers/vendor-invite-tags";

const VENDORS = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/vendors`;
const LIMITED = { error: "Too many requests" };
const HAS_LISTING = { error: "vendor_has_listing" };
const CLAIMS_VENDOR = /^update "vendors" set "directory_vendor_id"/;

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});
beforeEach(() => {
  setSystemTime(Temporal.Now.instant().epochMilliseconds);
});
afterEach(() => {
  setSystemTime();
});

function setup() {
  const db = createDb(":memory:");
  seedDb(db);
  setTier(db, BOOTSTRAP_WEDDING_ID, "crimson");
  const now = Temporal.Now.instant();
  const seat = () => {
    const profile = `usr_${crypto.randomUUID()}`;
    db.insert(weddingHosts)
      .values({
        id: `whost_${profile}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: profile,
        addedByOsnProfileId: "usr_dev_bootstrap_owner",
        role: "editor",
        createdAt: now,
      })
      .run();
    return profile;
  };
  const addVendor = (id: string, directoryVendorId: string | null = null) => {
    db.insert(vendors)
      .values({
        id,
        weddingId: BOOTSTRAP_WEDDING_ID,
        directoryVendorId,
        name: `Vendor ${id}`,
        category: "florals",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    return id;
  };
  const email = makeLogEmailLive();
  const app = createApp(db, {
    osnTestKey: auth.key,
    directoryService: createDirectoryService({ vendorPortalOrigin: "https://vendor.test" }),
    emailLayer: email.layer,
    vendorInviteSecret: VENDOR_INVITE_SECRET,
  });
  const req = async (profile: string, method: string, path: string, body?: unknown) =>
    appRequest(app, path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign(profile)}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const list = (profile: string, vendorId: string, categories = ["florals"]) =>
    req(profile, "POST", `${VENDORS}/${vendorId}/list-in-directory`, {
      name: "Hillside Flowers",
      email: `${vendorId}@hillside.example`,
      categories,
    });
  const stored = () => ({
    vendors: db.select().from(vendors).all(),
    listings: db.select().from(directoryVendors).all(),
    categories: db.select().from(directoryVendorCategories).all(),
    claims: db.select().from(vendorClaims).all(),
    lines: db.select().from(budgetItems).all(),
    emails: email.recorded().length,
  });
  const linkOf = (id: string) =>
    db.select().from(vendors).where(eq(vendors.id, id)).get()?.directoryVendorId;
  return { db, seat, addVendor, req, list, stored, linkOf };
}

describe("the vendor write limit", () => {
  it("lets an editor make 120 writes a minute across the six routes, then refuses each route", async () => {
    const { seat, addVendor, req, list, stored } = setup();
    const editor = seat();
    addVendor("ven_kept");
    addVendor("ven_listed");
    addVendor("ven_unlisted");
    addVendor("ven_spare");

    const create = () =>
      req(editor, "POST", VENDORS, { name: "Hillside Flowers", category: "florals" });
    const reorder = () =>
      req(editor, "POST", `${VENDORS}/reorder`, {
        status: "researching",
        orderedIds: ["ven_spare", "ven_kept"],
      });
    const patch = () => req(editor, "PATCH", `${VENDORS}/ven_kept`, { notes: "Rang them" });
    const line = () => req(editor, "POST", `${VENDORS}/ven_kept/budget-lines`, { name: "Arch" });
    const remove = (id: string) => req(editor, "DELETE", `${VENDORS}/${id}`);

    const accepted = [await list(editor, "ven_listed")];
    while (accepted.length < 120) {
      const made = await create();
      const { vendor } = (await jsonBody(made)) as { vendor: { id: string } };
      accepted.push(made);
      const rest = [reorder, patch, line, () => remove(vendor.id)];
      for (const write of rest.slice(0, 120 - accepted.length)) accepted.push(await write());
    }
    expect(accepted.filter((res) => res.status >= 300)).toEqual([]);

    const before = stored();
    const refused = [
      await create(),
      await reorder(),
      await patch(),
      await line(),
      await remove("ven_spare"),
      await list(editor, "ven_unlisted"),
    ];

    for (const res of refused) {
      expect(res.status).toBe(429);
      expect(res.headers.get("retry-after")).toBe("60");
      expect(await jsonBody(res)).toEqual(LIMITED);
    }
    expect(stored()).toEqual(before);
  });

  it("lets a person list 10 vendors a minute, and leaves their other writes and other people alone", async () => {
    const { seat, addVendor, req, list, stored, linkOf } = setup();
    const editor = seat();
    const other = seat();
    for (let i = 0; i < 12; i++) addVendor(`ven_${i}`);
    for (let i = 0; i < 10; i++) {
      expect((await list(editor, `ven_${i}`)).status).toBe(200);
    }

    const before = stored();
    const eleventh = await list(editor, "ven_10");

    expect(eleventh.status).toBe(429);
    expect(eleventh.headers.get("retry-after")).toBe("60");
    expect(await jsonBody(eleventh)).toEqual(LIMITED);
    expect(before.emails).toBe(10);
    expect(stored()).toEqual(before);
    expect(linkOf("ven_10")).toBeNull();

    expect((await req(editor, "PATCH", `${VENDORS}/ven_10`, { notes: "Later" })).status).toBe(200);
    expect((await list(other, "ven_11")).status).toBe(200);
  });
});

describe("listing a vendor that has a listing", () => {
  it("refuses the second time: 409, no email and no row", async () => {
    const { seat, addVendor, list, stored } = setup();
    const editor = seat();
    addVendor("ven_once");
    expect((await list(editor, "ven_once")).status).toBe(200);
    const before = stored();

    const second = await list(editor, "ven_once");

    expect(second.status).toBe(409);
    expect(await jsonBody(second)).toEqual(HAS_LISTING);
    expect(before).toMatchObject({ emails: 1, listings: [{}], claims: [{}] });
    expect(stored()).toEqual(before);
  });

  it("refuses a vendor added from the directory", async () => {
    const { seat, addVendor, list, stored } = setup();
    const editor = seat();
    addVendor("ven_added", "dv_live");
    const before = stored();

    const res = await list(editor, "ven_added");

    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual(HAS_LISTING);
    expect(stored()).toEqual(before);
  });

  it("refuses when a rival lists the vendor just before the write", async () => {
    const { db, seat, addVendor, list, stored, linkOf } = setup();
    const editor = seat();
    addVendor("ven_raced");
    const before = stored();
    beforeStatement(db, CLAIMS_VENDOR, () => {
      db.update(vendors)
        .set({ directoryVendorId: "dv_rival" })
        .where(eq(vendors.id, "ven_raced"))
        .run();
    });

    const res = await list(editor, "ven_raced");

    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual(HAS_LISTING);
    expect(linkOf("ven_raced")).toBe("dv_rival");
    const { vendors: _raced, ...rest } = stored();
    expect(before).toMatchObject(rest);
  });

  it("answers 404 when the vendor is deleted just before the write", async () => {
    const { db, seat, addVendor, list, stored } = setup();
    const editor = seat();
    addVendor("ven_gone");
    const before = stored();
    beforeStatement(db, CLAIMS_VENDOR, () => {
      db.delete(vendors).where(eq(vendors.id, "ven_gone")).run();
    });

    const res = await list(editor, "ven_gone");

    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "vendor_not_found" });
    expect(stored()).toEqual({
      ...before,
      vendors: before.vendors.filter((row) => row.id !== "ven_gone"),
    });
  });

  it("keeps a category named twice once", async () => {
    const { seat, addVendor, list, stored } = setup();
    const editor = seat();
    addVendor("ven_twice");

    const res = await list(editor, "ven_twice", ["florals", "venue", "florals"]);

    expect(res.status).toBe(200);
    expect(
      stored()
        .categories.map((row) => row.category)
        .toSorted(),
    ).toEqual(["florals", "venue"]);
  });
});

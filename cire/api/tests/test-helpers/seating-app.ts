import {
  BOOTSTRAP_WEDDING_ID,
  events,
  families,
  guestEvents,
  guests,
  seatingAssignments,
  seatingLayoutBudget,
  seatingPlans,
  seatingTables,
  weddingHosts,
} from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { and, eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { appRequest, setTier } from "../test-helpers";
import type { OsnTestAuth } from "./osn-token";

/** The wedding every seating app here holds. */
export const W = BOOTSTRAP_WEDDING_ID;
/** An editor of {@link W}. */
export const EDITOR = "usr_editor";
/** The reception, with plan {@link PLAN} selected. */
export const REC = "evt_rec";
/** The reception's plan. */
export const PLAN = "spl_rec";
/** Guests invited to the reception, of one household. */
export const GUESTS = ["g_ada", "g_bo", "g_cy"] as const;

const base = `/api/organiser/weddings/${W}`;
/** A table's address. */
export const tablePath = (tableId: string) => `${base}/seating/tables/${tableId}`;
/** The plan's address. */
export const planPath = (planId = PLAN) => `${base}/seating/plans/${planId}`;

function buildDb(): TestDb {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const now = Temporal.Now.instant();
  db.insert(weddingHosts)
    .values({
      id: "whost_editor",
      weddingId: W,
      osnProfileId: EDITOR,
      addedByOsnProfileId: "usr_dev_bootstrap_owner",
      role: "editor",
      createdAt: now,
    })
    .run();
  setTier(db, W, "gold");
  db.insert(events)
    .values({
      id: REC,
      weddingId: W,
      slug: "reception",
      name: "Reception",
      startAt: "2027-03-01T18:00",
      endAt: "",
      timezone: "Australia/Sydney",
      sortOrder: 0,
    })
    .run();
  db.insert(seatingPlans)
    .values({
      id: PLAN,
      weddingId: W,
      eventId: REC,
      name: "Plan 1",
      selected: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(families)
    .values({
      id: "fam_a",
      weddingId: W,
      publicId: "CODE-fam_a",
      familyName: "Alpha",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  GUESTS.forEach((id, sortOrder) => {
    db.insert(guests)
      .values({
        id,
        familyId: "fam_a",
        firstName: id.slice(2),
        lastName: "",
        sortOrder,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(guestEvents).values({ guestId: id, eventId: REC }).run();
  });
  return db;
}

/** A Gold wedding with one plan and three invited guests, behind an app
 *  whose limiters never refuse. */
export function seatingApp(auth: OsnTestAuth) {
  const db = buildDb();
  const roomy = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });
  const app = createApp(db, {
    osnTestKey: auth.key,
    seatingPlanLimiter: roomy(),
    seatingLayoutLimiter: roomy(),
    exportLimiter: roomy(),
    effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
  });
  const send = async (method: string, path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("Content-Type", "application/json");
    headers.set("Authorization", `Bearer ${await auth.sign(EDITOR)}`);
    return appRequest(app, path, { ...init, method, headers });
  };
  const json = (method: string, path: string, body?: unknown) =>
    send(method, path, body === undefined ? {} : { body: JSON.stringify(body) });
  const table = (id: string, capacity = 8) => {
    const now = Temporal.Now.instant();
    db.insert(seatingTables)
      .values({
        id,
        weddingId: W,
        eventId: REC,
        planId: PLAN,
        name: id,
        capacity,
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  };
  const sit = (guestId: string, tableId: string, seat: number | null) =>
    db
      .insert(seatingAssignments)
      .values({
        tableId,
        planId: PLAN,
        eventId: REC,
        guestId,
        seat,
        createdAt: Temporal.Now.instant(),
      })
      .run();
  const seatRows = () =>
    db
      .select()
      .from(seatingAssignments)
      .all()
      .map((row) => `${row.guestId}@${row.tableId}#${row.seat}`)
      .toSorted();
  const tableIds = () =>
    db
      .select({ id: seatingTables.id })
      .from(seatingTables)
      .all()
      .map((row) => row.id)
      .toSorted();
  const spent = () =>
    db
      .select({ spent: seatingLayoutBudget.spent })
      .from(seatingLayoutBudget)
      .where(
        and(
          eq(
            seatingLayoutBudget.day,
            epochMillisecondsToIso(Temporal.Now.instant().epochMilliseconds).slice(0, 10),
          ),
          eq(seatingLayoutBudget.weddingId, W),
        ),
      )
      .get()?.spent ?? 0;
  return { db, app, send, json, table, sit, seatRows, tableIds, spent };
}

/** The `error` of a JSON refusal. */
export const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

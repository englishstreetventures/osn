import { Database } from "bun:sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  directoryVendorCategories,
  directoryVendors,
  emailSuppressions,
  events,
  families,
  guestAccountLinks,
  guestEvents,
  guests,
  hostRsvpNotices,
  imports,
  registryClaims,
  registryContributions,
  registryItems,
  registryRetiredAccounts,
  registrySettings,
  rsvpChanges,
  rsvps,
  runOfShowItems,
  seatingAssignments,
  seatingCopyBudget,
  seatingPlans,
  seatingTables,
  taskAssignees,
  taskTemplateDismissals,
  tasks,
  unlockCodeRedemptions,
  unlockCodes,
  vendorClaims,
  vendorEnquiries,
  vendors,
  weddingFaqs,
  platformSales,
  realtimeSubscribeBudget,
  weddingEntitlements,
  weddingHosts,
  weddingInviteCustomisations,
  weddings,
  platformRefunds,
  weddingUpgradePurchases,
  BOOTSTRAP_WEDDING_ID,
} from "@cire/db";
import { hashRecoveryCode } from "@shared/crypto/recovery";
import { insertManyViaJsonEach, jsonEachIn } from "@shared/db-utils";
import { EmailService, type SendEmailInput } from "@shared/email";
import { and, asc, count, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { Cause, Effect, Exit, Layer, Option } from "effect";
import { Miniflare } from "miniflare";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";
import {
  createSessionRoutedClient,
  D1_SESSION_CONSTRAINT,
  runInD1Session,
  withD1Session,
} from "../../src/db/d1-session";
import { EffectDbService, effectDbFor } from "../../src/db/effect-handle";
import { commitBatch, createD1Db, DbService, driverErrorText } from "../../src/db/index";
import type { Db } from "../../src/db/index";
import { DDL } from "../../src/db/setup";
import { CHECKLIST_TEMPLATES } from "../../src/lib/checklist-templates";
import { decodeEnquiryCursor, type EnquiryCursor } from "../../src/lib/enquiry-page";
import { isDirectoryDuplicate } from "../../src/routes/vendor-directory";
import type { ImportPlan } from "../../src/schemas/import";
import { INVITE_IMAGE_SLOTS } from "../../src/schemas/invite";
import { FAQ_LIMITS } from "../../src/schemas/invite-faq";
import { PLUS_ONE_NAME_MAX, PLUS_ONE_REMOVALS_MAX } from "../../src/schemas/plus-one";
import { MAX_PLANS_PER_EVENT } from "../../src/schemas/seating";
import { accountErasureService } from "../../src/services/account-erasure";
import { AccountLinkConflict, accountLinkService } from "../../src/services/account-link";
import { type AssetsBucket, assetReconcileService } from "../../src/services/asset-reconcile";
import {
  ChangeConflict,
  claimChanges,
  commitClaimStatement,
  headRevision,
} from "../../src/services/changes";
import { type AccountLinkGate, claimService } from "../../src/services/claim";
import {
  ClaimInvalid,
  createDirectoryService,
  OrgAlreadyHasListing,
} from "../../src/services/directory";
import { hashGuestEmail } from "../../src/services/email-suppression";
import { createEnquiryService, listingEnquiriesQuery } from "../../src/services/enquiries";
import { giftExportService } from "../../src/services/gift-export";
import { guestEmailService } from "../../src/services/guest-email";
import { hostsService, MAX_HOSTS_PER_WEDDING } from "../../src/services/hosts";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { inviteService, SLOT_COLUMNS } from "../../src/services/invite";
import { FaqLimitReached, inviteFaqService } from "../../src/services/invite-faq";
import { maintenanceSweeps } from "../../src/services/maintenance-sweeps";
import { organiserSessionService } from "../../src/services/organiser-session";
import { plusOneService } from "../../src/services/plus-one";
import { RECONCILE_GRACE_MS } from "../../src/services/r2-reconcile";
import { spendRealtimeSubscribe } from "../../src/services/realtime";
import {
  registryGuestService,
  registryService,
  SettingsChanged,
  StripeAlreadyConnected,
} from "../../src/services/registry";
import {
  type GiftSummary,
  type GiftSummaryNotice,
  GIFT_SUMMARY_MAX_LISTED,
  MAX_LISTED_GIFTS_PER_SWEEP,
  MAX_WEDDINGS_PER_SWEEP,
  packGiftSummaries,
  retentionService,
} from "../../src/services/retention";
import { rsvpService } from "../../src/services/rsvp";
import { rsvpChangeService } from "../../src/services/rsvp-changes";
import { rsvpDigestService } from "../../src/services/rsvp-digest";
import { rsvpExportService } from "../../src/services/rsvp-export";
import { runSheetService } from "../../src/services/run-sheet";
import {
  SeatingPlanLimit,
  SeatingPlanNotFound,
  SeatingTableFull,
  SeatingTableNotFound,
  seatingLoss,
  seatingService,
} from "../../src/services/seating";
import {
  SHEET_LIST_LIMITS,
  sheetReconcileService,
  type SheetsBucket,
} from "../../src/services/sheet-reconcile";
import type { StripeClient } from "../../src/services/stripe";
import { tableExportService } from "../../src/services/table-export";
import { taskTemplatesService } from "../../src/services/task-templates";
import { tasksService } from "../../src/services/tasks";
import { BASE_GUEST_CAP, TIER_PEOPLE_LIMIT, tierService } from "../../src/services/tiers";
import { unlockCodeService } from "../../src/services/unlock-codes";
import { createUpgradeCatalogue } from "../../src/services/upgrade-catalogue";
import { createUpgradeService } from "../../src/services/upgrades";
import { vendorsService } from "../../src/services/vendors";
import { weddingLifecycleService } from "../../src/services/wedding-lifecycle";
import {
  CurrencyLockedByCashGifts,
  weddingSettingsService,
} from "../../src/services/wedding-settings";
import { captureLogs } from "../test-helpers/capture-logs";
import { ddlStatements } from "../test-helpers/ddl-statements";
import {
  fullWeddingKeys,
  fullWeddingStatements,
  WEDDING_CHILD_TABLES,
} from "../test-helpers/full-wedding";
import { ownerSeat } from "../test-helpers/wedding";

// Integration tests against a REAL (workerd-backed) D1 database via Miniflare.
// The rest of the suite runs on synchronous bun:sqlite; these exercise the
// ASYNCHRONOUS D1 driver path that production actually uses — the `dbQuery`
// bridge, awaited writes, and the `db.batch([...])` branch of `applyImport`
// (which bun:sqlite cannot reach). This is the only coverage of that path.

// Schema setup and FK-ordered truncation are inherently sequential here.
/* eslint-disable no-await-in-loop */

// The migrations written after the baseline, which dev and production apply
// after the long-lived chain.
const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations");
// The chain dev and production ran: the previous baseline and every migration
// a squash moved out after it.
const LONG_LIVED_DIR = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "db",
  "migrations-archive",
  "long-lived",
);
// The live baseline already contains every migration named below, so their
// data statements are read from the archive, where each one still stands alone.
const ARCHIVE_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations-archive");
const MIGRATION_0063 = "0063_invite_section_visibility.sql";
const MIGRATION_0065 = "0065_invite_sections_switched_on.sql";
const MIGRATION_0073 = "0073_wedding_tiers.sql";
const MIGRATION_0076 = "0076_wedding_owners.sql";
// Long-lived migrations, read from LONG_LIVED_DIR.
const MIGRATION_0091 = "0091_task_assignees.sql";
const MIGRATION_TASK_RUN_TIME = "20261021153838_task_run_time.sql";
const MIGRATION_SEATING_PLANS = "20261026040620_seating_plans.sql";
const MIGRATION_CONTRIBUTION_CURRENCY = "20261106023546_contribution_currency_check.sql";
const MIGRATION_GIFT_ACCOUNT = "20261118180052_gifts_keep_their_account.sql";

/**
 * A migration file as the statements wrangler would send: split on drizzle's
 * breakpoint marker, comment lines dropped. Every chunk of the long-lived chain, and
 * of each archived file named above, holds one statement, and D1's `prepare`
 * takes exactly one. Archived files before 0058 do not all keep to that.
 */
function fileStatements(file: string, dir: string = ARCHIVE_DIR): readonly string[] {
  return migrationStatements(readFileSync(join(dir, file), "utf8"));
}

/**
 * Every table and index the migration files at `paths` (in that order) leave
 * behind on bun:sqlite, in creation order, tables first: each the SQL SQLite
 * stored for it, one statement apiece.
 */
function sqliteSchemaStatements(
  paths: readonly string[],
): Array<{ type: string; name: string; sql: string }> {
  const db = new Database(":memory:");
  try {
    db.exec("PRAGMA foreign_keys = ON;");
    for (const path of paths) db.exec(readFileSync(path, "utf8"));
    const objects = db
      .query(
        "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
      )
      .all() as Array<{ type: string; name: string; sql: string }>;
    return [
      ...objects.filter((o) => o.type === "table"),
      ...objects.filter((o) => o.type !== "table"),
    ];
  } finally {
    db.close();
  }
}

/** {@link sqliteSchemaStatements}, as sorted text to compare D1 against. */
function sqliteStoredSchema(paths: readonly string[]): string[] {
  return sqliteSchemaStatements(paths)
    .map((o) => `${o.type} ${o.name}: ${o.sql}`)
    .toSorted();
}

const PUBLIC_ID = "TESTFAM-AA01";
const FAMILY_ID = "fam1";
const EVENT_A = "evt_a";
const EVENT_B = "evt_b";
const GUEST_1 = "g1";
const GUEST_2 = "g2";

let mf: Miniflare;
let d1: D1Database;
let db: Db;

// Booting workerd (which backs Miniflare's D1) is a cold-start the first time a
// CI runner touches it: spawning the runtime + opening the loopback socket can
// take several seconds on a fresh, network-constrained GitHub Actions box. bun's
// DEFAULT per-hook timeout is 5_000ms, so a slow boot makes the `beforeAll`
// (or a `beforeEach` issuing the first real D1 round-trip) blow past it — bun
// then fails the hook AND tears the suite down, at which point the still-pending
// workerd D1 call lands on a now-disposed ("poisoned") stub and surfaces as
// "Unhandled error between tests", failing the whole `bun test` run. Locally the
// runtime is warm so the hooks finish in ~400ms and never trip the limit; this
// is the CI-only flake.
//
// The same 5_000ms default applies per TEST, and the bodies here are not cheap:
// every statement is a real round-trip over workerd's loopback socket, so a test
// that seeds 51 events one at a time takes ~6-9s on a CI box against ~0.4s
// locally. A test that times out tears the suite down the same way: the 51-pair
// test timing out at 5_000ms leaves the next test to fail on the poisoned stub.
// So the budget covers hooks and tests alike: nothing Miniflare-backed races the
// default.
const MF_TIMEOUT_MS = 30_000;

// The exports run on the Effect handle over the same Miniflare binding the promise handle uses.
const runEffect = <A, E>(eff: Effect.Effect<A, E, EffectDbService>): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provideService(EffectDbService, effectDbFor(d1, "fetch"))));

const run = <A, E>(eff: Effect.Effect<A, E, DbService>): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));

/** A deployment that takes money gifts: what the settings' reason is judged on. */
const PAYING_SITE = { takesPayments: true } as const;

async function seed(): Promise<void> {
  const now = new Date();
  await db.insert(weddings).values({
    id: BOOTSTRAP_WEDDING_ID,
    slug: "w",
    displayName: "W",
    createdAt: now,
    updatedAt: now,
  });
  // Seated a minute back, so a change made during a test is after the seat.
  await db
    .insert(weddingHosts)
    .values(ownerSeat(BOOTSTRAP_WEDDING_ID, "usr_test", new Date(now.getTime() - 60_000)));
  await db.insert(events).values([
    {
      id: EVENT_A,
      weddingId: BOOTSTRAP_WEDDING_ID,
      slug: "ceremony",
      name: "Ceremony",
      description: "",
      startAt: "",
      endAt: "",
      timezone: "",
      sortOrder: 0,
    },
    {
      id: EVENT_B,
      weddingId: BOOTSTRAP_WEDDING_ID,
      slug: "reception",
      name: "Reception",
      description: "",
      startAt: "",
      endAt: "",
      timezone: "",
      sortOrder: 1,
    },
  ]);
  await db.insert(families).values({
    id: FAMILY_ID,
    weddingId: BOOTSTRAP_WEDDING_ID,
    publicId: PUBLIC_ID,
    familyName: "Test",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(guests).values([
    {
      id: GUEST_1,
      familyId: FAMILY_ID,
      firstName: "Alice",
      lastName: "Test",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: GUEST_2,
      familyId: FAMILY_ID,
      firstName: "Bob",
      lastName: "Test",
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
  ]);
  await db.insert(guestEvents).values([
    { guestId: GUEST_1, eventId: EVENT_A },
    { guestId: GUEST_1, eventId: EVENT_B },
    { guestId: GUEST_2, eventId: EVENT_A },
  ]);
}

/** `n` more guests on the seeded wedding, in a household `fam_fill`. */
async function fillGuests(n: number): Promise<void> {
  const now = new Date();
  await db.insert(families).values({
    id: "fam_fill",
    weddingId: BOOTSTRAP_WEDDING_ID,
    publicId: "FILL-0001",
    familyName: "Filler",
    createdAt: now,
    updatedAt: now,
  });
  const filler = Array.from({ length: n }, (_, i) => ({
    id: `g_fill_${i}`,
    familyId: "fam_fill",
    firstName: `Filler${i}`,
    createdAt: now,
    updatedAt: now,
  }));
  // Under D1's 100-parameter statement limit.
  for (let i = 0; i < filler.length; i += 10) {
    await db.insert(guests).values(filler.slice(i, i + 10));
  }
}

async function realGuestTotal(): Promise<number> {
  const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(guests);
  return n;
}

function importPlan(parts: Partial<ImportPlan>): ImportPlan {
  return {
    eventCreates: [],
    eventUpdates: [],
    eventRemoves: [],
    familyCreates: [],
    familyUpdates: [],
    familyRemoves: [],
    guestCreates: [],
    guestUpdates: [],
    guestRemoves: [],
    eventLinkCreates: [],
    eventLinkRemoves: [],
    warnings: [],
    ...parts,
  };
}

/**
 * A handle on the same D1 database whose first `batch()` waits while each of
 * `inviters` names a plus-one through the real service: households writing
 * between a caller's reads and its first batch.
 */
function namingBeforeFirstBatch(inviters: readonly string[]): Db {
  let named = false;
  return createD1Db({
    prepare: (query) => d1.prepare(query),
    batch: async (statements) => {
      if (!named) {
        named = true;
        for (const inviter of inviters) {
          await run(
            plusOneService.save(FAMILY_ID, inviter, { firstName: `Plus ${inviter}`, lastName: "" }),
          );
        }
      }
      return d1.batch(statements);
    },
  });
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
  });
  d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
  // Apply the schema statement-by-statement — D1's `exec` splits on newlines,
  // which breaks multi-line CREATE TABLEs, so prepare/run each full statement.
  for (const stmt of ddlStatements(DDL)) {
    await d1.prepare(stmt).run();
  }
  // Over the session-routing shim, exactly as `index.ts` builds it, so every
  // service test in this file exercises the production client path rather than
  // a raw binding the deployed Worker never uses. With no session in scope the
  // shim delegates straight to `d1`, which is the point: the shim has to be
  // transparent to all of this.
  db = createD1Db(createSessionRoutedClient(d1, "fetch"));
}, MF_TIMEOUT_MS);

afterAll(async () => {
  // `dispose()` poisons every D1 stub this instance handed out — only call it
  // once the suite is fully done so no in-flight query can resolve against a
  // dead stub. (All hooks/tests above `await` their D1 ops, so nothing is
  // pending here; this stays defensive in case that ever changes.)
  await mf?.dispose();
}, MF_TIMEOUT_MS);

beforeEach(async () => {
  // FK-safe truncate, then reseed — keeps each test isolated on the shared D1.
  for (const table of [
    vendorClaims,
    vendors,
    directoryVendorCategories,
    directoryVendors,
    rsvpChanges,
    hostRsvpNotices,
    rsvps,
    seatingAssignments,
    seatingTables,
    runOfShowItems,
    seatingPlans,
    seatingCopyBudget,
    guestEvents,
    guests,
    families,
    events,
    taskTemplateDismissals,
    taskAssignees,
    tasks,
    registrySettings,
    weddingFaqs,
    platformSales,
    unlockCodeRedemptions,
    // Outside the wedding cascade, so a code left here would carry its hash
    // and its spent uses into the next test.
    unlockCodes,
    weddings,
  ]) {
    await db.delete(table);
  }
  await seed();
}, MF_TIMEOUT_MS);

describe("cire/api over real D1 (Miniflare)", () => {
  it(
    "claim.lookup gives the same answer inside a D1 session",
    async () => {
      // The deployed shape: the whole dispatch runs inside one session, so a
      // multi-read service call has its reads routed to the session rather than
      // the binding. Nothing about the result may change.
      const res = await runInD1Session(d1, () => run(claimService.lookup(PUBLIC_ID)));
      expect(res.familyId).toBe(FAMILY_ID);
      expect(res.members).toHaveLength(2);
      expect(res.events.map((e) => e.name).toSorted()).toEqual(["Ceremony", "Reception"]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "claim.lookup reads the account-link state over D1, every query inside the session",
    async () => {
      const now = new Date();
      await db.insert(guestAccountLinks).values({
        id: "gal_d1",
        guestId: GUEST_2,
        familyId: FAMILY_ID,
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnAccountId: "acc_d1",
        osnProfileId: "usr_d1",
        linkedAt: now,
        updatedAt: now,
      });
      const { token } = await run(
        organiserSessionService.create({
          osnProfileId: "usr_d1",
          osnSub: "pw_usr_d1",
          email: null,
          handle: null,
          displayName: null,
          avatarUrl: null,
        }),
      );

      // Record where every query goes: the session, or the raw binding the
      // routed client falls back to when a query escapes the request's context.
      const onBinding: string[] = [];
      const inSession: string[] = [];
      const fallback: Pick<D1Database, "prepare" | "batch"> = {
        prepare: (query) => {
          onBinding.push(query);
          return d1.prepare(query);
        },
        batch: (statements) => d1.batch(statements),
      };
      const raw = d1.withSession(D1_SESSION_CONSTRAINT);
      const session: Pick<D1Database, "prepare" | "batch"> = {
        prepare: (query) => {
          inSession.push(query);
          return raw.prepare(query);
        },
        batch: (statements) => raw.batch(statements),
      };
      const routed = createD1Db(createSessionRoutedClient(fallback, "fetch"));

      // The flag answers after a timer, as a payload refresh from the CDN would,
      // so the link reads start from a resumed fiber rather than in step.
      const gate: AccountLinkGate = {
        enabledFor: () => new Promise((resolve) => setTimeout(() => resolve(true), 20)),
        osnSessionToken: token,
      };
      const res = await withD1Session(session, () =>
        Effect.runPromise(
          claimService.lookup(PUBLIC_ID, gate).pipe(Effect.provideService(DbService, routed)),
        ),
      );

      expect(res.accountLink).toEqual({ enabled: true, signedIn: true, linkedGuestIds: [GUEST_2] });
      expect(res.members).toHaveLength(2);
      expect(inSession.some((q) => q.includes("guest_account_links"))).toBe(true);
      expect(inSession.some((q) => q.includes("organiser_sessions"))).toBe(true);
      expect(onBinding).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "claim.lookup never holds the events read for the account-linking flag",
    async () => {
      const inSession: string[] = [];
      const raw = d1.withSession(D1_SESSION_CONSTRAINT);
      const session: Pick<D1Database, "prepare" | "batch"> = {
        prepare: (query) => {
          inSession.push(query);
          return raw.prepare(query);
        },
        batch: (statements) => raw.batch(statements),
      };
      const routed = createD1Db(createSessionRoutedClient(d1, "fetch"));
      const eventsRead = () => inSession.some((q) => q.includes('from "events"'));

      // The flag answers only once the invite's events read has gone out. If
      // the account-link branch sat ahead of that read, the flag would never
      // answer in time and the payload would report linking off.
      const gate: AccountLinkGate = {
        enabledFor: () =>
          new Promise((resolve) => {
            let polls = 0;
            const poll = () => {
              if (eventsRead()) return resolve(true);
              if (++polls > 200) return resolve(false);
              setTimeout(poll, 5);
            };
            poll();
          }),
        osnSessionToken: null,
      };
      const res = await withD1Session(session, () =>
        Effect.runPromise(
          claimService.lookup(PUBLIC_ID, gate).pipe(Effect.provideService(DbService, routed)),
        ),
      );

      expect(eventsRead()).toBe(true);
      expect(res.accountLink).toEqual({ enabled: true, signedIn: false, linkedGuestIds: [] });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "D1 refuses a vendor status outside the pipeline",
    async () => {
      // The trigger fires before the foreign-key check, so no wedding is needed.
      let refused = "accepted";
      try {
        await d1
          .prepare(
            "INSERT INTO vendors (id, wedding_id, name, category, status, sort_order, created_at, updated_at) VALUES ('ven_bad', 'wed_none', 'X', 'florals', 'maybe', 0, 1, 1)",
          )
          .run();
      } catch (error) {
        refused = String(error);
      }
      expect(refused).toContain("vendor status is not a pipeline stage");
    },
    MF_TIMEOUT_MS,
  );

  it(
    "D1 refuses a group gift that is not a cash fund with a target",
    async () => {
      const columns =
        "INSERT INTO registry_items (id, wedding_id, kind, title, allow_partial, target_minor, sort_order, created_at, updated_at)";
      const attempt = async (statement: string): Promise<string> => {
        try {
          await d1.prepare(statement).run();
          return "accepted";
        } catch (error) {
          return String(error);
        }
      };
      const REFUSED = "a group gift is a cash fund with a target";
      // A gift to reserve, a fund with no target, and a flag that is no flag.
      expect(
        await attempt(
          `${columns} VALUES ('reg_gg_product', '${BOOTSTRAP_WEDDING_ID}', 'product', 'Pan', 1, 1000, 90, 1, 1)`,
        ),
      ).toContain(REFUSED);
      expect(
        await attempt(
          `${columns} VALUES ('reg_gg_untargeted', '${BOOTSTRAP_WEDDING_ID}', 'cash_fund', 'Sofa', 1, NULL, 91, 1, 1)`,
        ),
      ).toContain(REFUSED);
      expect(
        await attempt(
          `${columns} VALUES ('reg_gg_flag', '${BOOTSTRAP_WEDDING_ID}', 'cash_fund', 'Sofa', 2, 1000, 92, 1, 1)`,
        ),
      ).toContain(REFUSED);
      // A group gift as the service writes it, and a plain fund with no goal.
      expect(
        await attempt(
          `${columns} VALUES ('reg_gg_ok', '${BOOTSTRAP_WEDDING_ID}', 'cash_fund', 'Sofa', 1, 1000, 93, 1, 1)`,
        ),
      ).toBe("accepted");
      expect(
        await attempt(
          `${columns} VALUES ('reg_gg_fund', '${BOOTSTRAP_WEDDING_ID}', 'cash_fund', 'Trip', 0, NULL, 94, 1, 1)`,
        ),
      ).toBe("accepted");
      // An update of each column the update trigger watches is refused when it
      // leaves the wrong shape: clearing a group gift's target, turning it into
      // a gift to reserve, flagging a fund with no target, or a flag that is no
      // flag. A plain fund's goal may still be cleared.
      expect(
        await attempt("UPDATE registry_items SET target_minor = NULL WHERE id = 'reg_gg_ok'"),
      ).toContain(REFUSED);
      expect(
        await attempt("UPDATE registry_items SET kind = 'product' WHERE id = 'reg_gg_ok'"),
      ).toContain(REFUSED);
      expect(
        await attempt("UPDATE registry_items SET allow_partial = 1 WHERE id = 'reg_gg_fund'"),
      ).toContain(REFUSED);
      expect(
        await attempt("UPDATE registry_items SET allow_partial = 2 WHERE id = 'reg_gg_ok'"),
      ).toContain(REFUSED);
      expect(
        await attempt(
          "UPDATE registry_items SET target_minor = NULL, title = 'Trip away' WHERE id = 'reg_gg_fund'",
        ),
      ).toBe("accepted");
      const kept = await d1
        .prepare(
          "SELECT id, kind, allow_partial, target_minor FROM registry_items WHERE id IN ('reg_gg_ok', 'reg_gg_fund') ORDER BY id",
        )
        .all<{ id: string; kind: string; allow_partial: number; target_minor: number | null }>();
      expect(kept.results).toEqual([
        { id: "reg_gg_fund", kind: "cash_fund", allow_partial: 0, target_minor: null },
        { id: "reg_gg_ok", kind: "cash_fund", allow_partial: 1, target_minor: 1000 },
      ]);
      await d1.prepare("DELETE FROM registry_items WHERE id IN ('reg_gg_ok', 'reg_gg_fund')").run();
    },
    MF_TIMEOUT_MS,
  );

  it(
    "claim.lookup fails for an unknown code",
    async () => {
      const error = await run(Effect.flip(claimService.lookup("NOPE-0000")));
      expect(error._tag).toBe("InvalidCredentials");
    },
    MF_TIMEOUT_MS,
  );

  it(
    "submitRsvp upserts over async D1 (insert then in-place update)",
    async () => {
      await run(
        rsvpService.submitRsvp({
          guestId: GUEST_1,
          eventId: EVENT_A,
          status: "attending",
          dietary: "none",
          dietaryPresets: [],
          dietaryConsent: false,
        }),
      );
      let rows = await run(rsvpService.getRsvpsForFamily(FAMILY_ID));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ guestId: GUEST_1, eventId: EVENT_A, status: "attending" });

      // Same (guest, event) conflict target → updates the row in place, no dup.
      await run(
        rsvpService.submitRsvp({
          guestId: GUEST_1,
          eventId: EVENT_A,
          status: "declined",
          dietary: "veg",
          dietaryPresets: [],
          dietaryConsent: false,
        }),
      );
      rows = await run(rsvpService.getRsvpsForFamily(FAMILY_ID));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: "declined", dietary: "veg" });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "submitRsvpIfNamed inserts, updates and refuses over async D1",
    async () => {
      const reply = {
        guestId: GUEST_1,
        eventId: EVENT_A,
        status: "attending" as const,
        dietary: "",
        dietaryPresets: ["vegan" as const],
        dietaryConsent: true,
        consentSource: "organiser_attested" as const,
        recordedByOsnProfileId: "usr_d1_organiser",
      };
      const stored = () =>
        db
          .select({
            status: rsvps.status,
            at: rsvps.dietaryConsentAt,
            createdAt: rsvps.createdAt,
            attestedBy: rsvps.dietaryAttestedByOsnProfileId,
          })
          .from(rsvps)
          .where(eq(rsvps.guestId, GUEST_1));

      // Inserted: the INSERT … SELECT … WHERE parses and binds on D1, and
      // the hand-encoded timestamps read back as the dates they were.
      const before = Date.now() - 1000;
      expect(await run(rsvpService.submitRsvpIfNamed(reply, "Alice Test"))).toBe(true);
      let rows = await stored();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.attestedBy).toBe("usr_d1_organiser");
      expect(rows[0]?.createdAt.getTime()).toBeGreaterThanOrEqual(before);
      expect(rows[0]?.at?.getTime()).toBe(rows[0]?.createdAt.getTime());

      // Conflict-updated in place.
      expect(
        await run(rsvpService.submitRsvpIfNamed({ ...reply, status: "maybe" }, "Alice Test")),
      ).toBe(true);
      rows = await stored();
      expect(rows.map((r) => r.status)).toEqual(["maybe"]);

      // Refused: the row carries another name, so nothing is written.
      expect(
        await run(rsvpService.submitRsvpIfNamed({ ...reply, status: "declined" }, "Alex Test")),
      ).toBe(false);
      rows = await stored();
      expect(rows.map((r) => r.status)).toEqual(["maybe"]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "of two change claims at the same head on D1, one takes the wedding",
    async () => {
      const first = await run(claimChanges(BOOTSTRAP_WEDDING_ID, "0"));
      expect(first.rev).toBe(0);
      const second = await run(Effect.flip(claimChanges(BOOTSTRAP_WEDDING_ID, "0")));
      expect(second).toBeInstanceOf(ChangeConflict);
      expect(second.reason).toBe("in_progress");
    },
    MF_TIMEOUT_MS,
  );

  it(
    "a change whose claim was taken from it rolls back its final batch on D1",
    async () => {
      const claim = await run(claimChanges(BOOTSTRAP_WEDDING_ID, "0"));
      await db
        .update(weddings)
        .set({ changeClaim: "someone-else" })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));
      const plan: ImportPlan = {
        eventCreates: [],
        eventUpdates: [],
        eventRemoves: [],
        familyCreates: [{ id: "fam_lost", publicId: "LOSTFAM-CC03", familyName: "Lost" }],
        familyUpdates: [],
        familyRemoves: [],
        guestCreates: [],
        guestUpdates: [],
        guestRemoves: [],
        eventLinkCreates: [],
        eventLinkRemoves: [],
        warnings: [],
      };

      const failure = await run(
        Effect.flip(
          applyImport("imp_lost", plan, BOOTSTRAP_WEDDING_ID, [commitClaimStatement(db, claim)]),
        ),
      );
      expect(failure._tag).toBe("ImportError");
      // The household rode in the same batch as the failed commit statement.
      expect(await db.select().from(families).where(eq(families.id, "fam_lost"))).toHaveLength(0);
      const [row] = await db
        .select({ rev: weddings.changeRev, claim: weddings.changeClaim })
        .from(weddings)
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));
      expect(row).toEqual({ rev: 0, claim: "someone-else" });

      // Held by its own token, the same statement commits and moves the head.
      await db
        .update(weddings)
        .set({ changeClaim: claim.token })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));
      await run(
        applyImport("imp_kept", plan, BOOTSTRAP_WEDDING_ID, [commitClaimStatement(db, claim)]),
      );
      expect(await db.select().from(families).where(eq(families.id, "fam_lost"))).toHaveLength(1);
      expect(await run(headRevision(BOOTSTRAP_WEDDING_ID))).toBe("1");
    },
    MF_TIMEOUT_MS,
  );

  it(
    "applyImport commits a write set via the D1 batch path",
    async () => {
      const newEventId = "evt_new";
      const newFamilyId = "fam_new";
      const newGuestId = "g_new";
      const plan: ImportPlan = {
        eventCreates: [
          {
            id: newEventId,
            event: {
              name: "Mehndi",
              startAt: "2026-11-22T10:00",
              endAt: "2026-11-22T14:00",
              timezone: "Australia/Sydney",
              venueName: "Hall",
              address: null,
              dressCodeDescription: null,
              dressCodePalette: [],
              pinterestUrl: null,
              mapsUrl: null,
              sortOrder: 2,
            },
          },
        ],
        eventUpdates: [],
        eventRemoves: [],
        familyCreates: [{ id: newFamilyId, publicId: "NEWFAM-BB02", familyName: "New" }],
        familyUpdates: [],
        familyRemoves: [],
        guestCreates: [
          {
            id: newGuestId,
            familyId: newFamilyId,
            firstName: "Carol",
            lastName: "New",
            nickname: null,
            sortOrder: 0,
          },
        ],
        guestUpdates: [],
        guestRemoves: [],
        eventLinkCreates: [{ guestId: newGuestId, eventId: newEventId }],
        eventLinkRemoves: [],
        warnings: [],
      };

      const summary = await run(applyImport("imp_test", plan, BOOTSTRAP_WEDDING_ID));
      expect(summary).toMatchObject({ eventsCreated: 1, familiesCreated: 1, guestsCreated: 1 });

      expect(await db.select().from(events).where(eq(events.id, newEventId))).toHaveLength(1);
      expect(await db.select().from(families).where(eq(families.id, newFamilyId))).toHaveLength(1);
      expect(
        await db.select().from(guestEvents).where(eq(guestEvents.guestId, newGuestId)),
      ).toHaveLength(1);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "applyImport batch is atomic — a mid-batch constraint violation persists nothing",
    async () => {
      // Two family creates share a publicId; the second trips the UNIQUE index.
      // On D1 the whole batch is one transaction, so NEITHER row may survive.
      const plan: ImportPlan = {
        eventCreates: [],
        eventUpdates: [],
        eventRemoves: [],
        familyCreates: [
          { id: "fam_x", publicId: "DUP-CODE", familyName: "X" },
          { id: "fam_y", publicId: "DUP-CODE", familyName: "Y" },
        ],
        familyUpdates: [],
        familyRemoves: [],
        guestCreates: [],
        guestUpdates: [],
        guestRemoves: [],
        eventLinkCreates: [],
        eventLinkRemoves: [],
        warnings: [],
      };

      await expect(run(applyImport("imp_dup", plan, BOOTSTRAP_WEDDING_ID))).rejects.toThrow();
      expect(await db.select().from(families).where(eq(families.id, "fam_x"))).toHaveLength(0);
      expect(await db.select().from(families).where(eq(families.id, "fam_y"))).toHaveLength(0);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "guest email removal is atomic — a failed address clear leaves no opt-out behind",
    async () => {
      // An address the hosts added, the only kind whose removal writes an
      // opt-out: with a guest's own the insert writes nothing to roll back.
      const address = "alice@example.test";
      await db
        .update(guests)
        .set({
          email: address,
          emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, address),
          emailSource: "organiser_attested",
        })
        .where(eq(guests.id, GUEST_1));
      const seat = {
        guestId: GUEST_1,
        weddingId: BOOTSTRAP_WEDDING_ID,
        email: address,
        rsvpClosed: false,
        optOuts: 0,
      };

      // The opt-out insert runs first; failing the guests update must take it down too.
      await d1
        .prepare(
          "CREATE TRIGGER fail_guest_email_clear BEFORE UPDATE OF email ON guests BEGIN SELECT RAISE(ABORT, 'boom'); END",
        )
        .run();
      try {
        const exit = await run(Effect.exit(guestEmailService.removeOwn(seat)));
        expect(Exit.isFailure(exit)).toBe(true);
        const [row] = await db
          .select({ email: guests.email })
          .from(guests)
          .where(eq(guests.id, GUEST_1));
        expect(row?.email).toBe(address);
        expect(await db.select().from(emailSuppressions)).toEqual([]);
      } finally {
        // beforeEach clears rows, not triggers.
        await d1.prepare("DROP TRIGGER IF EXISTS fail_guest_email_clear").run();
      }
    },
    MF_TIMEOUT_MS,
  );

  it("a guest's link removal clears the signed-in mark and deletes the link together or not at all, on D1", async () => {
    const now = new Date();
    await db.insert(guestAccountLinks).values({
      id: "gal_d1_rm",
      guestId: GUEST_1,
      familyId: FAMILY_ID,
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnAccountId: "acc_d1_rm",
      osnProfileId: "usr_d1_rm",
      linkedAt: now,
      updatedAt: now,
    });
    await db.insert(rsvps).values({
      id: "rsvp_d1_rm",
      guestId: GUEST_1,
      eventId: EVENT_A,
      status: "attending",
      submittedByGuestId: GUEST_1,
      submittedViaLink: true,
      createdAt: now,
    });
    const state = async () => ({
      viaLink: (
        await db
          .select({ viaLink: rsvps.submittedViaLink })
          .from(rsvps)
          .where(eq(rsvps.id, "rsvp_d1_rm"))
      )[0]?.viaLink,
      links: (await db.select({ id: guestAccountLinks.id }).from(guestAccountLinks)).length,
    });
    const removal = accountLinkService.removeForAccount({
      accountId: "acc_d1_rm",
      profileIds: ["usr_d1_rm"],
    });

    // The mark's clear runs first; failing the link delete must take it down too.
    await d1
      .prepare(
        "CREATE TRIGGER fail_link_delete BEFORE DELETE ON guest_account_links BEGIN SELECT RAISE(ABORT, 'boom'); END",
      )
      .run();
    try {
      const exit = await run(Effect.exit(removal));
      expect(Exit.isFailure(exit)).toBe(true);
      expect(await state()).toEqual({ viaLink: true, links: 1 });
    } finally {
      // beforeEach clears rows, not triggers.
      await d1.prepare("DROP TRIGGER IF EXISTS fail_link_delete").run();
    }

    expect(await run(removal)).toEqual({ removedLinks: 1, clearedReplies: 1 });
    expect(await state()).toEqual({ viaLink: false, links: 0 });
  });

  it("F39: unlinking a seat clears the signed-in mark and deletes the link together or not at all, on D1", async () => {
    const now = new Date();
    await db.insert(guestAccountLinks).values({
      id: "gal_d1_unlink",
      guestId: GUEST_1,
      familyId: FAMILY_ID,
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnAccountId: "acc_d1_unlink",
      osnProfileId: "usr_d1_unlink",
      linkedAt: now,
      updatedAt: now,
    });
    await db.insert(rsvps).values({
      id: "rsvp_d1_unlink",
      guestId: GUEST_1,
      eventId: EVENT_A,
      status: "attending",
      submittedByGuestId: GUEST_1,
      submittedViaLink: true,
      createdAt: now,
    });
    const state = async () => ({
      viaLink: (
        await db
          .select({ viaLink: rsvps.submittedViaLink })
          .from(rsvps)
          .where(eq(rsvps.id, "rsvp_d1_unlink"))
      )[0]?.viaLink,
      links: (await db.select({ id: guestAccountLinks.id }).from(guestAccountLinks)).length,
    });
    const unlink = accountLinkService.unlink({
      familyId: FAMILY_ID,
      guestId: GUEST_1,
      osnAccountId: "acc_d1_unlink",
    });

    // The mark's clear runs first; failing the link delete must take it down too.
    await d1
      .prepare(
        "CREATE TRIGGER fail_link_delete BEFORE DELETE ON guest_account_links BEGIN SELECT RAISE(ABORT, 'boom'); END",
      )
      .run();
    try {
      const exit = await run(Effect.exit(unlink));
      expect(Exit.isFailure(exit)).toBe(true);
      expect(await state()).toEqual({ viaLink: true, links: 1 });
    } finally {
      // beforeEach clears rows, not triggers.
      await d1.prepare("DROP TRIGGER IF EXISTS fail_link_delete").run();
    }

    await run(unlink);
    expect(await state()).toEqual({ viaLink: false, links: 0 });
  });

  it(
    "guest email save is atomic — a failed opt-out delete keeps the old address and records no correction",
    async () => {
      const oldAddress = "old@example.test";
      const newAddress = "new@example.test";
      const newHash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, newAddress);
      // The hosts added the old address, so the batch first records it as
      // corrected away; the failure must take that row down too.
      await db
        .update(guests)
        .set({
          email: oldAddress,
          emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, oldAddress),
          emailSource: "organiser_attested",
        })
        .where(eq(guests.id, GUEST_1));
      await db.insert(emailSuppressions).values({
        id: "sup_own",
        weddingId: BOOTSTRAP_WEDDING_ID,
        emailHash: newHash,
        guestId: GUEST_1,
        reason: "guest_removed",
        createdAt: new Date(),
      });
      const seat = {
        guestId: GUEST_1,
        weddingId: BOOTSTRAP_WEDDING_ID,
        email: oldAddress,
        rsvpClosed: false,
        optOuts: 1,
      };

      // The correction and the address write run first; failing the opt-out
      // delete must undo both.
      await d1
        .prepare(
          "CREATE TRIGGER fail_suppression_delete BEFORE DELETE ON email_suppressions BEGIN SELECT RAISE(ABORT, 'boom'); END",
        )
        .run();
      try {
        const exit = await run(Effect.exit(guestEmailService.setOwn(seat, newAddress)));
        expect(Exit.isFailure(exit)).toBe(true);
        const [row] = await db
          .select({ email: guests.email })
          .from(guests)
          .where(eq(guests.id, GUEST_1));
        expect(row?.email).toBe(oldAddress);
        const rows = await db.select().from(emailSuppressions);
        expect(rows.map((r) => r.id)).toEqual(["sup_own"]);
      } finally {
        await d1.prepare("DROP TRIGGER IF EXISTS fail_suppression_delete").run();
      }
    },
    MF_TIMEOUT_MS,
  );

  it(
    "applyImport removes events with their linked tasks in one D1 batch: chosen ones deleted, the rest frozen on their own event's clock",
    async () => {
      const now = new Date();
      await db.insert(events).values([
        {
          id: "evt_rm_lunch",
          weddingId: BOOTSTRAP_WEDDING_ID,
          slug: "rm-lunch",
          name: "RM Lunch",
          startAt: "2099-06-20T12:00:00+10:00",
          endAt: "",
          timezone: "Australia/Sydney",
          sortOrder: 80,
        },
        {
          id: "evt_rm_dinner",
          weddingId: BOOTSTRAP_WEDDING_ID,
          slug: "rm-dinner",
          name: "RM Dinner",
          startAt: "2099-06-20T19:00:00+05:30",
          endAt: "",
          timezone: "Asia/Kolkata",
          sortOrder: 81,
        },
      ]);
      const linked = (
        id: string,
        eventId: string,
        over: Partial<typeof tasks.$inferInsert> = {},
      ) => ({
        id,
        weddingId: BOOTSTRAP_WEDDING_ID,
        title: id,
        timeframeBucket: "day_of",
        createdAt: now,
        eventId,
        runOffsetMinutes: -30,
        ...over,
      });
      await db.insert(tasks).values([
        linked("tsk_rm_lunch", "evt_rm_lunch"),
        linked("tsk_rm_dinner", "evt_rm_dinner"),
        linked("tsk_rm_seeded", "evt_rm_dinner", {
          templateId: "starter",
          templateItem: "rm-seeded",
          dueSource: "template",
        }),
      ]);
      const plan: ImportPlan = {
        eventCreates: [],
        eventUpdates: [],
        eventRemoves: [
          { id: "evt_rm_lunch", name: "RM Lunch" },
          { id: "evt_rm_dinner", name: "RM Dinner" },
        ],
        familyCreates: [],
        familyUpdates: [],
        familyRemoves: [],
        guestCreates: [],
        guestUpdates: [],
        guestRemoves: [],
        eventLinkCreates: [],
        eventLinkRemoves: [],
        warnings: [],
        linkedTasks: [
          {
            id: "tsk_rm_lunch",
            title: "tsk_rm_lunch",
            eventId: "evt_rm_lunch",
            offsetMinutes: -30,
            frozenRunAt: "2099-06-20T11:30:00+10:00",
            frozenTimezone: "Australia/Sydney",
          },
          {
            id: "tsk_rm_dinner",
            title: "tsk_rm_dinner",
            eventId: "evt_rm_dinner",
            offsetMinutes: -30,
            frozenRunAt: "2099-06-20T18:30:00+05:30",
            frozenTimezone: "Asia/Kolkata",
          },
          {
            id: "tsk_rm_seeded",
            title: "tsk_rm_seeded",
            eventId: "evt_rm_dinner",
            offsetMinutes: -30,
            frozenRunAt: "2099-06-20T18:30:00+05:30",
            frozenTimezone: "Asia/Kolkata",
          },
        ],
      };

      await run(
        applyImport("imp_rm_linked", plan, BOOTSTRAP_WEDDING_ID, [], {
          removeLinkedTasks: ["tsk_rm_seeded"],
        }),
      );

      const left = await db
        .select({
          id: tasks.id,
          eventId: tasks.eventId,
          runOffsetMinutes: tasks.runOffsetMinutes,
          runAt: tasks.runAt,
          runTimezone: tasks.runTimezone,
          removed: isNotNull(tasks.eventRemovedAt),
        })
        .from(tasks)
        .where(inArray(tasks.id, ["tsk_rm_lunch", "tsk_rm_dinner", "tsk_rm_seeded"]))
        .orderBy(asc(tasks.id));
      expect(left).toEqual([
        {
          id: "tsk_rm_dinner",
          eventId: null,
          runOffsetMinutes: null,
          runAt: "2099-06-20T18:30:00+05:30",
          runTimezone: "Asia/Kolkata",
          removed: 1,
        },
        {
          id: "tsk_rm_lunch",
          eventId: null,
          runOffsetMinutes: null,
          runAt: "2099-06-20T11:30:00+10:00",
          runTimezone: "Australia/Sydney",
          removed: 1,
        },
      ]);
      expect(
        await db
          .select({ item: taskTemplateDismissals.templateItem })
          .from(taskTemplateDismissals)
          .where(eq(taskTemplateDismissals.templateItem, "rm-seeded")),
      ).toEqual([{ item: "rm-seeded" }]);
      expect(
        await db
          .select({ id: events.id })
          .from(events)
          .where(inArray(events.id, ["evt_rm_lunch", "evt_rm_dinner"])),
      ).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "applyImport writes full runs of show under D1's parameter cap, and the claim and the diff read them back",
    async () => {
      // 40 items of five columns is 200 values: a plain multi-row insert of
      // one event's list is over D1's 100 bound parameters, which bun:sqlite
      // never enforces.
      const list = (tag: string) =>
        Array.from({ length: 40 }, (_, i) => ({
          time: `${String(i % 24).padStart(2, "0")}:${i < 24 ? "00" : "30"}`,
          label: `${tag} ${i}`,
        }));
      const event = (name: string, runOfShow: { time: string; label: string }[]) => ({
        name,
        startAt: "",
        endAt: "",
        timezone: "",
        address: null,
        dressCodeDescription: null,
        dressCodePalette: [],
        pinterestUrl: null,
        mapsUrl: null,
        sortOrder: 0,
        runOfShow,
      });
      const plan = (
        creates: ImportPlan["eventCreates"],
        updates: ImportPlan["eventUpdates"],
      ): ImportPlan => ({
        eventCreates: creates,
        eventUpdates: updates,
        eventRemoves: [],
        familyCreates: [],
        familyUpdates: [],
        familyRemoves: [],
        guestCreates: [],
        guestUpdates: [],
        guestRemoves: [],
        eventLinkCreates: [],
        eventLinkRemoves: [],
        warnings: [],
      });

      await run(
        applyImport(
          "imp_ros_1",
          plan(
            [
              { id: "evt_ros_1", event: event("Brunch", list("Brunch")) },
              { id: "evt_ros_2", event: event("Picnic", list("Picnic")) },
            ],
            [{ id: EVENT_A, event: event("Ceremony", list("First")) }],
          ),
          BOOTSTRAP_WEDDING_ID,
        ),
      );
      expect(await db.select().from(runOfShowItems)).toHaveLength(120);

      // A changed list replaces the whole of the old one.
      await run(
        applyImport(
          "imp_ros_2",
          plan([], [{ id: EVENT_A, event: event("Ceremony", list("Second")) }]),
          BOOTSTRAP_WEDDING_ID,
        ),
      );
      const ceremony = await db
        .select({ label: runOfShowItems.label })
        .from(runOfShowItems)
        .where(eq(runOfShowItems.eventId, EVENT_A))
        .orderBy(runOfShowItems.sortOrder);
      expect(ceremony.map((r) => r.label)).toEqual(list("Second").map((i) => i.label));

      // The household is invited to the Ceremony: its claim carries the list.
      const claimed = await run(claimService.lookup(PUBLIC_ID));
      expect(claimed.events.find((e) => e.id === EVENT_A)?.runOfShow).toEqual(list("Second"));

      // The diff reads every stored list in one statement and writes none
      // that is unchanged.
      const diffed = await run(
        diffAgainstDb(
          [
            { ...event("Ceremony", list("Second")), id: EVENT_A },
            { ...event("Reception", []), id: EVENT_B, sortOrder: 1 },
            { ...event("Brunch", list("Brunch")), id: "evt_ros_1", sortOrder: 2 },
            { ...event("Picnic", list("Changed")), id: "evt_ros_2", sortOrder: 3 },
          ],
          [],
          BOOTSTRAP_WEDDING_ID,
          { scope: "events", matchByName: false },
        ),
      );
      const written = diffed.eventUpdates.filter((u) => u.event.runOfShow !== undefined);
      expect(written.map((u) => u.id)).toEqual(["evt_ros_2"]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "submitRsvps commits a 51-pair batch over D1's per-batch ceiling",
    async () => {
      // MAX_STATEMENTS_PER_BATCH is 50; a 51-statement submit must be chunked by
      // commitGroupedBatches rather than sent as one over-ceiling db.batch() call
      // (which D1 rejects outright). bun:sqlite cannot exercise this: commitBatch
      // feature-detects `.batch()` and falls back to a sequential loop there, so
      // only the real (Miniflare-backed) D1 driver proves the chunking.
      const eventIds = Array.from({ length: 51 }, (_, i) => `evt_bulk_${i}`);
      // One insert per event, not a single 51-row bulk insert — the bulk form
      // trips D1's own bound-parameter ceiling on a single statement, a
      // different limit than the per-batch statement ceiling this test targets.
      for (const [i, id] of eventIds.entries()) {
        await db.insert(events).values({
          id,
          weddingId: BOOTSTRAP_WEDDING_ID,
          slug: `bulk-${i}`,
          name: `Bulk ${i}`,
          description: "",
          startAt: "",
          endAt: "",
          timezone: "",
          sortOrder: 10 + i,
        });
      }

      const inputs = eventIds.map((eventId) => ({
        guestId: GUEST_1,
        eventId,
        status: "attending" as const,
        dietary: "",
        dietaryPresets: [],
        dietaryConsent: false,
      }));

      await run(rsvpService.submitRsvps(inputs));

      const rows = await db.select().from(rsvps).where(eq(rsvps.guestId, GUEST_1));
      expect(rows).toHaveLength(51);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "submitRsvpsAndList sends the tail as its own trailing batch at the chunk ceiling",
    async () => {
      // MAX_STATEMENTS_PER_BATCH is 50. 50 upsert statements exactly fill the
      // first chunk, so commitGroupedBatchesReturning must flush it and send the
      // tail read as its own trailing batch rather than folding it in — proving
      // the ceiling path (not just the common under-ceiling path above) still
      // returns the full row set.
      const eventIds = Array.from({ length: 50 }, (_, i) => `evt_ceiling_${i}`);
      for (const [i, id] of eventIds.entries()) {
        await db.insert(events).values({
          id,
          weddingId: BOOTSTRAP_WEDDING_ID,
          slug: `ceiling-${i}`,
          name: `Ceiling ${i}`,
          description: "",
          startAt: "",
          endAt: "",
          timezone: "",
          sortOrder: 20 + i,
        });
      }

      const inputs = eventIds.map((eventId) => ({
        guestId: GUEST_1,
        eventId,
        status: "attending" as const,
        dietary: "",
        dietaryPresets: [],
        dietaryConsent: false,
      }));

      const rows = await run(rsvpService.submitRsvpsAndList(inputs, FAMILY_ID));

      expect(rows).toHaveLength(50);
      expect(new Set(rows.map((r) => r.eventId))).toEqual(new Set(eventIds));

      const persisted = await db.select().from(rsvps).where(eq(rsvps.guestId, GUEST_1));
      expect(persisted).toHaveLength(50);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "the starter checklist seeds, skips, remembers a removal and follows the wedding date over D1",
    async () => {
      // The statements only D1 can judge: the INSERT … SELECT FROM json_each …
      // ON CONFLICT DO NOTHING (bound-parameter cap, parsing), the
      // tombstone-and-delete batch, and the settings save batched with the
      // re-dating UPDATE.
      const keys = CHECKLIST_TEMPLATES.starter.map((item) => item.key);
      await run(
        weddingSettingsService.update(
          BOOTSTRAP_WEDDING_ID,
          { weddingDate: "2027-06-05" },
          "usr_d1",
        ),
      );
      await run(
        tasksService.create({
          weddingId: BOOTSTRAP_WEDDING_ID,
          title: "Ours first",
          timeframeBucket: "12m",
          notes: null,
          dueAt: null,
        }),
      );

      const first = await run(
        taskTemplatesService.apply({
          weddingId: BOOTSTRAP_WEDDING_ID,
          templateId: "starter",
          keys,
        }),
      );
      expect(first.added).toBe(keys.length);
      const twelve = first.tasks
        .filter((t) => t.timeframeBucket === "12m")
        .toSorted((a, b) => a.sortOrder - b.sortOrder)
        .map((t) => [t.templateItem, t.sortOrder]);
      expect(twelve).toEqual([
        [null, 0],
        ["agree-budget", 1],
        ["draft-guest-list", 2],
        ["book-venues", 3],
      ]);
      expect(first.tasks.find((t) => t.templateItem === "agree-budget")?.dueAt).toBe("2026-06-05");

      const again = await run(
        taskTemplatesService.apply({
          weddingId: BOOTSTRAP_WEDDING_ID,
          templateId: "starter",
          keys,
        }),
      );
      expect(again.added).toBe(0);
      expect(again.tasks.length).toBe(keys.length + 1);

      const outfits = first.tasks.find((t) => t.templateItem === "plan-outfits")!;
      await run(tasksService.remove(BOOTSTRAP_WEDDING_ID, outfits.id));
      const shown = await run(taskTemplatesService.preview(BOOTSTRAP_WEDDING_ID, "starter"));
      expect(shown.items.find((i) => i.key === "plan-outfits")?.state).toBe("removed");
      expect(shown.items.find((i) => i.key === "agree-budget")?.state).toBe("added");
      const unpicked = await run(
        taskTemplatesService.apply({
          weddingId: BOOTSTRAP_WEDDING_ID,
          templateId: "starter",
          keys: keys.filter((k) => k !== "plan-outfits"),
        }),
      );
      expect(unpicked.added).toBe(0);
      const picked = await run(
        taskTemplatesService.apply({
          weddingId: BOOTSTRAP_WEDDING_ID,
          templateId: "starter",
          keys: ["plan-outfits"],
        }),
      );
      expect(picked.added).toBe(1);

      // The batch's re-dating answers each task it moved, which is what tells
      // open checklists to read again.
      const saved = await run(
        weddingSettingsService.save(BOOTSTRAP_WEDDING_ID, { weddingDate: "2027-09-04" }, "usr_d1"),
      );
      expect(saved.tasksRedated).toBeGreaterThan(0);
      const moved = await db
        .select({ item: tasks.templateItem, dueAt: tasks.dueAt })
        .from(tasks)
        .where(eq(tasks.templateItem, "agree-budget"));
      expect(moved).toEqual([{ item: "agree-budget", dueAt: "2026-09-04" }]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "a task's holders are seats of its wedding, and go when the seat or the task does, over D1",
    async () => {
      // The statements only D1 can judge: the guarded INSERT … SELECT and the
      // DELETE, each batched with the reads that name the answer; the composite
      // foreign keys that refuse a task and a seat of different weddings; and
      // both cascades, from the seat delete in hostsService.remove's batch and
      // from the task delete.
      const now = new Date();
      await db.insert(weddingHosts).values([
        {
          ...ownerSeat(BOOTSTRAP_WEDDING_ID, "usr_helper", now),
          id: "whost_d1_helper",
          role: "helper",
        },
        {
          ...ownerSeat(BOOTSTRAP_WEDDING_ID, "usr_viewer", now),
          id: "whost_d1_viewer",
          role: "viewer",
        },
      ]);
      await db.insert(weddings).values({
        id: "wed_d1_other",
        slug: "other",
        displayName: "Other",
        createdAt: now,
        updatedAt: now,
      });
      await db
        .insert(weddingHosts)
        .values({ ...ownerSeat("wed_d1_other", "usr_other", now), id: "whost_d1_other" });
      const newTask = (title: string) =>
        run(
          tasksService.create({
            weddingId: BOOTSTRAP_WEDDING_ID,
            title,
            timeframeBucket: "day_of",
            notes: null,
            dueAt: null,
          }),
        );
      const task = await newTask("Carry the rings");
      const doomed = await newTask("Mind the cake");

      const add = (weddingId: string, taskId: string, hostId: string) =>
        run(tasksService.addAssignee(weddingId, taskId, hostId));
      expect(await add(BOOTSTRAP_WEDDING_ID, task.id, "whost_d1_helper")).toMatchObject({
        task: { assigneeHostIds: ["whost_d1_helper"] },
        changed: true,
      });
      expect(await add(BOOTSTRAP_WEDDING_ID, task.id, "whost_d1_viewer")).toMatchObject({
        task: { assigneeHostIds: ["whost_d1_helper", "whost_d1_viewer"] },
        changed: true,
      });
      // Already there: unchanged, still one row, and said so.
      expect(await add(BOOTSTRAP_WEDDING_ID, task.id, "whost_d1_helper")).toMatchObject({
        task: { assigneeHostIds: ["whost_d1_helper", "whost_d1_viewer"] },
        changed: false,
      });
      await add(BOOTSTRAP_WEDDING_ID, doomed.id, "whost_d1_viewer");

      const refusal = async (eff: Effect.Effect<unknown, unknown, DbService>) => {
        const exit = await Effect.runPromiseExit(eff.pipe(Effect.provideService(DbService, db)));
        return Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
      };
      expect(
        await refusal(tasksService.addAssignee(BOOTSTRAP_WEDDING_ID, task.id, "whost_d1_other")),
      ).toMatchObject({ _tag: "HostNotInWedding" });
      expect(
        await refusal(tasksService.addAssignee("wed_d1_other", task.id, "whost_d1_other")),
      ).toMatchObject({ _tag: "TaskNotInWedding" });
      expect(
        await refusal(tasksService.removeAssignee("wed_d1_other", task.id, "whost_d1_helper")),
      ).toMatchObject({ _tag: "TaskNotInWedding" });

      // Past the service, the database itself refuses a row that pairs this
      // wedding's task with another wedding's seat, whichever wedding it names.
      for (const weddingId of [BOOTSTRAP_WEDDING_ID, "wed_d1_other"]) {
        const written = await db
          .insert(taskAssignees)
          .values({ taskId: task.id, hostId: "whost_d1_other", weddingId, assignedAt: now })
          .then(
            () => "written",
            (error: unknown) => driverErrorText(error),
          );
        expect(written, weddingId).toMatch(/FOREIGN KEY constraint failed/);
      }

      const stored = async (taskId: string) =>
        (
          await db
            .select({ hostId: taskAssignees.hostId })
            .from(taskAssignees)
            .where(eq(taskAssignees.taskId, taskId))
            .orderBy(asc(taskAssignees.assignedAt), asc(sql`rowid`))
        ).map((r) => r.hostId);
      expect(await stored(task.id)).toEqual(["whost_d1_helper", "whost_d1_viewer"]);

      await run(
        hostsService.remove({ weddingId: BOOTSTRAP_WEDDING_ID, osnProfileId: "usr_helper" }),
      );
      expect(await stored(task.id)).toEqual(["whost_d1_viewer"]);

      const removed = await run(
        tasksService.removeAssignee(BOOTSTRAP_WEDDING_ID, task.id, "whost_d1_viewer"),
      );
      expect(removed).toMatchObject({ task: { assigneeHostIds: [] }, changed: true });
      expect(await stored(task.id)).toEqual([]);
      expect(
        await run(tasksService.removeAssignee(BOOTSTRAP_WEDDING_ID, task.id, "whost_d1_viewer")),
      ).toMatchObject({ task: { assigneeHostIds: [] }, changed: false });

      await run(tasksService.remove(BOOTSTRAP_WEDDING_ID, doomed.id));
      expect(await stored(doomed.id)).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "tasks.reorder commits its per-row updates over the D1 batch path",
    async () => {
      // reorder must go through commitBatch, not db.transaction(): the D1 driver
      // implements a transaction as literal BEGIN/COMMIT (rejected by D1) with
      // fire-and-forget .run() calls the async driver never awaits. This is the
      // only D1 coverage of a reorder.
      const created: string[] = [];
      for (const title of ["first", "second", "third"]) {
        const dto = await run(
          tasksService.create({
            weddingId: BOOTSTRAP_WEDDING_ID,
            title,
            timeframeBucket: "12m",
            notes: null,
            dueAt: null,
          }),
        );
        created.push(dto.id);
      }

      const reversed = created.toReversed();
      const moved = await run(tasksService.reorder(BOOTSTRAP_WEDDING_ID, "12m", reversed));

      const rows = await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(eq(tasks.weddingId, BOOTSTRAP_WEDDING_ID))
        .orderBy(asc(tasks.sortOrder));
      expect(rows.map((r) => r.id)).toEqual(reversed);
      // D1 reports each UPDATE's change count, so the route can tell a move
      // from an order the checklist already had.
      expect(moved).toBeGreaterThan(0);
      expect(await run(tasksService.reorder(BOOTSTRAP_WEDDING_ID, "12m", reversed))).toBe(0);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "gift export reads both tables in one union and prints every cell in place",
    async () => {
      // The D1 driver maps a union's rows by POSITION, using the first
      // branch's fields, so a column out of step shows up here as a value in
      // the wrong cell. The truncation above clears these rows through the
      // foreign keys: items cascade from the wedding, claims and cash gifts
      // from the family.
      const at = (minutes: number) => new Date(Date.UTC(2026, 7, 20, 10, minutes, 0));
      await db.insert(registryItems).values({
        id: "ritem_d1",
        weddingId: BOOTSTRAP_WEDDING_ID,
        title: "Copper Pan",
        createdAt: at(0),
        updatedAt: at(0),
      });
      await db.insert(registryClaims).values({
        id: "rclaim_d1",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: "ritem_d1",
        familyId: FAMILY_ID,
        quantity: 2,
        status: "purchased",
        note: "Bought the pair",
        displayName: "Auntie Ros",
        thankedAt: at(5),
        createdAt: at(1),
        updatedAt: at(5),
      });
      await db.insert(registryContributions).values({
        id: "rcon_d1",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: "ritem_d1",
        itemTitle: "Copper Pan",
        familyId: FAMILY_ID,
        status: "succeeded",
        displayName: "Uncle Jo",
        message: "Towards the pan",
        amountMinor: 20_000,
        currency: "JPY",
        primaryAmountMinor: 20_400,
        primaryCurrency: "AUD",
        fxRate: "0.0102",
        thankedAt: at(6),
        createdAt: at(2),
        updatedAt: at(6),
      });

      const csv = await runEffect(giftExportService.giftsCsv(BOOTSTRAP_WEDDING_ID));
      expect(csv.split("\r\n").slice(1)).toEqual([
        "Cash gift,Copper Pan,Test,Uncle Jo,,succeeded,Towards the pan,20000,JPY,204.00,AUD,0.0102,2026-08-20T10:06:00.000Z,2026-08-20T10:02:00.000Z",
        "Gift list,Copper Pan,Test,Auntie Ros,2,purchased,Bought the pair,,,,,,2026-08-20T10:05:00.000Z,2026-08-20T10:01:00.000Z",
      ]);

      // A host hides both notes. `UPDATE … RETURNING` and the extra column in
      // each union branch both run on the D1 driver here, not only on bun:sqlite.
      for (const [kind, giftId] of [
        ["claim", "rclaim_d1"],
        ["contribution", "rcon_d1"],
      ] as const) {
        expect(
          await run(
            registryService.setNoteHidden({
              weddingId: BOOTSTRAP_WEDDING_ID,
              kind,
              giftId,
              hidden: true,
              actorOsnProfileId: "usr_editor",
            }),
          ),
        ).toEqual({ note: null, noteHidden: true });
      }
      const hiddenCsv = await runEffect(giftExportService.giftsCsv(BOOTSTRAP_WEDDING_ID));
      expect(hiddenCsv.split("\r\n").slice(1)).toEqual([
        "Cash gift,Copper Pan,Test,Uncle Jo,,succeeded,Note hidden,20000,JPY,204.00,AUD,0.0102,2026-08-20T10:06:00.000Z,2026-08-20T10:02:00.000Z",
        "Gift list,Copper Pan,Test,Auntie Ros,2,purchased,Note hidden,,,,,,2026-08-20T10:05:00.000Z,2026-08-20T10:01:00.000Z",
      ]);
      const { entries } = await run(registryService.giftLog(BOOTSTRAP_WEDDING_ID));
      expect(entries.map((e) => [e.note, e.noteHidden])).toEqual([
        [null, true],
        [null, true],
      ]);

      expect(
        await run(
          registryService.setNoteHidden({
            weddingId: BOOTSTRAP_WEDDING_ID,
            kind: "contribution",
            giftId: "rcon_d1",
            hidden: false,
            actorOsnProfileId: "usr_editor",
          }),
        ),
      ).toEqual({ note: "Towards the pan", noteHidden: false });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "guest registry gate: one joined read decides the list, and the image, on D1",
    async () => {
      // The correlated subquery columns and the LEFT JOIN's NULL settings run
      // through the D1 driver's positional row mapping here, not only through
      // bun:sqlite's.
      const now = new Date();
      const visible = (eff: Effect.Effect<string, unknown, DbService>) =>
        Effect.runPromiseExit(eff.pipe(Effect.provideService(DbService, db)));
      await db.update(weddings).set({ tier: "gold" }).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));
      // On Gold, never opened: no settings row reads as unpublished.
      expect(Exit.isFailure(await visible(registryGuestService.visibleWeddingId("w")))).toBe(true);

      await db.insert(registrySettings).values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        published: true,
        headline: "Gifts",
        createdAt: now,
        updatedAt: now,
      });
      expect(await run(registryGuestService.visibleWeddingId("w"))).toBe(BOOTSTRAP_WEDDING_ID);
      const view = await run(
        registryGuestService.guestView({ slug: "w", familyId: FAMILY_ID, takesPayments: true }),
      );
      expect(view.headline).toBe("Gifts");
      expect(view.cashGiftsEnabled).toBe(false);

      await db.insert(registryItems).values({
        id: "ritem_gate",
        weddingId: BOOTSTRAP_WEDDING_ID,
        title: "Copper Pan",
        imageKey: `assets/${BOOTSTRAP_WEDDING_ID}/registry-d1`,
        createdAt: now,
        updatedAt: now,
      });
      expect(await run(registryGuestService.visibleImageKey("w", "registry-d1", false))).toBe(
        `assets/${BOOTSTRAP_WEDDING_ID}/registry-d1`,
      );
      expect(
        Exit.isFailure(
          await visible(registryGuestService.visibleImageKey("w", "registry-gone", false)),
        ),
      ).toBe(true);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "guest registry: a cash fund is offered, given to and never reserved, on D1",
    async () => {
      // The gate's fund-title and image-kind subqueries, and the claim's kind
      // predicate, run through the D1 driver here, not only bun:sqlite.
      const now = new Date();
      const tag = async <A, E extends { _tag: string }>(
        eff: Effect.Effect<A, E, DbService>,
      ): Promise<string> => (await run(Effect.flip(eff)))._tag;
      await db.update(weddings).set({ tier: "gold" }).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));
      await db.insert(registrySettings).values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        published: true,
        cashGiftsEnabled: true,
        stripeAccountId: "acct_d1",
        stripeConnectedByOsnProfileId: "usr_test",
        stripeChargesEnabled: true,
        stripeDefaultCurrency: "AUD",
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(registryItems).values([
        {
          id: "ritem_d1_pan",
          weddingId: BOOTSTRAP_WEDDING_ID,
          title: "Copper Pan",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "ritem_d1_fund",
          weddingId: BOOTSTRAP_WEDDING_ID,
          kind: "cash_fund",
          title: "Honeymoon",
          imageKey: `assets/${BOOTSTRAP_WEDDING_ID}/registry-d1-fund`,
          targetMinor: 500_000,
          createdAt: now,
          updatedAt: now,
        },
      ]);

      const view = await run(
        registryGuestService.guestView({ slug: "w", familyId: FAMILY_ID, takesPayments: true }),
      );
      expect(view.items.map((i) => i.id)).toEqual(["ritem_d1_pan"]);
      expect(view.funds.map((f) => f.id)).toEqual(["ritem_d1_fund"]);
      expect(
        (
          await run(
            registryGuestService.guestView({
              slug: "w",
              familyId: FAMILY_ID,
              takesPayments: false,
            }),
          )
        ).funds,
      ).toEqual([]);

      const context = await run(
        registryService.contributionContext({
          slug: "w",
          familyId: FAMILY_ID,
          itemId: "ritem_d1_fund",
        }),
      );
      expect(context.itemTitle).toBe("Honeymoon");
      expect(
        await tag(
          registryService.contributionContext({
            slug: "w",
            familyId: FAMILY_ID,
            itemId: "ritem_d1_pan",
          }),
        ),
      ).toBe("FundUnavailable");

      expect(
        await tag(
          registryService.claim({
            weddingId: BOOTSTRAP_WEDDING_ID,
            itemId: "ritem_d1_fund",
            familyId: FAMILY_ID,
            quantity: 1,
            status: "reserved",
            note: null,
            displayName: null,
          }),
        ),
      ).toBe("RegistryItemNotInWedding");

      expect(await run(registryGuestService.visibleImageKey("w", "registry-d1-fund", true))).toBe(
        `assets/${BOOTSTRAP_WEDDING_ID}/registry-d1-fund`,
      );
      expect(await tag(registryGuestService.visibleImageKey("w", "registry-d1-fund", false))).toBe(
        "RegistryNotVisible",
      );

      // Whether the account's holder holds an owner seat is read in the same
      // statement, through the driver's positional mapping: held by nobody on
      // record, the fund, its picture and the gift all go.
      await db
        .update(registrySettings)
        .set({ stripeConnectedByOsnProfileId: null })
        .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID));
      expect(
        (
          await run(
            registryGuestService.guestView({ slug: "w", familyId: FAMILY_ID, takesPayments: true }),
          )
        ).funds,
      ).toEqual([]);
      expect(await tag(registryGuestService.visibleImageKey("w", "registry-d1-fund", true))).toBe(
        "RegistryNotVisible",
      );
      expect(
        await tag(
          registryService.contributionContext({
            slug: "w",
            familyId: FAMILY_ID,
            itemId: "ritem_d1_fund",
          }),
        ),
      ).toBe("CashGiftsUnavailable");
    },
    MF_TIMEOUT_MS,
  );

  it(
    "guest registry: the host preview household reads the list and every write refuses it, on D1",
    async () => {
      // The household's kind is read inside the gate's statement, the claim's
      // INSERT … SELECT and the release's UPDATE, so each runs here through the
      // D1 driver, with a foreign household beside it for the gate's NULL.
      const now = new Date();
      const HOST = "fam_d1_host";
      const failure = async <A, E extends { _tag: string }>(
        eff: Effect.Effect<A, E, DbService>,
      ): Promise<string> => (await run(Effect.flip(eff)))._tag;
      await db.update(weddings).set({ tier: "gold" }).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));
      await db.insert(weddings).values({
        id: "wed_d1_other",
        slug: "other",
        displayName: "Other",
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(families).values([
        {
          id: HOST,
          weddingId: BOOTSTRAP_WEDDING_ID,
          publicId: "HOST-D1",
          familyName: "Host",
          kind: "host",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "fam_d1_foreign",
          weddingId: "wed_d1_other",
          publicId: "FOREIGN-D1",
          familyName: "Foreign",
          createdAt: now,
          updatedAt: now,
        },
      ]);
      await db.insert(registrySettings).values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        published: true,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(registryItems).values([
        {
          id: "ritem_free",
          weddingId: BOOTSTRAP_WEDDING_ID,
          title: "Pan",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "ritem_held",
          weddingId: BOOTSTRAP_WEDDING_ID,
          title: "Bowl",
          createdAt: now,
          updatedAt: now,
        },
      ]);
      await db.insert(registryClaims).values({
        id: "rcl_d1_host",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: "ritem_held",
        familyId: HOST,
        quantity: 1,
        status: "reserved",
        createdAt: now,
        updatedAt: now,
      });
      const claimAs = (familyId: string, itemId = "ritem_free") =>
        registryService.claim({
          weddingId: BOOTSTRAP_WEDDING_ID,
          itemId,
          familyId,
          quantity: 1,
          status: itemId === "ritem_free" ? "reserved" : "purchased",
          note: null,
          displayName: null,
        });

      // Reads stay open, and the household read says it is a preview.
      expect(
        (
          await run(
            registryGuestService.guestView({ slug: "w", familyId: HOST, takesPayments: true }),
          )
        ).items,
      ).toHaveLength(2);
      expect(await run(registryGuestService.householdView({ slug: "w", familyId: HOST }))).toEqual({
        claims: [
          { itemId: "ritem_held", quantity: 1, status: "reserved", note: null, displayName: null },
        ],
        preview: true,
      });

      // Every write refuses it, and writes nothing: a new claim, and a change
      // to the one it holds (the statement's update arm).
      expect(await failure(claimAs(HOST))).toBe("RegistryPreviewSession");
      expect(await failure(claimAs(HOST, "ritem_held"))).toBe("RegistryPreviewSession");
      expect(
        await failure(
          registryService.releaseClaim({
            weddingId: BOOTSTRAP_WEDDING_ID,
            itemId: "ritem_held",
            familyId: HOST,
          }),
        ),
      ).toBe("RegistryPreviewSession");
      // Cash gifts are off, so the order shows too: a guest would hear
      // `CashGiftsUnavailable`, the preview is refused before that.
      expect(
        await failure(registryService.contributionContext({ slug: "w", familyId: HOST })),
      ).toBe("RegistryPreviewSession");
      expect(
        await db
          .select({ itemId: registryClaims.itemId, status: registryClaims.status })
          .from(registryClaims)
          .where(eq(registryClaims.familyId, HOST)),
      ).toEqual([{ itemId: "ritem_held", status: "reserved" }]);

      // A guest household still writes; a household of another wedding still
      // fails the gate.
      await run(claimAs(FAMILY_ID));
      expect(
        "preview" in
          (await run(registryGuestService.householdView({ slug: "w", familyId: FAMILY_ID }))),
      ).toBe(false);
      expect(
        await failure(
          registryGuestService.guestView({
            slug: "w",
            familyId: "fam_d1_foreign",
            takesPayments: true,
          }),
        ),
      ).toBe("RegistryNotVisible");
    },
    MF_TIMEOUT_MS,
  );

  it(
    "gift log pages through one union with an offset on D1",
    async () => {
      const at = (seconds: number) => new Date(Date.UTC(2026, 7, 20, 10, 0, seconds));
      await db.insert(registryItems).values({
        id: "ritem_log",
        weddingId: BOOTSTRAP_WEDDING_ID,
        title: "Copper Pan",
        createdAt: at(0),
        updatedAt: at(0),
      });
      // The oldest gift is a claim; 51 cash gifts follow it, a second apart.
      await db.insert(registryClaims).values({
        id: "rclaim_log",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: "ritem_log",
        familyId: FAMILY_ID,
        quantity: 1,
        status: "reserved",
        createdAt: at(0),
        updatedAt: at(0),
      });
      // Ten rows per insert: D1 binds at most 100 variables per statement.
      for (let start = 1; start <= 51; start += 10) {
        await db.insert(registryContributions).values(
          Array.from({ length: Math.min(10, 52 - start) }, (_, i) => ({
            id: `rcon_log_${String(start + i).padStart(2, "0")}`,
            weddingId: BOOTSTRAP_WEDDING_ID,
            itemId: null,
            familyId: FAMILY_ID,
            status: "succeeded" as const,
            amountMinor: 1_000,
            currency: "AUD",
            createdAt: at(start + i),
            updatedAt: at(start + i),
          })),
        );
      }

      const first = await run(registryService.giftLog(BOOTSTRAP_WEDDING_ID));
      expect(first.entries).toHaveLength(50);
      expect(first.hasMore).toBe(true);
      expect(first.entries[0]!.id).toBe("rcon_log_51");

      const second = await run(registryService.giftLog(BOOTSTRAP_WEDDING_ID, { offset: 50 }));
      expect(second.hasMore).toBe(false);
      expect(second.entries.map((e) => [e.kind, e.id, e.quantity, e.amountMinor])).toEqual([
        ["contribution", "rcon_log_01", null, 1_000],
        ["claim", "rclaim_log", 1, null],
      ]);
      expect(second.entries[1]!.createdAt).toBe(at(0).getTime());
    },
    MF_TIMEOUT_MS,
  );

  it(
    "realtime subscribe budget: one admission per unit, none past the ceiling, a fresh count each UTC day",
    async () => {
      // The refusal rests on the upsert's `DO UPDATE ... WHERE` returning no
      // row, and the race on D1's batch running as one transaction, so both
      // are pinned on D1 as well as on bun:sqlite.
      const morning = new Date("2026-10-20T01:00:00Z");
      const spend = (at: Date) => run(spendRealtimeSubscribe("usr_rt_budget", 2, at));
      const budgetRows = () =>
        db
          .select()
          .from(realtimeSubscribeBudget)
          .where(eq(realtimeSubscribeBudget.osnProfileId, "usr_rt_budget"));

      expect(await spend(morning)).toBe(true);
      // Two at once with one unit left: exactly one is admitted.
      expect((await Promise.all([spend(morning), spend(morning)])).toSorted()).toEqual([
        false,
        true,
      ]);
      expect(await spend(morning)).toBe(false);
      expect(await budgetRows()).toEqual([
        { osnProfileId: "usr_rt_budget", day: "2026-10-20", subscribes: 2 },
      ]);

      expect(await spend(new Date("2026-10-21T00:00:01Z"))).toBe(true);
      expect(await budgetRows()).toEqual([
        { osnProfileId: "usr_rt_budget", day: "2026-10-21", subscribes: 1 },
      ]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "registry settings: a stale expected value is refused on D1 and changes nothing",
    async () => {
      // The refusal rests on the upsert's `DO UPDATE ... WHERE` returning no row
      // when the WHERE fails — a property of the engine, so it is pinned on D1
      // as well as on bun:sqlite.
      await run(
        registryService.updateSettings(
          BOOTSTRAP_WEDDING_ID,
          {
            published: true,
            shippingAddress: "1 Example St",
          },
          PAYING_SITE,
        ),
      );
      await run(
        registryService.updateSettings(
          BOOTSTRAP_WEDDING_ID,
          { shippingAddress: null },
          PAYING_SITE,
        ),
      );

      const exit = await Effect.runPromiseExit(
        registryService
          .updateSettings(
            BOOTSTRAP_WEDDING_ID,
            {
              shippingAddress: "2 Example St",
              expected: { shippingAddress: "1 Example St" },
            },
            PAYING_SITE,
          )
          .pipe(Effect.provideService(DbService, db)),
      );
      const error = Exit.isFailure(exit)
        ? Option.getOrUndefined(Cause.findErrorOption(exit.cause))
        : undefined;
      expect(error).toBeInstanceOf(SettingsChanged);
      // The row it carries comes from the joined settings-and-currency read:
      // the stored row on D1, not the defaults.
      const current = (error as SettingsChanged | undefined)?.current;
      expect(current?.published).toBe(true);
      expect(current?.shippingAddress).toBeNull();
      expect(current?.moneyGiftsBlockedBy).toBe("stripe_not_ready");

      const [row] = await db
        .select({ shippingAddress: registrySettings.shippingAddress })
        .from(registrySettings)
        .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID));
      expect(row?.shippingAddress).toBeNull();

      // An empty save answers the same read: the row as stored.
      const unchanged = await run(
        registryService.updateSettings(BOOTSTRAP_WEDDING_ID, {}, PAYING_SITE),
      );
      expect(unchanged.published).toBe(true);
      expect(unchanged.shippingAddress).toBeNull();

      // A matching expectation writes.
      const saved = await run(
        registryService.updateSettings(
          BOOTSTRAP_WEDDING_ID,
          {
            shippingAddress: "2 Example St",
            expected: { shippingAddress: null },
          },
          PAYING_SITE,
        ),
      );
      expect(saved.shippingAddress).toBe("2 Example St");
    },
    MF_TIMEOUT_MS,
  );
  it(
    "registry Stripe: a retire records the account and clears the row together or not at all, on D1",
    async () => {
      // The retire is one batch of an INSERT … SELECT and an UPDATE, each
      // guarded alike. bun:sqlite runs them one at a time; on D1 they are one
      // transaction, so an UPDATE that fails takes the record with it.
      const now = new Date();
      await db.insert(registrySettings).values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        cashGiftsEnabled: true,
        stripeAccountId: "acct_d1_retire",
        stripeConnectedByOsnProfileId: "usr_test",
        stripeAccountType: "standard",
        stripeConnectedAt: new Date(1_700_000_000_000),
        stripeChargesEnabled: true,
        createdAt: now,
        updatedAt: now,
      });
      const retire = () =>
        registryService.retireStripeAccount(
          {
            weddingId: BOOTSTRAP_WEDDING_ID,
            osnProfileId: "usr_test",
            handTo: null,
            accountId: "acct_d1_retire",
            generation: 0,
          },
          PAYING_SITE,
        );
      const stored = async () =>
        (
          await db
            .select()
            .from(registrySettings)
            .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
        )[0];
      const records = () => db.select().from(registryRetiredAccounts);

      await d1
        .prepare(
          "CREATE TRIGGER fail_retire_clear BEFORE UPDATE OF stripe_account_id ON registry_settings BEGIN SELECT RAISE(ABORT, 'boom'); END",
        )
        .run();
      try {
        const exit = await Effect.runPromiseExit(
          retire().pipe(Effect.provideService(DbService, db)),
        );
        expect(Exit.isFailure(exit)).toBe(true);
        expect((await stored())?.stripeAccountId).toBe("acct_d1_retire");
        expect(await records()).toEqual([]);
      } finally {
        await d1.prepare("DROP TRIGGER IF EXISTS fail_retire_clear").run();
      }

      // And with nothing in the way, both land, and the reason is the write's.
      const done = await run(retire());
      expect(done.reason).toBe("disconnected");
      expect(done.settings.cashGiftsEnabled).toBe(true);
      expect(await stored()).toMatchObject({
        stripeAccountId: null,
        stripeConnectedByOsnProfileId: null,
        stripeAccountGeneration: 1,
      });
      expect(await records()).toMatchObject([
        {
          weddingId: BOOTSTRAP_WEDDING_ID,
          stripeAccountId: "acct_d1_retire",
          stripeAccountType: "standard",
          stripeConnectedAt: new Date(1_700_000_000_000),
          reason: "disconnected",
          releasedAt: null,
        },
      ]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "registry Stripe: a wedding takes the account its owner connected on another, in one statement on D1",
    async () => {
      // The reuse is one INSERT … SELECT … ON CONFLICT DO UPDATE … WHERE …
      // RETURNING, whose every rule sits in the SELECT's WHERE. How D1 parses
      // and binds that is pinned here, on each of its three paths.
      const now = new Date();
      const stamp = new Date(1_700_000_000_000);
      await db.insert(weddings).values({
        id: "wed_d1_source",
        slug: "d1-source",
        displayName: "Source",
        createdAt: now,
        updatedAt: now,
      });
      await db
        .insert(weddingHosts)
        .values({ ...ownerSeat("wed_d1_source", "usr_test", now), id: "whost_d1_source" });
      await db.insert(registrySettings).values({
        weddingId: "wed_d1_source",
        stripeAccountId: "acct_d1_shared",
        stripeConnectedByOsnProfileId: "usr_test",
        stripeChargesEnabled: true,
        stripePayoutsEnabled: true,
        stripeDefaultCurrency: "AUD",
        stripeAccountUpdatedAt: stamp,
        createdAt: now,
        updatedAt: now,
      });
      const adopt = () =>
        registryService.adoptStripeAccount(
          BOOTSTRAP_WEDDING_ID,
          "wed_d1_source",
          "usr_test",
          PAYING_SITE,
        );
      const stored = async () =>
        (
          await db
            .select()
            .from(registrySettings)
            .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
        )[0];

      // The insert path: the wedding has no settings row yet. The answer is
      // the RETURNING row, judged against the wedding's own currency.
      const inserted = await run(adopt());
      expect(inserted.stripeConnected).toBe(true);
      expect(inserted.stripeConnectedByOsnProfileId).toBe("usr_test");
      expect(inserted.stripeChargesEnabled).toBe(true);
      expect(inserted.moneyGiftsBlockedBy).toBe("cash_gifts_off");
      expect((await stored())?.stripeAccountUpdatedAt?.getTime()).toBe(stamp.getTime());

      // The refused path: the wedding now has an account, so nothing is written.
      const exit = await Effect.runPromiseExit(adopt().pipe(Effect.provideService(DbService, db)));
      const error = Exit.isFailure(exit)
        ? Option.getOrUndefined(Cause.findErrorOption(exit.cause))
        : undefined;
      expect(error).toBeInstanceOf(StripeAlreadyConnected);

      // The conflict path: a row with no account keeps what it holds.
      await db
        .update(registrySettings)
        .set({ stripeAccountId: null, stripeConnectedByOsnProfileId: null, headline: "Kept" })
        .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID));
      const filled = await run(adopt());
      expect(filled.headline).toBe("Kept");
      const row = await stored();
      expect(row?.stripeAccountId).toBe("acct_d1_shared");
      expect(row?.stripeConnectedByOsnProfileId).toBe("usr_test");
      expect(row?.stripeDefaultCurrency).toBe("AUD");
    },
    MF_TIMEOUT_MS,
  );
  it(
    "getLiveListingById maps the listing and its categories from one joined read",
    async () => {
      const now = new Date();
      const listing = {
        ownerOrgId: null,
        description: null,
        email: "hello@example.com",
        phone: null,
        website: null,
        instagram: null,
        locationText: null,
        priceBand: null,
        priceMinMinor: null,
        priceMaxMinor: null,
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(directoryVendors).values([
        { ...listing, id: "dv_two", name: "Two Categories", listed: "live" },
        { ...listing, id: "dv_none", name: "No Categories", listed: "live" },
        { ...listing, id: "dv_draft", name: "Draft", listed: "draft" },
      ]);
      await db.insert(directoryVendorCategories).values([
        { directoryVendorId: "dv_two", category: "venue" },
        { directoryVendorId: "dv_two", category: "catering" },
        { directoryVendorId: "dv_draft", category: "venue" },
      ]);
      // The wedding's CRM links dv_two only.
      await db.insert(vendors).values({
        id: "ven_two",
        weddingId: BOOTSTRAP_WEDDING_ID,
        directoryVendorId: "dv_two",
        name: "Two Categories",
        category: "venue",
        createdAt: now,
        updatedAt: now,
      });
      const directory = createDirectoryService();

      const two = await run(directory.getLiveListingById("dv_two", BOOTSTRAP_WEDDING_ID));
      expect(two?.name).toBe("Two Categories");
      expect(two?.createdAt).toBe(Math.floor(now.getTime() / 1000) * 1000);
      expect(two?.categories.toSorted()).toEqual(["catering", "venue"]);
      // D1 returns the EXISTS as an integer; the service hands back a boolean.
      expect(two?.inWedding).toBe(true);

      const none = await run(directory.getLiveListingById("dv_none", BOOTSTRAP_WEDDING_ID));
      expect(none?.categories).toEqual([]);
      expect(none?.inWedding).toBe(false);

      expect(await run(directory.getLiveListingById("dv_draft", BOOTSTRAP_WEDDING_ID))).toBeNull();
      expect(
        await run(directory.getLiveListingById("dv_missing", BOOTSTRAP_WEDDING_ID)),
      ).toBeNull();
    },
    MF_TIMEOUT_MS,
  );

  it(
    "consumeClaim burns the token and holds the claim, from the write's RETURNING row",
    async () => {
      const now = new Date();
      await db.insert(vendors).values({
        id: "ven_claim",
        weddingId: BOOTSTRAP_WEDDING_ID,
        name: "Claim Florals",
        category: "florals",
        createdAt: now,
        updatedAt: now,
      });
      const directory = createDirectoryService();
      const { claimToken, directoryVendorId } = await run(
        directory.seedFromCrm(BOOTSTRAP_WEDDING_ID, "ven_claim", {
          name: "Claim Florals",
          description: null,
          email: "claim@example.com",
          phone: null,
          website: null,
          instagram: null,
          locationText: null,
          priceBand: null,
          priceMinMinor: null,
          priceMaxMinor: null,
          categories: ["florals", "decor_styling"],
        }),
      );

      // A second live token for the same listing, as a couple's enquiry mints.
      const second = await run(
        directory.issueClaimForListing({
          id: directoryVendorId,
          ownerOrgId: null,
          reviewOrgId: null,
          email: "claim@example.com",
          name: "Claim Florals",
          phone: null,
          claimedByProfileId: null,
          leadForwardEmail: null,
        }),
      );
      expect(second).not.toBeNull();

      const listing = await run(directory.consumeClaim(claimToken, "org_claim", "usr_claim"));
      expect(listing.id).toBe(directoryVendorId);
      expect(listing.ownerOrgId).toBeNull();
      expect(listing.awaitingConfirmation).toBe(true);
      expect(listing.listed).toBe("draft");
      expect(listing.categories.toSorted()).toEqual(["decor_styling", "florals"]);

      const [row] = await db
        .select()
        .from(directoryVendors)
        .where(eq(directoryVendors.id, directoryVendorId));
      expect(row?.claimedByProfileId).toBeNull();
      expect(row?.reviewOrgId).toBe("org_claim");
      expect(row?.reviewProfileId).toBe("usr_claim");
      // The bind's batch burned the listing's other token too.
      const claims = await db
        .select()
        .from(vendorClaims)
        .where(eq(vendorClaims.directoryVendorId, directoryVendorId));
      expect(claims).toHaveLength(2);
      expect(claims.every((c) => c.consumedAt !== null)).toBe(true);
      const late = await Effect.runPromiseExit(
        directory
          .consumeClaim(second!.claimToken, "org_late", "usr_late")
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(
        Exit.isFailure(late) &&
          Option.getOrUndefined(Cause.findErrorOption(late.cause)) instanceof ClaimInvalid,
      ).toBe(true);

      const reuse = await Effect.runPromiseExit(
        directory
          .consumeClaim(claimToken, "org_other", "usr_other")
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(
        Exit.isFailure(reuse) &&
          Option.getOrUndefined(Cause.findErrorOption(reuse.cause)) instanceof ClaimInvalid,
      ).toBe(true);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "consumeClaim refuses an org that already owns a listing, and the owner index is unique",
    async () => {
      const now = new Date();
      const directory = createDirectoryService();
      const base = { listed: "live", createdAt: now, updatedAt: now };
      await db.insert(directoryVendors).values([
        { id: "dv_owned", ownerOrgId: "org_owner", name: "Owned", ...base },
        { id: "dv_open", ownerOrgId: null, name: "Open", ...base },
      ]);
      const claim = await run(
        directory.issueClaimForListing({
          id: "dv_open",
          ownerOrgId: null,
          reviewOrgId: null,
          email: "open@example.com",
          name: "Open",
          phone: null,
          claimedByProfileId: null,
          leadForwardEmail: null,
        }),
      );

      const refused = await Effect.runPromiseExit(
        directory
          .consumeClaim(claim!.claimToken, "org_owner", "usr_owner")
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(
        Exit.isFailure(refused) &&
          Option.getOrUndefined(Cause.findErrorOption(refused.cause)) instanceof
            OrgAlreadyHasListing,
      ).toBe(true);
      const [open] = await db
        .select()
        .from(vendorClaims)
        .where(eq(vendorClaims.directoryVendorId, "dv_open"));
      expect(open?.consumedAt).toBeNull();

      // The unique owner index, on D1's own SQLite: a second owned row fails.
      // ddl-lockstep.test.ts checks that migration 0071 builds the same index.
      await expect(
        db
          .insert(directoryVendors)
          .values({ id: "dv_dup", ownerOrgId: "org_owner", name: "Dup", ...base })
          .run(),
      ).rejects.toThrow();

      // The same holds for an org's pending claim (migration 0074).
      await db
        .insert(directoryVendors)
        .values({ id: "dv_pending", reviewOrgId: "org_pending", name: "Pending", ...base });
      await expect(
        db
          .insert(directoryVendors)
          .values({ id: "dv_pending2", reviewOrgId: "org_pending", name: "Pending 2", ...base })
          .run(),
      ).rejects.toThrow();
    },
    MF_TIMEOUT_MS,
  );

  it(
    "upsertListingForOrg answers an update from the UPDATE's RETURNING row",
    async () => {
      const directory = createDirectoryService();
      const body = {
        name: "Upsert Cakes",
        description: null,
        email: "cakes@example.com",
        phone: null,
        website: null,
        instagram: null,
        locationText: "Hobart",
        priceBand: null,
        priceMinMinor: null,
        priceMaxMinor: null,
        categories: ["cake"],
      };
      const first = await run(directory.upsertListingForOrg("org_upsert", body));
      const second = await run(
        directory.upsertListingForOrg("org_upsert", {
          ...body,
          name: "Upsert Cakes Renamed",
          categories: ["venue", "cake"],
        }),
      );

      expect(second.id).toBe(first.id);
      expect(second.name).toBe("Upsert Cakes Renamed");
      expect(second.locationText).toBe("Hobart");
      // Stored at second precision; the first save answers from memory.
      expect(second.createdAt).toBe(Math.floor(first.createdAt / 1000) * 1000);
      expect(second.categories).toEqual(["cake", "venue"]);
      const stored = await db
        .select({ category: directoryVendorCategories.category })
        .from(directoryVendorCategories)
        .where(eq(directoryVendorCategories.directoryVendorId, second.id));
      expect(stored.map((r) => r.category).toSorted()).toEqual(second.categories);

      // A repeated category fails the replace batch on its primary key, and
      // the batch commits nothing: the stored set is the one saved above.
      const dup = await Effect.runPromiseExit(
        directory
          .upsertListingForOrg("org_upsert", { ...body, categories: ["florals", "florals"] })
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(dup)).toBe(true);
      const after = await db
        .select({ category: directoryVendorCategories.category })
        .from(directoryVendorCategories)
        .where(eq(directoryVendorCategories.directoryVendorId, second.id));
      expect(after.map((r) => r.category).toSorted()).toEqual(["cake", "venue"]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "the retention sweep dates each gift summary notice from its cohort read",
    async () => {
      // Give the seeded wedding real dates: the final event is open-ended, so
      // its start is its effective end.
      await db
        .update(events)
        .set({ startAt: "2025-03-01T10:00:00+11:00", endAt: "2025-03-01T12:00:00+11:00" })
        .where(eq(events.id, EVENT_A));
      await db
        .update(events)
        .set({ startAt: "2025-04-20T10:00:00+11:00", endAt: "" })
        .where(eq(events.id, EVENT_B));
      const stamp = new Date("2025-04-21T00:00:00.000Z");
      await db.insert(registrySettings).values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        published: true,
        createdAt: stamp,
        updatedAt: stamp,
      });
      await db.insert(registryContributions).values({
        id: "rct_d1_sweep",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: null,
        familyId: FAMILY_ID,
        status: "succeeded",
        amountMinor: 5_000,
        currency: "AUD",
        stripeCheckoutSessionId: "cs_d1_sweep",
        createdAt: stamp,
        updatedAt: stamp,
      });

      const seen: GiftSummaryNotice[] = [];
      const deleted = await run(
        retentionService.sweepExpiredGuestData(
          new Date("2026-06-17T04:00:00.000Z"),
          {},
          (notices) =>
            Effect.sync(() => {
              seen.push(...notices);
            }),
        ),
      );

      expect(deleted).toBe(2);
      expect(seen.map((n) => [n.weddingId, n.retainedFrom])).toEqual([
        [BOOTSTRAP_WEDDING_ID, { rule: "final-event", on: "2025-04-20" }],
      ]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "the retention sweep takes a cohort past D1's 100 bound parameters, weddings and households alike",
    async () => {
      // 101 expired weddings with a household each: both id lists the sweep
      // sends to D1 hold more ids than one statement may bind.
      const n = 101;
      const stamp = new Date("2025-01-01T00:00:00.000Z");
      const ids = Array.from(
        { length: n },
        (_, i) => `wed_d1_cohort_${String(i).padStart(3, "0")}`,
      );
      await db.run(
        insertManyViaJsonEach(
          weddings,
          ids.map((id) => ({
            id,
            slug: `slug-${id}`,
            displayName: `Wedding ${id}`,
            createdAt: stamp,
            updatedAt: stamp,
          })),
        ),
      );
      await db.run(
        insertManyViaJsonEach(
          events,
          ids.map((id) => ({
            id: `ev_${id}`,
            weddingId: id,
            slug: "ceremony",
            name: "Ceremony",
            startAt: "2025-01-01T10:00:00+00:00",
            endAt: "2025-01-01T11:00:00+00:00",
            timezone: "UTC",
          })),
        ),
      );
      await db.run(
        insertManyViaJsonEach(
          families,
          ids.map((id, i) => ({
            id: `fam_${id}`,
            weddingId: id,
            publicId: `COHORT${String(i).padStart(3, "0")}`,
            familyName: "Family",
            createdAt: stamp,
            updatedAt: stamp,
          })),
        ),
      );

      await run(retentionService.sweepExpiredGuestData(new Date("2026-06-17T04:00:00.000Z")));

      const left = await db
        .select({ id: families.id })
        .from(families)
        .where(inArray(families.weddingId, jsonEachIn(ids)));
      expect(left).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "the retention sweep stores a gift summary only with the delete it records: one batch, or neither",
    async () => {
      await db
        .update(events)
        // Inside the 30-day hold-back, so the batch's failure deletes nothing.
        .set({ startAt: "2025-06-01T10:00:00+11:00", endAt: "2025-06-01T12:00:00+11:00" })
        .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID));
      const stamp = new Date("2025-06-02T00:00:00.000Z");
      await db.insert(registrySettings).values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        published: true,
        createdAt: stamp,
        updatedAt: stamp,
      });
      await db.insert(registryContributions).values({
        id: "rct_d1_atomic",
        weddingId: BOOTSTRAP_WEDDING_ID,
        itemId: null,
        familyId: FAMILY_ID,
        status: "succeeded",
        amountMinor: 5_000,
        currency: "AUD",
        stripeCheckoutSessionId: "cs_d1_atomic",
        createdAt: stamp,
        updatedAt: stamp,
      });
      const now = new Date("2026-06-17T04:00:00.000Z");
      const summary = async () =>
        (
          await db
            .select({ json: registrySettings.giftSummaryJson })
            .from(registrySettings)
            .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
        )[0]?.json ?? null;

      // The families delete runs ahead of the summary in the batch; failing it
      // must take the summary, and the guest deletes before it, down too.
      await d1
        .prepare(
          "CREATE TRIGGER fail_family_delete BEFORE DELETE ON families BEGIN SELECT RAISE(ABORT, 'boom'); END",
        )
        .run();
      try {
        const exit = await run(Effect.exit(retentionService.sweepExpiredGuestData(now)));
        expect(Exit.isFailure(exit)).toBe(true);
        expect(await summary()).toBeNull();
        expect(await db.select().from(guests).where(eq(guests.familyId, FAMILY_ID))).not.toEqual(
          [],
        );
      } finally {
        // beforeEach clears rows, not triggers.
        await d1.prepare("DROP TRIGGER IF EXISTS fail_family_delete").run();
      }

      // The next run counts the gift once: nothing of the failed run was kept.
      await run(retentionService.sweepExpiredGuestData(now));
      expect(JSON.parse((await summary()) ?? "{}").contributions).toEqual({
        count: 1,
        totals: [{ currency: "AUD", amountMinor: 5_000, count: 1 }],
        gifts: [{ on: "2025-06-02", amountMinor: 5_000, currency: "AUD" }],
      });
      expect(await db.select().from(guests).where(eq(guests.familyId, FAMILY_ID))).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "the currency guards hold inside their own statements on D1",
    async () => {
      // Both rules ride in the write itself — a NOT EXISTS on the weddings
      // UPDATE, an EXISTS in the settings upsert's conflict WHERE — so the
      // engine that evaluates them is the one to test them on.
      const stamp = new Date("2026-01-01T00:00:00.000Z");
      await db.insert(registrySettings).values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        published: true,
        cashGiftsEnabled: true,
        stripeAccountId: "acct_d1_currency",
        stripeConnectedByOsnProfileId: "usr_test",
        stripeChargesEnabled: true,
        stripeDefaultCurrency: "AUD",
        createdAt: stamp,
        updatedAt: stamp,
      });
      const currency = async () =>
        (
          await db
            .select({ currency: weddings.currency })
            .from(weddings)
            .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
        )[0]?.currency;

      // Money gifts on, account settles in AUD: the change is refused.
      const locked = await run(
        Effect.exit(
          weddingSettingsService.update(BOOTSTRAP_WEDDING_ID, { currency: "USD" }, "usr_d1"),
        ),
      );
      expect(Exit.isFailure(locked)).toBe(true);
      if (Exit.isFailure(locked)) {
        expect(locked.cause.toString()).toContain(new CurrencyLockedByCashGifts()._tag);
      }
      expect(await currency()).toBe("AUD");

      // Off, it goes through; switching back on against an AUD account is then
      // refused, from the upsert's own check as much as the read before it.
      await db
        .update(registrySettings)
        .set({ cashGiftsEnabled: false })
        .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID));
      await run(weddingSettingsService.update(BOOTSTRAP_WEDDING_ID, { currency: "USD" }, "usr_d1"));
      expect(await currency()).toBe("USD");
      const mismatched = await run(
        Effect.exit(
          registryService.updateSettings(
            BOOTSTRAP_WEDDING_ID,
            { cashGiftsEnabled: true },
            PAYING_SITE,
          ),
        ),
      );
      expect(Exit.isFailure(mismatched)).toBe(true);
      if (Exit.isFailure(mismatched)) {
        expect(mismatched.cause.toString()).toContain("CurrencyMismatch");
      }
      // A save that writes reads the wedding's currency back in the upsert's
      // own RETURNING, as a subquery on the wedding row. USD here, so the
      // answer names the mismatch; the "AUD" fallback would say money is off.
      const saved = await run(
        registryService.updateSettings(BOOTSTRAP_WEDDING_ID, { headline: "Ours" }, PAYING_SITE),
      );
      expect(saved.moneyGiftsBlockedBy).toBe("currency_mismatch");

      // Once the two agree, the upsert's EXISTS lets the switch on.
      await run(weddingSettingsService.update(BOOTSTRAP_WEDDING_ID, { currency: "AUD" }, "usr_d1"));
      const enabled = await run(
        registryService.updateSettings(
          BOOTSTRAP_WEDDING_ID,
          { cashGiftsEnabled: true },
          PAYING_SITE,
        ),
      );
      expect(enabled.cashGiftsEnabled).toBe(true);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "the retention sweep stores a run's summaries across several statements, all with the delete or none",
    async () => {
      // As many full lists of money gifts as one run takes: more JSON than one
      // store statement binds, so the batch carries several. All inside the
      // 30-day hold-back, so a failed batch deletes nothing.
      const n = MAX_LISTED_GIFTS_PER_SWEEP / GIFT_SUMMARY_MAX_LISTED;
      const stamp = new Date("2025-06-02T00:00:00.000Z");
      const ids = Array.from({ length: n }, (_, i) => `wed_d1_chunk_${i}`);
      await db.run(
        insertManyViaJsonEach(
          weddings,
          ids.map((id) => ({
            id,
            slug: `slug-${id}`,
            displayName: `Wedding ${id}`,
            createdAt: stamp,
            updatedAt: stamp,
          })),
        ),
      );
      await db.run(
        insertManyViaJsonEach(
          events,
          ids.map((id) => ({
            id: `ev_${id}`,
            weddingId: id,
            slug: "ceremony",
            name: "Ceremony",
            startAt: "2025-06-01T10:00:00+11:00",
            endAt: "2025-06-01T12:00:00+11:00",
            timezone: "Australia/Sydney",
          })),
        ),
      );
      await db.run(
        insertManyViaJsonEach(
          families,
          ids.map((id, i) => ({
            id: `fam_${id}`,
            weddingId: id,
            publicId: `CHUNK${String(i).padStart(3, "0")}`,
            familyName: "Family",
            createdAt: stamp,
            updatedAt: stamp,
          })),
        ),
      );
      await db.run(
        insertManyViaJsonEach(
          registrySettings,
          ids.map((id) => ({ weddingId: id, published: true, createdAt: stamp, updatedAt: stamp })),
        ),
      );
      await db.run(
        insertManyViaJsonEach(
          registryContributions,
          ids.flatMap((id) =>
            Array.from({ length: GIFT_SUMMARY_MAX_LISTED }, (_, g) => ({
              id: `rct_${id}_${g}`,
              weddingId: id,
              itemId: null,
              familyId: `fam_${id}`,
              status: "succeeded" as const,
              amountMinor: 100_000_000 + g,
              currency: "AUD",
              stripeCheckoutSessionId: `cs_${id}_${g}`,
              createdAt: new Date(stamp.getTime() + g * 1_000),
              updatedAt: stamp,
            })),
          ),
        ),
      );
      const now = new Date("2026-06-17T04:00:00.000Z");
      const stored = async () =>
        db
          .select({ weddingId: registrySettings.weddingId, json: registrySettings.giftSummaryJson })
          .from(registrySettings)
          .where(inArray(registrySettings.weddingId, jsonEachIn(ids)));
      const households = async () =>
        db
          .select()
          .from(families)
          .where(inArray(families.weddingId, jsonEachIn(ids)));

      // Fails the LAST summary row written — by then every earlier store
      // statement has run inside the batch — so a pass proves the earlier
      // statements roll back with it.
      await d1
        .prepare(
          `CREATE TRIGGER fail_last_summary BEFORE UPDATE OF gift_summary_json ON registry_settings WHEN (SELECT count(*) FROM registry_settings WHERE gift_summary_json IS NOT NULL AND wedding_id LIKE 'wed_d1_chunk_%') >= ${n - 1} BEGIN SELECT RAISE(ABORT, 'boom'); END`,
        )
        .run();
      try {
        const exit = await run(Effect.exit(retentionService.sweepExpiredGuestData(now)));
        expect(Exit.isFailure(exit)).toBe(true);
        expect((await stored()).every((row) => row.json === null)).toBe(true);
        expect(await households()).toHaveLength(n);
      } finally {
        // beforeEach clears rows, not triggers.
        await d1.prepare("DROP TRIGGER IF EXISTS fail_last_summary").run();
      }

      // Without the fault every summary lands, each with its full list, and
      // the run did need more than one statement to carry them.
      await run(retentionService.sweepExpiredGuestData(now));
      const rows = await stored();
      expect(rows).toHaveLength(n);
      const summaries = new Map(
        rows.map((row) => [row.weddingId, JSON.parse(row.json ?? "{}") as GiftSummary] as const),
      );
      for (const summary of summaries.values()) {
        expect(summary.contributions.count).toBe(GIFT_SUMMARY_MAX_LISTED);
        expect(summary.contributions.gifts).toHaveLength(GIFT_SUMMARY_MAX_LISTED);
        expect(summary.contributions.gifts[0]?.amountMinor).toBe(100_000_000);
      }
      expect(packGiftSummaries(summaries).length).toBeGreaterThan(1);
      expect(await households()).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it("the retention sweep counts a plus-one with their inviter's household, each row once", async () => {
    // Real D1 applies the inviter's delete cascade to the plus-one and reports
    // every row it removed. The plus-one is inserted after the inviter, so the
    // guests delete meets the inviter first and the cascade takes the plus-one.
    // The bootstrap wedding holds guests; a recent date keeps them out of this
    // run whatever the sweep makes of its blank event times.
    await db
      .update(events)
      .set({ startAt: "2026-06-01T10:00:00+00:00", endAt: "2026-06-01T11:00:00+00:00" })
      .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID));
    const stamp = new Date("2023-01-01T00:00:00.000Z");
    await db.insert(weddings).values({
      id: "wed_d1_plus",
      slug: "slug-wed_d1_plus",
      displayName: "Plus-one wedding",
      createdAt: stamp,
      updatedAt: stamp,
    });
    await db.insert(events).values({
      id: "ev_d1_plus",
      weddingId: "wed_d1_plus",
      slug: "ceremony",
      name: "Ceremony",
      startAt: "2023-02-01T10:00:00+00:00",
      endAt: "2023-02-01T11:00:00+00:00",
      timezone: "UTC",
    });
    await db.insert(families).values({
      id: "fam_d1_plus",
      weddingId: "wed_d1_plus",
      publicId: "PLUS0001",
      familyName: "Plus",
      createdAt: stamp,
      updatedAt: stamp,
    });
    await db.insert(guests).values({
      id: "gst_d1_plus",
      familyId: "fam_d1_plus",
      firstName: "Ana",
      source: "manual",
      createdAt: stamp,
      updatedAt: stamp,
    });
    await db.insert(guests).values({
      id: "gst_d1_plus_one",
      familyId: "fam_d1_plus",
      firstName: "Sam",
      source: "manual",
      plusOneOfGuestId: "gst_d1_plus",
      createdAt: stamp,
      updatedAt: stamp,
    });

    expect(
      await run(retentionService.sweepExpiredGuestData(new Date("2026-06-17T04:00:00.000Z"))),
    ).toBe(2);
    const left = await db
      .select({ id: guests.id })
      .from(guests)
      .where(eq(guests.familyId, "fam_d1_plus"));
    expect(left).toEqual([]);
  });

  it(
    "the retention sweep deletes a wedding past the 30-day hold-back without its summary, and holds back one inside it",
    async () => {
      // The bootstrap wedding fell due on 2026-05-01: past the ceiling on
      // 2026-06-17. A second wedding fell due on 2026-06-01: inside it.
      await db
        .update(events)
        .set({ startAt: "2025-05-01T10:00:00+11:00", endAt: "2025-05-01T12:00:00+11:00" })
        .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID));
      const stamp = new Date("2025-05-02T00:00:00.000Z");
      const inside = "wed_d1_inside";
      await db.insert(weddings).values({
        id: inside,
        slug: "inside",
        displayName: "Inside",
        createdAt: stamp,
        updatedAt: stamp,
      });
      await db.insert(events).values({
        id: "ev_d1_inside",
        weddingId: inside,
        slug: "ceremony",
        name: "Ceremony",
        startAt: "2025-06-01T10:00:00+11:00",
        endAt: "2025-06-01T12:00:00+11:00",
        timezone: "Australia/Sydney",
      });
      await db.insert(families).values({
        id: "fam_d1_inside",
        weddingId: inside,
        publicId: "INSIDE001",
        familyName: "Inside",
        createdAt: stamp,
        updatedAt: stamp,
      });
      for (const [weddingId, familyId, n] of [
        [BOOTSTRAP_WEDDING_ID, FAMILY_ID, "a"],
        [inside, "fam_d1_inside", "b"],
      ] as const) {
        await db.insert(registrySettings).values({
          weddingId,
          published: true,
          createdAt: stamp,
          updatedAt: stamp,
        });
        await db.insert(registryContributions).values({
          id: `rct_d1_ceiling_${n}`,
          weddingId,
          itemId: null,
          familyId,
          status: "succeeded",
          amountMinor: 5_000,
          currency: "AUD",
          stripeCheckoutSessionId: `cs_d1_ceiling_${n}`,
          createdAt: stamp,
          updatedAt: stamp,
        });
      }
      const householdsOf = async (weddingId: string) =>
        db.select().from(families).where(eq(families.weddingId, weddingId));
      const summaryOf = async (weddingId: string) =>
        (
          await db
            .select({ json: registrySettings.giftSummaryJson })
            .from(registrySettings)
            .where(eq(registrySettings.weddingId, weddingId))
        )[0]?.json ?? null;

      // Every summary write fails; the deletes do not.
      await d1
        .prepare(
          "CREATE TRIGGER fail_summary_write BEFORE UPDATE OF gift_summary_json ON registry_settings BEGIN SELECT RAISE(ABORT, 'boom'); END",
        )
        .run();
      try {
        const exit = await run(
          Effect.exit(retentionService.sweepExpiredGuestData(new Date("2026-06-17T04:00:00.000Z"))),
        );
        expect(Exit.isSuccess(exit)).toBe(true);
        // Past the ceiling: deleted, with no record.
        expect(await householdsOf(BOOTSTRAP_WEDDING_ID)).toEqual([]);
        expect(await summaryOf(BOOTSTRAP_WEDDING_ID)).toBeNull();
        // Inside it: the first batch rolled back whole, so it waits for a run
        // that can write its record.
        expect(await householdsOf(inside)).toHaveLength(1);
        expect(await summaryOf(inside)).toBeNull();
      } finally {
        // beforeEach clears rows, not triggers.
        await d1.prepare("DROP TRIGGER IF EXISTS fail_summary_write").run();
      }
    },
    MF_TIMEOUT_MS,
  );

  it(
    "the retention sweep reaches every expired wedding across runs, past its per-run cap",
    async () => {
      // The bootstrap wedding has a household; a recent date keeps it out of
      // this run whatever the sweep makes of its blank event times.
      await db
        .update(events)
        .set({ startAt: "2026-06-01T10:00:00+00:00", endAt: "2026-06-01T11:00:00+00:00" })
        .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID));
      // One more expired wedding than one run takes, each a day later than the
      // last, so the cap's oldest-first order leaves exactly the newest behind.
      const n = MAX_WEDDINGS_PER_SWEEP + 1;
      const stamp = new Date("2023-01-01T00:00:00.000Z");
      const day = 24 * 60 * 60 * 1000;
      const ids = Array.from({ length: n }, (_, i) => `wed_d1_cap_${String(i).padStart(3, "0")}`);
      const dateOf = (i: number) => new Date(stamp.getTime() + i * day).toISOString().slice(0, 10);
      await db.run(
        insertManyViaJsonEach(
          weddings,
          ids.map((id) => ({
            id,
            slug: `slug-${id}`,
            displayName: `Wedding ${id}`,
            createdAt: stamp,
            updatedAt: stamp,
          })),
        ),
      );
      await db.run(
        insertManyViaJsonEach(
          events,
          ids.map((id, i) => ({
            id: `ev_${id}`,
            weddingId: id,
            slug: "ceremony",
            name: "Ceremony",
            startAt: `${dateOf(i)}T10:00:00+00:00`,
            endAt: `${dateOf(i)}T11:00:00+00:00`,
            timezone: "UTC",
          })),
        ),
      );
      await db.run(
        insertManyViaJsonEach(
          families,
          ids.map((id, i) => ({
            id: `fam_${id}`,
            weddingId: id,
            publicId: `CAP${String(i).padStart(3, "0")}`,
            familyName: "Family",
            createdAt: stamp,
            updatedAt: stamp,
          })),
        ),
      );
      const now = new Date("2026-06-17T04:00:00.000Z");
      const householdsLeft = async () =>
        (
          await db
            .select({ weddingId: families.weddingId })
            .from(families)
            .where(inArray(families.weddingId, jsonEachIn(ids)))
        ).map((r) => r.weddingId);

      await run(retentionService.sweepExpiredGuestData(now));
      expect(await householdsLeft()).toEqual([ids[n - 1]]);

      // The swept weddings keep their events but hold nothing left to delete,
      // so they no longer fill the cap and the next run reaches the newest.
      await run(retentionService.sweepExpiredGuestData(now));
      expect(await householdsLeft()).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "the retention sweep keeps and counts weddings whose event Start is not a date, or that have no events, until three years after their creation",
    async () => {
      // As text, `TBD` sorts after every date and `1st Nov 2026` before every
      // cutoff, so neither says when the wedding ends. Both are kept, and the
      // count reaches the log on a run with nothing else due. Two created more
      // than three years before the run are deleted, one of them with a
      // readable event still ahead, which does not hold it back; that count
      // has a line of its own. A wedding with no events is treated the same:
      // the old one is deleted and counted on a line of its own, the recent
      // one kept and not counted, and one whose creation time is in
      // milliseconds kept and counted. Over D1, whose GLOB patterns are capped
      // at 50 bytes.
      await db
        .update(events)
        .set({ startAt: "2026-06-01T10:00:00+00:00", endAt: "2026-06-01T11:00:00+00:00" })
        .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID));
      const recent = new Date("2024-01-01T00:00:00.000Z");
      const old = new Date("2023-01-01T00:00:00.000Z");
      // A null Start is a wedding with no events.
      const undated = [
        ["wed_d1_tbd", "TBD", "UNDATED01", recent],
        ["wed_d1_nov", "1st Nov 2026", "UNDATED02", recent],
        ["wed_d1_old", "TBD", "UNDATED03", old],
        ["wed_d1_mixed", "TBD", "UNDATED04", old],
        ["wed_d1_none_recent", null, "UNDATED05", recent],
        ["wed_d1_none_old", null, "UNDATED06", old],
        ["wed_d1_none_ms", null, "UNDATED07", old],
      ] as const;
      for (const [id, startAt, publicId, stamp] of undated) {
        await db.insert(weddings).values({
          id,
          slug: `slug-${id}`,
          displayName: `Wedding ${id}`,
          createdAt: stamp,
          updatedAt: stamp,
        });
        if (startAt !== null) {
          await db.insert(events).values({
            id: `ev_${id}`,
            weddingId: id,
            slug: "ceremony",
            name: "Ceremony",
            startAt,
            endAt: "",
            timezone: "UTC",
          });
        }
        await db.insert(families).values({
          id: `fam_${id}`,
          weddingId: id,
          publicId,
          familyName: "Family",
          createdAt: stamp,
          updatedAt: stamp,
        });
      }
      await db.insert(events).values({
        id: "ev_wed_d1_mixed_later",
        weddingId: "wed_d1_mixed",
        slug: "reception",
        name: "Reception",
        startAt: "2027-01-10T10:00:00+00:00",
        endAt: "",
        timezone: "UTC",
      });
      await db
        .update(weddings)
        .set({ createdAt: sql`${old.getTime()}` })
        .where(eq(weddings.id, "wed_d1_none_ms"));

      const logs = await captureLogs(() =>
        run(retentionService.sweepExpiredGuestData(new Date("2026-06-17T04:00:00.000Z"))),
      );

      const left = await db
        .select({ weddingId: families.weddingId })
        .from(families)
        .where(inArray(families.weddingId, jsonEachIn(undated.map(([id]) => id))));
      expect(left.map((r) => r.weddingId).toSorted()).toEqual([
        "wed_d1_none_ms",
        "wed_d1_none_recent",
        "wed_d1_nov",
        "wed_d1_tbd",
      ]);
      expect(
        logs.split("\n").filter((line) => line.includes("kept weddings it cannot date")),
      ).toEqual([expect.stringContaining('"weddings":3')]);
      expect(
        logs.split("\n").filter((line) => line.includes("three years after they were created")),
      ).toEqual([expect.stringContaining('"weddings":2')]);
      expect(
        logs.split("\n").filter((line) => line.includes("deleted weddings that have no events")),
      ).toEqual([expect.stringContaining('"weddings":1')]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "a double submit over D1 names one plus-one and copies the inviter's invitations once",
    async () => {
      await db.update(guests).set({ plusOneAllowed: true }).where(eq(guests.id, GUEST_1));
      // Both calls may read "no plus-one yet" before either writes: the loser's
      // guest insert is skipped by the one-per-guest index, and its invitation
      // copy — which reaches the new id only through that row — copies nothing
      // instead of failing the batch on a foreign key.
      const results = await Promise.all([
        run(plusOneService.save(FAMILY_ID, GUEST_1, { firstName: "Sam", lastName: "" })),
        run(plusOneService.save(FAMILY_ID, GUEST_1, { firstName: "Sam", lastName: "" })),
      ]);
      const rows = await db.select().from(guests).where(eq(guests.plusOneOfGuestId, GUEST_1));
      expect(rows).toHaveLength(1);
      expect(results.map((r) => r.plusOne.guestId)).toEqual([rows[0]!.id, rows[0]!.id]);
      expect(results.filter((r) => r.created)).toHaveLength(1);
      const links = await db
        .select({ eventId: guestEvents.eventId })
        .from(guestEvents)
        .where(eq(guestEvents.guestId, rows[0]!.id));
      expect(links.map((l) => l.eventId).toSorted()).toEqual([EVENT_A, EVENT_B]);
      // The change row rides the batch that names them, so the skipped submit
      // logs nothing.
      const logged = await db
        .select({ guestId: rsvpChanges.guestId, kind: rsvpChanges.kind })
        .from(rsvpChanges);
      expect(logged).toEqual([{ guestId: GUEST_1, kind: "plus_one_added" }]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "an organiser's status-only save and its change-log row commit together over D1",
    async () => {
      await run(
        rsvpService.submitRsvps([
          {
            guestId: GUEST_1,
            eventId: EVENT_A,
            status: "attending",
            dietary: "No nuts",
            dietaryPresets: [],
            dietaryConsent: true,
          },
        ]),
      );
      const status = async () =>
        (await db.select({ status: rsvps.status }).from(rsvps).where(eq(rsvps.guestId, GUEST_1)))[0]
          ?.status;
      const save = () =>
        rsvpService.recordStatus({
          weddingId: BOOTSTRAP_WEDDING_ID,
          familyId: FAMILY_ID,
          guestId: GUEST_1,
          eventId: EVENT_A,
          status: "declined",
          recordedByOsnProfileId: "usr_test",
        });

      // The log row rides behind the status in one batch; failing it must take
      // the status down with it.
      await d1
        .prepare(
          "CREATE TRIGGER fail_change_log BEFORE INSERT ON rsvp_changes BEGIN SELECT RAISE(ABORT, 'boom'); END",
        )
        .run();
      try {
        const exit = await run(Effect.exit(save()));
        expect(Exit.isFailure(exit)).toBe(true);
        expect(await status()).toBe("attending");
        expect(await db.select().from(rsvpChanges)).toEqual([]);
      } finally {
        // beforeEach clears rows, not triggers.
        await d1.prepare("DROP TRIGGER IF EXISTS fail_change_log").run();
      }

      // And the other way round: a status write that fails takes its log row
      // with it, whatever order the two ride in.
      await d1
        .prepare(
          "CREATE TRIGGER fail_status_write BEFORE UPDATE ON rsvps BEGIN SELECT RAISE(ABORT, 'boom'); END",
        )
        .run();
      try {
        const exit = await run(Effect.exit(save()));
        expect(Exit.isFailure(exit)).toBe(true);
        expect(await status()).toBe("attending");
        expect(await db.select().from(rsvpChanges)).toEqual([]);
      } finally {
        await d1.prepare("DROP TRIGGER IF EXISTS fail_status_write").run();
      }

      const stored = await run(save());
      expect(stored.status).toBe("declined");
      expect(stored.dietary).toBe("No nuts");
      expect(await status()).toBe("declined");
      expect(
        await db
          .select({
            guestId: rsvpChanges.guestId,
            kind: rsvpChanges.kind,
            actor: rsvpChanges.actorOsnProfileId,
          })
          .from(rsvpChanges),
      ).toEqual([{ guestId: GUEST_1, kind: "host_status_set", actor: "usr_test" }]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "two households naming plus-ones at once over D1 cannot pass the guest cap",
    async () => {
      // One place left under the cap. Each inviter is a different guest, so the
      // one-per-guest index cannot stop the second insert: only a cap check
      // inside the write can.
      const now = new Date();
      await db.insert(families).values({
        id: "fam_fill",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "FILL-0001",
        familyName: "Filler",
        createdAt: now,
        updatedAt: now,
      });
      const filler = Array.from({ length: BASE_GUEST_CAP - 3 }, (_, i) => ({
        id: `g_fill_${i}`,
        familyId: "fam_fill",
        firstName: `Filler${i}`,
        createdAt: now,
        updatedAt: now,
      }));
      // Under D1's 100-parameter statement limit.
      for (let i = 0; i < filler.length; i += 10) {
        await db.insert(guests).values(filler.slice(i, i + 10));
      }
      await db.update(guests).set({ plusOneAllowed: true }).where(eq(guests.familyId, FAMILY_ID));

      const outcomes = await Promise.all(
        [GUEST_1, GUEST_2].map((inviter) =>
          run(
            plusOneService
              .save(FAMILY_ID, inviter, { firstName: `Plus ${inviter}`, lastName: "" })
              .pipe(
                Effect.match({
                  onFailure: (e) => e._tag,
                  onSuccess: (r) => (r.created ? "created" : "not created"),
                }),
              ),
          ),
        ),
      );

      const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(guests);
      expect(n).toBe(BASE_GUEST_CAP);
      expect(outcomes.toSorted()).toEqual(["CapacityExceeded", "created"]);
      // The loser's batch copied no invitation either: only the winner's
      // plus-one exists, with its inviter's invitations and nothing more.
      const named = await db
        .select({ id: guests.id, of: guests.plusOneOfGuestId })
        .from(guests)
        .where(sql`${guests.plusOneOfGuestId} IS NOT NULL`);
      expect(named).toHaveLength(1);
      const links = await db
        .select({ guestId: guestEvents.guestId })
        .from(guestEvents)
        .where(eq(guestEvents.guestId, named[0]!.id));
      expect(links).toHaveLength(named[0]!.of === GUEST_1 ? 2 : 1);
      const [{ total }] = await db.select({ total: sql<number>`count(*)` }).from(guestEvents);
      expect(total).toBe(3 + links.length);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "an import's batch rolls back over D1 when a plus-one named after its cap check takes the last place",
    async () => {
      // 99 guests: one place left, and the import adds one guest in a new household.
      await fillGuests(BASE_GUEST_CAP - 3);
      await db.update(guests).set({ plusOneAllowed: true }).where(eq(guests.id, GUEST_1));
      const racing = namingBeforeFirstBatch([GUEST_1]);
      const plan = importPlan({
        familyCreates: [{ id: "fam_late", publicId: "LATE-0001", familyName: "Late" }],
        guestCreates: [
          {
            id: "g_late",
            familyId: "fam_late",
            firstName: "Lee",
            lastName: "",
            nickname: null,
            sortOrder: 0,
          },
        ],
      });

      const failure = await Effect.runPromise(
        Effect.flip(applyImport("imp_race_one", plan, BOOTSTRAP_WEDDING_ID)).pipe(
          Effect.provideService(DbService, racing),
        ),
      );

      expect(failure._tag).toBe("ImportError");
      expect(failure._tag === "ImportError" ? failure.capacity : undefined).toMatchObject({
        limit: BASE_GUEST_CAP,
        current: BASE_GUEST_CAP,
        requiredTier: "gold",
      });
      expect(await realGuestTotal()).toBe(BASE_GUEST_CAP);
      // The household rode in the same batch as the refused guest.
      expect(await db.select().from(families).where(eq(families.id, "fam_late"))).toHaveLength(0);
      const named = await db.select().from(guests).where(eq(guests.plusOneOfGuestId, GUEST_1));
      expect(named).toHaveLength(1);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "an import's batch rolls back over D1 when a guest names another wedding's household",
    async () => {
      const now = new Date();
      await db.insert(weddings).values({
        id: "wed_other",
        slug: "other",
        displayName: "Other",
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(families).values({
        id: "fam_other",
        weddingId: "wed_other",
        publicId: "OTHER-0001",
        familyName: "Other",
        createdAt: now,
        updatedAt: now,
      });
      const plan = importPlan({
        familyCreates: [{ id: "fam_mine", publicId: "MINE-0001", familyName: "Mine" }],
        guestCreates: [
          {
            id: "g_crossed",
            familyId: "fam_other",
            firstName: "Lee",
            lastName: "",
            nickname: null,
            sortOrder: 0,
          },
        ],
      });

      const failure = await run(
        Effect.flip(applyImport("imp_crossed", plan, BOOTSTRAP_WEDDING_ID)),
      );

      expect(failure._tag).toBe("ImportError");
      expect(failure._tag === "ImportError" ? failure.capacity : undefined).toBeUndefined();
      expect(await db.select().from(guests).where(eq(guests.familyId, "fam_other"))).toEqual([]);
      // The wedding's own household rode in the same batch as the refused guest.
      expect(await db.select().from(families).where(eq(families.id, "fam_mine"))).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "every D1 batch of an import's guests checks the cap at its end, not only the last",
    async () => {
      // 49 guests, and 51 more in batches of 50 and 1. Two plus-ones named
      // before the first batch make it end at 101.
      await fillGuests(BASE_GUEST_CAP / 2 - 3);
      await db.update(guests).set({ plusOneAllowed: true }).where(eq(guests.familyId, FAMILY_ID));
      const racing = namingBeforeFirstBatch([GUEST_1, GUEST_2]);
      const plan = importPlan({
        guestCreates: Array.from({ length: 51 }, (_, i) => ({
          id: `g_more_${i}`,
          familyId: "fam_fill",
          firstName: `More${i}`,
          lastName: "",
          nickname: null,
          sortOrder: 1000 + i,
        })),
      });

      const failure = await Effect.runPromise(
        Effect.flip(applyImport("imp_race_many", plan, BOOTSTRAP_WEDDING_ID)).pipe(
          Effect.provideService(DbService, racing),
        ),
      );

      expect(failure._tag).toBe("ImportError");
      expect(failure._tag === "ImportError" ? failure.capacity : undefined).toMatchObject({
        limit: BASE_GUEST_CAP,
        current: BASE_GUEST_CAP / 2 + 1,
        requiredTier: "gold",
      });
      expect(await realGuestTotal()).toBe(BASE_GUEST_CAP / 2 + 1);
      const imported = await db
        .select({ id: guests.id })
        .from(guests)
        .where(sql`${guests.id} LIKE 'g_more_%'`);
      expect(imported).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  // On D1 a failed single statement arrives as drizzle's `DrizzleQueryError`:
  // its message names only the statement, and the database's reason sits on
  // its `cause`. Each unique conflict must still reach its documented answer.
  describe("unique conflicts over D1", () => {
    it(
      "a second link for a seat, or for an account already seated, is AccountLinkConflict",
      async () => {
        const link = (guestId: string, osnAccountId: string) =>
          accountLinkService.link({
            familyId: FAMILY_ID,
            guestId,
            osnAccountId,
            osnProfileId: `usr_${osnAccountId}`,
          });
        await run(link(GUEST_1, "acc_1"));

        // The same seat again, then the same account on a second seat.
        for (const [guestId, account] of [
          [GUEST_1, "acc_2"],
          [GUEST_2, "acc_1"],
        ] as const) {
          const error = await run(link(guestId, account).pipe(Effect.flip));
          expect(error).toBeInstanceOf(AccountLinkConflict);
          expect(error).toMatchObject({ reason: "already_linked" });
        }
        const linked = await db
          .select({ guestId: guestAccountLinks.guestId })
          .from(guestAccountLinks);
        expect(linked).toEqual([{ guestId: GUEST_1 }]);
      },
      MF_TIMEOUT_MS,
    );

    it(
      "a purchase that loses the insert to another press's is UpgradeConflict processing",
      async () => {
        // Stripe's Price read sits between the opening read and the insert, so
        // a purchase written there is one the opening read never saw.
        const minted: string[] = [];
        const stripe = {
          retrievePrice: () =>
            Effect.promise(async () => {
              const now = new Date();
              await db.insert(weddingUpgradePurchases).values({
                id: "upg_rival",
                weddingId: BOOTSTRAP_WEDDING_ID,
                entitlement: "gold",
                fromTier: "ivory",
                createdByOsnProfileId: "usr_test",
                createdAt: now,
                updatedAt: now,
              });
              return { unitAmountMinor: 4900, currency: "AUD" };
            }),
          createPlatformCheckoutSession: (input: { clientReferenceId: string }) => {
            minted.push(input.clientReferenceId);
            return Effect.succeed({ id: "cs_d1", url: "https://pay.test/cs_d1" });
          },
        } as unknown as StripeClient;
        const upgrades = createUpgradeService({
          stripe,
          catalogue: createUpgradeCatalogue({ stripe, prices: { gold: "price_g" } }),
        });

        const error = await run(
          upgrades
            .startPurchase({
              weddingId: BOOTSTRAP_WEDDING_ID,
              tier: "gold",
              actorProfileId: "usr_test",
              successUrlFor: () => "https://host.test/",
              cancelUrl: "https://host.test/",
            })
            .pipe(Effect.flip),
        );

        expect(error).toMatchObject({ _tag: "UpgradeConflict", reason: "processing" });
        expect(minted).toEqual([]);
        const pending = await db
          .select({ id: weddingUpgradePurchases.id })
          .from(weddingUpgradePurchases)
          .where(eq(weddingUpgradePurchases.status, "pending"));
        expect(pending).toEqual([{ id: "upg_rival" }]);
      },
      MF_TIMEOUT_MS,
    );

    // The add route reads the defect `vendorsService.create` dies with; this
    // proves its reading of the defect D1 really produces.
    it(
      "a second add of one directory listing reads as the listing already in the wedding",
      async () => {
        const add = () =>
          vendorsService.create({
            weddingId: BOOTSTRAP_WEDDING_ID,
            name: "Apricot Hall",
            category: "venue",
            status: "researching",
            contactName: null,
            email: null,
            phone: null,
            notes: null,
            quotedMinor: null,
            directoryVendorId: "dv_d1",
          });
        await run(add());
        const exit = await Effect.runPromiseExit(add().pipe(Effect.provideService(DbService, db)));

        expect(Exit.isFailure(exit)).toBe(true);
        if (!Exit.isFailure(exit)) return;
        const defect = Cause.squash(exit.cause);
        expect(String(defect)).not.toContain("UNIQUE constraint failed");
        expect(isDirectoryDuplicate(defect)).toBe(true);
      },
      MF_TIMEOUT_MS,
    );
  });

  describe("unlock codes over D1", () => {
    const CODE = "3f9a-0c1e-b7d2-48aa";

    async function mintCode(opts: { max: number; used: number }): Promise<void> {
      await db.insert(unlockCodes).values({
        id: "ulc_d1",
        codeHash: hashRecoveryCode(CODE),
        tier: "gold",
        maxRedemptions: opts.max,
        redeemedCount: opts.used,
        createdBy: "script:ops",
        createdAt: new Date(),
      });
    }

    const redeemAs = (weddingId: string) =>
      run(
        unlockCodeService
          .redeem({ weddingId, osnProfileId: "usr_test", unlockCode: CODE })
          .pipe(Effect.match({ onFailure: (e) => e._tag, onSuccess: (r) => r.tier })),
      );

    it(
      "raises the wedding in one batch and reads the outcome back from it",
      async () => {
        await mintCode({ max: 1, used: 0 });
        expect(await redeemAs(BOOTSTRAP_WEDDING_ID)).toBe("gold");
        const [wedding] = await db
          .select({ tier: weddings.tier, by: weddings.tierGrantedBy })
          .from(weddings)
          .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));
        expect(wedding).toEqual({ tier: "gold", by: "code:ulc_d1" });
        const [code] = await db.select({ n: unlockCodes.redeemedCount }).from(unlockCodes);
        expect(code?.n).toBe(1);
      },
      MF_TIMEOUT_MS,
    );

    it(
      "rolls the whole batch back when its last write fails: nothing is spent",
      async () => {
        await mintCode({ max: 1, used: 0 });
        // Statements 1 and 2 succeed; raising the tier, statement 3, fails.
        await d1
          .prepare(
            "CREATE TRIGGER fail_tier_update BEFORE UPDATE OF tier ON weddings BEGIN SELECT RAISE(ABORT, 'boom'); END",
          )
          .run();
        try {
          expect(await redeemAs(BOOTSTRAP_WEDDING_ID)).toBe("UnlockCodeWriteError");
          expect(await db.select().from(unlockCodeRedemptions)).toHaveLength(0);
          const [code] = await db.select({ n: unlockCodes.redeemedCount }).from(unlockCodes);
          expect(code?.n).toBe(0);
        } finally {
          // beforeEach clears rows, not triggers.
          await d1.prepare("DROP TRIGGER IF EXISTS fail_tier_update").run();
        }
      },
      MF_TIMEOUT_MS,
    );

    it(
      "two weddings racing for a code's last use: one is raised, the other refused",
      async () => {
        const now = new Date();
        await db.insert(weddings).values({
          id: "wed_race",
          slug: "race",
          displayName: "R",
          createdAt: now,
          updatedAt: now,
        });
        await mintCode({ max: 2, used: 1 });

        const outcomes = await Promise.all([BOOTSTRAP_WEDDING_ID, "wed_race"].map(redeemAs));

        expect(outcomes.toSorted()).toEqual(["UnlockCodeRefused", "gold"]);
        const [code] = await db.select({ n: unlockCodes.redeemedCount }).from(unlockCodes);
        expect(code?.n).toBe(2);
        expect(await db.select().from(unlockCodeRedemptions)).toHaveLength(1);
        const raised = await db
          .select({ id: weddings.id })
          .from(weddings)
          .where(eq(weddings.tier, "gold"));
        expect(raised).toHaveLength(1);
      },
      MF_TIMEOUT_MS,
    );
  });

  it(
    "a plus-one's attested reply reads back current over D1, and a household rename clears it",
    async () => {
      await db.update(guests).set({ plusOneAllowed: true }).where(eq(guests.id, GUEST_1));
      const named = await run(
        plusOneService.save(FAMILY_ID, GUEST_1, { firstName: "Sam", lastName: "" }),
      );
      const samId = named.plusOne.guestId;
      const dietary = { dietary: "", dietaryPresets: ["nuts"] as const, dietaryConsent: true };

      // The read-back rides as the trailing statement of the real batch, cast
      // to its row type: the join columns it reads to answer "current" must
      // not leak into what the invite receives.
      const rows = await run(
        rsvpService.submitRsvpsAndList(
          [
            {
              guestId: samId,
              eventId: EVENT_A,
              status: "attending",
              ...dietary,
              consentSource: "inviter_attested",
            },
            {
              guestId: GUEST_2,
              eventId: EVENT_A,
              status: "attending",
              ...dietary,
              consentSource: "organiser_attested",
            },
          ],
          FAMILY_ID,
        ),
      );
      const sam = rows.find((r) => r.guestId === samId);
      expect(sam?.dietaryConsentCurrent).toBe(true);
      expect(rows.find((r) => r.guestId === GUEST_2)?.dietaryConsentCurrent).toBe(false);
      expect(Object.keys(sam ?? {}).toSorted()).toEqual(
        [
          "dietary",
          "dietaryConsentCurrent",
          "dietaryPresets",
          "eventId",
          "guestId",
          "status",
          "submittedBy",
        ].toSorted(),
      );

      // Renamed by the household: the old person's answers and the
      // attestation go in the same batch as the name.
      const renamed = await run(
        plusOneService.save(FAMILY_ID, GUEST_1, { firstName: "Alex", lastName: "" }),
      );
      expect(renamed).toMatchObject({ created: false, dietaryCleared: true });
      const [stored] = await db.select().from(rsvps).where(eq(rsvps.guestId, samId));
      expect(stored).toMatchObject({
        status: "attending",
        dietary: "",
        dietaryPresets: "",
        dietaryConsentVersion: null,
        dietaryConsentAt: null,
      });
      const [guest] = await db.select().from(guests).where(eq(guests.id, samId));
      expect(guest?.firstName).toBe("Alex");
    },
    MF_TIMEOUT_MS,
  );

  /** Names Sam as GUEST_1's plus-one, then renames them Alex the way a second
   *  device would: the household's open page still says Sam. */
  async function plusOneRenamedSinceRead(): Promise<string> {
    await db.update(guests).set({ plusOneAllowed: true }).where(eq(guests.id, GUEST_1));
    const named = await run(
      plusOneService.save(FAMILY_ID, GUEST_1, { firstName: "Sam", lastName: "" }),
    );
    await run(plusOneService.save(FAMILY_ID, GUEST_1, { firstName: "Alex", lastName: "" }));
    return named.plusOne.guestId;
  }

  /** A plus-one's reply carrying dietary data, attested for `attestedName`. */
  const attestedReply = (guestId: string, attestedName: string, eventId = EVENT_A) => ({
    guestId,
    eventId,
    status: "attending" as const,
    dietary: "",
    dietaryPresets: ["nuts" as const],
    dietaryConsent: true,
    consentSource: "inviter_attested" as const,
    attestedName,
  });

  const memberReply = (eventId: string, status: "attending" | "declined" = "attending") => ({
    guestId: GUEST_2,
    eventId,
    status,
    dietary: "",
    dietaryPresets: [],
    dietaryConsent: false,
  });

  /** The change-log rows the replies wrote; the plus-one's naming logs its own. */
  const replyChanges = () =>
    db
      .select({ guestId: rsvpChanges.guestId })
      .from(rsvpChanges)
      .where(isNotNull(rsvpChanges.eventId));

  it(
    "a plus-one renamed between the household's read and its write refuses the whole RSVP save over D1",
    async () => {
      const samId = await plusOneRenamedSinceRead();
      const save = (attestedName: string, memberStatus: "attending" | "declined") => {
        const inputs = [memberReply(EVENT_A, memberStatus), attestedReply(samId, attestedName)];
        return rsvpService.submitRsvpsAndList(inputs, FAMILY_ID, {
          weddingId: BOOTSTRAP_WEDDING_ID,
          changes: inputs.map((r) => ({
            guestId: r.guestId,
            eventId: r.eventId,
            kind: "reply_new",
          })),
        });
      };

      // Attested for the name the page showed: the member's reply rode the same
      // batch and goes with it, and nothing reaches the change log.
      const refused = await run(Effect.flip(save("Sam", "attending")));
      expect(refused._tag).toBe("PlusOneChanged");
      expect(await db.select().from(rsvps)).toEqual([]);
      expect(await replyChanges()).toEqual([]);

      // Attested for the name the row carries now: both land, both are logged.
      await run(save("Alex", "attending"));
      expect(await db.select({ guestId: rsvps.guestId }).from(rsvps)).toHaveLength(2);
      expect(await replyChanges()).toHaveLength(2);

      // Renamed again. The stale save now meets stored rows — the update path —
      // and is refused there too, leaving both rows as they were.
      await run(plusOneService.save(FAMILY_ID, GUEST_1, { firstName: "Kit", lastName: "" }));
      const again = await run(Effect.flip(save("Alex", "declined")));
      expect(again._tag).toBe("PlusOneChanged");
      const stored = await db
        .select({ guestId: rsvps.guestId, status: rsvps.status })
        .from(rsvps)
        .orderBy(asc(rsvps.guestId));
      expect(stored.map((r) => r.status)).toEqual(["attending", "attending"]);
      expect(await replyChanges()).toHaveLength(2);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "a refused RSVP save longer than one D1 batch writes nothing",
    async () => {
      // 50 member replies fill a batch on their own; the plus-one's reply is the
      // 51st in the body. It is still checked in the first batch, so the
      // refusal comes before any reply commits.
      const eventIds = Array.from({ length: 50 }, (_, i) => `evt_long_${i}`);
      for (const [i, id] of eventIds.entries()) {
        await db.insert(events).values({
          id,
          weddingId: BOOTSTRAP_WEDDING_ID,
          slug: `long-${i}`,
          name: `Long ${i}`,
          description: "",
          startAt: "",
          endAt: "",
          timezone: "",
          sortOrder: 30 + i,
        });
      }
      const samId = await plusOneRenamedSinceRead();
      const inputs = [...eventIds.map((id) => memberReply(id)), attestedReply(samId, "Sam")];

      const refused = await run(
        Effect.flip(
          rsvpService.submitRsvpsAndList(inputs, FAMILY_ID, {
            weddingId: BOOTSTRAP_WEDDING_ID,
            changes: inputs.map((r) => ({
              guestId: r.guestId,
              eventId: r.eventId,
              kind: "reply_new",
            })),
          }),
        ),
      );
      expect(refused._tag).toBe("PlusOneChanged");
      expect(await db.select().from(rsvps)).toEqual([]);
      expect(await replyChanges()).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "a refused RSVP save with more attested replies than one D1 batch holds writes nothing",
    async () => {
      // Pat's 51 attested replies come first in the body, Sam's one last. Each
      // plus-one's name is tested in the first batch, so Sam's rename refuses
      // the save before any of Pat's replies commit.
      const eventIds = Array.from({ length: 51 }, (_, i) => `evt_wide_${i}`);
      for (const [i, id] of eventIds.entries()) {
        await db.insert(events).values({
          id,
          weddingId: BOOTSTRAP_WEDDING_ID,
          slug: `wide-${i}`,
          name: `Wide ${i}`,
          description: "",
          startAt: "",
          endAt: "",
          timezone: "",
          sortOrder: 90 + i,
        });
      }
      await db.update(guests).set({ plusOneAllowed: true }).where(eq(guests.id, GUEST_2));
      const pat = await run(
        plusOneService.save(FAMILY_ID, GUEST_2, { firstName: "Pat", lastName: "" }),
      );
      const samId = await plusOneRenamedSinceRead();
      const inputs = [
        ...eventIds.map((id) => attestedReply(pat.plusOne.guestId, "Pat", id)),
        attestedReply(samId, "Sam"),
      ];

      const refused = await run(
        Effect.flip(
          rsvpService.submitRsvpsAndList(inputs, FAMILY_ID, {
            weddingId: BOOTSTRAP_WEDDING_ID,
            changes: inputs.map((r) => ({
              guestId: r.guestId,
              eventId: r.eventId,
              kind: "reply_new",
            })),
          }),
        ),
      );
      expect(refused._tag).toBe("PlusOneChanged");
      expect(await db.select().from(rsvps)).toEqual([]);
      expect(await replyChanges()).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "the retention sweep counts a plus-one once, cascade or not",
    async () => {
      await db
        .update(events)
        .set({ startAt: "2025-03-01T10:00:00+11:00", endAt: "2025-03-01T12:00:00+11:00" });
      const now = new Date();
      await db.insert(guests).values({
        id: "g_plus",
        familyId: FAMILY_ID,
        firstName: "Sam",
        sortOrder: 0,
        source: "manual",
        plusOneOfGuestId: GUEST_1,
        createdAt: now,
        updatedAt: now,
      });
      const deleted = await run(
        retentionService.sweepExpiredGuestData(new Date("2026-06-17T04:00:00.000Z")),
      );
      expect(deleted).toBe(3);
      expect(await db.select().from(guests)).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  /** A plus-one of `inviterId` in the test household, invited to the inviter's
   *  events and with a reply, so a delete of them has a cascade to take. */
  async function seedPlusOneOnD1(
    id: string,
    inviterId: string,
    name: { firstName: string; lastName: string },
  ): Promise<void> {
    const now = new Date();
    await db.update(guests).set({ plusOneAllowed: true }).where(eq(guests.id, inviterId));
    await db.insert(guests).values({
      id,
      familyId: FAMILY_ID,
      ...name,
      sortOrder: 0,
      source: "manual",
      plusOneOfGuestId: inviterId,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(guestEvents).values({ guestId: id, eventId: EVENT_A });
    await db.insert(rsvps).values({
      id: `r_${id}`,
      guestId: id,
      eventId: EVENT_A,
      status: "attending",
      consentSource: "inviter_attested",
      createdAt: now,
    });
  }

  const householdOff = (
    removePlusOnes: { guestId: string; firstName: string; lastName: string }[],
  ) =>
    plusOneService.setHouseholdPermission({
      weddingId: BOOTSTRAP_WEDDING_ID,
      familyId: FAMILY_ID,
      allowed: false,
      removePlusOnes,
    });

  it(
    "a confirmed household removal over D1 deletes the plus-ones and counts them, not their cascade",
    async () => {
      await seedPlusOneOnD1("g_sam", GUEST_1, { firstName: "Sam", lastName: "Lee" });
      await seedPlusOneOnD1("g_pat", GUEST_2, { firstName: "Pat", lastName: "" });

      const result = await run(
        householdOff([
          { guestId: "g_sam", firstName: "Sam", lastName: "Lee" },
          { guestId: "g_pat", firstName: "Pat", lastName: "" },
        ]),
      );
      expect(result).toEqual({
        familyId: FAMILY_ID,
        plusOneAllowed: false,
        guestsUpdated: 2,
        plusOnesRemoved: 2,
      });
      const left = await db.select({ id: guests.id, allowed: guests.plusOneAllowed }).from(guests);
      expect(left.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
        { id: GUEST_1, allowed: false },
        { id: GUEST_2, allowed: false },
      ]);
      expect(await db.select().from(rsvps)).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "a household removal over D1 whose plus-one was renamed since writes nothing",
    async () => {
      await seedPlusOneOnD1("g_sam", GUEST_1, { firstName: "Sam", lastName: "Lee" });
      await seedPlusOneOnD1("g_pat", GUEST_2, { firstName: "Pat", lastName: "" });
      await db.update(guests).set({ firstName: "Kit" }).where(eq(guests.id, "g_pat"));

      const exit = await Effect.runPromiseExit(
        householdOff([
          { guestId: "g_sam", firstName: "Sam", lastName: "Lee" },
          { guestId: "g_pat", firstName: "Pat", lastName: "" },
        ]).pipe(Effect.provideService(DbService, db)),
      );
      expect(
        Exit.isFailure(exit) && Option.getOrUndefined(Cause.findErrorOption(exit.cause)),
      ).toMatchObject({ _tag: "PlusOneNamed", named: 2 });
      const rows = await db
        .select({ id: guests.id, allowed: guests.plusOneAllowed })
        .from(guests)
        .where(eq(guests.familyId, FAMILY_ID));
      expect(rows.map((r) => r.id).toSorted()).toEqual(
        [GUEST_1, GUEST_2, "g_pat", "g_sam"].toSorted(),
      );
      expect(rows.filter((r) => r.id === GUEST_1 || r.id === GUEST_2).every((r) => r.allowed)).toBe(
        true,
      );
    },
    MF_TIMEOUT_MS,
  );

  it(
    "a confirmed removal over D1 takes the largest list the body allows",
    async () => {
      await seedPlusOneOnD1("g_sam", GUEST_1, { firstName: "Sam", lastName: "Lee" });
      await seedPlusOneOnD1("g_pat", GUEST_2, { firstName: "Pat", lastName: "" });
      const long = "x".repeat(PLUS_ONE_NAME_MAX);
      // The two real plus-ones, then filler at every field's longest, so the
      // one bound `json_each` parameter is as large as the schema lets it be.
      const filler = Array.from({ length: PLUS_ONE_REMOVALS_MAX - 2 }, (_, i) => ({
        guestId: `${i}`.padStart(64, "g"),
        firstName: long,
        lastName: long,
      }));
      const result = await run(
        householdOff([
          { guestId: "g_sam", firstName: "Sam", lastName: "Lee" },
          { guestId: "g_pat", firstName: "Pat", lastName: "" },
          ...filler,
        ]),
      );
      expect(result.plusOnesRemoved).toBe(2);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "one guest's confirmed removal over D1, under a name JSON has to escape",
    async () => {
      const name = { firstName: 'Jo "JJ" Zoë', lastName: "back\\slash 🎉" };
      await seedPlusOneOnD1("g_jo", GUEST_1, name);
      const result = await run(
        plusOneService.setGuestPermission({
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: GUEST_1,
          allowed: false,
          removePlusOnes: [{ guestId: "g_jo", ...name }],
        }),
      );
      expect(result).toEqual({ guestId: GUEST_1, plusOneAllowed: false, plusOneRemoved: true });
      expect(await db.select().from(guests).where(eq(guests.id, "g_jo"))).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "turning one guest off over D1 is refused inside the write while their plus-one is named",
    async () => {
      await seedPlusOneOnD1("g_sam", GUEST_1, { firstName: "Sam", lastName: "Lee" });
      const exit = await Effect.runPromiseExit(
        plusOneService
          .setGuestPermission({
            weddingId: BOOTSTRAP_WEDDING_ID,
            guestId: GUEST_1,
            allowed: false,
            removePlusOnes: [],
          })
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(
        Exit.isFailure(exit) && Option.getOrUndefined(Cause.findErrorOption(exit.cause)),
      ).toMatchObject({ _tag: "PlusOneNamed", named: 1 });
      const [inviter] = await db
        .select({ allowed: guests.plusOneAllowed })
        .from(guests)
        .where(eq(guests.id, GUEST_1));
      expect(inviter?.allowed).toBe(true);
      expect(await db.select().from(guests).where(eq(guests.id, "g_sam"))).toHaveLength(1);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "sets and reads the invite's section switches over async D1",
    async () => {
      await db.delete(weddingInviteCustomisations);
      // No row yet: every switch reads as on (the LEFT JOIN miss).
      expect((await run(inviteService.getForWeddingId(BOOTSTRAP_WEDDING_ID))).visibility).toEqual({
        hero: true,
        story: true,
        faq: true,
        footer: true,
      });

      // First write inserts the row; a section the body leaves out gets the
      // column default. A second write updates only what it names. Each write
      // answers from the row its RETURNING clause handed back, which on D1
      // comes through the driver's raw path — so it must equal the next read,
      // booleans included.
      const inserted = await run(
        inviteService.setVisibility(BOOTSTRAP_WEDDING_ID, "w", { story: false }),
      );
      expect(inserted.visibility).toEqual({ hero: true, story: false, faq: true, footer: true });
      const updated = await run(
        inviteService.setVisibility(BOOTSTRAP_WEDDING_ID, "w", { footer: false }),
      );
      // `envelopeEntitled` is the read's alone: no invite write changes it.
      const { envelopeEntitled, ...read } = await run(
        inviteService.getForWeddingId(BOOTSTRAP_WEDDING_ID),
      );
      expect(typeof envelopeEntitled).toBe("boolean");
      expect(updated).toEqual(read);
      expect(updated.visibility).toEqual({
        hero: true,
        story: false,
        faq: true,
        footer: false,
      });

      // The claim payload carries the closing section's switch.
      const claim = (await run(claimService.lookup(PUBLIC_ID))) as {
        closing?: { visible: boolean; message: string | null };
      };
      expect(claim.closing).toMatchObject({ visible: false, message: null });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "runs migration 0063's backfill on D1's own SQLite",
    async () => {
      // The suite builds its schema from the test DDL, which already has the
      // three columns, so only the migration's UPDATE statements are replayed
      // here: what is being proven is that D1 accepts them (`trim(X, char(...))`
      // included) and that they switch sections the way the emptiness checks do.
      const migration = readFileSync(join(ARCHIVE_DIR, MIGRATION_0063), "utf8");
      const updates = migration
        .split("--> statement-breakpoint")
        .map((chunk) =>
          chunk
            .split("\n")
            .filter((line) => !line.trimStart().startsWith("--"))
            .join("\n")
            .trim(),
        )
        .filter((stmt) => stmt.startsWith("UPDATE"));
      expect(updates).toHaveLength(3);

      await db.delete(weddingInviteCustomisations);
      const stamp = new Date();
      await db.insert(weddings).values([
        {
          id: "wed_d1_blank",
          slug: "d1-blank",
          displayName: "Blank",
          createdAt: stamp,
          updatedAt: stamp,
        },
        {
          id: "wed_d1_full",
          slug: "d1-full",
          displayName: "Full",
          createdAt: stamp,
          updatedAt: stamp,
        },
      ]);
      await db.insert(weddingInviteCustomisations).values([
        {
          weddingId: "wed_d1_blank",
          // Whitespace from both ends of JavaScript's trim set, and a label.
          heroTitle: " 　 ﻿",
          storyEyebrow: "Our Story",
          footerMessage: "\t\n",
          updatedAt: stamp,
        },
        {
          weddingId: "wed_d1_full",
          heroImageKey: "assets/wed_d1_full/hero-1",
          storyBody: " On a train.　",
          footerMessage: "No boxed gifts please",
          updatedAt: stamp,
        },
      ]);

      for (const stmt of updates) await d1.prepare(stmt).run();

      const rows = await db
        .select({
          weddingId: weddingInviteCustomisations.weddingId,
          hero: weddingInviteCustomisations.heroVisible,
          story: weddingInviteCustomisations.storyVisible,
          footer: weddingInviteCustomisations.footerVisible,
        })
        .from(weddingInviteCustomisations)
        .orderBy(asc(weddingInviteCustomisations.weddingId));
      expect(rows).toEqual([
        { weddingId: "wed_d1_blank", hero: false, story: false, footer: false },
        { weddingId: "wed_d1_full", hero: true, story: true, footer: true },
      ]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "runs migration 0065 on D1's own SQLite: every section on, the FAQ switch kept",
    async () => {
      const statements = fileStatements(MIGRATION_0065);
      expect(statements).toHaveLength(1);

      await db.delete(weddingInviteCustomisations);
      const stamp = new Date();
      await db.insert(weddings).values([
        {
          id: "wed_d1_off",
          slug: "d1-off",
          displayName: "Off",
          createdAt: stamp,
          updatedAt: stamp,
        },
        {
          id: "wed_d1_on",
          slug: "d1-on",
          displayName: "On",
          createdAt: stamp,
          updatedAt: stamp,
        },
      ]);
      await db.insert(weddingInviteCustomisations).values([
        {
          weddingId: "wed_d1_off",
          heroVisible: false,
          storyVisible: false,
          footerVisible: false,
          faqVisible: false,
          updatedAt: stamp,
        },
        { weddingId: "wed_d1_on", faqVisible: false, updatedAt: stamp },
      ]);

      const result = await d1.prepare(statements[0]!).run();
      // Only the row with a switch off is written.
      expect(result.meta.changes).toBe(1);

      const rows = await db
        .select({
          weddingId: weddingInviteCustomisations.weddingId,
          hero: weddingInviteCustomisations.heroVisible,
          story: weddingInviteCustomisations.storyVisible,
          footer: weddingInviteCustomisations.footerVisible,
          faq: weddingInviteCustomisations.faqVisible,
        })
        .from(weddingInviteCustomisations)
        .orderBy(asc(weddingInviteCustomisations.weddingId));
      expect(rows).toEqual([
        { weddingId: "wed_d1_off", hero: true, story: true, footer: true, faq: false },
        { weddingId: "wed_d1_on", hero: true, story: true, footer: true, faq: false },
      ]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "adds, caps, changes, orders and deletes FAQ entries over async D1, and the claim carries them",
    async () => {
      await db.delete(weddingInviteCustomisations);
      const a = await run(
        inviteFaqService.create(BOOTSTRAP_WEDDING_ID, { question: " Parking? ", answer: "Yes." }),
      );
      const b = await run(
        inviteFaqService.create(BOOTSTRAP_WEDDING_ID, {
          question: "Children?",
          answer: "Ceremony.",
        }),
      );
      expect(a.question).toBe("Parking?");

      // The single-statement INSERT … SELECT … RETURNING binds its timestamps
      // itself; on D1 they must land in epoch seconds too.
      const [raw] = await db.all<{ created_at: number }>(
        sql`SELECT created_at FROM wedding_faqs WHERE id = ${a.id}`,
      );
      expect(Math.abs(raw!.created_at - Date.now() / 1000)).toBeLessThan(60);

      await run(
        inviteFaqService.update(BOOTSTRAP_WEDDING_ID, b.id, {
          question: "Are children invited?",
          answer: "To the ceremony.",
        }),
      );
      await run(inviteFaqService.reorder(BOOTSTRAP_WEDDING_ID, [b.id, a.id]));
      expect((await run(inviteFaqService.list(BOOTSTRAP_WEDDING_ID))).map((e) => e.id)).toEqual([
        b.id,
        a.id,
      ]);

      // The claim carries them in order while the switch is on (no row ⇒ on)…
      const on = await run(claimService.lookup(PUBLIC_ID));
      expect(on.faq).toEqual({
        visible: true,
        entries: [
          { question: "Are children invited?", answer: "To the ceremony." },
          { question: "Parking?", answer: "Yes." },
        ],
      });

      // …and none once it is off, with the entries kept.
      await run(inviteService.setVisibility(BOOTSTRAP_WEDDING_ID, "w", { faq: false }));
      expect((await run(claimService.lookup(PUBLIC_ID))).faq).toEqual({
        visible: false,
        entries: [],
      });
      expect(await run(inviteFaqService.list(BOOTSTRAP_WEDDING_ID))).toHaveLength(2);

      await run(inviteFaqService.remove(BOOTSTRAP_WEDDING_ID, a.id));
      expect((await run(inviteFaqService.list(BOOTSTRAP_WEDDING_ID))).map((e) => e.id)).toEqual([
        b.id,
      ]);

      // The cap is enforced by the INSERT itself, on D1 as on bun:sqlite.
      for (let i = 1; i < FAQ_LIMITS.maxEntries; i++) {
        await run(
          inviteFaqService.create(BOOTSTRAP_WEDDING_ID, { question: `Q${i}`, answer: "A" }),
        );
      }
      const refused = await Effect.runPromiseExit(
        inviteFaqService
          .create(BOOTSTRAP_WEDDING_ID, { question: "One more", answer: "No." })
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(refused)).toBe(true);
      if (Exit.isFailure(refused)) {
        expect(Option.getOrUndefined(Cause.findErrorOption(refused.cause))).toBeInstanceOf(
          FaqLimitReached,
        );
      }
      expect(await run(inviteFaqService.list(BOOTSTRAP_WEDDING_ID))).toHaveLength(
        FAQ_LIMITS.maxEntries,
      );
    },
    MF_TIMEOUT_MS,
  );

  it(
    "holds the FAQ cap when two adds race for the last place over async D1",
    async () => {
      for (let i = 0; i < FAQ_LIMITS.maxEntries - 1; i++) {
        await run(
          inviteFaqService.create(BOOTSTRAP_WEDDING_ID, { question: `Q${i}`, answer: "A" }),
        );
      }
      // Both in flight at once: a read-then-insert would let both counts see
      // 29 before either wrote. The count lives inside the INSERT, so one wins.
      const [first, second] = await Effect.runPromise(
        Effect.all(
          [
            Effect.exit(
              inviteFaqService.create(BOOTSTRAP_WEDDING_ID, { question: "Last A", answer: "A" }),
            ),
            Effect.exit(
              inviteFaqService.create(BOOTSTRAP_WEDDING_ID, { question: "Last B", answer: "B" }),
            ),
          ],
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(DbService, db)),
      );
      const failures = [first, second].filter(Exit.isFailure);
      expect(failures).toHaveLength(1);
      expect(Option.getOrUndefined(Cause.findErrorOption(failures[0]!.cause))).toBeInstanceOf(
        FaqLimitReached,
      );
      expect(await run(inviteFaqService.list(BOOTSTRAP_WEDDING_ID))).toHaveLength(
        FAQ_LIMITS.maxEntries,
      );
    },
    MF_TIMEOUT_MS,
  );

  it(
    "builds the schema from the long-lived migration chain and the migrations after the baseline on D1's own SQLite, and the gift currency rebuild keeps every gift, column for column, and refuses a four-character currency, and the gift account back-fill and triggers run",
    async () => {
      // Its own instance: the suite's shared database is built from the test
      // DDL, and replaying a migration into it would mean dropping a table every
      // later test needs. Here the whole long-lived chain — the previous
      // baseline first, then every migration dev and production ran after it —
      // runs from empty, in order, the way `wrangler d1 migrations apply` ran it.
      //
      // The gift currency rebuild is checked inside this replay rather than on
      // an instance of its own: every extra Miniflare instance is another
      // workerd process for the suite to start and kill.
      const chainMf = new Miniflare({
        modules: true,
        script: "export default { fetch() { return new Response('ok'); } };",
        d1Databases: { DB: ":memory:" },
      });
      try {
        const chainD1 = (await chainMf.getD1Database("DB")) as unknown as D1Database;
        const files = listMigrations(LONG_LIVED_DIR);
        expect(files[0]).toBe("0001_initial.sql");
        expect(files).toContain(MIGRATION_CONTRIBUTION_CURRENCY);
        expect(files).toContain(MIGRATION_GIFT_ACCOUNT);
        const gifts = async () =>
          (await chainD1.prepare("SELECT * FROM registry_contributions ORDER BY id").all()).results;
        for (const file of files) {
          const currencyRebuild = file === MIGRATION_CONTRIBUTION_CURRENCY;
          const giftAccount = file === MIGRATION_GIFT_ACCOUNT;
          if (giftAccount) {
            // The wedding of the two gifts above names an account it was
            // never cleared of, so the back-fill gives that account to the
            // one with a Checkout session, and leaves the one without NULL.
            await chainD1
              .prepare(
                "INSERT INTO registry_settings (wedding_id, stripe_account_id, stripe_account_type, created_at, updated_at) VALUES ('wed_c', 'acct_c', 'standard', 1, 1)",
              )
              .run();
          }
          let before: Record<string, unknown>[] = [];
          if (currencyRebuild) {
            // Two gifts go in just before the rebuild, so its copy and its DROP
            // TABLE run over stored rows while D1 enforces foreign keys.
            // `rct_full` sets every column to a value no other column holds;
            // `rct_sparse` leaves every nullable one NULL. Both stay in the
            // database for the rest of the chain.
            for (const stmt of [
              "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed_c', 'c', 'C', 1, 1)",
              "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_c', 'wed_c', 'GUEST-C', 'Guest', 1, 1)",
              "INSERT INTO registry_items (id, wedding_id, kind, title, created_at, updated_at) VALUES ('it_c', 'wed_c', 'cash_fund', 'Honeymoon', 1, 1)",
              "INSERT INTO registry_contributions (id, wedding_id, item_id, item_title, family_id, status, amount_minor, currency, primary_amount_minor, primary_currency, fx_rate, fx_rate_at, refunded_amount_minor, stripe_checkout_session_id, stripe_payment_intent_id, message, display_name, thanked_at, thanked_by, note_hidden_at, note_hidden_by_osn_profile_id, created_at, updated_at) VALUES ('rct_full', 'wed_c', 'it_c', 'Honeymoon fund', 'fam_c', 'refunded', 5000, 'aud', 3300, 'usd', '0.66', 1700000101, 1200, 'cs_full', 'pi_full', 'for the trip', 'Auntie Ros', 1700000102, 'usr_thanker', 1700000103, 'usr_hider', 1700000104, 1700000105)",
              "INSERT INTO registry_contributions (id, wedding_id, family_id, status, amount_minor, currency, created_at, updated_at) VALUES ('rct_sparse', 'wed_c', 'fam_c', 'succeeded', 2500, 'NZD', 1700000201, 1700000202)",
            ]) {
              await chainD1.prepare(stmt).run();
            }
            before = await gifts();
            expect(before.map((row) => (row as { id: string }).id)).toEqual([
              "rct_full",
              "rct_sparse",
            ]);
          }
          for (const stmt of fileStatements(file, LONG_LIVED_DIR)) {
            await chainD1.prepare(stmt).run();
          }
          if (currencyRebuild) {
            expect(await gifts()).toEqual(before);
            let refusal = "accepted";
            try {
              await chainD1
                .prepare(
                  "INSERT INTO registry_contributions (id, wedding_id, family_id, amount_minor, currency, created_at, updated_at) VALUES ('rct_four', 'wed_c', 'fam_c', 100, 'AUDD', 1, 1)",
                )
                .run();
            } catch (error) {
              refusal = String(error);
            }
            expect(refusal).toContain(
              "CHECK constraint failed: registry_contributions_currency_ck",
            );
          }
          if (giftAccount) {
            const accounts = async () =>
              (
                await chainD1
                  .prepare(
                    "SELECT id, stripe_account_id AS account, stripe_account_type AS type FROM registry_contributions ORDER BY id",
                  )
                  .all()
              ).results;
            expect(await accounts()).toEqual([
              { id: "rct_full", account: "acct_c", type: "standard" },
              { id: "rct_sparse", account: null, type: null },
            ]);
            // A gift inserted with no account, as a Worker from before the
            // migration writes one, takes the wedding's.
            await chainD1
              .prepare(
                "INSERT INTO registry_contributions (id, wedding_id, family_id, amount_minor, currency, created_at, updated_at) VALUES ('rct_old_worker', 'wed_c', 'fam_c', 100, 'AUD', 1, 1)",
              )
              .run();
            expect(
              (await accounts()).find((row) => (row as { id: string }).id === "rct_old_worker"),
            ).toEqual({ id: "rct_old_worker", account: "acct_c", type: "standard" });
            await chainD1
              .prepare("DELETE FROM registry_contributions WHERE id = 'rct_old_worker'")
              .run();
            // A clear of the account adds one to the generation, once.
            await chainD1
              .prepare(
                "UPDATE registry_settings SET stripe_account_id = NULL, stripe_account_type = NULL, stripe_connected_at = NULL WHERE wedding_id = 'wed_c'",
              )
              .run();
            expect(
              await chainD1
                .prepare(
                  "SELECT stripe_account_generation AS generation FROM registry_settings WHERE wedding_id = 'wed_c'",
                )
                .first(),
            ).toEqual({ generation: 1 });
          }
        }

        // Then every migration written after the baseline, as dev and
        // production apply them after the long-lived chain.
        const after = listMigrations(MIGRATIONS_DIR).slice(1);
        for (const file of after) {
          for (const stmt of fileStatements(file, MIGRATIONS_DIR)) {
            await chainD1.prepare(stmt).run();
          }
        }

        // D1 stores every table and index with the SQL bun:sqlite stores for
        // the same chain, so what the suite proves on bun:sqlite holds on D1.
        const onD1 = await chainD1
          .prepare(
            "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
          )
          .all<{ type: string; name: string; sql: string }>();
        expect(onD1.results.map((o) => `${o.type} ${o.name}: ${o.sql}`).toSorted()).toEqual(
          sqliteStoredSchema([
            ...files.map((file) => join(LONG_LIVED_DIR, file)),
            ...after.map((file) => join(MIGRATIONS_DIR, file)),
          ]),
        );

        const columns = await chainD1
          .prepare("PRAGMA table_info(wedding_invite_customisations)")
          .all<{ name: string; notnull: number; dflt_value: string | null }>();
        expect(columns.results.find((c) => c.name === "faq_visible")).toMatchObject({
          notnull: 1,
          dflt_value: "1",
        });

        // The service over the migrated database: an entry in, read back for
        // guests while the switch is at its default.
        const chainDb = createD1Db(createSessionRoutedClient(chainD1, "fetch"));
        const stamp = new Date();
        await chainDb.insert(weddings).values({
          id: "wed_chain",
          slug: "chain",
          displayName: "Chain",
          createdAt: stamp,
          updatedAt: stamp,
        });
        await chainDb
          .insert(weddingInviteCustomisations)
          .values({ weddingId: "wed_chain", updatedAt: stamp });
        const created = await Effect.runPromise(
          inviteFaqService
            .create("wed_chain", { question: "Parking?", answer: "Yes." })
            .pipe(Effect.provideService(DbService, chainDb)),
        );
        const forGuests = await Effect.runPromise(
          inviteFaqService
            .listForGuests("wed_chain")
            .pipe(Effect.provideService(DbService, chainDb)),
        );
        expect(forGuests).toEqual([{ question: created.question, answer: created.answer }]);
      } finally {
        await chainMf.dispose();
      }
    },
    MF_TIMEOUT_MS,
  );

  it(
    "runs migration 0076 on D1's own SQLite: owners become seats, nothing cascades",
    async () => {
      // Its own instance, holding the schema as it stood just before 0076, so
      // the weddings the migration moves are rows that exist before it runs —
      // including one whose owner already holds a seat, which takes the upsert
      // branch. That schema is built on bun:sqlite from the archived chain and
      // loaded into D1 one stored statement at a time: the archive's early
      // files are not all one statement per chunk, and what is under test here
      // is 0076 itself on D1.
      const chainMf = new Miniflare({
        modules: true,
        script: "export default { fetch() { return new Response('ok'); } };",
        d1Databases: { DB: ":memory:" },
      });
      try {
        const chainD1 = (await chainMf.getD1Database("DB")) as unknown as D1Database;
        const files = readdirSync(ARCHIVE_DIR)
          .filter((f) => f.endsWith(".sql"))
          .toSorted();
        const cut = files.indexOf(MIGRATION_0076);
        expect(cut).toBeGreaterThan(0);
        for (const object of sqliteSchemaStatements(
          files.slice(0, cut).map((file) => join(ARCHIVE_DIR, file)),
        )) {
          await chainD1.prepare(object.sql).run();
        }
        for (const stmt of [
          "INSERT INTO weddings (id, slug, display_name, owner_osn_profile_id, created_at, updated_at) VALUES ('wed_m1', 'm1', 'M1', 'usr_m1', 100, 100), ('wed_m2', 'm2', 'M2', 'usr_m2', 200, 200)",
          "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES ('whost_keep', 'wed_m2', 'usr_m2', 'usr_x', 'viewer', 150), ('whost_ed', 'wed_m1', 'usr_ed', 'usr_m1', 'editor', 120)",
          "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_m1', 'wed_m1', 'M-0001', 'M', 0, 0)",
          "INSERT INTO guests (id, family_id, first_name, created_at, updated_at) VALUES ('g_m1', 'fam_m1', 'Ada', 0, 0)",
        ]) {
          await chainD1.prepare(stmt).run();
        }

        const statements = fileStatements(MIGRATION_0076);
        expect(statements).toHaveLength(3);
        for (const stmt of statements) await chainD1.prepare(stmt).run();

        const seats = await chainD1
          .prepare(
            "SELECT id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at FROM wedding_hosts ORDER BY wedding_id, osn_profile_id",
          )
          .all<{
            id: string;
            wedding_id: string;
            osn_profile_id: string;
            added_by_osn_profile_id: string;
            role: string;
            created_at: number;
          }>();
        expect(seats.results.map((r) => [r.wedding_id, r.osn_profile_id, r.role])).toEqual([
          ["wed_m1", "usr_ed", "editor"],
          ["wed_m1", "usr_m1", "owner"],
          ["wed_m2", "usr_m2", "owner"],
        ]);
        const minted = seats.results.find((r) => r.osn_profile_id === "usr_m1")!;
        expect(minted.id).toMatch(
          /^whost_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
        expect(minted).toMatchObject({ added_by_osn_profile_id: "usr_m1", created_at: 100 });
        // The owner who already held a seat keeps it — its id and history.
        expect(seats.results.find((r) => r.osn_profile_id === "usr_m2")).toMatchObject({
          id: "whost_keep",
          added_by_osn_profile_id: "usr_x",
          created_at: 150,
        });

        const columns = await chainD1
          .prepare("PRAGMA table_info(weddings)")
          .all<{ name: string }>();
        expect(columns.results.map((c) => c.name)).not.toContain("owner_osn_profile_id");
        const left = await chainD1
          .prepare(
            "SELECT (SELECT count(*) FROM weddings) AS w, (SELECT count(*) FROM families) AS f, (SELECT count(*) FROM guests) AS g",
          )
          .first<{ w: number; f: number; g: number }>();
        expect(left).toEqual({ w: 2, f: 1, g: 1 });
      } finally {
        await chainMf.dispose();
      }
    },
    MF_TIMEOUT_MS,
  );

  it(
    "runs migration 0091 on D1's own SQLite: each assignee becomes a holder, the old column kept",
    async () => {
      // Its own instance, holding the long-lived chain up to 0090 with tasks
      // that 0087's single assignee already holds, so the copy runs over rows
      // that exist before it. That chain is one statement per chunk throughout.
      const chainMf = new Miniflare({
        modules: true,
        script: "export default { fetch() { return new Response('ok'); } };",
        d1Databases: { DB: ":memory:" },
      });
      try {
        const chainD1 = (await chainMf.getD1Database("DB")) as unknown as D1Database;
        const files = listMigrations(LONG_LIVED_DIR);
        const cut = files.indexOf(MIGRATION_0091);
        expect(cut).toBeGreaterThan(0);
        for (const file of files.slice(0, cut)) {
          for (const stmt of fileStatements(file, LONG_LIVED_DIR)) {
            await chainD1.prepare(stmt).run();
          }
        }
        // `tsk_stray` names the other wedding's seat, which 0087's key allowed.
        for (const stmt of [
          "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed_h1', 'h1', 'H1', 1, 1), ('wed_h2', 'h2', 'H2', 1, 1)",
          "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES ('whost_h1_owner', 'wed_h1', 'usr_h1', 'usr_h1', 'owner', 1), ('whost_h1_ed', 'wed_h1', 'usr_ed', 'usr_h1', 'editor', 1), ('whost_h2_owner', 'wed_h2', 'usr_h2', 'usr_h2', 'owner', 1)",
          "INSERT INTO tasks (id, wedding_id, title, timeframe_bucket, created_at, assigned_host_id) VALUES ('tsk_ed', 'wed_h1', 'Book the venue', '12m', 1, 'whost_h1_ed'), ('tsk_none', 'wed_h1', 'Send thanks', 'after', 1, NULL), ('tsk_stray', 'wed_h1', 'Order the cake', '3m', 1, 'whost_h2_owner'), ('tsk_h2', 'wed_h2', 'Pick the music', '6m', 1, 'whost_h2_owner')",
        ]) {
          await chainD1.prepare(stmt).run();
        }
        const tasksBefore = await chainD1.prepare("SELECT * FROM tasks ORDER BY id").all();

        const before = Math.floor(Date.now() / 1000);
        const statements = fileStatements(MIGRATION_0091, LONG_LIVED_DIR);
        expect(statements).toHaveLength(6);
        for (const stmt of statements) await chainD1.prepare(stmt).run();

        const holders = async () =>
          (
            await chainD1
              .prepare(
                "SELECT task_id, host_id, wedding_id, assigned_at FROM task_assignees ORDER BY task_id",
              )
              .all<{ task_id: string; host_id: string; wedding_id: string; assigned_at: number }>()
          ).results;
        const copied = await holders();
        expect(copied.map((r) => [r.task_id, r.host_id, r.wedding_id])).toEqual([
          ["tsk_ed", "whost_h1_ed", "wed_h1"],
          ["tsk_h2", "whost_h2_owner", "wed_h2"],
        ]);
        for (const row of copied) {
          expect(row.assigned_at).toBeGreaterThanOrEqual(before);
          expect(row.assigned_at).toBeLessThan(before + 60);
        }
        // The Worker before 0091 still reads the column: every task, and every
        // value in it, is as it was.
        expect((await chainD1.prepare("SELECT * FROM tasks ORDER BY id").all()).results).toEqual(
          tasksBefore.results,
        );

        // With foreign keys enforced, a removed seat takes its holder row and
        // clears its old assignee, and the task stays.
        await chainD1.prepare("DELETE FROM wedding_hosts WHERE id = 'whost_h1_ed'").run();
        expect((await holders()).map((r) => r.task_id)).toEqual(["tsk_h2"]);
        expect(
          await chainD1
            .prepare("SELECT id, assigned_host_id FROM tasks WHERE id = 'tsk_ed'")
            .first<{ id: string; assigned_host_id: string | null }>(),
        ).toEqual({ id: "tsk_ed", assigned_host_id: null });
      } finally {
        await chainMf.dispose();
      }
    },
    MF_TIMEOUT_MS,
  );

  it(
    "runs migration 20261021153838_task_run_time on D1's own SQLite: tasks keep their rows and holders, and an event delete unlinks",
    async () => {
      // Its own instance, holding the long-lived chain up to the migration before it
      // with a task, its holder and an event, so the five ADDs run over rows
      // that exist. D1 enforces foreign keys, which is where a table rebuild
      // would cascade.
      const chainMf = new Miniflare({
        modules: true,
        script: "export default { fetch() { return new Response('ok'); } };",
        d1Databases: { DB: ":memory:" },
      });
      try {
        const chainD1 = (await chainMf.getD1Database("DB")) as unknown as D1Database;
        const files = listMigrations(LONG_LIVED_DIR);
        const cut = files.indexOf(MIGRATION_TASK_RUN_TIME);
        expect(cut).toBeGreaterThan(0);
        for (const file of files.slice(0, cut)) {
          for (const stmt of fileStatements(file, LONG_LIVED_DIR)) {
            await chainD1.prepare(stmt).run();
          }
        }
        for (const stmt of [
          "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed_r1', 'r1', 'R1', 1, 1)",
          "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES ('whost_r1', 'wed_r1', 'usr_r1', 'usr_r1', 'owner', 1)",
          "INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone) VALUES ('evt_r1', 'wed_r1', 'ceremony', 'Ceremony', '2099-06-20T15:00:00+10:00', '', 'Australia/Sydney')",
          "INSERT INTO tasks (id, wedding_id, title, timeframe_bucket, created_at) VALUES ('tsk_r1', 'wed_r1', 'Bring the rings', 'day_of', 1)",
          "INSERT INTO task_assignees (task_id, host_id, wedding_id, assigned_at) VALUES ('tsk_r1', 'whost_r1', 'wed_r1', 1)",
        ]) {
          await chainD1.prepare(stmt).run();
        }

        const statements = fileStatements(MIGRATION_TASK_RUN_TIME, LONG_LIVED_DIR);
        expect(statements).toHaveLength(6);
        for (const stmt of statements) await chainD1.prepare(stmt).run();

        expect(
          await chainD1
            .prepare(
              "SELECT id, run_at, run_timezone, event_id, run_offset_minutes, event_removed_at FROM tasks",
            )
            .all(),
        ).toMatchObject({
          results: [
            {
              id: "tsk_r1",
              run_at: null,
              run_timezone: null,
              event_id: null,
              run_offset_minutes: null,
              event_removed_at: null,
            },
          ],
        });
        expect((await chainD1.prepare("SELECT task_id FROM task_assignees").all()).results).toEqual(
          [{ task_id: "tsk_r1" }],
        );

        // Linked, then the event goes: the task and its holder stay, unlinked.
        await chainD1
          .prepare(
            "UPDATE tasks SET event_id = 'evt_r1', run_offset_minutes = -30 WHERE id = 'tsk_r1'",
          )
          .run();
        await chainD1.prepare("DELETE FROM events WHERE id = 'evt_r1'").run();
        expect(
          await chainD1
            .prepare("SELECT id, event_id FROM tasks")
            .first<{ id: string; event_id: string | null }>(),
        ).toEqual({ id: "tsk_r1", event_id: null });
        expect((await chainD1.prepare("SELECT task_id FROM task_assignees").all()).results).toEqual(
          [{ task_id: "tsk_r1" }],
        );
      } finally {
        await chainMf.dispose();
      }
    },
    MF_TIMEOUT_MS,
  );

  it(
    "guards the last owner and both seat ceilings over D1's batch path",
    async () => {
      // On D1 the role change and the removal each ride one atomic batch with
      // the read that explains a refusal; bun:sqlite runs them one at a time.
      // These are the results those batches hand back.
      const seatRole = async (osnProfileId: string) =>
        (
          await db
            .select({ role: weddingHosts.role })
            .from(weddingHosts)
            .where(eq(weddingHosts.osnProfileId, osnProfileId))
        )[0]?.role;

      const added = await run(
        hostsService.add({
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId: "usr_second",
          addedByOsnProfileId: "usr_test",
          role: "owner",
        }),
      );
      expect(added.role).toBe("owner");

      // Two owners: one may step down, after which the other is the last.
      // The batch's read runs before its UPDATE, so it reports the role the
      // seat held before: what tells the route an owner was demoted.
      const stepDown = await run(
        hostsService.setRole({
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId: "usr_second",
          role: "editor",
          actorOsnProfileId: "usr_second",
        }),
      );
      expect(stepDown.previousRole).toBe("owner");
      expect(await seatRole("usr_second")).toBe("editor");
      const demote = await Effect.runPromiseExit(
        hostsService
          .setRole({
            weddingId: BOOTSTRAP_WEDDING_ID,
            osnProfileId: "usr_test",
            role: "viewer",
            actorOsnProfileId: "usr_test",
          })
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(demote) && Cause.squash(demote.cause)).toMatchObject({
        _tag: "LastOwner",
      });

      // The last owner's removal is refused and keeps their RSVP marker.
      await run(rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, "usr_test", false));
      const removal = await Effect.runPromiseExit(
        hostsService
          .remove({ weddingId: BOOTSTRAP_WEDDING_ID, osnProfileId: "usr_test" })
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(removal) && Cause.squash(removal.cause)).toMatchObject({
        _tag: "LastOwner",
      });
      expect(await seatRole("usr_test")).toBe("owner");
      expect(
        await db.select().from(hostRsvpNotices).where(eq(hostRsvpNotices.osnProfileId, "usr_test")),
      ).toHaveLength(1);

      // A co-host's removal goes through, marker and all.
      await run(rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, "usr_second", false));
      expect(
        await run(
          hostsService.remove({ weddingId: BOOTSTRAP_WEDDING_ID, osnProfileId: "usr_second" }),
        ),
      ).toMatchObject({ removed: { role: "editor", addedByOsnProfileId: "usr_test" } });
      expect(await seatRole("usr_second")).toBeUndefined();
      expect(
        await db
          .select()
          .from(hostRsvpNotices)
          .where(eq(hostRsvpNotices.osnProfileId, "usr_second")),
      ).toHaveLength(0);

      // The seat cap, owners counted, inside the INSERT: fill the wedding with
      // owners, then one more is refused. The people limit stops `add` at 42
      // seats on any tier, so the fill is written directly, as on a wedding
      // seeded before either limit existed; the refusal still names the cap.
      const seated = await db
        .select({ id: weddingHosts.id })
        .from(weddingHosts)
        .where(eq(weddingHosts.weddingId, BOOTSTRAP_WEDDING_ID));
      // One row per statement: a multi-row insert binds a parameter per value,
      // and D1 refuses more than 100 in a statement.
      for (let i = seated.length; i < MAX_HOSTS_PER_WEDDING; i += 1) {
        await db.insert(weddingHosts).values(ownerSeat(BOOTSTRAP_WEDDING_ID, `usr_owner_${i}`));
      }
      const overCap = await Effect.runPromiseExit(
        hostsService
          .add({
            weddingId: BOOTSTRAP_WEDDING_ID,
            osnProfileId: "usr_one_more",
            addedByOsnProfileId: "usr_test",
            role: "owner",
          })
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(overCap) && Cause.squash(overCap.cause)).toMatchObject({
        _tag: "HostConflict",
        reason: "host_cap_reached",
      });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "reads the run sheet in one D1 batch: a linked task's derived time, and each event's run of show",
    async () => {
      // The read is one batch of four SELECTs, the events' carrying each
      // event's run of show as a correlated JSON column. bun:sqlite runs a
      // batch one statement at a time; these are the rows D1 hands back.
      const now = new Date();
      await db.insert(events).values([
        {
          id: "evt_rs_ceremony",
          weddingId: BOOTSTRAP_WEDDING_ID,
          slug: "rs-ceremony",
          name: "RS Ceremony",
          startAt: "2099-06-20T15:00:00+10:00",
          endAt: "",
          timezone: "Australia/Sydney",
          sortOrder: 90,
        },
        {
          id: "evt_rs_dinner",
          weddingId: BOOTSTRAP_WEDDING_ID,
          slug: "rs-dinner",
          name: "RS Dinner",
          startAt: "2099-06-20T19:00:00+10:00",
          endAt: "",
          timezone: "Australia/Sydney",
          sortOrder: 91,
        },
      ]);
      await db.insert(runOfShowItems).values([
        {
          eventId: "evt_rs_ceremony",
          weddingId: BOOTSTRAP_WEDDING_ID,
          sortOrder: 0,
          time: "15:20",
          label: "Vows",
        },
        {
          eventId: "evt_rs_ceremony",
          weddingId: BOOTSTRAP_WEDDING_ID,
          sortOrder: 1,
          time: "15:05",
          label: "Processional",
        },
      ]);
      await db.insert(tasks).values({
        id: "tsk_rs_rings",
        weddingId: BOOTSTRAP_WEDDING_ID,
        title: "Bring the rings",
        timeframeBucket: "day_of",
        createdAt: now,
        eventId: "evt_rs_ceremony",
        runOffsetMinutes: -30,
      });

      const sheet = await run(
        runSheetService.read({
          weddingId: BOOTSTRAP_WEDDING_ID,
          scope: "full",
          viewerHostId: "whost_none",
        }),
      );
      const byId = new Map(sheet.items.map((item) => [item.id, item]));
      expect(byId.get("tsk_rs_rings")).toMatchObject({
        runAt: "2099-06-20T14:30:00+10:00",
        anchored: true,
      });
      expect(byId.get("evt_rs_ceremony")).toMatchObject({
        runOfShow: [
          { time: "15:20", label: "Vows" },
          { time: "15:05", label: "Processional" },
        ],
      });
      expect(byId.get("evt_rs_dinner")).toMatchObject({ runOfShow: [] });

      // A helper's own read, narrowed in SQL on D1 as on SQLite: their task,
      // its event and the seat holding it, and nothing else of the day.
      await db.insert(weddingHosts).values({
        id: "whost_rs_helper",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_rs_helper",
        addedByOsnProfileId: "usr_test",
        role: "helper",
        createdAt: now,
      });
      await db.insert(taskAssignees).values({
        taskId: "tsk_rs_rings",
        hostId: "whost_rs_helper",
        weddingId: BOOTSTRAP_WEDDING_ID,
        assignedAt: now,
      });
      const mine = await run(
        runSheetService.read({
          weddingId: BOOTSTRAP_WEDDING_ID,
          scope: "own",
          viewerHostId: "whost_rs_helper",
        }),
      );
      expect(mine.items.map((item) => item.id)).toEqual(["tsk_rs_rings", "evt_rs_ceremony"]);
      expect(mine.people).toEqual([{ hostId: "whost_rs_helper", osnProfileId: "usr_rs_helper" }]);

      // The checklist reads the same task with its event's time, in the one
      // statement that reads the tasks.
      const checklist = await run(tasksService.list(BOOTSTRAP_WEDDING_ID));
      expect(checklist.find((task) => task.id === "tsk_rs_rings")).toMatchObject({
        runAt: "2099-06-20T14:30:00+10:00",
        anchored: true,
        assigneeHostIds: ["whost_rs_helper"],
      });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "guards a helper's run-sheet scope on D1, and resets it over the role change's batch",
    async () => {
      // The scope write is one guarded UPDATE whose RETURNING is the answer,
      // with a read of the seat after it only when it matched nothing, to name
      // the refusal. The role change rides one batch with the seat read that
      // names a refusal; bun:sqlite runs that batch one statement at a time.
      // These are the results D1 hands back.
      const storedScope = async (osnProfileId: string) =>
        (
          await db
            .select({ scope: weddingHosts.runSheetScope })
            .from(weddingHosts)
            .where(eq(weddingHosts.osnProfileId, osnProfileId))
        )[0]?.scope;
      const scopeExit = (osnProfileId: string) =>
        Effect.runPromiseExit(
          hostsService
            .setRunSheetScope({ weddingId: BOOTSTRAP_WEDDING_ID, osnProfileId, scope: "full" })
            .pipe(Effect.provideService(DbService, db)),
        );
      const setRole = (role: "helper" | "viewer") =>
        run(
          hostsService.setRole({
            weddingId: BOOTSTRAP_WEDDING_ID,
            osnProfileId: "usr_helper",
            role,
            actorOsnProfileId: "usr_test",
          }),
        );

      await run(
        hostsService.add({
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId: "usr_helper",
          addedByOsnProfileId: "usr_test",
          role: "helper",
        }),
      );
      expect(await storedScope("usr_helper")).toBe("own");

      const widened = await run(
        hostsService.setRunSheetScope({
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId: "usr_helper",
          scope: "full",
        }),
      );
      expect(widened).toMatchObject({ role: "helper", runSheetScope: "full", changed: true });
      expect(await storedScope("usr_helper")).toBe("full");
      // The same scope again matches no row in the UPDATE, and the read that
      // follows answers it as unchanged, not as a refusal.
      expect(await scopeExit("usr_helper")).toMatchObject({
        _tag: "Success",
        value: { role: "helper", runSheetScope: "full", changed: false },
      });

      // helper → helper keeps it; any move away resets it, so coming back is own.
      expect((await setRole("helper")).runSheetScope).toBe("full");
      expect(await storedScope("usr_helper")).toBe("full");
      await setRole("viewer");
      expect(await storedScope("usr_helper")).toBe("own");
      expect((await setRole("helper")).runSheetScope).toBe("own");

      // The owner's seat exists and is no helper: refused, unchanged. A
      // profile with no seat here is not found.
      const owner = await scopeExit("usr_test");
      expect(Exit.isFailure(owner) && Cause.squash(owner.cause)).toMatchObject({
        _tag: "NotAHelper",
      });
      expect(await storedScope("usr_test")).toBe("own");
      const ghost = await scopeExit("usr_ghost");
      expect(Exit.isFailure(ghost) && Cause.squash(ghost.cause)).toMatchObject({
        _tag: "HostNotFound",
      });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "writes a 200-row change log inside the RSVP batch as one statement",
    async () => {
      // The change set rides as one JSON parameter; a per-row bind would pass
      // D1's 100-parameter cap long before 200 rows.
      const changes = Array.from({ length: 200 }, (_, i) => ({
        guestId: `g_${i}`,
        eventId: EVENT_A,
        kind: "reply_new" as const,
      }));
      const rows = await run(
        rsvpService.submitRsvpsAndList(
          [
            {
              guestId: GUEST_1,
              eventId: EVENT_A,
              status: "attending",
              dietary: "",
              dietaryPresets: [],
              dietaryConsent: false,
            },
          ],
          FAMILY_ID,
          { weddingId: BOOTSTRAP_WEDDING_ID, changes },
        ),
      );
      expect(rows).toHaveLength(1);
      const logged = await db.select({ seq: rsvpChanges.seq }).from(rsvpChanges);
      expect(logged).toHaveLength(200);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "reads the card's summary and the table's rows from real changes",
    async () => {
      const at = new Date("2026-09-20T10:00:00Z");
      const change = (
        guestId: string,
        eventId: string | null,
        kind: "reply_new" | "plus_one_added",
      ) => ({
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: FAMILY_ID,
        guestId,
        eventId,
        kind,
        createdAt: at,
      });
      await db
        .insert(rsvpChanges)
        .values([
          change(GUEST_1, EVENT_A, "reply_new"),
          change(GUEST_2, EVENT_B, "reply_new"),
          change(GUEST_1, null, "plus_one_added"),
        ]);
      const newest = await db.select({ seq: rsvpChanges.seq }).from(rsvpChanges);

      const feed = await run(rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, "usr_b"));
      expect(feed.households).toBe(1);
      expect(feed.truncated).toBe(false);
      expect(feed.items).toHaveLength(1);
      expect(feed.items[0]!.kinds).toEqual(["reply_new", "plus_one_added"]);
      expect(feed.items[0]!.at).toEqual(at);

      const table = await run(rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, "usr_b"));
      expect(table.rows).toEqual([
        { guestId: GUEST_1, eventId: EVENT_A },
        { guestId: GUEST_2, eventId: EVENT_B },
        { guestId: GUEST_1, eventId: null },
      ]);
      expect(table.markSeq).toBe(Math.max(...newest.map((r) => r.seq)));
    },
    MF_TIMEOUT_MS,
  );

  it(
    "moves a read marker, clamped and never backwards, and flips the digest switch",
    async () => {
      await db.insert(rsvpChanges).values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: FAMILY_ID,
        guestId: GUEST_1,
        eventId: EVENT_A,
        kind: "reply_new",
        createdAt: new Date(),
      });
      const [newest] = await db.select({ seq: rsvpChanges.seq }).from(rsvpChanges);
      expect(await run(rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, "usr_a", 1e9))).toBe(
        newest!.seq,
      );
      expect(await run(rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, "usr_a", 0))).toBe(
        newest!.seq,
      );
      const feed = await run(rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, "usr_a"));
      expect(feed.households).toBe(0);

      await run(rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, "usr_a", false));
      await run(rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, "usr_a", true));
      const [notice] = await db
        .select()
        .from(hostRsvpNotices)
        .where(eq(hostRsvpNotices.osnProfileId, "usr_a"));
      expect(notice).toMatchObject({ digestEnabled: true, digestSeq: newest!.seq });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "sends the daily digest and records its markers in one upsert",
    async () => {
      await db.insert(rsvpChanges).values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: FAMILY_ID,
        guestId: GUEST_1,
        eventId: EVENT_A,
        kind: "reply_new",
        createdAt: new Date(),
      });
      const sent: SendEmailInput[] = [];
      const layer = Layer.succeed(EmailService, {
        send: (input: SendEmailInput) => Effect.sync(() => void sent.push(input)),
      });
      const digest = () =>
        Effect.runPromise(
          rsvpDigestService
            .sendDailyDigests({
              organiserOrigin: "https://host.example.test",
              lookup: async (ids) => ({
                answered: true,
                emails: new Map(ids.map((id) => [id, `${id}@example.test`])),
              }),
            })
            .pipe(Effect.provideService(DbService, db), Effect.provide(layer)),
        );
      expect((await digest()).sent).toBe(1);
      expect(sent.map((s) => s.to)).toEqual(["usr_test@example.test"]);
      // The marker landed, so the same change is not mailed twice.
      expect((await digest()).sent).toBe(0);
      const [notice] = await db.select().from(hostRsvpNotices);
      expect(notice).toMatchObject({ osnProfileId: "usr_test", digestEnabled: true, seenSeq: 0 });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "soft-deletes and restores through one guarded D1 batch each, refusals included",
    async () => {
      const id = "wed_d1_life";
      for (const statement of fullWeddingStatements(id, { owner: "usr_d1_owner" })) {
        await db.run(statement);
      }
      // A gift checkout page from an hour ago can still be paid: the batch's
      // refusal read names it, and nothing is written.
      await db.run(
        sql`UPDATE registry_contributions SET status = 'pending', stripe_checkout_session_id = ${`cs_${id}`}, created_at = ${Math.floor(Date.now() / 1000) - 3600} WHERE wedding_id = ${id}`,
      );
      const refused = await Effect.runPromiseExit(
        weddingLifecycleService
          .softDelete({ weddingId: id, osnProfileId: "usr_d1_owner", confirmSlug: `slug-${id}` })
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(JSON.stringify(refused)).toContain('"reason":"gift_in_flight"');
      const [live] = await db
        .select({ deletedAt: weddings.deletedAt })
        .from(weddings)
        .where(eq(weddings.id, id));
      expect(live!.deletedAt).toBeNull();

      await db.run(
        sql`UPDATE registry_contributions SET status = 'succeeded' WHERE wedding_id = ${id}`,
      );
      const deleted = await run(
        weddingLifecycleService.softDelete({
          weddingId: id,
          osnProfileId: "usr_d1_owner",
          confirmSlug: `slug-${id}`,
        }),
      );
      expect(deleted.weddingId).toBe(id);
      expect(
        await run(weddingLifecycleService.restore({ weddingId: id, osnProfileId: "usr_d1_owner" })),
      ).toEqual({
        weddingId: id,
      });
      const [back] = await db
        .select({ deletedAt: weddings.deletedAt })
        .from(weddings)
        .where(eq(weddings.id, id));
      expect(back!.deletedAt).toBeNull();
      await db.run(sql`DELETE FROM platform_sales WHERE purchase_id = ${`upg_${id}`}`);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "purges a past-window wedding on D1: the real key reads, the cascade, and the R2 reap",
    async () => {
      // The key reads run against real D1, which allows at most five terms in
      // a compound SELECT; the purge reads each table once instead.
      const gone = "wed_d1_gone";
      const live = "wed_d1_live";
      const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
      for (const statement of [
        ...fullWeddingStatements(gone, { deletedAt: eightDaysAgo }),
        ...fullWeddingStatements(live),
      ]) {
        await db.run(statement);
      }
      const reaped: string[] = [];
      const bucket = { delete: (keys: string | string[]) => void reaped.push(...[keys].flat()) };
      // The purged wedding retired a Standard account cire still holds: the
      // batch reads it before the cascade, and one read on D1 finds nothing
      // else holding it.
      await db.run(
        sql`UPDATE registry_retired_accounts SET stripe_account_type = 'standard' WHERE wedding_id = ${gone}`,
      );
      const handedBack: string[] = [];

      const result = await run(
        maintenanceSweeps.purgeDeletedWeddings(
          new Date(),
          { sheets: bucket, assets: bucket },
          {
            deauthorize: (accountId) =>
              Effect.sync(() => {
                handedBack.push(accountId);
              }),
          },
        ),
      );
      expect(result.purged).toBe(1);
      expect(result.errors).toBe(0);
      expect(handedBack).toEqual([`acct_retired_${gone}`]);

      const keys = fullWeddingKeys(gone);
      expect(reaped.toSorted()).toEqual([...keys.sheets, ...keys.assets].toSorted());
      const remaining = await db
        .select({ id: weddings.id })
        .from(weddings)
        .where(eq(weddings.id, gone));
      expect(remaining).toEqual([]);
      // The cascade ran on D1's enforced foreign keys: no table keeps a row
      // naming the purged wedding, and the live one is whole.
      for (const table of WEDDING_CHILD_TABLES) {
        const direct = [
          "guests",
          "guest_events",
          "rsvps",
          "sessions",
          "payments",
          "seating_assignments",
        ].includes(table);
        if (direct) continue;
        const [row] = await db.all<{ n: number }>(
          sql.raw(`SELECT count(*) AS n FROM ${table} WHERE wedding_id = '${gone}'`),
        );
        expect({ table, n: row!.n }).toEqual({ table, n: 0 });
        const [kept] = await db.all<{ n: number }>(
          sql.raw(`SELECT count(*) AS n FROM ${table} WHERE wedding_id = '${live}'`),
        );
        expect({ table, n: kept!.n }).toEqual({ table, n: 1 });
      }
      const [orphans] = await db.all<{ n: number }>(
        sql.raw(`SELECT count(*) AS n FROM guests WHERE family_id = 'fam_${gone}'`),
      );
      expect(orphans!.n).toBe(0);
      // A seat names no wedding: it hangs off a table and an invitation, and
      // goes with whichever cascade reaches it first.
      const seatCount = async (weddingId: string) =>
        (
          await db.all<{ n: number }>(
            sql.raw(
              `SELECT count(*) AS n FROM seating_assignments WHERE guest_id = 'gst_${weddingId}'`,
            ),
          )
        )[0]!.n;
      expect(await seatCount(gone)).toBe(0);
      expect(await seatCount(live)).toBe(1);
      const [sales] = await db.all<{ n: number }>(
        sql.raw(
          `SELECT count(*) AS n FROM platform_sales WHERE purchase_id IN ('upg_${gone}', 'upg_${live}')`,
        ),
      );
      expect(sales!.n).toBe(2);
      await db.run(sql`DELETE FROM platform_sales WHERE purchase_id LIKE 'upg_wed_d1_%'`);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "runs migration 0073's data statements on D1's own SQLite",
    async () => {
      // The schema comes from the test DDL, which already has the tier columns
      // and the narrowed index, so only the migration's UPDATEs are replayed:
      // what is proven is that D1 accepts them (`unixepoch()` included) and
      // that they lift each wedding to the tier its legacy rows paid for.
      const updates = fileStatements(MIGRATION_0073).filter((stmt) => stmt.startsWith("UPDATE"));
      expect(updates).toHaveLength(3);

      const stamp = new Date(1_790_000_000_000);
      const lifted = [
        ["wed_d1_vendors", "vendors"],
        ["wed_d1_registry", "registry"],
        ["wed_d1_both", "registry"],
        ["wed_d1_both", "capacity_1000"],
        ["wed_d1_templates", "premium_templates"],
      ] as const;
      for (const id of new Set(lifted.map(([w]) => w))) {
        await db.insert(weddings).values({
          id,
          slug: id,
          displayName: id,
          createdAt: stamp,
          updatedAt: stamp,
        });
      }
      for (const [weddingId, entitlement] of lifted) {
        await db.insert(weddingEntitlements).values({
          weddingId,
          entitlement,
          source: "comp",
          grantedAt: stamp,
          grantedBy: "usr_test",
        });
      }
      await db.insert(weddingUpgradePurchases).values({
        id: "upg_d1_legacy",
        weddingId: "wed_d1_vendors",
        entitlement: "vendors",
        status: "pending",
        createdByOsnProfileId: "usr_test",
        createdAt: stamp,
        updatedAt: stamp,
      });

      for (const stmt of updates) await d1.prepare(stmt).run();

      const tiers = await db
        .select({ id: weddings.id, tier: weddings.tier, source: weddings.tierSource })
        .from(weddings)
        .where(sql`${weddings.id} LIKE 'wed_d1_%'`)
        .orderBy(asc(weddings.id));
      expect(tiers).toEqual([
        { id: "wed_d1_both", tier: "crimson", source: "migration" },
        { id: "wed_d1_registry", tier: "gold", source: "migration" },
        { id: "wed_d1_templates", tier: "ivory", source: null },
        { id: "wed_d1_vendors", tier: "crimson", source: "migration" },
      ]);
      const [purchase] = await db
        .select({
          status: weddingUpgradePurchases.status,
          updatedAt: weddingUpgradePurchases.updatedAt,
        })
        .from(weddingUpgradePurchases)
        .where(eq(weddingUpgradePurchases.id, "upg_d1_legacy"));
      expect(purchase?.status).toBe("expired");
      expect(purchase!.updatedAt.getTime()).toBeGreaterThan(stamp.getTime());
    },
    MF_TIMEOUT_MS,
  );

  it(
    "settles an upgrade on D1: the tier grant, the sale and the flip in one batch",
    async () => {
      // The grant is an UPDATE of `weddings` riding in the same D1 batch as the
      // sales insert and the RETURNING flip, read back through D1's row
      // mapping — the shape bun:sqlite chains instead of batching.
      const stripe = {} as StripeClient;
      const upgrades = createUpgradeService({
        stripe,
        catalogue: createUpgradeCatalogue({ stripe, prices: {} }),
      });
      const now = new Date();
      await db.insert(weddingUpgradePurchases).values({
        id: "upg_d1",
        weddingId: BOOTSTRAP_WEDDING_ID,
        entitlement: "crimson",
        fromTier: "ivory",
        status: "pending",
        checkoutSessionId: "cs_d1",
        createdByOsnProfileId: "usr_test",
        createdAt: now,
        updatedAt: now,
      });
      const settle = () =>
        run(
          upgrades.settlePurchase({
            purchaseId: "upg_d1",
            checkoutSessionId: "cs_d1",
            paid: true,
            paidAmountMinor: 9900,
            paidCurrency: "aud",
            paymentIntentId: "pi_d1",
          }),
        );

      expect(await settle()).toBe("granted");
      expect(await settle()).toBe("replayed");
      expect(await run(tierService.tierOf(BOOTSTRAP_WEDDING_ID))).toBe("crimson");
      const [wedding] = await db
        .select({ source: weddings.tierSource, by: weddings.tierGrantedBy })
        .from(weddings)
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));
      expect(wedding).toEqual({ source: "purchase", by: "stripe:upg_d1" });
      expect(await db.select({ id: platformSales.purchaseId }).from(platformSales)).toEqual([
        { id: "upg_d1" },
      ]);

      // A later, lower grant changes nothing on D1 either.
      await run(
        tierService.grant(BOOTSTRAP_WEDDING_ID, "gold", {
          source: "comp",
          grantedBy: "script:ops",
        }),
      );
      expect(await run(tierService.tierOf(BOOTSTRAP_WEDDING_ID))).toBe("crimson");
    },
    MF_TIMEOUT_MS,
  );

  it(
    "refunds an upgrade on D1: the claim and its read-back in one batch, no grant, no sale",
    async () => {
      // The refund claim's UPDATE and the read of the status it left ride in
      // one D1 batch; the read must see the write for the refund to be made.
      const refunds: string[] = [];
      const stripe = {
        createPlatformRefund: (input: { idempotencyKey: string }) => {
          refunds.push(input.idempotencyKey);
          return Effect.succeed({ id: "re_d1" });
        },
      } as unknown as StripeClient;
      const upgrades = createUpgradeService({
        stripe,
        catalogue: createUpgradeCatalogue({ stripe, prices: {} }),
      });
      const now = new Date();
      await db.insert(weddingUpgradePurchases).values({
        id: "upg_d1_refund",
        weddingId: BOOTSTRAP_WEDDING_ID,
        entitlement: "gold",
        fromTier: "ivory",
        status: "pending",
        checkoutSessionId: "cs_d1_refund",
        createdByOsnProfileId: "usr_test",
        createdAt: now,
        updatedAt: now,
      });
      await db
        .update(weddings)
        .set({ deletedAt: now })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));

      const outcome = await run(
        upgrades.settlePurchase({
          purchaseId: "upg_d1_refund",
          checkoutSessionId: "cs_d1_refund",
          paid: true,
          paidAmountMinor: 4900,
          paidCurrency: "aud",
          paymentIntentId: "pi_d1_refund",
        }),
      );
      await db
        .update(weddings)
        .set({ deletedAt: null })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));

      expect(outcome).toBe("auto_refunded");
      expect(refunds).toEqual(["cire-upgrade-refund-upg_d1_refund"]);
      const [row] = await db
        .select({
          status: weddingUpgradePurchases.status,
          refundId: weddingUpgradePurchases.refundId,
        })
        .from(weddingUpgradePurchases)
        .where(eq(weddingUpgradePurchases.id, "upg_d1_refund"));
      expect(row).toEqual({ status: "auto_refunded", refundId: "re_d1" });
      // The record outside the cascade, inserted in the claim's batch from the
      // row the same batch moved, and moved with the acceptance.
      const [record] = await db
        .select({
          status: platformRefunds.status,
          refundId: platformRefunds.refundId,
          paymentIntentId: platformRefunds.paymentIntentId,
          reason: platformRefunds.reason,
        })
        .from(platformRefunds)
        .where(eq(platformRefunds.purchaseId, "upg_d1_refund"));
      expect(record).toEqual({
        status: "auto_refunded",
        refundId: "re_d1",
        paymentIntentId: "pi_d1_refund",
        reason: "wedding_not_live",
      });
      expect(
        await db
          .select({ id: platformSales.purchaseId })
          .from(platformSales)
          .where(eq(platformSales.purchaseId, "upg_d1_refund")),
      ).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  /** Seat a second owner on the seeded wedding. */
  const seatSecondOwner = () =>
    db.insert(weddingHosts).values(ownerSeat(BOOTSTRAP_WEDDING_ID, "usr_second"));

  const ownerIds = async () =>
    (
      await db
        .select({ id: weddingHosts.osnProfileId })
        .from(weddingHosts)
        .where(eq(weddingHosts.role, "owner"))
    ).map((r) => r.id);

  /** Run `effect` against D1 and keep its Exit, so two can race. */
  const exitOf = <E>(effect: Effect.Effect<unknown, E, DbService>) =>
    Effect.runPromiseExit(effect.pipe(Effect.asVoid, Effect.provideService(DbService, db)));

  it(
    "the payout account's holder keeps their owner seat and RSVP marker, in the batch on D1",
    async () => {
      // The holder's rule rides in the notice DELETE, the seat DELETE and the
      // UPDATE beside the last-owner rule, and the read naming the refusal in
      // the same batch: D1 runs all of it as one transaction.
      await seatSecondOwner();
      const now = new Date();
      await db.insert(registrySettings).values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        stripeAccountId: "acct_d1_holder",
        stripeConnectedByOsnProfileId: "usr_second",
        createdAt: now,
        updatedAt: now,
      });
      await run(rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, "usr_second", false));
      const refusal = async (effect: Effect.Effect<unknown, unknown, DbService>) => {
        const exit = await exitOf(effect);
        return Exit.isFailure(exit) && Cause.squash(exit.cause);
      };

      expect(
        await refusal(
          hostsService.remove({ weddingId: BOOTSTRAP_WEDDING_ID, osnProfileId: "usr_second" }),
        ),
      ).toMatchObject({ _tag: "HoldsPayoutAccount" });
      expect(
        await refusal(
          hostsService.setRole({
            weddingId: BOOTSTRAP_WEDDING_ID,
            osnProfileId: "usr_second",
            role: "editor",
            actorOsnProfileId: "usr_test",
          }),
        ),
      ).toMatchObject({ _tag: "HoldsPayoutAccount" });
      expect((await ownerIds()).toSorted()).toEqual(["usr_second", "usr_test"]);
      expect(
        await db
          .select()
          .from(hostRsvpNotices)
          .where(eq(hostRsvpNotices.osnProfileId, "usr_second")),
      ).toHaveLength(1);

      // The other owner, who holds nothing, may go.
      expect(
        await refusal(
          hostsService.setRole({
            weddingId: BOOTSTRAP_WEDDING_ID,
            osnProfileId: "usr_test",
            role: "editor",
            actorOsnProfileId: "usr_test",
          }),
        ),
      ).toBe(false);
      expect(await ownerIds()).toEqual(["usr_second"]);
    },
    MF_TIMEOUT_MS,
  );

  // The last-owner guard sits inside each writing statement, so it must hold
  // when two owners act at the same moment, not only one after the other.
  it(
    "two owners demoting each other at once: one succeeds, the other gets LastOwner",
    async () => {
      await seatSecondOwner();
      const results = await Promise.all(
        ["usr_test", "usr_second"].map((profile) =>
          exitOf(
            hostsService.setRole({
              weddingId: BOOTSTRAP_WEDDING_ID,
              osnProfileId: profile,
              role: "editor",
              actorOsnProfileId: profile === "usr_test" ? "usr_second" : "usr_test",
            }),
          ),
        ),
      );
      expect(results.filter(Exit.isSuccess)).toHaveLength(1);
      const failed = results.find(Exit.isFailure);
      expect(failed && Cause.squash(failed.cause)).toMatchObject({ _tag: "LastOwner" });
      expect(await ownerIds()).toHaveLength(1);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "two owners leaving at once: one leaves, the other is refused and keeps the wedding",
    async () => {
      await seatSecondOwner();
      const results = await Promise.all(
        ["usr_test", "usr_second"].map((profile) =>
          exitOf(hostsService.remove({ weddingId: BOOTSTRAP_WEDDING_ID, osnProfileId: profile })),
        ),
      );
      expect(results.filter(Exit.isSuccess)).toHaveLength(1);
      expect(await ownerIds()).toHaveLength(1);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "an owner stepping down while the other owner is removed leaves one owner",
    async () => {
      await seatSecondOwner();
      const results = await Promise.all([
        exitOf(
          hostsService.setRole({
            weddingId: BOOTSTRAP_WEDDING_ID,
            osnProfileId: "usr_test",
            role: "editor",
            actorOsnProfileId: "usr_test",
          }),
        ),
        exitOf(
          hostsService.remove({ weddingId: BOOTSTRAP_WEDDING_ID, osnProfileId: "usr_second" }),
        ),
      ]);
      expect(results.filter(Exit.isSuccess)).toHaveLength(1);
      expect(await ownerIds()).toHaveLength(1);
    },
    MF_TIMEOUT_MS,
  );

  /** Seat `n` viewers on the seeded wedding, one statement each. */
  const seatViewers = async (n: number) => {
    for (let i = 0; i < n; i += 1) {
      await db.insert(weddingHosts).values({
        ...ownerSeat(BOOTSTRAP_WEDDING_ID, `usr_v_${i}`),
        addedByOsnProfileId: "usr_test",
        role: "viewer",
      });
    }
  };

  const addViewer = (osnProfileId: string) =>
    hostsService.add({
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId,
      addedByOsnProfileId: "usr_test",
      role: "viewer",
    });

  // The people limit is read from the tier and counted inside each writing
  // statement, so two writes racing for the last place cannot both see it free.
  it(
    "two adds racing for the last place under the people limit: one is seated, the other refused",
    async () => {
      await seatViewers(TIER_PEOPLE_LIMIT.ivory - 1);
      const results = await Promise.all([exitOf(addViewer("usr_a")), exitOf(addViewer("usr_b"))]);
      expect(results.filter(Exit.isSuccess)).toHaveLength(1);
      const failed = results.find(Exit.isFailure);
      expect(failed && Cause.squash(failed.cause)).toMatchObject({
        _tag: "PeopleLimitReached",
        peopleLimit: { used: 6, limit: 6, tier: "gold" },
      });
      // The list reads the same count, from its own statement, over D1.
      expect((await run(hostsService.list(BOOTSTRAP_WEDDING_ID))).peopleLimit).toEqual({
        used: TIER_PEOPLE_LIMIT.ivory,
        limit: TIER_PEOPLE_LIMIT.ivory,
        tier: "gold",
      });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "an add and another owner's demotion racing for the last place: one wins",
    async () => {
      await seatSecondOwner();
      await seatViewers(TIER_PEOPLE_LIMIT.ivory - 1);
      const results: Exit.Exit<void, unknown>[] = await Promise.all([
        exitOf(addViewer("usr_a")),
        exitOf(
          hostsService.setRole({
            weddingId: BOOTSTRAP_WEDDING_ID,
            osnProfileId: "usr_second",
            role: "editor",
            actorOsnProfileId: "usr_test",
          }),
        ),
      ]);
      expect(results.filter(Exit.isSuccess)).toHaveLength(1);
      const failed = results.find(Exit.isFailure);
      expect(failed && Cause.squash(failed.cause)).toMatchObject({
        _tag: "PeopleLimitReached",
        peopleLimit: { used: 6, limit: 6, tier: "gold" },
      });
      expect((await run(hostsService.list(BOOTSTRAP_WEDDING_ID))).peopleLimit.used).toBe(
        TIER_PEOPLE_LIMIT.ivory,
      );
    },
    MF_TIMEOUT_MS,
  );

  it(
    "reads each batch's count from its own place in D1's batch results",
    async () => {
      // `commitBatchResults` calls D1's `batch()` here and chains statements on
      // bun:sqlite, so the index each write reads its count from is pinned on
      // the driver production runs.
      await seatSecondOwner();
      await seatViewers(TIER_PEOPLE_LIMIT.ivory);
      const demote = await exitOf(
        hostsService.setRole({
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId: "usr_second",
          role: "editor",
          actorOsnProfileId: "usr_test",
        }),
      );
      expect(Exit.isFailure(demote) && Cause.squash(demote.cause)).toMatchObject({
        _tag: "PeopleLimitReached",
        peopleLimit: { used: 6, limit: 6, tier: "gold" },
      });
      const promoted = await run(
        hostsService.setRole({
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId: "usr_v_0",
          role: "owner",
          actorOsnProfileId: "usr_test",
        }),
      );
      expect(promoted.peopleLimit).toEqual({ used: 6, limit: 6, tier: "gold" });
      const removed = await run(
        hostsService.remove({
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId: "usr_v_1",
          withPeopleLimit: true,
        }),
      );
      expect(removed.peopleLimit).toEqual({ used: 5, limit: 6, tier: "ivory" });
      expect((await run(addViewer("usr_a"))).peopleLimit).toEqual({
        used: 6,
        limit: 6,
        tier: "gold",
      });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "re-adding a seated profile answers already_host over D1's batch",
    async () => {
      await run(addViewer("usr_a"));
      const again = await exitOf(addViewer("usr_a"));
      expect(Exit.isFailure(again) && Cause.squash(again.cause)).toMatchObject({
        _tag: "HostConflict",
        reason: "already_host",
      });
      // At the limit the INSERT's WHERE refuses first; the seat read in the
      // same batch still names the duplicate.
      await seatViewers(TIER_PEOPLE_LIMIT.ivory - 1);
      const atLimit = await exitOf(addViewer("usr_a"));
      expect(Exit.isFailure(atLimit) && Cause.squash(atLimit.cause)).toMatchObject({
        _tag: "HostConflict",
        reason: "already_host",
      });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "a wedding insert and a failing owner-seat insert in one D1 batch leave no wedding behind",
    async () => {
      // The shape `createForOwner` commits: if the owner seat cannot be
      // written, the wedding must not exist either. The seat collides with the
      // seeded owner's on the one-seat-per-person index.
      const [seeded] = await db
        .select({ id: weddingHosts.id })
        .from(weddingHosts)
        .where(eq(weddingHosts.osnProfileId, "usr_test"));
      const now = new Date();
      await expect(
        commitBatch(db, [
          db.insert(weddings).values({
            id: "wed_d1_orphan",
            slug: "d1-orphan",
            displayName: "Orphan",
            createdAt: now,
            updatedAt: now,
          }),
          db.insert(weddingHosts).values({
            ...ownerSeat("wed_d1_orphan", "usr_orphan", now),
            id: seeded!.id,
          }),
        ]),
      ).rejects.toThrow();
      expect(await db.select().from(weddings).where(eq(weddings.id, "wed_d1_orphan"))).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "reconciles cire-sheets on D1: a full page of keys in one bound parameter, exact matches only",
    async () => {
      // A full run's worth of keys, mostly the longest shape: 333 changes whose
      // events sheet and before-image are in the bucket, and one orphan. The
      // lookup sends all of them as one JSON parameter of about 60 KB.
      const ids = Array.from({ length: 333 }, () => crypto.randomUUID());
      const now = Date.now();
      await db.run(
        insertManyViaJsonEach(
          imports,
          ids.map((id) => ({
            id,
            weddingId: BOOTSTRAP_WEDDING_ID,
            uploadedAt: now,
            format: "csv" as const,
            eventsR2Key: `imports/${id}/events.csv`,
            guestsR2Key: `imports/${id}/guests.csv`,
            summary: "{}",
            status: "applied" as const,
            kind: "import" as const,
            appliedAt: now,
            revertedAt: null,
            beforeEventsR2Key: `imports/${id}/before/events.csv`,
            beforeGuestsR2Key: `imports/${id}/before/guests.csv`,
          })),
        ),
      );
      const live = ids.flatMap((id) => [
        `imports/${id}/events.csv`,
        `imports/${id}/before/events.csv`,
        `imports/${id}/before/guests.csv`,
      ]);
      const orphans = [`imports/${crypto.randomUUID()}/before/events.csv`];
      expect(live.length + orphans.length).toBe(SHEET_LIST_LIMITS.maxObjects);

      const uploaded = new Date(now - RECONCILE_GRACE_MS - 60_000);
      const stored = new Set([...live, ...orphans]);
      const bucket: SheetsBucket = {
        list: () =>
          Promise.resolve({
            objects: [...stored].toSorted().map((key) => ({ key, uploaded })),
            truncated: false,
          }),
        delete: (keys) => {
          for (const key of [keys].flat()) stored.delete(key);
          return Promise.resolve();
        },
        head: (key) => Promise.resolve(stored.has(key) ? { key, uploaded } : null),
        get: () => Promise.resolve(null),
        put: () => Promise.resolve(),
      };

      expect(await run(sheetReconcileService.reconcileOrphans(bucket, new Date(now)))).toBe(1);
      expect([...stored].toSorted()).toEqual(live.toSorted());
    },
    MF_TIMEOUT_MS,
  );

  it(
    "reconciles cire-assets on D1: every invite slot's image is kept, an orphan beside them goes",
    async () => {
      // The live-key read names each slot's key column by the slot's name across
      // three UNION ALL arms; D1 must answer it as bun:sqlite does.
      const weddingId = `wed_d1_assets_${crypto.randomUUID()}`;
      const now = new Date();
      await db.insert(weddings).values({
        id: weddingId,
        slug: weddingId,
        displayName: "Assets",
        createdAt: now,
        updatedAt: now,
      });
      const live = INVITE_IMAGE_SLOTS.map((slot) => `assets/${weddingId}/${slot}-1`);
      const row: typeof weddingInviteCustomisations.$inferInsert = { weddingId, updatedAt: now };
      for (const [i, slot] of INVITE_IMAGE_SLOTS.entries()) row[SLOT_COLUMNS[slot].key] = live[i]!;
      await db.insert(weddingInviteCustomisations).values(row);
      const orphan = `assets/${weddingId}/orphan`;

      const uploaded = new Date(now.getTime() - RECONCILE_GRACE_MS - 60_000);
      const stored = new Set([...live, orphan]);
      const bucket: AssetsBucket = {
        list: () =>
          Promise.resolve({
            objects: [...stored].toSorted().map((key) => ({ key, uploaded })),
            truncated: false,
          }),
        delete: (keys) => {
          for (const key of [keys].flat()) stored.delete(key);
          return Promise.resolve();
        },
        head: (key) => Promise.resolve(stored.has(key) ? { key, uploaded } : null),
        get: () => Promise.resolve(null),
        put: () => Promise.resolve(),
      };

      expect(await run(assetReconcileService.reconcileOrphans(bucket, now))).toBe(1);
      expect([...stored].toSorted()).toEqual(live.toSorted());
    },
    MF_TIMEOUT_MS,
  );
  describe("enquiry inboxes over D1", () => {
    const inboxes = createEnquiryService({
      zap: null,
      sendEmail: () => Effect.succeed(true),
      threadBaseUrl: "https://host.test/enquiries",
    });

    /** One enquiry from `weddingId` (created on first use) to `listing`, at epoch second `s`. */
    async function enquiry(id: string, listing: string, weddingId: string, s: number) {
      const now = new Date();
      const [known] = await db.select().from(weddings).where(eq(weddings.id, weddingId));
      if (!known) {
        await db.insert(weddings).values({
          id: weddingId,
          slug: weddingId,
          displayName: `Wedding ${weddingId}`,
          createdAt: now,
          updatedAt: now,
        });
      }
      await db.insert(vendors).values({
        id: `ven_${id}`,
        weddingId,
        directoryVendorId: listing,
        name: `CRM ${id}`,
        category: "photography",
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(vendorEnquiries).values({
        id,
        weddingId,
        directoryVendorId: listing,
        vendorId: `ven_${id}`,
        status: "open",
        createdBy: "usr_test",
        lastMessageAt: new Date(s * 1000),
        createdAt: now,
        updatedAt: now,
      });
    }

    async function walk(
      read: (after: EnquiryCursor | null) => Promise<{
        enquiries: { id: string }[];
        nextCursor: string | null;
      }>,
    ): Promise<string[]> {
      const ids: string[] = [];
      let after: EnquiryCursor | null = null;
      for (let pages = 0; pages < 20; pages++) {
        const page = await read(after);
        ids.push(...page.enquiries.map((e) => e.id));
        if (page.nextCursor === null) return ids;
        after = decodeEnquiryCursor(page.nextCursor);
      }
      throw new Error("walk did not end");
    }

    it(
      "walks six listings' inbox page by page, each enquiry once, across ties in one second",
      async () => {
        const now = new Date();
        // Six listings: two UNION ALL statements, five arms and one, which is
        // D1's compound-select ceiling exactly.
        for (let n = 0; n < 6; n++) {
          await db.insert(directoryVendors).values({
            id: `dv_inbox_${n}`,
            ownerOrgId: `org_inbox_${n}`,
            name: `Listing ${n}`,
            createdAt: now,
            updatedAt: now,
          });
        }
        const expected: Array<[string, string, number]> = [
          ["enq_k", "dv_inbox_5", 900],
          ["enq_j", "dv_inbox_0", 800],
          ["enq_i", "dv_inbox_3", 800],
          ["enq_h", "dv_inbox_1", 800],
          ["enq_g", "dv_inbox_4", 700],
          ["enq_f", "dv_inbox_2", 600],
          ["enq_e", "dv_inbox_5", 600],
          ["enq_d", "dv_inbox_0", 500],
          ["enq_c", "dv_inbox_1", 400],
        ];
        for (const [id, listing, s] of expected.toReversed()) {
          await enquiry(id, listing, `wed_${id}`, s);
        }

        const orgs = Array.from({ length: 6 }, (_, n) => `org_inbox_${n}`);
        expect(await walk((after) => run(inboxes.vendorInbox(orgs, { limit: 2, after })))).toEqual(
          expected.map(([id]) => id),
        );
      },
      MF_TIMEOUT_MS,
    );

    it(
      "walks a wedding's inbox page by page across ties in one second",
      async () => {
        const expected: Array<[string, number]> = [
          ["enq_w_d", 300],
          ["enq_w_c", 300],
          ["enq_w_b", 300],
          ["enq_w_a", 100],
        ];
        for (const [id, s] of expected.toReversed()) {
          await enquiry(id, `dv_${id}`, BOOTSTRAP_WEDDING_ID, s);
        }

        expect(
          await walk((after) => run(inboxes.list(BOOTSTRAP_WEDDING_ID, { limit: 2, after }))),
        ).toEqual(expected.map(([id]) => id));
      },
      MF_TIMEOUT_MS,
    );

    it(
      "reads each listing through the keyset index on D1, with no sort",
      async () => {
        const { sql: text, params } = listingEnquiriesQuery(
          db,
          [{ listingId: "dv_a" }, { ownerOrgId: "org_b" }],
          { limit: 50, after: { lastMessageAt: 100, id: "enq_x" } },
        ).toSQL();
        const { results } = await d1
          .prepare(`EXPLAIN QUERY PLAN ${text}`)
          .bind(...params)
          .all<{ detail: string }>();
        const plan = results.map((r) => r.detail).join("\n");
        expect(
          plan.match(
            /SEARCH vendor_enquiries USING INDEX vendor_enquiries_directory_last_msg_idx \(directory_vendor_id=\? AND \(last_message_at,id\)<\(\?,\?\)\)/g,
          ),
        ).toHaveLength(2);
        // The organisation's arm finds its listing by a probe of the unique index.
        expect(plan).toMatch(
          /SEARCH directory_vendors USING (COVERING )?INDEX directory_vendors_owner_uniq \(owner_org_id=\?\)/,
        );
        expect(plan).not.toContain("TEMP B-TREE");
      },
      MF_TIMEOUT_MS,
    );
  });
});

describe("seating over real D1 (Miniflare)", () => {
  /** Each event's selected plan, written as the API writes it. */
  const PLAN_A = "spl_a";
  const PLAN_B = "spl_b";
  const plan = async (id: string, eventId: string, selected: boolean) => {
    const now = new Date();
    await db.insert(seatingPlans).values({
      id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      eventId,
      name: id,
      selected,
      createdAt: now,
      updatedAt: now,
    });
  };
  const table = async (id: string, eventId: string, capacity: number, planId?: string) => {
    const now = new Date();
    await db.insert(seatingTables).values({
      id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      eventId,
      planId: planId ?? (eventId === EVENT_A ? PLAN_A : PLAN_B),
      name: id,
      capacity,
      createdAt: now,
      updatedAt: now,
    });
  };
  beforeEach(async () => {
    await plan(PLAN_A, EVENT_A, true);
    await plan(PLAN_B, EVENT_B, true);
  }, MF_TIMEOUT_MS);
  const seatsAt = async (eventId: string) =>
    (
      await db
        .select({ tableId: seatingAssignments.tableId, guestId: seatingAssignments.guestId })
        .from(seatingAssignments)
        .where(eq(seatingAssignments.eventId, eventId))
    ).toSorted((a, b) => a.guestId.localeCompare(b.guestId) || a.tableId.localeCompare(b.tableId));
  const seat = (planId: string, guestId: string, tableId: string | null) =>
    seatingService.seat({ weddingId: BOOTSTRAP_WEDDING_ID, planId, guestId, tableId });

  it(
    "refuses, in the database, a second seat for one guest in one plan, a seat outside its table's event or plan, and an uninvited guest",
    async () => {
      await table("stb_a1", EVENT_A, 8);
      await table("stb_a2", EVENT_A, 8);
      await table("stb_b1", EVENT_B, 8);
      await plan("spl_a_alt", EVENT_A, false);
      await table("stb_alt", EVENT_A, 8, "spl_a_alt");
      const now = new Date();
      await db.insert(seatingAssignments).values({
        tableId: "stb_a1",
        planId: PLAN_A,
        eventId: EVENT_A,
        guestId: GUEST_1,
        createdAt: now,
      });
      const refusal = async (values: typeof seatingAssignments.$inferInsert) => {
        try {
          await db.insert(seatingAssignments).values(values);
          return "accepted";
        } catch (error) {
          return String((error as { cause?: unknown }).cause ?? error);
        }
      };
      const seatRow = (tableId: string, planId: string, eventId: string, guestId: string) => ({
        tableId,
        planId,
        eventId,
        guestId,
        createdAt: now,
      });
      expect(await refusal(seatRow("stb_a2", PLAN_A, EVENT_A, GUEST_1))).toContain(
        "UNIQUE constraint failed: seating_assignments.plan_id, seating_assignments.guest_id",
      );
      expect(await refusal(seatRow("stb_b1", PLAN_B, EVENT_A, GUEST_2))).toContain(
        "FOREIGN KEY constraint failed",
      );
      expect(await refusal(seatRow("stb_alt", PLAN_A, EVENT_A, GUEST_2))).toContain(
        "FOREIGN KEY constraint failed",
      );
      // GUEST_2 is not invited to EVENT_B.
      expect(await refusal(seatRow("stb_b1", PLAN_B, EVENT_B, GUEST_2))).toContain(
        "FOREIGN KEY constraint failed",
      );
      // The same guest in a second plan of the event is a seat of its own.
      expect(await refusal(seatRow("stb_alt", "spl_a_alt", EVENT_A, GUEST_1))).toBe("accepted");
      expect(await seatsAt(EVENT_A)).toEqual([
        { tableId: "stb_a1", guestId: GUEST_1 },
        { tableId: "stb_alt", guestId: GUEST_1 },
      ]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "seats and moves through one batch, and a refused move keeps the old seat",
    async () => {
      await table("stb_small", EVENT_A, 1);
      await table("stb_big", EVENT_A, 8);
      // A success is read back from the batch's last element — the rows array.
      expect(await run(seat(PLAN_A, GUEST_1, "stb_small"))).toEqual({
        guestId: GUEST_1,
        tableId: "stb_small",
      });
      expect(await run(seat(PLAN_A, GUEST_2, "stb_big"))).toEqual({
        guestId: GUEST_2,
        tableId: "stb_big",
      });
      const refused = await Effect.runPromiseExit(
        seat(PLAN_A, GUEST_2, "stb_small").pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(refused) && Cause.squash(refused.cause)).toBeInstanceOf(
        SeatingTableFull,
      );
      expect(await seatsAt(EVENT_A)).toEqual([
        { tableId: "stb_small", guestId: GUEST_1 },
        { tableId: "stb_big", guestId: GUEST_2 },
      ]);
      // A move to a table with room lands, and leaves one seat.
      await run(seat(PLAN_A, GUEST_1, "stb_big"));
      expect(await seatsAt(EVENT_A)).toEqual([
        { tableId: "stb_big", guestId: GUEST_1 },
        { tableId: "stb_big", guestId: GUEST_2 },
      ]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "seats only one of two guests racing for a table's last place",
    async () => {
      await table("stb_one", EVENT_A, 1);
      const results = await Promise.all(
        [GUEST_1, GUEST_2].map((guestId) =>
          Effect.runPromiseExit(
            seat(PLAN_A, guestId, "stb_one").pipe(Effect.provideService(DbService, db)),
          ),
        ),
      );
      expect(results.filter(Exit.isSuccess)).toHaveLength(1);
      expect(await seatsAt(EVENT_A)).toHaveLength(1);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "reads the chart's four batched reads apart, and unseats, on D1",
    async () => {
      await table("stb_a1", EVENT_A, 8);
      await run(seat(PLAN_A, GUEST_1, "stb_a1"));
      await db.insert(rsvps).values({
        id: "rsvp_d1",
        guestId: GUEST_2,
        eventId: EVENT_A,
        status: "declined",
        createdAt: new Date(),
      });
      const chart = await run(seatingService.chart(BOOTSTRAP_WEDDING_ID, EVENT_A));
      expect(chart.event).toEqual({ id: EVENT_A, name: "Ceremony" });
      expect(chart.plans).toEqual([{ id: PLAN_A, name: PLAN_A, selected: true }]);
      expect(chart.planId).toBe(PLAN_A);
      expect(chart.tables.map((t) => [t.id, t.capacity])).toEqual([["stb_a1", 8]]);
      expect(chart.guests.map((g) => [g.id, g.firstName, g.rsvp, g.tableId])).toEqual([
        [GUEST_1, "Alice", null, "stb_a1"],
        [GUEST_2, "Bob", "declined", null],
      ]);

      expect(await run(seat(PLAN_A, GUEST_1, null))).toEqual({ guestId: GUEST_1, tableId: null });
      expect(await seatsAt(EVENT_A)).toEqual([]);
      const unknown = await Effect.runPromiseExit(
        seat("spl_nope", GUEST_1, null).pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(unknown) && Cause.squash(unknown.cause)).toBeInstanceOf(
        SeatingPlanNotFound,
      );
    },
    MF_TIMEOUT_MS,
  );

  it(
    "copies a plan's tables and seats in one batch, and a refused copy writes nothing",
    async () => {
      await table("stb_a1", EVENT_A, 8);
      await table("stb_a2", EVENT_A, 4);
      await run(seat(PLAN_A, GUEST_1, "stb_a1"));
      await run(seat(PLAN_A, GUEST_2, "stb_a2"));
      const copy = await run(
        seatingService.createPlan({
          weddingId: BOOTSTRAP_WEDDING_ID,
          eventId: EVENT_A,
          name: "Copy",
          copyFrom: PLAN_A,
        }),
      );
      expect(copy).toMatchObject({ name: "Copy", selected: false });
      // The day's count took the copy's two tables and two seats, in the same
      // batch, through its upsert.
      expect(
        await db
          .select({ weddingId: seatingCopyBudget.weddingId, copied: seatingCopyBudget.copied })
          .from(seatingCopyBudget),
      ).toEqual([{ weddingId: BOOTSTRAP_WEDDING_ID, copied: 4 }]);
      await run(
        seatingService.createPlan({
          weddingId: BOOTSTRAP_WEDDING_ID,
          eventId: EVENT_A,
          name: "Copy 2",
          copyFrom: PLAN_A,
        }),
      );
      expect(await db.select({ copied: seatingCopyBudget.copied }).from(seatingCopyBudget)).toEqual(
        [{ copied: 8 }],
      );
      await db.delete(seatingPlans).where(eq(seatingPlans.name, "Copy 2"));
      const read = await run(seatingService.chart(BOOTSTRAP_WEDDING_ID, EVENT_A, copy.id));
      expect(read.tables.map((t) => [t.name, t.capacity])).toEqual([
        ["stb_a1", 8],
        ["stb_a2", 4],
      ]);
      expect(read.tables.map((t) => t.id)).not.toContain("stb_a1");
      const at = new Map(read.tables.map((t) => [t.id, t.name]));
      expect(read.guests.map((g) => [g.id, at.get(g.tableId ?? "")])).toEqual([
        [GUEST_1, "stb_a1"],
        [GUEST_2, "stb_a2"],
      ]);
      // The source is as it was.
      expect(
        (await run(seatingService.chart(BOOTSTRAP_WEDDING_ID, EVENT_A))).guests.map((g) => [
          g.id,
          g.tableId,
        ]),
      ).toEqual([
        [GUEST_1, "stb_a1"],
        [GUEST_2, "stb_a2"],
      ]);

      // At the cap, the batch writes no plan, so it writes no table or seat.
      const counts = async () =>
        Promise.all(
          [seatingPlans, seatingTables, seatingAssignments].map(
            async (t) => (await db.select({ n: count() }).from(t))[0]?.n,
          ),
        );
      for (let i = 2; i < MAX_PLANS_PER_EVENT; i++) {
        await run(
          seatingService.createPlan({
            weddingId: BOOTSTRAP_WEDDING_ID,
            eventId: EVENT_A,
            name: `Alt ${i}`,
          }),
        );
      }
      const before = await counts();
      const refused = await Effect.runPromiseExit(
        seatingService
          .createPlan({
            weddingId: BOOTSTRAP_WEDDING_ID,
            eventId: EVENT_A,
            name: "One more",
            copyFrom: PLAN_A,
          })
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(refused) && Cause.squash(refused.cause)).toBeInstanceOf(
        SeatingPlanLimit,
      );
      expect(await counts()).toEqual(before);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "makes one plan in use when two first tables are added to an event at once",
    async () => {
      // EVENT_B's plan comes from the suite's setup; a third event has none.
      await db.insert(events).values({
        id: "evt_c",
        weddingId: BOOTSTRAP_WEDDING_ID,
        slug: "after-party",
        name: "After party",
        description: "",
        startAt: "",
        endAt: "",
        timezone: "",
        sortOrder: 2,
      });
      const results = await Promise.all(
        ["T1", "T2"].map((name) =>
          Effect.runPromiseExit(
            seatingService
              .createTableAtEvent({
                weddingId: BOOTSTRAP_WEDDING_ID,
                eventId: "evt_c",
                name,
                capacity: 8,
              })
              .pipe(Effect.provideService(DbService, db)),
          ),
        ),
      );
      expect(results.filter(Exit.isSuccess)).toHaveLength(2);
      const plans = await db
        .select({ id: seatingPlans.id, selected: seatingPlans.selected })
        .from(seatingPlans)
        .where(eq(seatingPlans.eventId, "evt_c"));
      expect(plans).toHaveLength(1);
      expect(plans[0]?.selected).toBe(true);
      const tables = await db
        .select({ planId: seatingTables.planId })
        .from(seatingTables)
        .where(eq(seatingTables.eventId, "evt_c"));
      expect(tables.map((row) => row.planId)).toEqual([plans[0]!.id, plans[0]!.id]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "seats at the event's own address in its plan in use, read inside the seat's batch",
    async () => {
      await plan("spl_a_alt", EVENT_A, false);
      await table("stb_a1", EVENT_A, 8);
      await table("stb_alt", EVENT_A, 8, "spl_a_alt");
      const atEvent = (tableId: string | null) =>
        seatingService.seatAtEvent({
          weddingId: BOOTSTRAP_WEDDING_ID,
          eventId: EVENT_A,
          guestId: GUEST_1,
          tableId,
        });
      expect(await run(atEvent("stb_a1"))).toEqual({ guestId: GUEST_1, tableId: "stb_a1" });
      expect(
        (
          await db
            .select({ planId: seatingAssignments.planId })
            .from(seatingAssignments)
            .where(eq(seatingAssignments.guestId, GUEST_1))
        ).map((row) => row.planId),
      ).toEqual([PLAN_A]);
      // Another plan's table is not the plan in use's.
      const wrong = await Effect.runPromiseExit(
        atEvent("stb_alt").pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(wrong) && Cause.squash(wrong.cause)).toBeInstanceOf(
        SeatingTableNotFound,
      );
      expect(await run(atEvent(null))).toEqual({ guestId: GUEST_1, tableId: null });
      expect(await seatsAt(EVENT_A)).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "switches the selected plan in one batch, and keeps it where it was for an unknown plan",
    async () => {
      await plan("spl_a_alt", EVENT_A, false);
      const selected = async () =>
        (
          await db
            .select({ id: seatingPlans.id })
            .from(seatingPlans)
            .where(and(eq(seatingPlans.eventId, EVENT_A), eq(seatingPlans.selected, true)))
        ).map((p) => p.id);
      await run(
        seatingService.selectPlan({
          weddingId: BOOTSTRAP_WEDDING_ID,
          eventId: EVENT_A,
          planId: "spl_a_alt",
        }),
      );
      expect(await selected()).toEqual(["spl_a_alt"]);
      const unknown = await Effect.runPromiseExit(
        seatingService
          .selectPlan({ weddingId: BOOTSTRAP_WEDDING_ID, eventId: EVENT_A, planId: PLAN_B })
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(unknown) && Cause.squash(unknown.cause)).toBeInstanceOf(
        SeatingPlanNotFound,
      );
      expect(await selected()).toEqual(["spl_a_alt"]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "counts the seats a change removes with more than a hundred pairs in one statement",
    async () => {
      await table("stb_a1", EVENT_A, 8);
      await run(seat(PLAN_A, GUEST_1, "stb_a1"));
      // D1 allows 100 bound parameters; 150 pairs ride as one.
      const links = [
        { guestId: GUEST_1, eventId: EVENT_A },
        ...Array.from({ length: 149 }, (_, i) => ({ guestId: `g_none_${i}`, eventId: EVENT_B })),
      ];
      expect(
        await run(seatingLoss(BOOTSTRAP_WEDDING_ID, { guestIds: [], eventIds: [], links })),
      ).toEqual({ seats: 1, tables: 0, plans: 1 });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "runs migration 20261026040620_seating_plans on D1's own SQLite: one selected plan per event with tables, seats kept, and the Worker before it adopted",
    async () => {
      // Its own instance, holding the long-lived chain up to 0091 with a chart that
      // the chain's seating tables already hold.
      const chainMf = new Miniflare({
        modules: true,
        script: "export default { fetch() { return new Response('ok'); } };",
        d1Databases: { DB: ":memory:" },
      });
      try {
        const chainD1 = (await chainMf.getD1Database("DB")) as unknown as D1Database;
        const files = listMigrations(LONG_LIVED_DIR);
        const cut = files.indexOf(MIGRATION_SEATING_PLANS);
        expect(cut).toBeGreaterThan(0);
        for (const file of files.slice(0, cut)) {
          for (const stmt of fileStatements(file, LONG_LIVED_DIR)) {
            await chainD1.prepare(stmt).run();
          }
        }
        for (const stmt of [
          "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed_s', 's', 'S', 1, 1)",
          "INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone, sort_order) VALUES ('evt_s1', 'wed_s', 'a', 'A', '', '', 'UTC', 0), ('evt_s2', 'wed_s', 'b', 'B', '', '', 'UTC', 1)",
          "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_s', 'wed_s', 'CODE-S', 'S', 1, 1)",
          "INSERT INTO guests (id, family_id, first_name, last_name, sort_order, created_at, updated_at) VALUES ('g_s1', 'fam_s', 'A', '', 0, 1, 1), ('g_s2', 'fam_s', 'B', '', 1, 1, 1)",
          "INSERT INTO guest_events (guest_id, event_id) VALUES ('g_s1', 'evt_s1'), ('g_s2', 'evt_s1'), ('g_s1', 'evt_s2')",
          "INSERT INTO seating_tables (id, wedding_id, event_id, name, capacity, sort_order, created_at, updated_at) VALUES ('stb_s1', 'wed_s', 'evt_s1', 'T1', 8, 0, 1, 1)",
          "INSERT INTO seating_assignments (table_id, event_id, guest_id, created_at) VALUES ('stb_s1', 'evt_s1', 'g_s1', 5), ('stb_s1', 'evt_s1', 'g_s2', 6)",
          // A second wedding with its own chart.
          "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed_t', 't', 'T', 1, 1)",
          "INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone, sort_order) VALUES ('evt_t1', 'wed_t', 'a', 'A', '', '', 'UTC', 0)",
          "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_t', 'wed_t', 'CODE-T', 'T', 1, 1)",
          "INSERT INTO guests (id, family_id, first_name, last_name, sort_order, created_at, updated_at) VALUES ('g_t1', 'fam_t', 'C', '', 0, 1, 1)",
          "INSERT INTO guest_events (guest_id, event_id) VALUES ('g_t1', 'evt_t1')",
          "INSERT INTO seating_tables (id, wedding_id, event_id, name, capacity, sort_order, created_at, updated_at) VALUES ('stb_t1', 'wed_t', 'evt_t1', 'T1', 8, 0, 1, 1)",
          "INSERT INTO seating_assignments (table_id, event_id, guest_id, created_at) VALUES ('stb_t1', 'evt_t1', 'g_t1', 7)",
        ]) {
          await chainD1.prepare(stmt).run();
        }

        const statements = fileStatements(MIGRATION_SEATING_PLANS, LONG_LIVED_DIR);
        for (const stmt of statements) await chainD1.prepare(stmt).run();

        const plans = (
          await chainD1
            .prepare(
              "SELECT id, wedding_id, event_id, name, selected FROM seating_plans ORDER BY event_id",
            )
            .all<{
              id: string;
              wedding_id: string;
              event_id: string;
              name: string;
              selected: number;
            }>()
        ).results;
        expect(plans.map((p) => [p.wedding_id, p.event_id, p.name, p.selected])).toEqual([
          ["wed_s", "evt_s1", "Plan 1", 1],
          ["wed_t", "evt_t1", "Plan 1", 1],
        ]);
        const planId = plans[0]!.id;
        const theirPlan = plans[1]!.id;
        expect(
          (
            await chainD1
              .prepare(
                "SELECT table_id, plan_id, guest_id, created_at FROM seating_assignments ORDER BY guest_id",
              )
              .all()
          ).results,
        ).toEqual([
          { table_id: "stb_s1", plan_id: planId, guest_id: "g_s1", created_at: 5 },
          { table_id: "stb_s1", plan_id: planId, guest_id: "g_s2", created_at: 6 },
          { table_id: "stb_t1", plan_id: theirPlan, guest_id: "g_t1", created_at: 7 },
        ]);
        // A table naming a plan of another event or wedding is refused.
        for (const stmt of [
          `INSERT INTO seating_tables (id, wedding_id, event_id, plan_id, name, capacity, sort_order, created_at, updated_at) VALUES ('stb_x', 'wed_s', 'evt_s2', '${planId}', 'X', 8, 0, 9, 9)`,
          `UPDATE seating_tables SET plan_id = '${theirPlan}' WHERE id = 'stb_s1'`,
        ]) {
          let refused = "accepted";
          try {
            await chainD1.prepare(stmt).run();
          } catch (error) {
            refused = String(error);
          }
          expect(refused).toContain("seating table plan is not a plan of its event");
        }

        // The Worker before the plans migration names no plan: its table at the event with
        // no plan gets a selected Plan 1, and its seat that table's plan.
        await chainD1
          .prepare(
            "INSERT INTO seating_tables (id, wedding_id, event_id, name, capacity, sort_order, created_at, updated_at) VALUES ('stb_s2', 'wed_s', 'evt_s2', 'T1', 8, 0, 9, 9)",
          )
          .run();
        await chainD1
          .prepare(
            "INSERT INTO seating_assignments (table_id, event_id, guest_id, created_at) VALUES ('stb_s2', 'evt_s2', 'g_s1', 9)",
          )
          .run();
        const adopted = await chainD1
          .prepare(
            "SELECT p.name, p.selected, t.plan_id = p.id AS table_in_plan, a.plan_id = p.id AS seat_in_plan FROM seating_plans p JOIN seating_tables t ON t.event_id = p.event_id JOIN seating_assignments a ON a.table_id = t.id WHERE p.event_id = 'evt_s2'",
          )
          .all();
        expect(adopted.results).toEqual([
          { name: "Plan 1", selected: 1, table_in_plan: 1, seat_in_plan: 1 },
        ]);
        // And still cannot seat a guest twice in one plan.
        let refusal = "accepted";
        try {
          await chainD1
            .prepare(
              "INSERT INTO seating_assignments (table_id, event_id, guest_id, created_at) VALUES ('stb_s1', 'evt_s1', 'g_s1', 9)",
            )
            .run();
        } catch (error) {
          refusal = String(error);
        }
        expect(refusal).toContain("UNIQUE constraint failed");
      } finally {
        await chainMf.dispose();
      }
    },
    MF_TIMEOUT_MS,
  );
});

describe("the RSVP view and events export over real D1 (Miniflare)", () => {
  // Alice brings a plus-one to the reception and answers for them; an organiser
  // records it. The view's aliased inviter and submitter joins, its
  // `IS NOT NULL` flag and the grouped count all decode on the D1 driver.
  const seedPlusOneReply = async () => {
    const now = new Date();
    await db.insert(guests).values({
      id: "g_plus",
      familyId: FAMILY_ID,
      firstName: "Carol",
      lastName: "Guest",
      sortOrder: 2,
      plusOneOfGuestId: GUEST_1,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(guestEvents).values({ guestId: "g_plus", eventId: EVENT_B });
    await db.insert(rsvps).values({
      id: "r_plus",
      guestId: "g_plus",
      eventId: EVENT_B,
      status: "attending",
      consentSource: "inviter_attested",
      submittedByGuestId: GUEST_1,
      submittedViaLink: true,
      recordedByOsnProfileId: "usr_test",
      createdAt: now,
    });
  };

  it(
    "eventsCsv counts the invited guests per event",
    async () => {
      await seedPlusOneReply();
      const csv = await runEffect(tableExportService.eventsCsv(BOOTSTRAP_WEDDING_ID));
      const invited = csv
        .split("\r\n")
        .slice(1)
        .map((row) => [row.split(",")[0], row.split(",").at(-1)]);
      expect(invited).toEqual([
        ["Ceremony", "2"],
        ["Reception", "2"],
      ]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "buildView names the inviter and the member who answered",
    async () => {
      await seedPlusOneReply();
      const view = await runEffect(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID));
      const reception = view.events.find((e) => e.id === EVENT_B)!;
      expect(reception).toMatchObject({ invited: 2, attending: 1, responded: 1, noResponse: 1 });
      expect(reception.guests).toHaveLength(1);
      expect(reception.guests[0]).toMatchObject({
        guestId: "g_plus",
        plusOneOf: GUEST_1,
        plusOneOfName: "Alice Test",
        statusRecordedByHost: true,
        submittedBy: { guestId: GUEST_1, firstName: "Alice", viaLink: true },
      });
      expect(reception.unresponded.map((g) => g.guestId)).toEqual([GUEST_1]);
      const ceremony = view.events.find((e) => e.id === EVENT_A)!;
      expect(ceremony.unresponded.map((g) => g.guestId)).toEqual([GUEST_1, GUEST_2]);
    },
    MF_TIMEOUT_MS,
  );
  it(
    "erases a payout account's holder on D1: the seat delete's RETURNING reads the holder, the preview lists the wedding",
    async () => {
      // The seat delete returns, per seat, a sub-select of the settings row and
      // the wedding, which D1 must accept inside RETURNING; the preview reads
      // the holder rule in one batch beside the sole-owner read.
      const held = "wed_d1_payout_held";
      const theirs = "wed_d1_payout_theirs";
      const erased = "usr_d1_payout_erased";
      const other = "usr_d1_payout_other";
      for (const statement of [
        ...fullWeddingStatements(held, { owner: other }),
        ...fullWeddingStatements(theirs, { owner: other }),
      ]) {
        await db.run(statement);
      }
      for (const weddingId of [held, theirs]) {
        await db.insert(weddingHosts).values({
          id: `whost_${weddingId}_erased`,
          weddingId,
          osnProfileId: erased,
          addedByOsnProfileId: other,
          role: "owner",
          createdAt: new Date(),
        });
      }
      await db
        .update(registrySettings)
        .set({ stripeAccountId: "acct_d1_payout_held", stripeConnectedByOsnProfileId: erased })
        .where(eq(registrySettings.weddingId, held));
      await db
        .update(registrySettings)
        .set({ stripeAccountId: "acct_d1_payout_theirs", stripeConnectedByOsnProfileId: other })
        .where(eq(registrySettings.weddingId, theirs));

      const actions = await run(
        accountErasureService.deletionPreview({
          profileIds: [erased],
          deletesAt: Math.floor(Date.now() / 1000),
          organiserOrigin: "https://host.example.test",
        }),
      );
      expect(actions.map((a) => [a.id, a.defaultChoice])).toEqual([
        [`cire:payout:${held}`, "close"],
      ]);

      const told: string[] = [];
      const answer = await run(
        accountErasureService.erase({
          accountId: "acc_d1_payout",
          profileIds: [erased],
          onPayoutHolderLeft: (weddingId) => Effect.sync(() => void told.push(weddingId)),
        }),
      );
      expect(answer).toEqual({ status: "done", kept: [] });
      expect(told).toEqual([held]);
      const connectors = await db
        .select({
          weddingId: registrySettings.weddingId,
          connector: registrySettings.stripeConnectedByOsnProfileId,
        })
        .from(registrySettings)
        .where(inArray(registrySettings.weddingId, jsonEachIn([held, theirs])))
        .orderBy(asc(registrySettings.weddingId));
      expect(connectors).toEqual([
        { weddingId: held, connector: null },
        { weddingId: theirs, connector: other },
      ]);
    },
    MF_TIMEOUT_MS,
  );
  it("an operator's erasure keeps the payout holder's seat and record on D1, and finishes", async () => {
    // The first read, the deleter's guard and the seats-left count read the
    // holder rule against an aliased seat inside a correlated sub-select,
    // which D1 must bind to the outer row, not the inner table.
    const held = "wed_d1_operator_held";
    const shared = "wed_d1_operator_shared";
    const holder = "usr_d1_operator_holder";
    const other = "usr_d1_operator_other";
    for (const statement of [
      ...fullWeddingStatements(held, { owner: other }),
      ...fullWeddingStatements(shared, { owner: other }),
    ]) {
      await db.run(statement);
    }
    for (const weddingId of [held, shared]) {
      await db.insert(weddingHosts).values({
        id: `whost_${weddingId}_holder`,
        weddingId,
        osnProfileId: holder,
        addedByOsnProfileId: other,
        role: "owner",
        createdAt: new Date(),
      });
    }
    await db
      .update(registrySettings)
      .set({ stripeAccountId: "acct_d1_operator_held", stripeConnectedByOsnProfileId: holder })
      .where(eq(registrySettings.weddingId, held));

    const { result } = await run(
      accountErasureService.eraseWithOutcomes({
        accountId: "acc_d1_operator",
        profileIds: [holder],
        scope: "all_but_payout",
      }),
    );
    expect(result).toEqual({ status: "done", kept: [] });
    const seats = await db
      .select({ weddingId: weddingHosts.weddingId })
      .from(weddingHosts)
      .where(eq(weddingHosts.osnProfileId, holder));
    expect(seats).toEqual([{ weddingId: held }]);
    const [settings] = await db
      .select({ connector: registrySettings.stripeConnectedByOsnProfileId })
      .from(registrySettings)
      .where(eq(registrySettings.weddingId, held));
    expect(settings?.connector).toBe(holder);
  });
  it(
    "erases an account on D1: the preview read, each owned wedding's batch, the clean-up and the purge",
    async () => {
      // Every statement binds the profile list as one JSON parameter, so a
      // hundred profiles stay far inside D1's 100-parameter limit.
      const shared = "wed_d1_shared";
      const sole = "wed_d1_sole";
      const erased = "usr_d1_erased";
      const profiles = [erased, ...Array.from({ length: 99 }, (_, i) => `usr_d1_other_${i}`)];
      for (const statement of [
        ...fullWeddingStatements(shared, { owner: "usr_d1_owner" }),
        ...fullWeddingStatements(sole, { owner: erased }),
      ]) {
        await db.run(statement);
      }
      await db.insert(weddingHosts).values({
        id: `whost_${shared}_erased`,
        weddingId: shared,
        osnProfileId: erased,
        addedByOsnProfileId: "usr_d1_owner",
        role: "owner",
        createdAt: new Date(),
      });
      await db.insert(weddingHosts).values({
        id: `whost_${shared}_editor`,
        weddingId: shared,
        osnProfileId: "usr_d1_editor",
        addedByOsnProfileId: erased,
        role: "editor",
        createdAt: new Date(),
      });
      await db.run(
        sql.raw(
          `UPDATE rsvp_changes SET actor_osn_profile_id = '${erased}' WHERE wedding_id = '${shared}'`,
        ),
      );

      const actions = await run(
        accountErasureService.preview({
          profileIds: profiles,
          deletesAt: Math.floor(Date.now() / 1000),
          organiserOrigin: "https://host.example.test",
        }),
      );
      expect(actions.map((a) => [a.id, a.choices.map((c) => c.choice), a.defaultChoice])).toEqual([
        [`cire:wedding:${sole}`, ["delete"], null],
      ]);

      const answer = await run(
        accountErasureService.erase({
          accountId: "acc_d1_erased",
          profileIds: profiles,
        }),
      );
      expect(answer).toEqual({ status: "done", kept: [] });
      const seats = await db
        .select({ profile: weddingHosts.osnProfileId, addedBy: weddingHosts.addedByOsnProfileId })
        .from(weddingHosts)
        .where(eq(weddingHosts.weddingId, shared))
        .orderBy(asc(weddingHosts.osnProfileId));
      expect(seats).toEqual([
        { profile: "usr_d1_editor", addedBy: "deleted" },
        { profile: "usr_d1_owner", addedBy: "usr_d1_owner" },
      ]);
      const [change] = await db
        .select({ actor: rsvpChanges.actorOsnProfileId })
        .from(rsvpChanges)
        .where(eq(rsvpChanges.weddingId, shared));
      expect(change?.actor).toBe("");

      // The sole-owned wedding was deleted with its owner's seat, and the
      // purge, finding no owner to restore it, takes it on its next run.
      const result = await run(maintenanceSweeps.purgeDeletedWeddings(new Date()));
      expect(result.purged).toBe(1);
      expect(
        await db.select({ id: weddings.id }).from(weddings).where(eq(weddings.id, sole)),
      ).toEqual([]);
      expect(
        await db.select({ id: weddings.id }).from(weddings).where(eq(weddings.id, shared)),
      ).toHaveLength(1);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "an erasure on D1 answers a deleted wedding the purge holds as kept, and leaves no deleter naming the account",
    async () => {
      // The soft delete's deleter sub-select, the held count reading
      // `purgeHeld` against `weddings`, and the clear, run on Miniflare's D1
      // across a call that answers not finished and the one that finishes.
      const erased = "usr_d1_held";
      const other = "usr_d1_held_other";
      const held = ["wed_d1_held_a", "wed_d1_held_b", "wed_d1_held_c", "wed_d1_held_d"];
      for (const id of [...held, "wed_d1_held_others"]) {
        for (const statement of fullWeddingStatements(id, {
          owner: id === "wed_d1_held_others" ? other : erased,
        })) {
          await db.run(statement);
        }
        await db
          .update(registryContributions)
          .set({ status: "disputed" })
          .where(eq(registryContributions.weddingId, id));
      }

      const first = await run(
        accountErasureService.erase({ accountId: "acc_d1_held", profileIds: [erased] }),
      );
      expect(first).toEqual({ status: "not_finished" });
      const answer = await run(
        accountErasureService.erase({ accountId: "acc_d1_held", profileIds: [erased] }),
      );
      expect(answer).toEqual({
        status: "done",
        kept: [
          {
            what: "4 deleted weddings you owned, each kept until a payment or gift for it settles, then erased in Cire's daily clean-up.",
            erasedOn: null,
            requestUrl: null,
          },
        ],
      });
      const rows = await db
        .select({
          id: weddings.id,
          deletedAt: weddings.deletedAt,
          deletedBy: weddings.deletedByOsnProfileId,
        })
        .from(weddings)
        .where(inArray(weddings.id, jsonEachIn([...held, "wed_d1_held_others"])))
        .orderBy(asc(weddings.id));
      expect(rows.map((r) => [r.id, r.deletedAt !== null, r.deletedBy])).toEqual([
        ["wed_d1_held_a", true, null],
        ["wed_d1_held_b", true, null],
        ["wed_d1_held_c", true, null],
        ["wed_d1_held_d", true, null],
        ["wed_d1_held_others", false, null],
      ]);

      // The purge holds all four.
      await run(maintenanceSweeps.purgeDeletedWeddings(new Date()));
      expect(
        await db
          .select({ id: weddings.id })
          .from(weddings)
          .where(inArray(weddings.id, jsonEachIn(held))),
      ).toHaveLength(4);
    },
    MF_TIMEOUT_MS,
  );

  it("D1 refuses an enquiry routing other than thread or email", async () => {
    const now = new Date();
    await db.insert(vendors).values({
      id: "ven_routing",
      weddingId: BOOTSTRAP_WEDDING_ID,
      directoryVendorId: "dv_routing",
      name: "Bloom",
      category: "florist",
      createdAt: now,
      updatedAt: now,
    });
    const row = {
      weddingId: BOOTSTRAP_WEDDING_ID,
      directoryVendorId: "dv_routing",
      vendorId: "ven_routing",
      pendingBody: "hello",
      status: "open" as const,
      createdBy: "usr_test",
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(vendorEnquiries).values({ ...row, id: "enq_email", routing: "email" });
    let refusal = "accepted";
    try {
      await d1.prepare("UPDATE vendor_enquiries SET routing = 'sms' WHERE id = 'enq_email'").run();
    } catch (error) {
      refusal = String(error);
    }
    expect(refusal).toContain("CHECK constraint failed: vendor_enquiries_routing_ck");
    const [stored] = await db
      .select({ routing: vendorEnquiries.routing })
      .from(vendorEnquiries)
      .where(eq(vendorEnquiries.id, "enq_email"));
    expect(stored).toEqual({ routing: "email" });

    // An email may be owed only on an email enquiry.
    await d1.prepare("UPDATE vendor_enquiries SET email_due_at = 1 WHERE id = 'enq_email'").run();
    let owedThread = "accepted";
    try {
      await d1
        .prepare("UPDATE vendor_enquiries SET routing = 'thread' WHERE id = 'enq_email'")
        .run();
    } catch (error) {
      owedThread = String(error);
    }
    expect(owedThread).toContain("CHECK constraint failed: vendor_enquiries_email_due_ck");

    // An email that failed for good is neither owed nor sent.
    for (const set of [
      "email_failed_at = 1",
      "email_due_at = NULL, emailed_at = 1, email_failed_at = 1",
    ]) {
      let failed = "accepted";
      try {
        await d1.prepare(`UPDATE vendor_enquiries SET ${set} WHERE id = 'enq_email'`).run();
      } catch (error) {
        failed = String(error);
      }
      expect(failed).toContain("CHECK constraint failed: vendor_enquiries_email_failed_ck");
    }
    await d1
      .prepare(
        "UPDATE vendor_enquiries SET email_due_at = NULL, email_failed_at = 1 WHERE id = 'enq_email'",
      )
      .run();
  });
});

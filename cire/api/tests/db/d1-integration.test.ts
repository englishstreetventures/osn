import { Database } from "bun:sqlite";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  setSystemTime,
} from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  aiEndings,
  directoryVendorCategories,
  directoryVendors,
  emailSuppressions,
  events,
  families,
  guestAccountLinks,
  guestCommsLog,
  guestEvents,
  guestMailWaiting,
  guests,
  hostRsvpNotices,
  imports,
  organiserSessions,
  ownerNoticeBudget,
  registryClaims,
  registryContributions,
  registryItems,
  registryRetiredAccounts,
  registrySettings,
  rsvpAnswers,
  rsvpChanges,
  rsvpHouseholdAnswers,
  rsvpQuestionOptions,
  rsvpQuestions,
  rsvps,
  runOfShowItems,
  seatingAssignments,
  seatingCopyBudget,
  seatingLayoutBudget,
  seatingFeatures,
  seatingPlans,
  seatingTables,
  sessions,
  taskAssignees,
  taskTemplateDismissals,
  tasks,
  unlockCodeRedemptions,
  unlockCodes,
  vendorAvailability,
  vendorClaims,
  vendorEnquiries,
  vendorEnquirySends,
  vendorInviteCounts,
  vendors,
  weddingFaqs,
  platformSales,
  realtimeSubscribeBudget,
  weddingEntitlements,
  weddingHosts,
  weddingInviteCustomisations,
  weddingReplayHolds,
  weddings,
  platformRefunds,
  weddingUpgradePurchases,
  BOOTSTRAP_WEDDING_ID,
} from "@cire/db";
import {
  GUEST_RSVP_CONSENT,
  ORGANISER_RSVP_ATTESTATION,
  PLUS_ONE_RSVP_ATTESTATION,
} from "@cire/dietary";
import { hashRecoveryCode } from "@shared/crypto/recovery";
import { insertManyViaJsonEach, jsonEachIn } from "@shared/db-utils";
import { EmailError, EmailService, type SendEmailInput } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { and, asc, count, eq, inArray, isNotNull, like, type Query, sql } from "drizzle-orm";
import { Cause, Effect, Exit, Layer, Option } from "effect";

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
import { utcDay } from "../../src/lib/calendar-day";
import { CHECKLIST_TEMPLATES } from "../../src/lib/checklist-templates";
import type { DigestStopTarget } from "../../src/lib/digest-stop";
import { decodeEnquiryCursor, type EnquiryCursor } from "../../src/lib/enquiry-page";
import { guestLinkKeysFor } from "../../src/lib/guest-comms-links";
import { rsvpBasisKeyFor } from "../../src/lib/rsvp-basis";
import { isDirectoryDuplicate } from "../../src/routes/vendor-directory";
import type { DesiredFamily, ImportPlan } from "../../src/schemas/import";
import { INVITE_IMAGE_SLOTS } from "../../src/schemas/invite";
import { FAQ_LIMITS } from "../../src/schemas/invite-faq";
import { PLUS_ONE_NAME_MAX, PLUS_ONE_REMOVALS_MAX } from "../../src/schemas/plus-one";
import { MAX_LAYOUT_ROWS_PER_DAY, MAX_PLANS_PER_EVENT } from "../../src/schemas/seating";
import { accountErasureService, replayRemoveSeats } from "../../src/services/account-erasure";
import { AccountLinkConflict, accountLinkService } from "../../src/services/account-link";
import { type AiEndingBinding, drainAiEndings } from "../../src/services/ai-endings";
import { type AssetsBucket, assetReconcileService } from "../../src/services/asset-reconcile";
import { createBillingClient, createPurchaseClient } from "../../src/services/billing";
import { bookingService } from "../../src/services/booking";
import { budgetService } from "../../src/services/budget";
import { cateringExportService } from "../../src/services/catering-export";
import {
  ChangeConflict,
  claimChanges,
  commitClaimStatement,
  headRevision,
} from "../../src/services/changes";
import { captureBeforeImage } from "../../src/services/checkpoint";
import { SWEEP_CHUNK_ROWS } from "../../src/services/chunked-sweep";
import { type AccountLinkGate, claimService } from "../../src/services/claim";
import { claimReviewService, waitingEnquiriesQuery } from "../../src/services/claim-review";
import {
  holdWedding,
  placeWeddingHolds,
  readWeddingHolds,
  releaseWeddingHolds,
} from "../../src/services/deletion-replay-holds";
import {
  ClaimInvalid,
  createDirectoryService,
  OrgAlreadyHasListing,
  VendorAlreadyHasListing,
  VendorInviteDayLimitReached,
  VendorNotInvitable,
} from "../../src/services/directory";
import {
  addressKey,
  hashGuestEmail,
  mailboxKey,
  seatStopKey,
} from "../../src/services/email-suppression";
import { createEnquiryService, listingEnquiriesQuery } from "../../src/services/enquiries";
import { checkEnquiryLimit } from "../../src/services/enquiry-limit";
import { giftExportService } from "../../src/services/gift-export";
import { guestCommsService } from "../../src/services/guest-comms";
import { guestEmailService } from "../../src/services/guest-email";
import { moveGuestsGroup } from "../../src/services/guest-move";
import { hostCodeService } from "../../src/services/host-code";
import { hostsService, MAX_HOSTS_PER_WEDDING } from "../../src/services/hosts";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { inviteService, SLOT_COLUMNS } from "../../src/services/invite";
import { FaqLimitReached, inviteFaqService } from "../../src/services/invite-faq";
import { maintenanceSweeps } from "../../src/services/maintenance-sweeps";
import { markSharedService } from "../../src/services/mark-shared";
import { organiserRsvpService } from "../../src/services/organiser-rsvp";
import { organiserSessionService } from "../../src/services/organiser-session";
import { plusOneService } from "../../src/services/plus-one";
import { createR2Stub, R2Service } from "../../src/services/r2-imports";
import { RECONCILE_GRACE_MS } from "../../src/services/r2-reconcile";
import { spendRealtimeSubscribe } from "../../src/services/realtime";
import { refundRecordSweep } from "../../src/services/refund-record-sweep";
import { regenerateCodeService } from "../../src/services/regenerate-code";
import {
  householdClaimsQuery,
  registryGuestService,
  registryService,
  SettingsChanged,
  StripeAlreadyConnected,
} from "../../src/services/registry";
import { remintCodesService } from "../../src/services/remint-codes";
import {
  type GiftSummary,
  type GiftSummaryNotice,
  GIFT_SUMMARY_MAX_LISTED,
  MAX_LISTED_GIFTS_PER_SWEEP,
  MAX_WEDDINGS_PER_SWEEP,
  packGiftSummaries,
  retentionService,
} from "../../src/services/retention";
import { revertImport } from "../../src/services/revert";
import { rsvpService, type RsvpInput } from "../../src/services/rsvp";
import type { AnswerWrites } from "../../src/services/rsvp-answers";
import { pairKey, rsvpChangeService } from "../../src/services/rsvp-changes";
import { rsvpDigestService } from "../../src/services/rsvp-digest";
import { rsvpExportService } from "../../src/services/rsvp-export";
import { runSheetService } from "../../src/services/run-sheet";
import { runSheetExportService } from "../../src/services/run-sheet-export";
import { createSavedAddressMail } from "../../src/services/saved-address-mail";
import {
  SeatingPlanLimit,
  SeatingPlanNotFound,
  SeatingChairTaken,
  SeatingChanged,
  SeatingTableFull,
  SeatingTableNotFound,
  seatingLoss,
  seatingService,
} from "../../src/services/seating";
import { seatingLayoutService } from "../../src/services/seating-layout";
import { sessionService } from "../../src/services/session";
import {
  SHEET_LIST_LIMITS,
  sheetReconcileService,
  type SheetsBucket,
} from "../../src/services/sheet-reconcile";
import { parseCsv } from "../../src/services/spreadsheet";
import { tableExportService } from "../../src/services/table-export";
import { taskTemplatesService } from "../../src/services/task-templates";
import { tasksService } from "../../src/services/tasks";
import { BASE_GUEST_CAP, TIER_PEOPLE_LIMIT, tierService } from "../../src/services/tiers";
import { unlockCodeService } from "../../src/services/unlock-codes";
import { createPurchaseSettler } from "../../src/services/upgrade-settle";
import { createUpgradeShop } from "../../src/services/upgrade-shop";
import { saveVendorCalendar } from "../../src/services/vendor-availability";
import { VendorNotInWedding, vendorsService } from "../../src/services/vendors";
import { weddingLifecycleService } from "../../src/services/wedding-lifecycle";
import {
  CurrencyLockedByCashGifts,
  weddingSettingsService,
} from "../../src/services/wedding-settings";
import { ZapChatRejected } from "../../src/services/zap-bridge";
import { fakeBillingBinding } from "../test-helpers/billing-binding";
import { captureLogs } from "../test-helpers/capture-logs";
import { ddlStatements } from "../test-helpers/ddl-statements";
import { fakeKeyedEmail } from "../test-helpers/fake-keyed-email";
import { fakeZapChats } from "../test-helpers/fake-zap";
import {
  fullWeddingKeys,
  fullWeddingStatements,
  WEDDING_CHILD_TABLES,
} from "../test-helpers/full-wedding";
import { r2Uploaded } from "../test-helpers/library-dates";
import { Miniflare } from "../test-helpers/miniflare";
import { everyoneHasAProfile } from "../test-helpers/profiles";
import { inviteTags } from "../test-helpers/vendor-invite-tags";
import { ownerSeat } from "../test-helpers/wedding";

/* eslint-disable no-await-in-loop */

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations");
const LONG_LIVED_DIR = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "db",
  "migrations-archive",
  "long-lived",
);
const ARCHIVE_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations-archive");
const MIGRATION_0063 = "0063_invite_section_visibility.sql";
const MIGRATION_0065 = "0065_invite_sections_switched_on.sql";
const MIGRATION_0073 = "0073_wedding_tiers.sql";
const MIGRATION_0076 = "0076_wedding_owners.sql";
const MIGRATION_0091 = "0091_task_assignees.sql";
const MIGRATION_TASK_RUN_TIME = "20261021153838_task_run_time.sql";
const MIGRATION_SEATING_PLANS = "20261026040620_seating_plans.sql";
const MIGRATION_CONTRIBUTION_CURRENCY = "20261106023546_contribution_currency_check.sql";
const MIGRATION_GIFT_ACCOUNT = "20261118180052_gifts_keep_their_account.sql";
const MIGRATION_SEATING_FLOOR = "20261218011039_seating_floor.sql";

function fileStatements(file: string, dir: string = ARCHIVE_DIR): readonly string[] {
  return migrationStatements(readFileSync(join(dir, file), "utf8"));
}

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

const MF_TIMEOUT_MS = 30_000;
setDefaultTimeout(MF_TIMEOUT_MS);

const runEffect = <A, E>(eff: Effect.Effect<A, E, EffectDbService>): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provideService(EffectDbService, effectDbFor(d1, "fetch"))));

const run = <A, E>(eff: Effect.Effect<A, E, DbService>): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));

const PAYING_SITE = { takesPayments: true } as const;

async function seed(): Promise<void> {
  const now = Temporal.Now.instant();
  await db.insert(weddings).values({
    id: BOOTSTRAP_WEDDING_ID,
    slug: "w",
    displayName: "W",
    createdAt: now,
    updatedAt: now,
  });
  await db
    .insert(weddingHosts)
    .values(
      ownerSeat(
        BOOTSTRAP_WEDDING_ID,
        "usr_test",
        Temporal.Instant.fromEpochMilliseconds(now.epochMilliseconds - 60_000),
      ),
    );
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

async function fillGuests(n: number): Promise<void> {
  const now = Temporal.Now.instant();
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
  for (let i = 0; i < filler.length; i += 10) {
    await db.insert(guests).values(filler.slice(i, i + 10));
  }
}

async function realGuestTotal(): Promise<number> {
  const [{ n }] = await db.select({ n: count() }).from(guests);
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

function beforeFirstBatch(write: () => Promise<unknown>): Db {
  let written = false;
  return createD1Db({
    prepare: (query) => d1.prepare(query),
    batch: async (statements) => {
      if (!written) {
        written = true;
        await write();
      }
      return d1.batch(statements);
    },
  });
}

const namingBeforeFirstBatch = (inviters: readonly string[]): Db =>
  beforeFirstBatch(async () => {
    for (const inviter of inviters) {
      await run(
        plusOneService.save(FAMILY_ID, inviter, { firstName: `Plus ${inviter}`, lastName: "" }),
      );
    }
  });

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
  });
  d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const stmt of ddlStatements(DDL)) {
    await d1.prepare(stmt).run();
  }
  db = createD1Db(createSessionRoutedClient(d1, "fetch"));
}, MF_TIMEOUT_MS);

afterAll(async () => {
  await mf?.dispose();
}, MF_TIMEOUT_MS);

beforeEach(async () => {
  for (const table of [
    vendorAvailability,
    vendorClaims,
    vendorInviteCounts,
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
    seatingLayoutBudget,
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
      const now = Temporal.Now.instant();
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
        organiserSessionService.create(
          {
            osnProfileId: "usr_d1",
            osnSub: "pw_usr_d1",
            email: null,
            handle: null,
            displayName: null,
            avatarUrl: null,
          },
          Temporal.Now.instant(),
        ),
      );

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
    "recordReply upserts over async D1 (insert then in-place update)",
    async () => {
      await run(
        rsvpService.recordReply({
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

      await run(
        rsvpService.recordReply({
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
    "recordReply inserts, updates and refuses by the attested name over async D1",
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
        attestedName: "Alice Test",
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

      const before = Temporal.Now.instant().epochMilliseconds - 1000;
      expect(await run(rsvpService.recordReply(reply))).toEqual({
        consentSource: "organiser_attested",
        toldToCaterer: true,
      });
      let rows = await stored();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.attestedBy).toBe("usr_d1_organiser");
      expect(rows[0]?.createdAt.epochMilliseconds).toBeGreaterThanOrEqual(before);
      expect(rows[0]?.at?.epochMilliseconds).toBe(rows[0]?.createdAt.epochMilliseconds);

      await run(rsvpService.recordReply({ ...reply, status: "maybe" }));
      rows = await stored();
      expect(rows.map((r) => r.status)).toEqual(["maybe"]);

      const refused = await run(
        Effect.flip(
          rsvpService.recordReply({ ...reply, status: "declined", attestedName: "Alex Test" }),
        ),
      );
      expect(refused._tag).toBe("PlusOneChanged");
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
      const change = { id: "imp_kept", status: "preview" } as const;
      await db.insert(imports).values({
        ...change,
        weddingId: BOOTSTRAP_WEDDING_ID,
        uploadedAt: 1_000,
        format: "csv",
        eventsR2Key: "k",
        guestsR2Key: "k",
        summary: "{}",
      });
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
          applyImport("imp_lost", plan, BOOTSTRAP_WEDDING_ID, [
            commitClaimStatement(db, claim, change),
          ]),
        ),
      );
      expect(failure._tag).toBe("ImportError");
      expect(await db.select().from(families).where(eq(families.id, "fam_lost"))).toHaveLength(0);
      const [row] = await db
        .select({ rev: weddings.changeRev, claim: weddings.changeClaim })
        .from(weddings)
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));
      expect(row).toEqual({ rev: 0, claim: "someone-else" });

      await db
        .update(weddings)
        .set({ changeClaim: claim.token })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));
      const goneRow = commitClaimStatement(db, claim, { id: "imp_gone", status: "preview" });
      await run(Effect.flip(applyImport("imp_gone", plan, BOOTSTRAP_WEDDING_ID, [goneRow])));
      expect(await db.select().from(families).where(eq(families.id, "fam_lost"))).toHaveLength(0);
      await run(
        applyImport("imp_kept", plan, BOOTSTRAP_WEDDING_ID, [
          commitClaimStatement(db, claim, change),
        ]),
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
        await d1.prepare("DROP TRIGGER IF EXISTS fail_guest_email_clear").run();
      }
    },
    MF_TIMEOUT_MS,
  );

  it("a guest's link removal clears the signed-in mark and deletes the link together or not at all, on D1", async () => {
    const now = Temporal.Now.instant();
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
      await d1.prepare("DROP TRIGGER IF EXISTS fail_link_delete").run();
    }

    expect(await run(removal)).toEqual({ removedLinks: 1, clearedReplies: 1 });
    expect(await state()).toEqual({ viaLink: false, links: 0 });
  });

  it("F39: unlinking a seat clears the signed-in mark and deletes the link together or not at all, on D1", async () => {
    const now = Temporal.Instant.fromEpochMilliseconds(
      Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) * 1000,
    );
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
      guestId: GUEST_1,
      osnAccountId: "acc_d1_unlink",
    });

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
      await d1.prepare("DROP TRIGGER IF EXISTS fail_link_delete").run();
    }

    expect(await run(unlink)).toEqual({ weddingId: BOOTSTRAP_WEDDING_ID });
    expect(await state()).toEqual({ viaLink: false, links: 0 });
    expect(await run(unlink)).toBeNull();
  });

  it("a sign-in keeps the account's address in the batch that makes its session, and makes it alone when the address cannot be kept, on D1", async () => {
    const now = Temporal.Instant.fromEpochMilliseconds(
      Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) * 1000,
    );
    await db.insert(guestAccountLinks).values({
      id: "gal_d1_sign_in",
      guestId: GUEST_1,
      familyId: FAMILY_ID,
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnAccountId: "acc_d1_sign_in",
      osnProfileId: "usr_d1_sign_in",
      emailNoticeVersion: "account-email-2026-12-15",
      linkedAt: now,
      updatedAt: now,
    });
    let calls = 0;
    const counted = createD1Db({
      prepare: (query) => d1.prepare(query),
      batch: (statements) => {
        calls += 1;
        return d1.batch(statements);
      },
    });
    const signIn = (email: string, began = Temporal.Now.instant()) =>
      Effect.runPromise(
        organiserSessionService
          .create(
            {
              osnProfileId: "usr_d1_sign_in",
              osnSub: "pw_d1_sign_in",
              email,
              handle: null,
              displayName: null,
              avatarUrl: null,
            },
            began,
            60,
          )
          .pipe(Effect.provideService(DbService, counted)),
      );
    const state = async () => ({
      sessions: (
        await db
          .select({ id: organiserSessions.id })
          .from(organiserSessions)
          .where(
            and(
              eq(organiserSessions.osnProfileId, "usr_d1_sign_in"),
              isNotNull(organiserSessions.email),
            ),
          )
      ).length,
      kept: (
        await db
          .select({ email: guestAccountLinks.accountEmail })
          .from(guestAccountLinks)
          .where(eq(guestAccountLinks.id, "gal_d1_sign_in"))
      )[0]?.email,
    });

    await signIn("first@example.test");
    expect({ calls, ...(await state()) }).toEqual({
      calls: 1,
      sessions: 1,
      kept: "first@example.test",
    });

    await d1
      .prepare(
        "CREATE TRIGGER fail_keep BEFORE UPDATE ON guest_account_links BEGIN SELECT RAISE(ABORT, 'boom'); END",
      )
      .run();
    try {
      await signIn("second@example.test");
      expect(await state()).toEqual({ sessions: 2, kept: "first@example.test" });
    } finally {
      await d1.prepare("DROP TRIGGER IF EXISTS fail_keep").run();
    }

    const began = Temporal.Now.instant();
    await run(organiserSessionService.revokeAllForProfile("usr_d1_sign_in"));
    expect(await state()).toEqual({ sessions: 0, kept: null });

    await expect(signIn("second@example.test", began)).rejects.toMatchObject({
      _tag: "OrganiserSessionRevoked",
    });
    expect(await state()).toEqual({ sessions: 0, kept: null });
    await signIn("third@example.test", Temporal.Now.instant().add({ minutes: 1 }));
    expect(await state()).toEqual({ sessions: 1, kept: "third@example.test" });
  });

  it("a revoke keeps its mark's later time and id, spares a sign-in made since, and does nothing a second time, on D1", async () => {
    const profile = "usr_d1_revoke_order";
    const start = Temporal.Instant.from("2026-01-01T00:00:00Z").epochMilliseconds;
    const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
    const address = async () =>
      (
        await db
          .select({ email: guestAccountLinks.accountEmail })
          .from(guestAccountLinks)
          .where(eq(guestAccountLinks.id, "gal_d1_revoke_order"))
      )[0]?.email;
    await db.insert(guestAccountLinks).values({
      id: "gal_d1_revoke_order",
      guestId: GUEST_1,
      familyId: FAMILY_ID,
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnAccountId: "acc_d1_revoke_order",
      osnProfileId: profile,
      accountEmail: "old@example.test",
      emailNoticeVersion: "account-email-2026-12-15",
      linkedAt: Temporal.Instant.fromEpochMilliseconds(start),
      updatedAt: Temporal.Instant.fromEpochMilliseconds(start),
    });
    const signIn = (began: number) =>
      run(
        organiserSessionService.create(
          {
            osnProfileId: profile,
            osnSub: "pw_d1_revoke_order",
            email: "new@example.test",
            handle: null,
            displayName: null,
            avatarUrl: null,
          },
          Temporal.Instant.fromEpochMilliseconds(start + began * 1000),
        ),
      );
    const revoke = (at: number, requestId: string) => {
      setSystemTime(start + at * 1000);
      return run(
        organiserSessionService.revokeAllForProfile(profile, "acc_d1_revoke_order", requestId),
      );
    };
    const state = async () => {
      const rows = await db
        .select()
        .from(organiserSessions)
        .where(eq(organiserSessions.osnProfileId, profile));
      const marks = rows.filter((row) => row.id.startsWith("osr_"));
      return {
        sessions: rows.length - marks.length,
        marks: marks.map((row) => [(row.createdAt.epochMilliseconds - start) / 1000, row.token]),
        address: await address(),
      };
    };

    try {
      setSystemTime(start + 5_000);
      await signIn(5);
      await revoke(10, second);
      expect(await state()).toEqual({
        sessions: 0,
        marks: [[10, `osr_${profile} ${second}`]],
        address: null,
      });

      setSystemTime(start + 11_000);
      await signIn(11);
      await revoke(9, first);
      const marks = [[10, `osr_${profile} ${first} ${second}`]];
      expect(await state()).toEqual({ sessions: 1, marks, address: "new@example.test" });
      await expect(signIn(10)).rejects.toMatchObject({ _tag: "OrganiserSessionRevoked" });

      await signIn(12);
      await revoke(15, second);
      await revoke(16, first);
      expect(await state()).toEqual({ sessions: 2, marks, address: "new@example.test" });
    } finally {
      setSystemTime();
    }
  });

  it("a deleted profile's guest links go, and the marks on its replies, on D1", async () => {
    const now = Temporal.Instant.fromEpochMilliseconds(
      Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) * 1000,
    );
    const seats = [
      { profile: "usr_d1_gone", account: "acc_d1_gone", guestId: GUEST_1 },
      { profile: "usr_d1_stays", account: "acc_d1_stays", guestId: GUEST_2 },
    ];
    const profiles = seats.map((seat) => seat.profile);
    for (const { profile, account, guestId } of seats) {
      await db.insert(guestAccountLinks).values({
        id: `gal_${profile}`,
        guestId,
        familyId: FAMILY_ID,
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnAccountId: account,
        osnProfileId: profile,
        accountEmail: "kept@example.test",
        emailNoticeVersion: "account-email-2026-12-15",
        linkedAt: now,
        updatedAt: now,
      });
      await db.insert(rsvps).values({
        id: `rsvp_${profile}`,
        guestId,
        eventId: EVENT_A,
        status: "attending",
        submittedByGuestId: guestId,
        submittedViaLink: true,
        createdAt: now,
      });
      await run(
        organiserSessionService.create(
          {
            osnProfileId: profile,
            osnSub: `pw_${profile}`,
            email: "kept@example.test",
            handle: null,
            displayName: null,
            avatarUrl: null,
          },
          now,
        ),
      );
    }
    const state = async () => ({
      links: (
        await db
          .select({
            profile: guestAccountLinks.osnProfileId,
            email: guestAccountLinks.accountEmail,
          })
          .from(guestAccountLinks)
          .orderBy(asc(guestAccountLinks.osnProfileId))
      ).map(({ profile, email }) => [profile, email]),
      signedInReplies: (
        await db
          .select({ id: rsvps.id })
          .from(rsvps)
          .where(eq(rsvps.submittedViaLink, true))
          .orderBy(asc(rsvps.id))
      ).map((row) => row.id),
      signedIn: (
        await db
          .select({ profile: organiserSessions.osnProfileId })
          .from(organiserSessions)
          .where(
            and(
              inArray(organiserSessions.osnProfileId, jsonEachIn(profiles)),
              isNotNull(organiserSessions.email),
            ),
          )
          .orderBy(asc(organiserSessions.osnProfileId))
      ).map((row) => row.profile),
    });
    const all = {
      links: profiles.map((profile) => [profile, "kept@example.test"]),
      signedInReplies: profiles.map((profile) => `rsvp_${profile}`),
      signedIn: profiles,
    };
    const revoke = organiserSessionService.revokeAllForProfile(
      "usr_d1_gone",
      undefined,
      crypto.randomUUID(),
      "delete",
    );

    try {
      expect(await state()).toEqual(all);
      await d1
        .prepare(
          "CREATE TRIGGER fail_link_delete BEFORE DELETE ON guest_account_links BEGIN SELECT RAISE(ABORT, 'boom'); END",
        )
        .run();
      try {
        expect(Exit.isFailure(await run(Effect.exit(revoke)))).toBe(true);
        expect(await state()).toEqual(all);
      } finally {
        await d1.prepare("DROP TRIGGER IF EXISTS fail_link_delete").run();
      }

      await run(revoke);
      expect(await state()).toEqual({
        links: [["usr_d1_stays", "kept@example.test"]],
        signedInReplies: ["rsvp_usr_d1_stays"],
        signedIn: ["usr_d1_stays"],
      });
    } finally {
      await db
        .delete(guestAccountLinks)
        .where(inArray(guestAccountLinks.osnProfileId, jsonEachIn(profiles)));
      await db
        .delete(organiserSessions)
        .where(inArray(organiserSessions.osnProfileId, jsonEachIn(profiles)));
      await db.delete(rsvps).where(inArray(rsvps.id, jsonEachIn(all.signedInReplies)));
    }
  });

  it("an account's unsubscribe stops its seat's other address there alone, and its guest's removal is a row beside that stop, on D1", async () => {
    const now = Temporal.Instant.fromEpochMilliseconds(
      Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) * 1000,
    );
    const typed = "typed.d1@example.test";
    const typedHash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, typed);
    const accountEmail = "account.stop.d1@example.test";
    const accountHash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, accountEmail);
    const own = { email: typed, emailHash: typedHash, emailSource: "guest" as const };
    const seats = ["gst_d1_acct_a", "gst_d1_acct_b"] as const;
    for (const id of seats) {
      await db.insert(guests).values({
        ...own,
        id,
        familyId: FAMILY_ID,
        firstName: id,
        createdAt: now,
        updatedAt: now,
      });
    }
    await db.insert(guestAccountLinks).values({
      id: "gal_d1_acct",
      guestId: seats[0],
      familyId: FAMILY_ID,
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnAccountId: "acc_d1_acct",
      osnProfileId: "usr_d1_acct",
      accountEmail,
      emailNoticeVersion: "account-email-d1",
      linkedAt: now,
      updatedAt: now,
    });
    const rows = () =>
      db
        .select({
          hash: emailSuppressions.emailHash,
          guestId: emailSuppressions.guestId,
          reason: emailSuppressions.reason,
        })
        .from(emailSuppressions)
        .where(
          inArray(
            emailSuppressions.emailHash,
            jsonEachIn(
              [typedHash, accountHash].flatMap((h) => [
                addressKey(h),
                mailboxKey(h),
                seatStopKey(h),
              ]),
            ),
          ),
        )
        .orderBy(emailSuppressions.guestId, emailSuppressions.reason);
    const target = {
      weddingId: BOOTSTRAP_WEDDING_ID,
      guestId: seats[0],
      emailHash: accountHash,
      osnAccountId: "acc_d1_acct",
      sentAt: now,
    };
    const stopped = [
      { hash: mailboxKey(accountHash), guestId: null, reason: "account_stopped" as const },
      { hash: seatStopKey(typedHash), guestId: seats[0], reason: "account_stopped" as const },
    ];
    for (let i = 0; i < 2; i += 1) {
      expect((await run(guestCommsService.unsubscribe(target, now))).result).toBe("stopped");
      expect(await rows()).toEqual(stopped);
    }
    const left = await db
      .select({ id: guests.id, email: guests.email })
      .from(guests)
      .where(inArray(guests.id, [...seats]))
      .orderBy(guests.id);
    expect(left).toEqual([
      { id: seats[0], email: typed },
      { id: seats[1], email: typed },
    ]);

    const seat = { guestId: seats[0], weddingId: BOOTSTRAP_WEDDING_ID, email: typed };
    for (const [emailSource, reason] of [
      ["guest", "guest_removed_own"],
      ["organiser_attested", "guest_removed"],
    ] as const) {
      await db
        .update(guests)
        .set({ ...own, emailSource })
        .where(eq(guests.id, seats[0]));
      await run(guestEmailService.removeOwn({ ...seat, rsvpClosed: false }));
      expect(await rows()).toEqual([
        ...stopped,
        { hash: addressKey(typedHash), guestId: seats[0], reason },
      ]);
    }
    await db.delete(guests).where(inArray(guests.id, [...seats]));
  });

  it("an unsubscribe keeps the hash, takes the address off its seats and stops the links that keep it together or not at all, and a confirmation lifts it, on D1", async () => {
    const now = Temporal.Instant.fromEpochMilliseconds(
      Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) * 1000,
    );
    const email = "stopped.d1@example.test";
    const emailHash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, email);
    for (const id of ["gst_d1_stop_a", "gst_d1_stop_b"]) {
      await db.insert(guests).values({
        id,
        familyId: FAMILY_ID,
        firstName: id,
        email: id === "gst_d1_stop_a" ? email : null,
        emailHash: id === "gst_d1_stop_a" ? emailHash : null,
        emailSource: id === "gst_d1_stop_a" ? "guest" : null,
        createdAt: now,
        updatedAt: now,
      });
    }
    await db.insert(guestAccountLinks).values({
      id: "gal_d1_stop",
      guestId: "gst_d1_stop_b",
      familyId: FAMILY_ID,
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnAccountId: "acc_d1_stop",
      osnProfileId: "usr_d1_stop",
      accountEmail: email,
      emailNoticeVersion: "account-email-d1",
      linkedAt: now,
      updatedAt: now,
    });
    const state = async () => ({
      address: (await db.select().from(guests).where(eq(guests.id, "gst_d1_stop_a")))[0]?.email,
      link: (
        await db
          .select({ email: guestAccountLinks.accountEmail, at: guestAccountLinks.mailStoppedAt })
          .from(guestAccountLinks)
          .where(eq(guestAccountLinks.id, "gal_d1_stop"))
      )[0],
      stops: await db
        .select({ guestId: emailSuppressions.guestId, reason: emailSuppressions.reason })
        .from(emailSuppressions)
        .where(eq(emailSuppressions.emailHash, mailboxKey(emailHash))),
    });
    const target = {
      weddingId: BOOTSTRAP_WEDDING_ID,
      guestId: "gst_d1_stop_a",
      emailHash,
      osnAccountId: null,
      sentAt: now,
    };
    const unsubscribe = guestCommsService.unsubscribe(target, now);
    const before = await state();
    expect(before).toEqual({ address: email, link: { email, at: null }, stops: [] });

    await d1
      .prepare(
        "CREATE TRIGGER fail_address_clear BEFORE UPDATE OF email ON guests BEGIN SELECT RAISE(ABORT, 'boom'); END",
      )
      .run();
    try {
      expect(Exit.isFailure(await run(Effect.exit(unsubscribe)))).toBe(true);
      expect(await state()).toEqual(before);
    } finally {
      await d1.prepare("DROP TRIGGER IF EXISTS fail_address_clear").run();
    }

    for (let i = 0; i < 2; i += 1) {
      expect((await run(unsubscribe)).result).toBe("stopped");
      expect(await state()).toEqual({
        address: null,
        link: { email: null, at: now },
        stops: [{ guestId: "gst_d1_stop_a", reason: "unsubscribed" }],
      });
    }
    expect(await run(guestCommsService.confirm(target))).toBe("stopped");
    expect((await state()).stops).toHaveLength(1);
    const asked = { ...target, sentAt: now.add({ seconds: 1 }) };
    expect(await run(guestCommsService.confirm(asked))).toBe("confirmed");
    expect((await state()).stops).toEqual([]);
    await db.delete(guests).where(inArray(guests.id, ["gst_d1_stop_a", "gst_d1_stop_b"]));
  });

  it(
    "guest email save is atomic — a failed opt-out delete keeps the old address and records no correction",
    async () => {
      const oldAddress = "old@example.test";
      const newAddress = "new@example.test";
      const newHash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, newAddress);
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
        emailHash: addressKey(newHash),
        guestId: GUEST_1,
        reason: "guest_removed",
        createdAt: Temporal.Now.instant(),
      });
      const seat = {
        guestId: GUEST_1,
        familyId: "fam",
        weddingId: BOOTSTRAP_WEDDING_ID,
        email: oldAddress,
        rsvpClosed: false,
        optOuts: 1,
      };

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

  it("guest email save answers, from inside its batch, where the seat's mail goes once it has run", async () => {
    const address = "again@example.test";
    const emailHash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, address);
    const stopped = (guestId: string, reason: "unsubscribed" | "guest_removed") =>
      db.insert(emailSuppressions).values({
        id: `sup_${guestId}_${reason}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        emailHash: (reason === "unsubscribed" ? mailboxKey : addressKey)(emailHash),
        guestId,
        reason,
        createdAt: Temporal.Now.instant(),
      });
    const seat = {
      guestId: GUEST_1,
      familyId: "fam",
      weddingId: BOOTSTRAP_WEDDING_ID,
      email: address,
      rsvpClosed: false,
      optOuts: 1,
    };
    const email = { address, source: "guest" as const };
    const { familyId } = await run(claimService.lookup(PUBLIC_ID));
    const read = () => run(guestEmailService.memberMail(familyId, GUEST_1));

    await stopped(GUEST_1, "guest_removed");
    expect(await run(guestEmailService.setOwn(seat, address))).toEqual({ email });
    expect(await read()).toEqual({ email });

    for (const [guestId, reason, delivery] of [
      [GUEST_1, "unsubscribed", "unsubscribed"],
      [GUEST_2, "guest_removed", "stopped"],
    ] as const) {
      await stopped(guestId, reason);
      expect(await run(guestEmailService.setOwn(seat, address))).toEqual({ email, delivery });
      expect(await read()).toEqual({ email, delivery });
    }
  });

  it(
    "applyImport removes events with their linked tasks in one D1 batch: chosen ones deleted, the rest frozen on their own event's clock",
    async () => {
      const now = Temporal.Now.instant();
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

      const claimed = await run(claimService.lookup(PUBLIC_ID));
      expect(claimed.events.find((e) => e.id === EVENT_A)?.runOfShow).toEqual(list("Second"));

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
    "submitRsvpsAndList commits a 51-pair save over D1's per-batch ceiling",
    async () => {
      const eventIds = Array.from({ length: 51 }, (_, i) => `evt_bulk_${i}`);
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

      await run(rsvpService.submitRsvpsAndList(inputs, FAMILY_ID));

      const rows = await db.select().from(rsvps).where(eq(rsvps.guestId, GUEST_1));
      expect(rows).toHaveLength(51);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "submitRsvpsAndList sends the tail as its own trailing batch at the chunk ceiling",
    async () => {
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

      const { rsvps: rows } = await run(rsvpService.submitRsvpsAndList(inputs, FAMILY_ID));

      expect(rows).toHaveLength(50);
      expect(new Set(rows.map((r) => r.eventId))).toEqual(new Set(eventIds));

      const persisted = await db.select().from(rsvps).where(eq(rsvps.guestId, GUEST_1));
      expect(persisted).toHaveLength(50);
    },
    MF_TIMEOUT_MS,
  );

  it("the settings read counts a wedding's guests and people as whole numbers over D1", async () => {
    const now = Temporal.Now.instant();
    await db.insert(families).values({
      id: "fam_d1_host",
      weddingId: BOOTSTRAP_WEDDING_ID,
      publicId: "HOST-D1",
      familyName: "Host",
      kind: "host",
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(guests).values({
      id: "g_d1_host",
      familyId: "fam_d1_host",
      firstName: "Preview",
      createdAt: now,
      updatedAt: now,
    });
    await db.delete(weddingHosts).where(eq(weddingHosts.weddingId, BOOTSTRAP_WEDDING_ID));
    for (const profile of ["usr_o1", "usr_o2", "usr_o3"]) {
      await db.insert(weddingHosts).values(ownerSeat(BOOTSTRAP_WEDDING_ID, profile));
    }
    await db
      .insert(weddingHosts)
      .values({ ...ownerSeat(BOOTSTRAP_WEDDING_ID, "usr_e1"), role: "editor" });

    const { wedding, plan } = await run(weddingSettingsService.getWithPlan(BOOTSTRAP_WEDDING_ID));
    expect(wedding).toEqual(await run(weddingSettingsService.get(BOOTSTRAP_WEDDING_ID)));
    expect([plan.guests, plan.people]).toStrictEqual([2, 2]);
  });

  it(
    "the starter checklist seeds, skips, remembers a removal and follows the wedding month and its events over D1",
    async () => {
      const keys = CHECKLIST_TEMPLATES.starter.map((item) => item.key);
      await run(
        weddingSettingsService.update(BOOTSTRAP_WEDDING_ID, { weddingMonth: "2099-06" }, "usr_d1"),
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
      expect(first.tasks.find((t) => t.templateItem === "agree-budget")?.dueAt).toBe("2098-06-01");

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
          keys: [],
          undated: ["plan-outfits"],
        }),
      );
      expect(picked.added).toBe(1);

      const saved = await run(
        weddingSettingsService.save(BOOTSTRAP_WEDDING_ID, { weddingMonth: "2099-09" }, "usr_d1"),
      );
      expect(saved.tasksRedated).toBeGreaterThan(0);
      expect(saved.wedding).toMatchObject({ weddingMonth: "2099-09", weddingDate: "2099-09-01" });
      expect(saved.wedding).toEqual(await run(weddingSettingsService.get(BOOTSTRAP_WEDDING_ID)));
      const budgetTask = () =>
        db
          .select({ item: tasks.templateItem, dueAt: tasks.dueAt })
          .from(tasks)
          .where(eq(tasks.templateItem, "agree-budget"));
      expect(await budgetTask()).toEqual([{ item: "agree-budget", dueAt: "2098-09-01" }]);
      const outfitsTask = await db
        .select({ dueAt: tasks.dueAt, dueSource: tasks.dueSource })
        .from(tasks)
        .where(eq(tasks.templateItem, "plan-outfits"));
      expect(outfitsTask).toEqual([{ dueAt: null, dueSource: "manual" }]);

      for (const [id, startAt] of [
        [EVENT_A, "2099-08-15T11:00:00+10:00"],
        [EVENT_B, "2099-09-18T15:00:00+10:00"],
      ] as const) {
        await db.update(events).set({ startAt }).where(eq(events.id, id));
      }
      await run(
        weddingSettingsService.save(BOOTSTRAP_WEDDING_ID, { weddingMonth: "2099-09" }, "usr_d1"),
      );
      expect(await budgetTask()).toEqual([{ item: "agree-budget", dueAt: "2098-09-18" }]);
      const counted = await run(taskTemplatesService.preview(BOOTSTRAP_WEDDING_ID, "starter"));
      expect(counted.countsFrom).toBe("2099-09-18");
      expect(counted.items.find((i) => i.key === "agree-budget")?.dueAt).toBe("2098-09-18");
    },
    MF_TIMEOUT_MS,
  );

  it("removing or reverting the first event puts an open starter task back on the month's 1st, over D1", async () => {
    const now = Temporal.Now.instant();
    await db
      .update(weddings)
      .set({ weddingMonth: "2099-06" })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));
    const starter = (
      id: string,
      dueAt: string,
      over: Partial<typeof tasks.$inferInsert> = {},
    ): typeof tasks.$inferInsert => ({
      id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      title: id,
      timeframeBucket: "day_of",
      templateId: "starter",
      templateItem: id,
      dueSource: "template",
      dueOffsetDays: 0,
      dueAt,
      createdAt: now,
      ...over,
    });
    await db
      .insert(tasks)
      .values([
        starter("tsk_open", "2099-06-01"),
        starter("tsk_manual", "2026-09-09", { dueSource: "manual" }),
        starter("tsk_done", "2026-06-20", { status: "done", completedAt: now }),
      ]);
    const dueDates = async () =>
      Object.fromEntries(
        (await db.select({ id: tasks.id, dueAt: tasks.dueAt }).from(tasks)).map((t) => [
          t.id,
          t.dueAt,
        ]),
      );
    const others = { tsk_manual: "2026-09-09", tsk_done: "2026-06-20" };
    const adding = (id: string) =>
      importPlan({
        eventCreates: [
          {
            id,
            event: {
              name: "Church wedding",
              startAt: "2099-06-19T15:00:00+10:00",
              endAt: "",
              timezone: "Australia/Sydney",
              address: null,
              dressCodeDescription: null,
              dressCodePalette: [],
              pinterestUrl: null,
              mapsUrl: null,
              sortOrder: 2,
            },
          },
        ],
      });
    const stored = (id: string) =>
      db.select({ id: events.id }).from(events).where(eq(events.id, id));

    await run(applyImport("imp_due_add", adding("evt_due_1"), BOOTSTRAP_WEDDING_ID));
    expect(await dueDates()).toEqual({ ...others, tsk_open: "2099-06-19" });
    await run(
      applyImport(
        "imp_due_remove",
        importPlan({ eventRemoves: [{ id: "evt_due_1", name: "Church wedding" }] }),
        BOOTSTRAP_WEDDING_ID,
      ),
    );
    expect(await stored("evt_due_1")).toEqual([]);
    expect(await dueDates()).toEqual({ ...others, tsk_open: "2099-06-01" });

    const r2 = createR2Stub();
    const runWithR2 = <A, E>(eff: Effect.Effect<A, E, DbService | R2Service>): Promise<A> =>
      run(eff.pipe(Effect.provideService(R2Service, r2)));
    const before = await runWithR2(
      captureBeforeImage(
        "imp_due_revert",
        BOOTSTRAP_WEDDING_ID,
        "events",
        Temporal.Now.instant().epochMilliseconds,
      ),
    );
    await run(applyImport("imp_due_revert", adding("evt_due_2"), BOOTSTRAP_WEDDING_ID));
    await db.insert(imports).values({
      id: "imp_due_revert",
      weddingId: BOOTSTRAP_WEDDING_ID,
      uploadedAt: now.epochMilliseconds,
      format: "csv",
      eventsR2Key: "imports/imp_due_revert/events.csv",
      guestsR2Key: "imports/imp_due_revert/guests.csv",
      summary: JSON.stringify({ scope: "events" }),
      status: "applied",
      appliedAt: now.epochMilliseconds,
      beforeEventsR2Key: before.eventsKey,
      beforeGuestsR2Key: before.guestsKey,
    });
    expect(await stored("evt_due_2")).toHaveLength(1);
    expect(await dueDates()).toEqual({ ...others, tsk_open: "2099-06-19" });

    await runWithR2(revertImport("imp_due_revert", BOOTSTRAP_WEDDING_ID));
    expect(await stored("evt_due_2")).toEqual([]);
    expect(await dueDates()).toEqual({ ...others, tsk_open: "2099-06-01" });
  });

  it(
    "a task's holders are seats of its wedding, and go when the seat or the task does, over D1",
    async () => {
      const now = Temporal.Now.instant();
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

      for (const weddingId of [BOOTSTRAP_WEDDING_ID, "wed_d1_other"]) {
        const written = await db
          .insert(taskAssignees)
          .values({
            taskId: task.id,
            hostId: "whost_d1_other",
            weddingId,
            assignedAt: now,
          })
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
        hostsService.remove({
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId: "usr_helper",
          aiExpected: false,
        }),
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
    "gift export reads both tables in one union and prints every cell in place",
    async () => {
      const at = (minutes: number) =>
        Temporal.Instant.from("2026-08-20T10:00:00Z").add({ minutes });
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
      const now = Temporal.Now.instant();
      const visible = (eff: Effect.Effect<string, unknown, DbService>) =>
        Effect.runPromiseExit(eff.pipe(Effect.provideService(DbService, db)));
      await db.update(weddings).set({ tier: "gold" }).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));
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
      const now = Temporal.Now.instant();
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
      const summary = (takesPayments: boolean) =>
        run(registryGuestService.guestSummary({ slug: "w", familyId: FAMILY_ID, takesPayments }));
      const intro = "We are saving for a trip to Kyoto.";
      await db
        .insert(weddingInviteCustomisations)
        .values({ weddingId: BOOTSTRAP_WEDDING_ID, registryBody: intro, updatedAt: now })
        .onConflictDoUpdate({
          target: weddingInviteCustomisations.weddingId,
          set: { registryBody: intro },
        });
      expect(await summary(true)).toEqual({
        headline: null,
        message: null,
        intro,
        previewImageNames: ["registry-d1-fund"],
      });
      expect((await summary(false)).previewImageNames).toEqual([]);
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
    "guest registry: the host preview household reads the list, its claims by index, and every write refuses it, on D1",
    async () => {
      const now = Temporal.Now.instant();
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
      const { sql: text, params } = householdClaimsQuery(db, BOOTSTRAP_WEDDING_ID, HOST).toSQL();
      const plan = await d1
        .prepare(`EXPLAIN QUERY PLAN ${text}`)
        .bind(...params)
        .all<{ detail: string }>();
      expect(plan.results.map((r) => r.detail)).toEqual([
        "SEARCH registry_claims USING INDEX registry_claims_family_idx (family_id=?)",
        "USE TEMP B-TREE FOR ORDER BY",
      ]);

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
      expect(
        await failure(registryService.contributionContext({ slug: "w", familyId: HOST })),
      ).toBe("RegistryPreviewSession");
      expect(
        await db
          .select({ itemId: registryClaims.itemId, status: registryClaims.status })
          .from(registryClaims)
          .where(eq(registryClaims.familyId, HOST)),
      ).toEqual([{ itemId: "ritem_held", status: "reserved" }]);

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
      const at = (seconds: number) =>
        Temporal.Instant.from("2026-08-20T10:00:00Z").add({ seconds });
      await db.insert(registryItems).values({
        id: "ritem_log",
        weddingId: BOOTSTRAP_WEDDING_ID,
        title: "Copper Pan",
        createdAt: at(0),
        updatedAt: at(0),
      });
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
      expect(second.entries[1]!.createdAt).toBe(at(0).epochMilliseconds);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "realtime subscribe budget: one admission per unit, none past the ceiling, a fresh count each UTC day",
    async () => {
      const morning = Temporal.Instant.from("2026-10-20T01:00:00Z");
      const spend = (at: Temporal.Instant) => run(spendRealtimeSubscribe("usr_rt_budget", 2, at));
      const budgetRows = () =>
        db
          .select()
          .from(realtimeSubscribeBudget)
          .where(eq(realtimeSubscribeBudget.osnProfileId, "usr_rt_budget"));

      expect(await spend(morning)).toBe(true);
      expect((await Promise.all([spend(morning), spend(morning)])).toSorted()).toEqual([
        false,
        true,
      ]);
      expect(await spend(morning)).toBe(false);
      expect(await budgetRows()).toEqual([
        { osnProfileId: "usr_rt_budget", day: "2026-10-20", subscribes: 2 },
      ]);

      expect(await spend(Temporal.Instant.from("2026-10-21T00:00:01Z"))).toBe(true);
      expect(await budgetRows()).toEqual([
        { osnProfileId: "usr_rt_budget", day: "2026-10-21", subscribes: 1 },
      ]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "registry settings: a stale expected value is refused on D1 and changes nothing",
    async () => {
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
      const current = (error as SettingsChanged | undefined)?.current;
      expect(current?.published).toBe(true);
      expect(current?.shippingAddress).toBeNull();
      expect(current?.moneyGiftsBlockedBy).toBe("stripe_not_ready");

      const [row] = await db
        .select({ shippingAddress: registrySettings.shippingAddress })
        .from(registrySettings)
        .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID));
      expect(row?.shippingAddress).toBeNull();

      const unchanged = await run(
        registryService.updateSettings(BOOTSTRAP_WEDDING_ID, {}, PAYING_SITE),
      );
      expect(unchanged.published).toBe(true);
      expect(unchanged.shippingAddress).toBeNull();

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
      const now = Temporal.Now.instant();
      const connectedAt = Temporal.Instant.fromEpochMilliseconds(1_700_000_000_000);
      await db.insert(registrySettings).values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        cashGiftsEnabled: true,
        stripeAccountId: "acct_d1_retire",
        stripeConnectedByOsnProfileId: "usr_test",
        stripeAccountType: "standard",
        stripeConnectedAt: connectedAt,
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

      const done = await run(retire());
      expect(done.reason).toBe("disconnected");
      expect(done.settings.cashGiftsEnabled).toBe(true);
      expect(await stored()).toMatchObject({
        stripeAccountId: null,
        stripeConnectedByOsnProfileId: null,
        stripeAccountGeneration: 1,
      });
      const kept = await records();
      expect(kept.map((r) => r.stripeConnectedAt)).toEqual([connectedAt]);
      expect(kept).toMatchObject([
        {
          weddingId: BOOTSTRAP_WEDDING_ID,
          stripeAccountId: "acct_d1_retire",
          stripeAccountType: "standard",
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
      const now = Temporal.Now.instant();
      const stamp = Temporal.Instant.fromEpochMilliseconds(1_700_000_000_000);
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

      const inserted = await run(adopt());
      expect(inserted.stripeConnected).toBe(true);
      expect(inserted.stripeConnectedByOsnProfileId).toBe("usr_test");
      expect(inserted.stripeChargesEnabled).toBe(true);
      expect(inserted.moneyGiftsBlockedBy).toBe("cash_gifts_off");
      expect((await stored())?.stripeAccountUpdatedAt?.epochMilliseconds).toBe(
        stamp.epochMilliseconds,
      );

      const exit = await Effect.runPromiseExit(adopt().pipe(Effect.provideService(DbService, db)));
      const error = Exit.isFailure(exit)
        ? Option.getOrUndefined(Cause.findErrorOption(exit.cause))
        : undefined;
      expect(error).toBeInstanceOf(StripeAlreadyConnected);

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
      const now = Temporal.Now.instant();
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
      expect(two?.createdAt).toBe(Math.floor(now.epochMilliseconds / 1000) * 1000);
      expect(two?.categories.toSorted()).toEqual(["catering", "venue"]);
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

  const batching = (before: () => Promise<void>): Db =>
    createD1Db({
      prepare: (query) => d1.prepare(query),
      batch: async (statements) => {
        await before();
        return d1.batch(statements);
      },
    });
  const twoAtTheBatch = () => {
    const bothReady = Promise.withResolvers<void>();
    let atBatch = 0;
    const raced = batching(async () => {
      atBatch += 1;
      if (atBatch === 2) bothReady.resolve();
      await bothReady.promise;
    });
    return { raced, reached: () => atBatch };
  };

  const NOON = Temporal.Instant.from("2026-12-24T12:00:00Z");
  const invitesOf = async (name: string) =>
    (
      await db
        .select({ invites: vendorInviteCounts.invites })
        .from(vendorInviteCounts)
        .where(like(vendorInviteCounts.tag, `%-${name}`))
        .orderBy(asc(vendorInviteCounts.tag))
    ).map((row) => row.invites);

  describe("seedFromCrm", () => {
    const listing = {
      name: "Seed Florals",
      description: null,
      email: "seed@example.com",
      phone: null,
      website: null,
      instagram: null,
      locationText: null,
      priceBand: null,
      priceMinMinor: null,
      priceMaxMinor: null,
      categories: ["florals", "venue"],
    };
    const addVendor = (id: string) =>
      db.insert(vendors).values({
        id,
        weddingId: BOOTSTRAP_WEDDING_ID,
        name: "Seed Florals",
        category: "florals",
        createdAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
      });
    const held = async (email: string) => {
      const listings = await db
        .select({ id: directoryVendors.id })
        .from(directoryVendors)
        .where(eq(directoryVendors.email, email));
      const claims = await db
        .select({ listing: vendorClaims.directoryVendorId })
        .from(vendorClaims)
        .where(eq(vendorClaims.email, email));
      return { listings: listings.map((r) => r.id), claims: claims.map((r) => r.listing) };
    };
    const linkOf = async (id: string) =>
      (
        await db
          .select({ listing: vendors.directoryVendorId })
          .from(vendors)
          .where(eq(vendors.id, id))
      )[0]?.listing;

    it("lets one of two requests at once list the vendor", async () => {
      await addVendor("ven_seed_race");
      const email = "seed-race@example.com";
      const { raced, reached } = twoAtTheBatch();
      const listVendor = () =>
        Effect.runPromiseExit(
          createDirectoryService()
            .seedFromCrm(BOOTSTRAP_WEDDING_ID, "ven_seed_race", { ...listing, email }, inviteTags())
            .pipe(Effect.provideService(DbService, raced)),
        );

      const exits = await Promise.all([listVendor(), listVendor()]);

      expect(reached()).toBe(2);
      const won = exits.filter(Exit.isSuccess).map((exit) => exit.value.directoryVendorId);
      const lost = exits
        .filter(Exit.isFailure)
        .map((exit) => Option.getOrUndefined(Cause.findErrorOption(exit.cause)));
      expect(won).toHaveLength(1);
      expect(lost).toEqual([expect.any(VendorAlreadyHasListing)]);
      expect(await linkOf("ven_seed_race")).toBe(won[0]);
      expect(await held(email)).toEqual({ listings: won, claims: won });
    });

    it("leaves nothing behind when its last write fails, and can then be asked again", async () => {
      await addVendor("ven_seed_fails");
      const email = "seed-fails@example.com";
      const listVendor = () =>
        Effect.runPromiseExit(
          createDirectoryService()
            .seedFromCrm(
              BOOTSTRAP_WEDDING_ID,
              "ven_seed_fails",
              { ...listing, email },
              inviteTags("seed-fails"),
            )
            .pipe(Effect.provideService(DbService, db)),
        );
      const categoryRows = async () =>
        (await db.select({ n: count() }).from(directoryVendorCategories))[0]!.n;
      const categoriesBefore = await categoryRows();
      await d1
        .prepare(
          "CREATE TRIGGER seed_claim_fails BEFORE INSERT ON vendor_claims BEGIN SELECT RAISE(ABORT, 'claim refused'); END",
        )
        .run();
      try {
        expect(Exit.isFailure(await listVendor())).toBe(true);
      } finally {
        await d1.prepare("DROP TRIGGER seed_claim_fails").run();
      }
      expect(await linkOf("ven_seed_fails")).toBeNull();
      expect(await held(email)).toEqual({ listings: [], claims: [] });
      expect(await invitesOf("seed-fails")).toEqual([]);
      expect(await categoryRows()).toBe(categoriesBefore);

      const again = await listVendor();
      if (!Exit.isSuccess(again)) throw new Error("the second try failed");
      const id = again.value.directoryVendorId;
      expect(await linkOf("ven_seed_fails")).toBe(id);
      expect(await held(email)).toEqual({ listings: [id], claims: [id] });
      expect(await categoryRows()).toBe(categoriesBefore + 2);
      expect(await invitesOf("seed-fails")).toEqual([1, 1, 1, 1]);
    });

    it.each([
      ["mailbox", 3],
      ["pair", 2],
      ["organiser", 20],
      ["wedding", 20],
    ] as const)("gives the last of the %s's %i to one of two at once", async (ceiling, most) => {
      setSystemTime(NOON.epochMilliseconds);
      try {
        const email = `last-${ceiling}@example.com`;
        const full = inviteTags("last")[ceiling];
        await db
          .insert(vendorInviteCounts)
          .values({ day: utcDay(NOON), tag: full, invites: most - 1 });
        const ids = [`ven_last_${ceiling}_1`, `ven_last_${ceiling}_2`];
        for (const id of ids) await addVendor(id);
        const { raced, reached } = twoAtTheBatch();

        const exits = await Promise.all(
          ids.map((id) =>
            Effect.runPromiseExit(
              createDirectoryService()
                .seedFromCrm(
                  BOOTSTRAP_WEDDING_ID,
                  id,
                  { ...listing, email },
                  { ...inviteTags(id), [ceiling]: full },
                )
                .pipe(Effect.provideService(DbService, raced)),
            ),
          ),
        );

        expect(reached()).toBe(2);
        expect(exits.filter(Exit.isSuccess)).toHaveLength(1);
        expect(
          exits
            .filter(Exit.isFailure)
            .map((exit) => Option.getOrUndefined(Cause.findErrorOption(exit.cause))),
        ).toEqual([expect.any(VendorInviteDayLimitReached)]);
        const counts = await db.select().from(vendorInviteCounts);
        expect(counts.find(({ tag }) => tag === full)?.invites).toBe(most);
        expect(counts).toHaveLength(4);
        expect((await held(email)).listings).toHaveLength(1);
        expect((await held(email)).claims).toHaveLength(1);
      } finally {
        setSystemTime();
      }
    });
  });

  describe("inviteAgain", () => {
    const directory = createDirectoryService();
    const FIRST = "again-first@example.com";
    const SECOND = "again-second@example.com";
    const listed = async (id: string) => {
      await db.insert(vendors).values({
        id,
        weddingId: BOOTSTRAP_WEDDING_ID,
        name: "Again Florals",
        category: "florals",
        createdAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
      });
      return run(
        directory.seedFromCrm(
          BOOTSTRAP_WEDDING_ID,
          id,
          {
            name: "Again Florals",
            description: null,
            email: FIRST,
            phone: null,
            website: null,
            instagram: null,
            locationText: null,
            priceBand: null,
            priceMinMinor: null,
            priceMaxMinor: null,
            categories: ["florals"],
          },
          inviteTags(id),
        ),
      );
    };
    const send = (on: Db, id: string, email: string, tags = inviteTags(id)) =>
      Effect.runPromiseExit(
        directory
          .inviteAgain(BOOTSTRAP_WEDDING_ID, id, email, tags)
          .pipe(Effect.provideService(DbService, on)),
      );
    const errorOf = <A, E>(exit: Exit.Exit<A, E>) =>
      Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;
    const tokenOf = (exit: Awaited<ReturnType<typeof send>>) => {
      if (!Exit.isSuccess(exit)) throw new Error("the invite was refused");
      return new URL(exit.value.claimUrl).searchParams.get("token")!;
    };
    const stored = async () => ({
      listings: await db.select().from(directoryVendors),
      claims: await db.select().from(vendorClaims).orderBy(asc(vendorClaims.id)),
    });

    it("gives two sends to one address at once a working link each", async () => {
      await listed("ven_again_race");
      const { raced, reached } = twoAtTheBatch();
      const tags = inviteTags("again-race-second");

      const sent = await Promise.all([
        send(raced, "ven_again_race", SECOND, tags),
        send(raced, "ven_again_race", SECOND, tags),
      ]);

      expect(reached()).toBe(2);
      const previews = await Promise.all(
        sent.map((exit) => run(directory.getClaimPreview(tokenOf(exit)))),
      );
      expect(previews).toEqual([
        { directoryVendorId: expect.any(String), name: "Again Florals" },
        { directoryVendorId: expect.any(String), name: "Again Florals" },
      ]);
    });

    it("refuses while a claim is between spending its link and holding the listing", async () => {
      const { claimToken, directoryVendorId } = await listed("ven_again_claimed");
      const spent = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const held = batching(async () => {
        spent.resolve();
        await release.promise;
      });
      const claim = Effect.runPromise(
        directory
          .consumeClaim(claimToken, "org_again", "usr_again")
          .pipe(Effect.provideService(DbService, held)),
      );
      await spent.promise;
      const before = await stored();
      expect(before.claims.map((row) => row.consumedAt)).toEqual([expect.any(Temporal.Instant)]);

      const refused = await send(db, "ven_again_claimed", SECOND);

      expect(errorOf(refused)).toBeInstanceOf(VendorNotInvitable);
      expect(await stored()).toEqual(before);
      release.resolve();
      expect(await claim).toMatchObject({ id: directoryVendorId, awaitingConfirmation: true });
      expect(errorOf(await send(db, "ven_again_claimed", SECOND))).toBeInstanceOf(
        VendorNotInvitable,
      );
    });

    it("writes nothing for a vendor deleted as it writes", async () => {
      await listed("ven_again_gone");
      const before = await stored();
      const deleting = batching(async () => {
        await db.delete(vendors).where(eq(vendors.id, "ven_again_gone"));
      });

      expect(errorOf(await send(deleting, "ven_again_gone", SECOND))).toBeInstanceOf(
        VendorNotInWedding,
      );
      expect(await stored()).toEqual(before);
    });

    it("keeps the earlier link and address when the new link cannot be stored", async () => {
      const { claimToken } = await listed("ven_again_fails");
      const before = await stored();
      await d1
        .prepare(
          "CREATE TRIGGER again_claim_fails BEFORE INSERT ON vendor_claims BEGIN SELECT RAISE(ABORT, 'claim refused'); END",
        )
        .run();
      try {
        expect(Exit.isFailure(await send(db, "ven_again_fails", SECOND))).toBe(true);
      } finally {
        await d1.prepare("DROP TRIGGER again_claim_fails").run();
      }
      expect(await stored()).toEqual(before);
      expect(await run(directory.getClaimPreview(claimToken))).not.toBeNull();

      const again = await send(db, "ven_again_fails", SECOND);
      expect(await run(directory.getClaimPreview(tokenOf(again)))).not.toBeNull();
      expect(await run(directory.getClaimPreview(claimToken))).toBeNull();
    });

    it("past the daily limit, saves a corrected address and stops the old links, and stores no new one", async () => {
      await listed("ven_again_limit");
      for (let i = 0; i < 4; i++)
        await send(db, "ven_again_limit", FIRST, inviteTags(`ven_again_limit_${i}`));
      const before = await stored();
      expect(before.claims).toHaveLength(5);

      expect(errorOf(await send(db, "ven_again_limit", FIRST))).toMatchObject({
        _tag: "VendorInviteLimitReached",
        addressChanged: false,
      });
      expect(await stored()).toEqual(before);

      expect(errorOf(await send(db, "ven_again_limit", SECOND))).toMatchObject({
        _tag: "VendorInviteLimitReached",
        addressChanged: true,
      });
      const after = await stored();
      expect(after.listings.map((row) => row.email)).toEqual([SECOND]);
      expect(
        after.claims.map(({ id, email, expiresAt }) => [id, email, expiresAt.epochMilliseconds]),
      ).toEqual(before.claims.map(({ id }) => [id, FIRST, 0]));
    });

    it("gives the day's last place to one of two sends at once, and counts it once", async () => {
      setSystemTime(NOON.epochMilliseconds);
      try {
        await listed("ven_again_last");
        expect(await invitesOf("ven_again_last")).toEqual([1, 1, 1, 1]);
        const { raced, reached } = twoAtTheBatch();

        const exits = await Promise.all([
          send(raced, "ven_again_last", FIRST),
          send(raced, "ven_again_last", FIRST),
        ]);

        expect(reached()).toBe(2);
        expect(exits.filter(Exit.isSuccess)).toHaveLength(1);
        expect(exits.map(errorOf).filter(Boolean)).toEqual([
          new VendorInviteDayLimitReached({ addressChanged: false }),
        ]);
        expect(await invitesOf("ven_again_last")).toEqual([2, 2, 2, 2]);
        expect((await stored()).claims).toHaveLength(2);
      } finally {
        setSystemTime();
      }
    });

    it("reads the address an invite can go to beside the vendor", async () => {
      await listed("ven_again_listed");
      const read = async () =>
        (await run(vendorsService.list(BOOTSTRAP_WEDDING_ID))).map((v) => [v.id, v.inviteEmail]);
      expect(await read()).toEqual([["ven_again_listed", FIRST]]);

      await db.update(directoryVendors).set({ reviewOrgId: "org_again" });
      expect(await read()).toEqual([["ven_again_listed", null]]);
    });
  });

  it(
    "consumeClaim burns the token and holds the claim, from the write's RETURNING row",
    async () => {
      const now = Temporal.Now.instant();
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
        directory.seedFromCrm(
          BOOTSTRAP_WEDDING_ID,
          "ven_claim",
          {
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
          },
          inviteTags("claim"),
        ),
      );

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
      const now = Temporal.Now.instant();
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

      await expect(
        db
          .insert(directoryVendors)
          .values({ id: "dv_dup", ownerOrgId: "org_owner", name: "Dup", ...base })
          .run(),
      ).rejects.toThrow();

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

  it("saveVendorCalendar stores 200 days in one batch, and changes and clears them in the next", async () => {
    const now = Temporal.Now.instant();
    await db.insert(directoryVendors).values({
      id: "dv_calendar",
      ownerOrgId: "org_calendar",
      name: "Calendar Venue",
      listed: "live",
      createdAt: now,
      updatedAt: now,
    });
    const days = Array.from({ length: 200 }, (_, i) =>
      epochMillisecondsToIso(now.epochMilliseconds + (i + 1) * 86_400_000).slice(0, 10),
    );
    const stored = () =>
      db
        .select({ date: vendorAvailability.date, status: vendorAvailability.status })
        .from(vendorAvailability)
        .orderBy(asc(vendorAvailability.date));

    const saved = await run(
      saveVendorCalendar(
        "org_calendar",
        days.map((date) => ({ date, status: "available" as const })),
      ),
    );
    expect(saved.days).toHaveLength(200);
    const changed = await run(
      saveVendorCalendar("org_calendar", [
        { date: days[0]!, status: "booked" },
        { date: days[1]!, status: null },
        { date: days[2]!, status: "booked", from: null },
        { date: days[3]!, status: null, from: "booked" },
        { date: days[4]!, status: "tentative", from: "available" },
        { date: days[5]!, status: null, from: "available" },
      ]),
    );
    expect(changed.days).toHaveLength(198);
    expect(changed.days.slice(0, 5)).toEqual([
      { date: days[0]!, status: "booked" },
      { date: days[2]!, status: "available" },
      { date: days[3]!, status: "available" },
      { date: days[4]!, status: "tentative" },
      { date: days[6]!, status: "available" },
    ]);
    expect(await stored()).toEqual(changed.days);
  });

  describe("upsertListingForOrg, one save beside another", () => {
    const body = (name: string, categories: string[]) => ({
      name,
      description: null,
      email: null,
      phone: null,
      website: null,
      instagram: null,
      locationText: null,
      priceBand: null,
      priceMinMinor: null,
      priceMaxMinor: null,
      categories,
    });
    const save = (on: Db, org: string, name: string, categories: string[]) =>
      createDirectoryService()
        .upsertListingForOrg(org, body(name, categories))
        .pipe(Effect.provideService(DbService, on));
    const storedFor = async (org: string) => {
      const rows = await db
        .select({ id: directoryVendors.id, name: directoryVendors.name })
        .from(directoryVendors)
        .where(eq(directoryVendors.ownerOrgId, org));
      const categories = await db
        .select({ category: directoryVendorCategories.category })
        .from(directoryVendorCategories)
        .innerJoin(
          directoryVendors,
          eq(directoryVendors.id, directoryVendorCategories.directoryVendorId),
        )
        .where(eq(directoryVendors.ownerOrgId, org));
      return { rows, categories: categories.map((r) => r.category).toSorted() };
    };

    it("makes one listing of an organisation's two first saves at once", async () => {
      const { raced, reached } = twoAtTheBatch();

      const saved = await Promise.all([
        Effect.runPromise(save(raced, "org_two_saves", "First", ["florals"])),
        Effect.runPromise(save(raced, "org_two_saves", "Second", ["florals"])),
      ]);

      expect(reached()).toBe(2);
      const { rows, categories } = await storedFor("org_two_saves");
      expect(rows).toHaveLength(1);
      expect(saved.map((listing) => listing.id)).toEqual([rows[0]!.id, rows[0]!.id]);
      expect(categories).toEqual(["florals"]);
    });

    it("keeps one save's details with that save's categories", async () => {
      await Effect.runPromise(save(db, "org_whole_save", "Start", ["cake"]));
      const held = batching(async () => {
        await Effect.runPromise(save(db, "org_whole_save", "Florist", ["florals"]));
      });

      await Effect.runPromise(save(held, "org_whole_save", "Venue", ["venue"]));

      const { rows, categories } = await storedFor("org_whole_save");
      expect({ name: rows[0]!.name, categories }).toEqual({
        name: "Venue",
        categories: ["venue"],
      });
    });

    it("writes nothing of a save whose categories fail, first save or update", async () => {
      const { id } = await Effect.runPromise(save(db, "org_failed_save", "Kept", ["venue"]));
      await d1
        .prepare(
          "CREATE TRIGGER fail_listing_category BEFORE INSERT ON directory_vendor_categories BEGIN SELECT RAISE(ABORT, 'boom'); END",
        )
        .run();
      try {
        const first = await Effect.runPromiseExit(save(db, "org_never_saved", "Never", ["cake"]));
        const update = await Effect.runPromiseExit(save(db, "org_failed_save", "Never", ["cake"]));

        expect([Exit.isFailure(first), Exit.isFailure(update)]).toEqual([true, true]);
        expect(await storedFor("org_never_saved")).toEqual({ rows: [], categories: [] });
        expect(await storedFor("org_failed_save")).toEqual({
          rows: [{ id, name: "Kept" }],
          categories: ["venue"],
        });
      } finally {
        await d1.prepare("DROP TRIGGER IF EXISTS fail_listing_category").run();
      }
    });
  });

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
      expect(second.createdAt).toBe(Math.floor(first.createdAt / 1000) * 1000);
      expect(second.categories).toEqual(["cake", "venue"]);
      const stored = await db
        .select({ category: directoryVendorCategories.category })
        .from(directoryVendorCategories)
        .where(eq(directoryVendorCategories.directoryVendorId, second.id));
      expect(stored.map((r) => r.category).toSorted()).toEqual(second.categories);

      const repeated = await run(
        directory.upsertListingForOrg("org_upsert", {
          ...body,
          categories: ["florals", "cake", "florals"],
        }),
      );
      expect(repeated.categories).toEqual(["cake", "florals"]);
      const after = await db
        .select({ category: directoryVendorCategories.category })
        .from(directoryVendorCategories)
        .where(eq(directoryVendorCategories.directoryVendorId, second.id));
      expect(after.map((r) => r.category).toSorted()).toEqual(["cake", "florals"]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "the retention sweep dates each gift summary notice from its cohort read",
    async () => {
      await db
        .update(events)
        .set({ startAt: "2025-03-01T10:00:00+11:00", endAt: "2025-03-01T12:00:00+11:00" })
        .where(eq(events.id, EVENT_A));
      await db
        .update(events)
        .set({ startAt: "2025-04-20T10:00:00+11:00", endAt: "" })
        .where(eq(events.id, EVENT_B));
      const stamp = Temporal.Instant.from("2025-04-21T00:00:00.000Z");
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
          Temporal.Instant.from("2026-06-17T04:00:00.000Z"),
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
      const n = 101;
      const stamp = Temporal.Instant.from("2025-01-01T00:00:00.000Z");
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

      await run(
        retentionService.sweepExpiredGuestData(Temporal.Instant.from("2026-06-17T04:00:00.000Z")),
      );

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
        .set({ startAt: "2025-06-01T10:00:00+11:00", endAt: "2025-06-01T12:00:00+11:00" })
        .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID));
      const stamp = Temporal.Instant.from("2025-06-02T00:00:00.000Z");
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
      const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
      const summary = async () =>
        (
          await db
            .select({ json: registrySettings.giftSummaryJson })
            .from(registrySettings)
            .where(eq(registrySettings.weddingId, BOOTSTRAP_WEDDING_ID))
        )[0]?.json ?? null;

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
        await d1.prepare("DROP TRIGGER IF EXISTS fail_family_delete").run();
      }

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
      const stamp = Temporal.Instant.from("2026-01-01T00:00:00.000Z");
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
      const saved = await run(
        registryService.updateSettings(BOOTSTRAP_WEDDING_ID, { headline: "Ours" }, PAYING_SITE),
      );
      expect(saved.moneyGiftsBlockedBy).toBe("currency_mismatch");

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
      const n = MAX_LISTED_GIFTS_PER_SWEEP / GIFT_SUMMARY_MAX_LISTED;
      const stamp = Temporal.Instant.from("2025-06-02T00:00:00.000Z");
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
          ids.map((id) => ({
            weddingId: id,
            published: true,
            createdAt: stamp,
            updatedAt: stamp,
          })),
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
              createdAt: Temporal.Instant.fromEpochMilliseconds(
                stamp.epochMilliseconds + g * 1_000,
              ),
              updatedAt: stamp,
            })),
          ),
        ),
      );
      const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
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
        await d1.prepare("DROP TRIGGER IF EXISTS fail_last_summary").run();
      }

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
    await db
      .update(events)
      .set({ startAt: "2026-06-01T10:00:00+00:00", endAt: "2026-06-01T11:00:00+00:00" })
      .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID));
    const stamp = Temporal.Instant.from("2023-01-01T00:00:00.000Z");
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
      await run(
        retentionService.sweepExpiredGuestData(Temporal.Instant.from("2026-06-17T04:00:00.000Z")),
      ),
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
      await db
        .update(events)
        .set({ startAt: "2025-05-01T10:00:00+11:00", endAt: "2025-05-01T12:00:00+11:00" })
        .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID));
      const stamp = Temporal.Instant.from("2025-05-02T00:00:00.000Z");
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

      await d1
        .prepare(
          "CREATE TRIGGER fail_summary_write BEFORE UPDATE OF gift_summary_json ON registry_settings BEGIN SELECT RAISE(ABORT, 'boom'); END",
        )
        .run();
      try {
        const exit = await run(
          Effect.exit(
            retentionService.sweepExpiredGuestData(
              Temporal.Instant.from("2026-06-17T04:00:00.000Z"),
            ),
          ),
        );
        expect(Exit.isSuccess(exit)).toBe(true);
        expect(await householdsOf(BOOTSTRAP_WEDDING_ID)).toEqual([]);
        expect(await summaryOf(BOOTSTRAP_WEDDING_ID)).toBeNull();
        expect(await householdsOf(inside)).toHaveLength(1);
        expect(await summaryOf(inside)).toBeNull();
      } finally {
        await d1.prepare("DROP TRIGGER IF EXISTS fail_summary_write").run();
      }
    },
    MF_TIMEOUT_MS,
  );

  it(
    "the retention sweep reaches every expired wedding across runs, past its per-run cap",
    async () => {
      await db
        .update(events)
        .set({ startAt: "2026-06-01T10:00:00+00:00", endAt: "2026-06-01T11:00:00+00:00" })
        .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID));
      const n = MAX_WEDDINGS_PER_SWEEP + 1;
      const stamp = Temporal.Instant.from("2023-01-01T00:00:00.000Z");
      const day = 24 * 60 * 60 * 1000;
      const ids = Array.from({ length: n }, (_, i) => `wed_d1_cap_${String(i).padStart(3, "0")}`);
      const dateOf = (i: number) =>
        epochMillisecondsToIso(stamp.epochMilliseconds + i * day).slice(0, 10);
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
      const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
      const householdsLeft = async () =>
        (
          await db
            .select({ weddingId: families.weddingId })
            .from(families)
            .where(inArray(families.weddingId, jsonEachIn(ids)))
        ).map((r) => r.weddingId);

      await run(retentionService.sweepExpiredGuestData(now));
      expect(await householdsLeft()).toEqual([ids[n - 1]]);

      await run(retentionService.sweepExpiredGuestData(now));
      expect(await householdsLeft()).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "the retention sweep keeps and counts weddings whose event Start is not a date, or that have no events, until three years after their creation",
    async () => {
      await db
        .update(events)
        .set({ startAt: "2026-06-01T10:00:00+00:00", endAt: "2026-06-01T11:00:00+00:00" })
        .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID));
      const recent = Temporal.Instant.from("2024-01-01T00:00:00.000Z");
      const old = Temporal.Instant.from("2023-01-01T00:00:00.000Z");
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
        .set({ createdAt: sql`${old.epochMilliseconds}` })
        .where(eq(weddings.id, "wed_d1_none_ms"));

      const logs = await captureLogs(() =>
        run(
          retentionService.sweepExpiredGuestData(Temporal.Instant.from("2026-06-17T04:00:00.000Z")),
        ),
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
        rsvpService.recordReply({
          guestId: GUEST_1,
          eventId: EVENT_A,
          status: "attending",
          dietary: "No nuts",
          dietaryPresets: [],
          dietaryConsent: true,
        }),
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
          plusOne: false,
        });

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
        await d1.prepare("DROP TRIGGER IF EXISTS fail_change_log").run();
      }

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
      expect(stored.dietary).toBe("");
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
      const now = Temporal.Now.instant();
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

      const [{ n }] = await db.select({ n: count() }).from(guests);
      expect(n).toBe(BASE_GUEST_CAP);
      expect(outcomes.toSorted()).toEqual(["CapacityExceeded", "created"]);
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
      const [{ total }] = await db.select({ total: count() }).from(guestEvents);
      expect(total).toBe(3 + links.length);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "an import's batch rolls back over D1 when a plus-one named after its cap check takes the last place",
    async () => {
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
      expect(await db.select().from(families).where(eq(families.id, "fam_late"))).toHaveLength(0);
      const named = await db.select().from(guests).where(eq(guests.plusOneOfGuestId, GUEST_1));
      expect(named).toHaveLength(1);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "an import's batch rolls back over D1 when a guest names another wedding's household",
    async () => {
      const now = Temporal.Now.instant();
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
      expect(await db.select().from(families).where(eq(families.id, "fam_mine"))).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "every D1 batch of an import's guests checks the cap at its end, not only the last",
    async () => {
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

  describe("unique conflicts over D1", () => {
    it(
      "a second link for a seat, or for an account already seated, is AccountLinkConflict",
      async () => {
        const link = (guestId: string, osnAccountId: string) =>
          accountLinkService.link({
            signIn: null,
            confirmed: true,
            emailNoticeVersion: null,
            familyId: FAMILY_ID,
            guestId,
            osnAccountId,
            osnProfileId: `usr_${osnAccountId}`,
          });
        await run(link(GUEST_1, "acc_1"));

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
      "a start that loses the insert to another press's answers processing and leaves one row",
      async () => {
        const { binding, calls } = fakeBillingBinding({
          products: async () => ({
            ok: true,
            products: [
              {
                productId: "wedding_gold",
                name: "Gold",
                currency: "AUD",
                unitAmount: 7900,
                available: true,
              },
            ],
          }),
          purchase: async ({ reference }) => {
            const now = Temporal.Now.instant();
            await db.insert(weddingUpgradePurchases).values({
              id: "upg_rival",
              weddingId: BOOTSTRAP_WEDDING_ID,
              entitlement: "gold",
              fromTier: "ivory",
              checkoutSessionId: "cs_rival",
              createdByOsnProfileId: "usr_test",
              createdAt: now,
              updatedAt: now,
            });
            return {
              ok: true,
              sessionId: `cs_${reference}`,
              url: `https://checkout.stripe.com/c/pay/cs_${reference}`,
              reused: false,
              expiresAt: now.epochMilliseconds + 60_000,
            };
          },
        });
        const shop = createUpgradeShop({
          purchases: createPurchaseClient(binding),
          settler: createPurchaseSettler({ purchases: createPurchaseClient(binding) }),
        });

        const error = await run(
          shop
            .startPurchase({
              weddingId: BOOTSTRAP_WEDDING_ID,
              tier: "gold",
              actorProfileId: "usr_test",
              successUrlFor: () => "https://host.test/",
              cancelUrl: "https://host.test/",
              selling: true,
            })
            .pipe(Effect.flip),
        );

        expect(error).toMatchObject({ _tag: "UpgradeConflict", reason: "processing" });
        expect(calls.map(({ method }) => method)).toEqual(["products", "purchase"]);
        const held = await db
          .select({
            id: weddingUpgradePurchases.id,
            status: weddingUpgradePurchases.status,
            holder: weddingUpgradePurchases.paymentHolder,
          })
          .from(weddingUpgradePurchases)
          .where(eq(weddingUpgradePurchases.weddingId, BOOTSTRAP_WEDDING_ID));
        expect(held).toEqual([{ id: "upg_rival", status: "pending", holder: "billing_worker" }]);
      },
      MF_TIMEOUT_MS,
    );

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

    it("two adds at once make one budget line, and it outlives its vendor with its payment", async () => {
      const vendor = await run(
        vendorsService.create({
          weddingId: BOOTSTRAP_WEDDING_ID,
          name: "Bower & Bloom",
          category: "florals",
          contactName: null,
          email: null,
          phone: null,
          notes: null,
          quotedMinor: 480_000,
        }),
      );
      const add = () =>
        run(budgetService.addVendorLine({ weddingId: BOOTSTRAP_WEDDING_ID, vendorId: vendor.id }));
      const both = await Promise.all([add(), add()]);
      expect(both.filter((answer) => answer.created)).toHaveLength(1);
      expect(both[0].item.id).toBe(both[1].item.id);
      const itemId = both[0].item.id;
      await run(
        budgetService.addPayment({
          weddingId: BOOTSTRAP_WEDDING_ID,
          itemId,
          label: "Deposit",
          amountMinor: 100_000,
          dueAt: null,
        }),
      );

      await run(vendorsService.remove(BOOTSTRAP_WEDDING_ID, vendor.id));

      const held = await run(budgetService.get(BOOTSTRAP_WEDDING_ID));
      expect(held.items.filter((item) => item.id === itemId)).toMatchObject([
        { vendorId: null, quotedMinor: 480_000 },
      ]);
      expect(held.payments.filter((payment) => payment.budgetItemId === itemId)).toHaveLength(1);
    });

    it("two bookings of one venue at once make one line and one tick, and one Undo takes both back", async () => {
      const hall = await run(
        vendorsService.create({
          weddingId: BOOTSTRAP_WEDDING_ID,
          name: "Rosewood Hall",
          category: "venue",
          status: "quoted",
          contactName: null,
          email: null,
          phone: null,
          notes: null,
          quotedMinor: 900_000,
        }),
      );
      await run(
        taskTemplatesService.apply({
          weddingId: BOOTSTRAP_WEDDING_ID,
          templateId: "starter",
          keys: ["book-venues"],
        }),
      );
      const held = async () => ({
        lines: (await run(budgetService.get(BOOTSTRAP_WEDDING_ID))).items
          .filter((item) => item.vendorId === hall.id)
          .map((item) => item.quotedMinor),
        done: (await run(tasksService.list(BOOTSTRAP_WEDDING_ID)))
          .filter((task) => task.status === "done")
          .map((task) => task.templateItem),
      });
      const before = await held();
      const book = () =>
        run(
          bookingService.book({
            weddingId: BOOTSTRAP_WEDDING_ID,
            vendorId: hall.id,
            quotedMinor: 900_000,
          }),
        );

      const both = await Promise.all([book(), book()]);
      expect(both.map((answer) => answer.booked).toSorted()).toEqual([false, true]);
      expect(await held()).toEqual({
        lines: [900_000],
        done: [...before.done, "book-venues"],
      });

      const receipt = both.find((answer) => answer.undo)!.undo!;
      const undone = await run(
        bookingService.unbook({ weddingId: BOOTSTRAP_WEDDING_ID, vendorId: hall.id, receipt }),
      );
      expect([undone.vendor.status, undone.kept]).toEqual(["quoted", []]);
      expect(await held()).toEqual(before);
    });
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
        createdAt: Temporal.Now.instant(),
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
          await d1.prepare("DROP TRIGGER IF EXISTS fail_tier_update").run();
        }
      },
      MF_TIMEOUT_MS,
    );

    it(
      "two weddings racing for a code's last use: one is raised, the other refused",
      async () => {
        const now = Temporal.Now.instant();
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

      const { rsvps: rows } = await run(
        rsvpService.submitRsvpsAndList(
          [
            {
              guestId: samId,
              eventId: EVENT_A,
              status: "attending",
              ...dietary,
              consentSource: "inviter_attested",
              consentVersion: PLUS_ONE_RSVP_ATTESTATION.version,
            },
            {
              guestId: GUEST_2,
              eventId: EVENT_A,
              status: "attending",
              ...dietary,
              consentSource: "organiser_attested",
              consentVersion: ORGANISER_RSVP_ATTESTATION.version,
            },
          ],
          FAMILY_ID,
        ),
      );
      const sam = rows.find((r) => r.guestId === samId);
      expect(sam?.consentCurrent).toBe(true);
      expect(rows.find((r) => r.guestId === GUEST_2)?.consentCurrent).toBe(false);
      expect(Object.keys(sam ?? {}).toSorted()).toEqual(
        [
          "consentCurrent",
          "dietary",
          "dietaryPresets",
          "eventId",
          "guestId",
          "status",
          "submittedBy",
        ].toSorted(),
      );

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

  async function plusOneRenamedSinceRead(): Promise<string> {
    await db.update(guests).set({ plusOneAllowed: true }).where(eq(guests.id, GUEST_1));
    const named = await run(
      plusOneService.save(FAMILY_ID, GUEST_1, { firstName: "Sam", lastName: "" }),
    );
    await run(plusOneService.save(FAMILY_ID, GUEST_1, { firstName: "Alex", lastName: "" }));
    return named.plusOne.guestId;
  }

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

      const refused = await run(Effect.flip(save("Sam", "attending")));
      expect(refused._tag).toBe("PlusOneChanged");
      expect(await db.select().from(rsvps)).toEqual([]);
      expect(await replyChanges()).toEqual([]);

      await run(save("Alex", "attending"));
      expect(await db.select({ guestId: rsvps.guestId }).from(rsvps)).toHaveLength(2);
      expect(await replyChanges()).toHaveLength(2);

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
      const now = Temporal.Now.instant();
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
        retentionService.sweepExpiredGuestData(Temporal.Instant.from("2026-06-17T04:00:00.000Z")),
      );
      expect(deleted).toBe(3);
      expect(await db.select().from(guests)).toEqual([]);
    },
    MF_TIMEOUT_MS,
  );

  async function seedPlusOneOnD1(
    id: string,
    inviterId: string,
    name: { firstName: string; lastName: string },
  ): Promise<void> {
    const now = Temporal.Now.instant();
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

  it("the chunked sweeps drain more than one chunk over D1, counting each row once and reaping the deleted rows' sheets", async () => {
    const due = SWEEP_CHUNK_ROWS + 1;
    const now = Temporal.Instant.from("2026-07-30T04:00:00.000Z");
    const numbers = sql.raw(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${due})`,
    );
    await db.run(
      sql`${numbers} INSERT INTO sessions (id, family_id, token, expires_at, created_at) SELECT 'ses_' || i, ${FAMILY_ID}, 'token_' || i, 1, 1 FROM n`,
    );
    await db.run(
      sql`${numbers} INSERT INTO imports (id, wedding_id, uploaded_at, format, events_r2_key, guests_r2_key, summary, status) SELECT 'imp_' || i, ${BOOTSTRAP_WEDDING_ID}, 1, 'csv', 'e_' || i, 'g_' || i, '{}', 'preview' FROM n`,
    );
    await db.run(
      sql`INSERT INTO imports (id, wedding_id, uploaded_at, format, events_r2_key, guests_r2_key, summary, status) VALUES ('imp_kept', ${BOOTSTRAP_WEDDING_ID}, 1, 'csv', 'e_kept', 'g_kept', '{}', 'applied')`,
    );
    const reaped: string[] = [];

    expect(await run(sessionService.sweepExpired(now))).toBe(due);
    expect(
      await run(
        maintenanceSweeps.sweepStalePreviews(now, {
          sheets: { delete: (keys) => void reaped.push(...[keys].flat()) },
        }),
      ),
    ).toBe(due);

    expect(await db.all<{ n: number }>(sql`SELECT count(*) AS n FROM sessions`)).toEqual([
      { n: 0 },
    ]);
    expect(await db.select({ id: imports.id }).from(imports)).toEqual([{ id: "imp_kept" }]);
    expect(reaped.toSorted()).toEqual(
      Array.from({ length: due }, (_, i) => [`e_${i + 1}`, `g_${i + 1}`])
        .flat()
        .toSorted(),
    );
  });

  it(
    "sets and reads the invite's section switches over async D1",
    async () => {
      await db.delete(weddingInviteCustomisations);
      expect((await run(inviteService.getForWeddingId(BOOTSTRAP_WEDDING_ID))).visibility).toEqual({
        hero: true,
        story: true,
        faq: true,
        footer: true,
      });

      const inserted = await run(
        inviteService.setVisibility(BOOTSTRAP_WEDDING_ID, "w", { story: false }),
      );
      expect(inserted.visibility).toEqual({ hero: true, story: false, faq: true, footer: true });
      const updated = await run(
        inviteService.setVisibility(BOOTSTRAP_WEDDING_ID, "w", { footer: false }),
      );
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
      const stamp = Temporal.Now.instant();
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
      const stamp = Temporal.Now.instant();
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

      const [raw] = await db.all<{ created_at: number }>(
        sql`SELECT created_at FROM wedding_faqs WHERE id = ${a.id}`,
      );
      expect(
        Math.abs(raw!.created_at - Temporal.Now.instant().epochMilliseconds / 1000),
      ).toBeLessThan(60);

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

      const on = await run(claimService.lookup(PUBLIC_ID));
      expect(on.faq).toEqual({
        visible: true,
        entries: [
          { question: "Are children invited?", answer: "To the ceremony." },
          { question: "Parking?", answer: "Yes." },
        ],
      });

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
        expect(files).toContain(MIGRATION_SEATING_FLOOR);
        const gifts = async () =>
          (await chainD1.prepare("SELECT * FROM registry_contributions ORDER BY id").all()).results;
        for (const file of files) {
          const currencyRebuild = file === MIGRATION_CONTRIBUTION_CURRENCY;
          const giftAccount = file === MIGRATION_GIFT_ACCOUNT;
          const seatingFloor = file === MIGRATION_SEATING_FLOOR;
          if (giftAccount) {
            await chainD1
              .prepare(
                "INSERT INTO registry_settings (wedding_id, stripe_account_id, stripe_account_type, created_at, updated_at) VALUES ('wed_c', 'acct_c', 'standard', 1, 1)",
              )
              .run();
          }
          let before: Record<string, unknown>[] = [];
          if (currencyRebuild) {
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
          if (seatingFloor) {
            for (const stmt of [
              "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed_sf1', 'sf1', 'SF1', 1, 1), ('wed_sf2', 'sf2', 'SF2', 1, 1)",
              "INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone, sort_order) VALUES ('evt_sf1', 'wed_sf1', 'r', 'R', '', '', 'UTC', 0), ('evt_sf2', 'wed_sf2', 'r', 'R', '', '', 'UTC', 0)",
              "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_sf_zed', 'wed_sf1', 'SF-ZED', 'Zed', 1, 1), ('fam_sf_abe', 'wed_sf1', 'SF-ABE', 'Abe', 1, 1), ('fam_sf_kay', 'wed_sf2', 'SF-KAY', 'Kay', 1, 1)",
              "INSERT INTO guests (id, family_id, first_name, last_name, sort_order, created_at, updated_at) VALUES ('g_sf_zed', 'fam_sf_zed', 'Z', '', 0, 1, 1), ('g_sf_abe1', 'fam_sf_abe', 'A', '', 0, 1, 1), ('g_sf_abe2', 'fam_sf_abe', 'B', '', 1, 1, 1), ('g_sf_kay1', 'fam_sf_kay', 'K', '', 0, 1, 1), ('g_sf_kay2', 'fam_sf_kay', 'L', '', 1, 1, 1)",
              "INSERT INTO guest_events (guest_id, event_id) VALUES ('g_sf_zed', 'evt_sf1'), ('g_sf_abe1', 'evt_sf1'), ('g_sf_abe2', 'evt_sf1'), ('g_sf_kay1', 'evt_sf2'), ('g_sf_kay2', 'evt_sf2')",
              "INSERT INTO seating_tables (id, wedding_id, event_id, name, capacity, sort_order, created_at, updated_at) VALUES ('stb_sf1', 'wed_sf1', 'evt_sf1', 'T', 2, 0, 1, 1)",
              "INSERT INTO seating_tables (id, wedding_id, event_id, name, capacity, sort_order, created_at, updated_at) VALUES ('stb_sf2', 'wed_sf2', 'evt_sf2', 'T', 4, 0, 1, 1)",
              "INSERT INTO seating_assignments (table_id, event_id, guest_id, created_at) VALUES ('stb_sf1', 'evt_sf1', 'g_sf_zed', 1), ('stb_sf1', 'evt_sf1', 'g_sf_abe2', 1), ('stb_sf1', 'evt_sf1', 'g_sf_abe1', 1), ('stb_sf2', 'evt_sf2', 'g_sf_kay2', 1), ('stb_sf2', 'evt_sf2', 'g_sf_kay1', 1)",
            ]) {
              await chainD1.prepare(stmt).run();
            }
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
          if (seatingFloor) {
            const chairs = await chainD1
              .prepare(
                "SELECT guest_id, seat FROM seating_assignments WHERE guest_id LIKE 'g_sf_%' ORDER BY guest_id",
              )
              .all();
            expect(chairs.results).toEqual([
              { guest_id: "g_sf_abe1", seat: 0 },
              { guest_id: "g_sf_abe2", seat: 1 },
              { guest_id: "g_sf_kay1", seat: 0 },
              { guest_id: "g_sf_kay2", seat: 1 },
              { guest_id: "g_sf_zed", seat: null },
            ]);
            let refusal = "accepted";
            try {
              await chainD1
                .prepare("UPDATE seating_assignments SET seat = 0 WHERE guest_id = 'g_sf_abe2'")
                .run();
            } catch (error) {
              refusal = String(error);
            }
            expect(refusal).toContain("seating chair is taken");
            for (const stmt of [
              "DELETE FROM seating_assignments WHERE guest_id LIKE 'g_sf_%'",
              "DELETE FROM weddings WHERE id IN ('wed_sf1', 'wed_sf2')",
            ]) {
              await chainD1.prepare(stmt).run();
            }
          }
        }

        const after = listMigrations(MIGRATIONS_DIR).slice(1);
        for (const file of after) {
          for (const stmt of fileStatements(file, MIGRATIONS_DIR)) {
            await chainD1.prepare(stmt).run();
          }
        }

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

        const chainDb = createD1Db(createSessionRoutedClient(chainD1, "fetch"));
        const stamp = Temporal.Now.instant();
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
        for (const stmt of [
          "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed_h1', 'h1', 'H1', 1, 1), ('wed_h2', 'h2', 'H2', 1, 1)",
          "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES ('whost_h1_owner', 'wed_h1', 'usr_h1', 'usr_h1', 'owner', 1), ('whost_h1_ed', 'wed_h1', 'usr_ed', 'usr_h1', 'editor', 1), ('whost_h2_owner', 'wed_h2', 'usr_h2', 'usr_h2', 'owner', 1)",
          "INSERT INTO tasks (id, wedding_id, title, timeframe_bucket, created_at, assigned_host_id) VALUES ('tsk_ed', 'wed_h1', 'Book the venue', '12m', 1, 'whost_h1_ed'), ('tsk_none', 'wed_h1', 'Send thanks', 'after', 1, NULL), ('tsk_stray', 'wed_h1', 'Order the cake', '3m', 1, 'whost_h2_owner'), ('tsk_h2', 'wed_h2', 'Pick the music', '6m', 1, 'whost_h2_owner')",
        ]) {
          await chainD1.prepare(stmt).run();
        }
        const tasksBefore = await chainD1.prepare("SELECT * FROM tasks ORDER BY id").all();

        const before = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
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
        expect((await chainD1.prepare("SELECT * FROM tasks ORDER BY id").all()).results).toEqual(
          tasksBefore.results,
        );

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

      await run(rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, "usr_test", false));
      const removal = await Effect.runPromiseExit(
        hostsService
          .remove({ weddingId: BOOTSTRAP_WEDDING_ID, osnProfileId: "usr_test", aiExpected: false })
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(removal) && Cause.squash(removal.cause)).toMatchObject({
        _tag: "LastOwner",
      });
      expect(await seatRole("usr_test")).toBe("owner");
      expect(
        await db.select().from(hostRsvpNotices).where(eq(hostRsvpNotices.osnProfileId, "usr_test")),
      ).toHaveLength(1);

      await run(rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, "usr_second", false));
      expect(
        await run(
          hostsService.remove({
            weddingId: BOOTSTRAP_WEDDING_ID,
            osnProfileId: "usr_second",
            aiExpected: false,
          }),
        ),
      ).toMatchObject({ removed: { role: "editor", addedByOsnProfileId: "usr_test" } });
      expect(await seatRole("usr_second")).toBeUndefined();
      expect(
        await db
          .select()
          .from(hostRsvpNotices)
          .where(eq(hostRsvpNotices.osnProfileId, "usr_second")),
      ).toHaveLength(0);

      const seated = await db
        .select({ id: weddingHosts.id })
        .from(weddingHosts)
        .where(eq(weddingHosts.weddingId, BOOTSTRAP_WEDDING_ID));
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
      const now = Temporal.Now.instant();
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
      expect(mine.people).toEqual([
        { hostId: "whost_rs_helper", osnProfileId: "usr_rs_helper", holds: true },
      ]);

      await db.insert(weddingHosts).values(
        ["mentioned", "bystander"].map((name) => ({
          id: `whost_rs_${name}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId: `usr_rs_${name}`,
          addedByOsnProfileId: "usr_test",
          role: "editor" as const,
          createdAt: now,
        })),
      );
      await db
        .update(tasks)
        .set({ notes: "From @[whost_rs_mentioned]" })
        .where(eq(tasks.id, "tsk_rs_rings"));
      const withMention = await run(
        runSheetService.read({
          weddingId: BOOTSTRAP_WEDDING_ID,
          scope: "own",
          viewerHostId: "whost_rs_helper",
        }),
      );
      expect(withMention.people).toEqual([
        { hostId: "whost_rs_helper", osnProfileId: "usr_rs_helper", holds: true },
        { hostId: "whost_rs_mentioned", osnProfileId: "usr_rs_mentioned", holds: false },
      ]);

      const file = await run(
        runSheetExportService.csv({
          weddingId: BOOTSTRAP_WEDDING_ID,
          scope: "own",
          viewerHostId: "whost_rs_helper",
          output: "csv",
        }),
      );
      expect(file.cut).toBe(false);
      expect(
        parseCsv(file.csv)
          .slice(2)
          .map((row) => `${row[0]} ${row[4]}`),
      ).toEqual([
        "2099-06-20 14:30 Bring the rings",
        "2099-06-20 15:00 RS Ceremony",
        "2099-06-20 15:05 Processional",
        "2099-06-20 15:20 Vows",
      ]);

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
      expect(await scopeExit("usr_helper")).toMatchObject({
        _tag: "Success",
        value: { role: "helper", runSheetScope: "full", changed: false },
      });

      expect((await setRole("helper")).runSheetScope).toBe("full");
      expect(await storedScope("usr_helper")).toBe("full");
      await setRole("viewer");
      expect(await storedScope("usr_helper")).toBe("own");
      expect((await setRole("helper")).runSheetScope).toBe("own");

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
      const changes = Array.from({ length: 200 }, (_, i) => ({
        guestId: `g_${i}`,
        eventId: EVENT_A,
        kind: "reply_new" as const,
      }));
      await db.run(
        sql`INSERT INTO guests (id, family_id, first_name, sort_order, created_at, updated_at) SELECT value ->> '$.guestId', ${FAMILY_ID}, 'Mate', 10 + key, unixepoch(), unixepoch() FROM json_each(${JSON.stringify(changes)})`,
      );
      const { rsvps: rows } = await run(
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
      const logged = await db
        .select({ guestId: rsvpChanges.guestId, familyId: rsvpChanges.familyId })
        .from(rsvpChanges)
        .orderBy(asc(rsvpChanges.seq));
      expect(logged).toEqual(changes.map(({ guestId }) => ({ guestId, familyId: FAMILY_ID })));
    },
    MF_TIMEOUT_MS,
  );

  it(
    "reads the card's summary and the table's rows from real changes",
    async () => {
      const at = Temporal.Instant.from("2026-09-20T10:00:00Z");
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
      expect(feed.items[0]!.at).toBe(epochMillisecondsToIso(at.epochMilliseconds));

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
      await db
        .insert(weddingHosts)
        .values({ ...ownerSeat(BOOTSTRAP_WEDDING_ID, "usr_a"), role: "editor" });
      await db.insert(rsvpChanges).values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: FAMILY_ID,
        guestId: GUEST_1,
        eventId: EVENT_A,
        kind: "reply_new",
        createdAt: Temporal.Now.instant(),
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
        createdAt: Temporal.Now.instant(),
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
              restoreStop: { bucket: undefined, deployed: false },
            })
            .pipe(Effect.provideService(DbService, db), Effect.provide(layer)),
        );
      expect((await digest()).sent).toBe(1);
      expect(sent.map((s) => s.to)).toEqual(["usr_test@example.test"]);
      expect((await digest()).sent).toBe(0);
      const [notice] = await db.select().from(hostRsvpNotices);
      expect(notice).toMatchObject({ osnProfileId: "usr_test", digestEnabled: true, seenSeq: 0 });
    },
    MF_TIMEOUT_MS,
  );

  it("stops a digest from a link only while the link's seat and generation are the digest's", async () => {
    await db
      .insert(weddingHosts)
      .values({ ...ownerSeat(BOOTSTRAP_WEDDING_ID, "usr_a"), id: "whost_a", role: "editor" });
    const target = {
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: "usr_a",
      seatId: "whost_a",
      generation: 0,
    };
    const press = (link: Partial<DigestStopTarget>) =>
      run(rsvpDigestService.stop({ ...target, ...link }));
    const notice = async () =>
      (await db.select().from(hostRsvpNotices).where(eq(hostRsvpNotices.osnProfileId, "usr_a")))[0];

    expect(await press({ seatId: "whost_other" })).toBe(false);
    expect(await press({ generation: 1 })).toBe(false);
    expect(await notice()).toBeUndefined();

    expect(await press({ seatId: null })).toBe(true);
    expect(await notice()).toMatchObject({ digestEnabled: false, digestGeneration: 0 });
    expect(await press({})).toBe(false);

    await run(rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, "usr_a", true));
    const generation = (await notice())!.digestGeneration;
    expect(generation).toBeGreaterThan(0);
    expect(await press({})).toBe(false);
    expect(await notice()).toMatchObject({ digestEnabled: true });
    expect(await press({ generation })).toBe(true);
    expect(await notice()).toMatchObject({ digestEnabled: false, digestGeneration: generation });

    await run(rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, "usr_a", true));
    await db
      .update(weddingHosts)
      .set({ role: "viewer" })
      .where(eq(weddingHosts.osnProfileId, "usr_a"));
    expect(await press({ generation: (await notice())!.digestGeneration })).toBe(false);
  });

  it(
    "soft-deletes and restores through one guarded D1 batch each, refusals included",
    async () => {
      const id = "wed_d1_life";
      for (const statement of fullWeddingStatements(id, { owner: "usr_d1_owner" })) {
        await db.run(statement);
      }
      await db.run(
        sql`UPDATE registry_contributions SET status = 'pending', stripe_checkout_session_id = ${`cs_${id}`}, created_at = ${Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) - 3600} WHERE wedding_id = ${id}`,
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
    "purges a past-window wedding on D1: the real key reads, the cascade, the R2 reap, and the replay holds' writes",
    async () => {
      const gone = "wed_d1_gone";
      const live = "wed_d1_live";
      const dayMs = 24 * 60 * 60 * 1000;
      const eightDaysAgo = Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds - 8 * dayMs,
      );
      for (const statement of [
        ...fullWeddingStatements(gone, { deletedAt: eightDaysAgo }),
        ...fullWeddingStatements(live),
      ]) {
        await db.run(statement);
      }

      const held = "wed_d1_held";
      await db.insert(weddings).values({
        id: held,
        slug: held,
        displayName: held,
        createdAt: eightDaysAgo,
        updatedAt: eightDaysAgo,
        deletedAt: eightDaysAgo,
      });
      await db.insert(weddingHosts).values(ownerSeat(held, "usr_d1_held", eightDaysAgo));
      const sinceMs = Temporal.Now.instant().epochMilliseconds - 6 * dayMs;
      expect(
        await run(
          placeWeddingHolds(sinceMs, Temporal.Now.instant().epochMilliseconds - 5 * dayMs, false),
        ),
      ).toBe(2);
      const holdRow = async (weddingId: string) =>
        (
          await db
            .select({
              key: weddingReplayHolds.key,
              deletedAt: weddingReplayHolds.deletedAt,
              releasedAt: weddingReplayHolds.releasedAt,
            })
            .from(weddingReplayHolds)
            .where(eq(weddingReplayHolds.weddingId, weddingId))
        )[0];
      const bystander = await holdRow(held);
      expect(bystander!.key).toMatch(/^[0-9a-f]{32}$/);

      const nineDaysAgo = Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds - 9 * dayMs,
      );
      await db.update(weddings).set({ deletedAt: nineDaysAgo }).where(eq(weddings.id, gone));
      expect(await run(holdWedding(gone, sinceMs))).toBe(1);
      const moved = await holdRow(gone);
      expect(moved!.deletedAt.epochMilliseconds).toBe(
        Math.floor(nineDaysAgo.epochMilliseconds / 1000) * 1000,
      );
      const subjects = async () =>
        (await run(readWeddingHolds(Temporal.Now.instant().epochMilliseconds)))
          .map((entry) => `${entry.subject}:${entry.reason}`)
          .toSorted();
      expect(await subjects()).toEqual([`${gone}:window_passed`, `${held}:window_passed`]);

      expect(await run(releaseWeddingHolds([moved!.key]))).toBe(1);
      expect(await subjects()).toEqual([`${held}:window_passed`]);
      expect(await run(holdWedding(gone, sinceMs))).toBe(0);
      expect((await holdRow(gone))!.releasedAt).not.toBeNull();
      expect(await holdRow(held)).toEqual(bystander);
      const reaped: string[] = [];
      const bucket = { delete: (keys: string | string[]) => void reaped.push(...[keys].flat()) };
      await db.run(
        sql`UPDATE registry_retired_accounts SET stripe_account_type = 'standard' WHERE wedding_id = ${gone}`,
      );
      const handedBack: string[] = [];

      const result = await run(
        maintenanceSweeps.purgeDeletedWeddings(
          Temporal.Now.instant(),
          { sheets: bucket, assets: bucket },
          {
            deauthorize: (accountId) =>
              Effect.sync(() => {
                handedBack.push(accountId);
              }),
          },
          { aiExpected: false },
        ),
      );
      expect(result.purged).toBe(1);
      expect(result.errors).toBe(0);
      expect(result.replayHeld).toBe(1);
      expect(handedBack).toEqual([`acct_retired_${gone}`]);
      expect(await holdRow(gone)).toBeUndefined();
      expect(await holdRow(held)).toEqual(bystander);

      const keys = fullWeddingKeys(gone);
      expect(reaped.toSorted()).toEqual([...keys.sheets, ...keys.assets].toSorted());
      const remaining = await db
        .select({ id: weddings.id })
        .from(weddings)
        .where(eq(weddings.id, gone));
      expect(remaining).toEqual([]);
      for (const table of WEDDING_CHILD_TABLES) {
        const direct = [
          "guests",
          "guest_events",
          "rsvps",
          "sessions",
          "payments",
          "seating_assignments",
          "rsvp_question_options",
          "rsvp_answers",
          "rsvp_household_answers",
          "guest_mail_waiting",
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
      expect(
        await db.all(sql.raw("SELECT guest_id FROM guest_mail_waiting ORDER BY guest_id")),
      ).toEqual([{ guest_id: `gst_${live}` }]);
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
      const updates = fileStatements(MIGRATION_0073).filter((stmt) => stmt.startsWith("UPDATE"));
      expect(updates).toHaveLength(3);

      const stamp = Temporal.Instant.fromEpochMilliseconds(1_790_000_000_000);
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
      expect(purchase!.updatedAt.epochMilliseconds).toBeGreaterThan(stamp.epochMilliseconds);
    },
    MF_TIMEOUT_MS,
  );

  it("deletes a finished refund record seven years old, once, on D1", async () => {
    const at = Temporal.Instant.from("2040-03-15T04:00:00Z");
    const record = (id: string, status: "refunded" | "refunding", createdAt: string) => ({
      id: `rfd_${id}`,
      purchaseId: `upg_${id}`,
      entitlement: "gold",
      reason: "already_held" as const,
      status,
      createdAt: Temporal.Instant.from(createdAt),
      updatedAt: Temporal.Instant.from(createdAt),
    });
    await db
      .insert(platformRefunds)
      .values([
        record("d1_aged", "refunded", "2033-03-14T04:00:00Z"),
        record("d1_young", "refunded", "2033-04-15T04:00:00Z"),
        record("d1_owed", "refunding", "2000-01-01T00:00:00Z"),
      ]);

    expect(await run(refundRecordSweep.sweepExpiredRefundRecords(at))).toBe(1);
    expect(await run(refundRecordSweep.sweepExpiredRefundRecords(at))).toBe(0);
    const { results } = await d1
      .prepare("SELECT id FROM platform_refunds WHERE id LIKE 'rfd_d1_%' ORDER BY id")
      .all();
    expect(results).toEqual([{ id: "rfd_d1_owed" }, { id: "rfd_d1_young" }]);
  });

  it.each([
    {
      ends: "a grant",
      id: "upg_d1_worker_grant",
      tier: "ivory",
      blocked: "platform_sales",
      call: "completePurchase",
      row: "succeeded",
      after: { tier: "gold", sales: 1, refunds: 0 },
    },
    {
      ends: "a refund claim",
      id: "upg_d1_worker_claim",
      tier: "crimson",
      blocked: "platform_refunds",
      call: "refundPurchase",
      row: "refunding",
      after: { tier: "crimson", sales: 0, refunds: 1 },
    },
  ] as const)(
    "settles a payment the billing Worker holds on D1: $ends is one batch, whole or not at all",
    async ({ id, tier, blocked, call, row, after }) => {
      const now = Temporal.Now.instant();
      const weddingId = `wed_${id}`;
      await db.insert(weddings).values({
        id: weddingId,
        slug: id.replaceAll("_", "-"),
        displayName: "Worker",
        tier,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(weddingUpgradePurchases).values({
        id,
        weddingId,
        entitlement: "gold",
        fromTier: "ivory",
        status: "pending",
        checkoutSessionId: `cs_${id}`,
        createdByOsnProfileId: "usr_test",
        createdAt: now,
        updatedAt: now,
        paymentHolder: "billing_worker",
      });
      const { binding, calls } = fakeBillingBinding({
        purchaseStatus: async ({ reference }) => ({
          ok: true,
          reference,
          productId: "wedding_gold",
          status: "paid",
          acknowledgedStatus: null,
          currency: "AUD",
          amountTotal: 7900,
          amountTax: 718,
          amountRefundedByPerson: 0,
          expiresAt: now.epochMilliseconds,
        }),
        completePurchase: async () => ({ ok: true, status: "completed" }),
        refundPurchase: async () => ({ ok: true, status: "refunding" }),
      });
      const { settle } = createPurchaseSettler({ purchases: createPurchaseClient(binding) });
      const held = async () => {
        const [purchase] = await db
          .select({ status: weddingUpgradePurchases.status })
          .from(weddingUpgradePurchases)
          .where(eq(weddingUpgradePurchases.id, id));
        const sales = await db
          .select({ id: platformSales.id })
          .from(platformSales)
          .where(eq(platformSales.purchaseId, id));
        const refunds = await db
          .select({ id: platformRefunds.id })
          .from(platformRefunds)
          .where(eq(platformRefunds.purchaseId, id));
        return {
          row: purchase?.status,
          tier: await run(tierService.tierOf(weddingId)),
          sales: sales.length,
          refunds: refunds.length,
        };
      };

      await d1
        .prepare(
          `CREATE TRIGGER no_${blocked} BEFORE INSERT ON ${blocked} BEGIN SELECT RAISE(ABORT, 'blocked'); END`,
        )
        .run();
      expect((await run(settle(id))).answer).toBe("retry");
      await d1.prepare(`DROP TRIGGER no_${blocked}`).run();
      expect(await held()).toEqual({ row: "pending", tier, sales: 0, refunds: 0 });
      expect(calls.map(({ method }) => method)).toEqual(["purchaseStatus"]);

      expect((await run(settle(id))).answer).toBe("done");
      expect(await held()).toEqual({ row, ...after });
      expect(calls.at(-1)).toEqual({ method: call, input: { reference: id } });
    },
  );

  const seatSecondOwner = () =>
    db.insert(weddingHosts).values(ownerSeat(BOOTSTRAP_WEDDING_ID, "usr_second"));

  const ownerIds = async () =>
    (
      await db
        .select({ id: weddingHosts.osnProfileId })
        .from(weddingHosts)
        .where(eq(weddingHosts.role, "owner"))
    ).map((r) => r.id);

  const exitOf = <E>(effect: Effect.Effect<unknown, E, DbService>) =>
    Effect.runPromiseExit(effect.pipe(Effect.asVoid, Effect.provideService(DbService, db)));

  it(
    "the payout account's holder keeps their owner seat and RSVP marker, in the batch on D1",
    async () => {
      await seatSecondOwner();
      const now = Temporal.Now.instant();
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
          hostsService.remove({
            weddingId: BOOTSTRAP_WEDDING_ID,
            osnProfileId: "usr_second",
            aiExpected: false,
          }),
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
          exitOf(
            hostsService.remove({
              weddingId: BOOTSTRAP_WEDDING_ID,
              osnProfileId: profile,
              aiExpected: false,
            }),
          ),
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
          hostsService.remove({
            weddingId: BOOTSTRAP_WEDDING_ID,
            osnProfileId: "usr_second",
            aiExpected: false,
          }),
        ),
      ]);
      expect(results.filter(Exit.isSuccess)).toHaveLength(1);
      expect(await ownerIds()).toHaveLength(1);
    },
    MF_TIMEOUT_MS,
  );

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
          aiExpected: false,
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
      const [seeded] = await db
        .select({ id: weddingHosts.id })
        .from(weddingHosts)
        .where(eq(weddingHosts.osnProfileId, "usr_test"));
      const now = Temporal.Now.instant();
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
      const ids = Array.from({ length: 333 }, () => crypto.randomUUID());
      const now = Temporal.Now.instant().epochMilliseconds;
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

      const uploaded = Temporal.Instant.fromEpochMilliseconds(now - RECONCILE_GRACE_MS - 60_000);
      const stored = new Set([...live, ...orphans]);
      const bucket: SheetsBucket = {
        list: () =>
          Promise.resolve({
            objects: [...stored].toSorted().map((key) => ({ key, uploaded: r2Uploaded(uploaded) })),
            truncated: false,
          }),
        delete: (keys) => {
          for (const key of [keys].flat()) stored.delete(key);
          return Promise.resolve();
        },
        head: (key) =>
          Promise.resolve(stored.has(key) ? { key, uploaded: r2Uploaded(uploaded) } : null),
        get: () => Promise.resolve(null),
        put: () => Promise.resolve(),
      };

      expect(
        await run(
          sheetReconcileService.reconcileOrphans(
            bucket,
            Temporal.Instant.fromEpochMilliseconds(now),
          ),
        ),
      ).toBe(1);
      expect([...stored].toSorted()).toEqual(live.toSorted());
    },
    MF_TIMEOUT_MS,
  );

  it(
    "reconciles cire-assets on D1: every invite slot's image is kept, an orphan beside them goes",
    async () => {
      const weddingId = `wed_d1_assets_${crypto.randomUUID()}`;
      const now = Temporal.Now.instant();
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

      const uploaded = Temporal.Instant.fromEpochMilliseconds(
        now.epochMilliseconds - RECONCILE_GRACE_MS - 60_000,
      );
      const stored = new Set([...live, orphan]);
      const bucket: AssetsBucket = {
        list: () =>
          Promise.resolve({
            objects: [...stored].toSorted().map((key) => ({ key, uploaded: r2Uploaded(uploaded) })),
            truncated: false,
          }),
        delete: (keys) => {
          for (const key of [keys].flat()) stored.delete(key);
          return Promise.resolve();
        },
        head: (key) =>
          Promise.resolve(stored.has(key) ? { key, uploaded: r2Uploaded(uploaded) } : null),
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
      sendEmail: () => Effect.succeed("taken"),
      vendorPortalOrigin: "https://vendor.test",
      organiserOrigin: "https://host.test",
    });

    async function enquiry(id: string, listing: string, weddingId: string, s: number) {
      const now = Temporal.Now.instant();
      const [known] = await db.select().from(weddings).where(eq(weddings.id, weddingId));
      if (!known) {
        await db.insert(weddings).values({
          id: weddingId,
          slug: weddingId,
          displayName: `Wedding ${weddingId}`,
          createdAt: now,
          updatedAt: now,
        });
        await db.insert(weddingHosts).values({
          id: `whost_${weddingId}`,
          weddingId,
          osnProfileId: "usr_test",
          addedByOsnProfileId: "usr_maker",
          role: "owner",
          createdAt: now,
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
        lastMessageAt: Temporal.Instant.fromEpochMilliseconds(s * 1000),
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

    it("stores a quote only in the currency the wedding still has, in both rows or neither", async () => {
      const now = Temporal.Now.instant();
      await db.insert(directoryVendors).values({
        id: "dv_quote",
        ownerOrgId: "org_quote",
        name: "Quoting listing",
        createdAt: now,
        updatedAt: now,
      });
      await enquiry("enq_quote", "dv_quote", "wed_quote", 700);
      await db.update(weddings).set({ currency: "JPY" }).where(eq(weddings.id, "wed_quote"));
      await db
        .update(vendorEnquiries)
        .set({ zapChatId: "chat_quote" })
        .where(eq(vendorEnquiries.id, "enq_quote"));
      const [row] = await db
        .select()
        .from(vendorEnquiries)
        .where(eq(vendorEnquiries.id, "enq_quote"));
      const said: string[] = [];
      let gone = false;
      const quoting = createEnquiryService({
        zap: {
          provisionC2bChat: async () => ({ chatId: "chat_quote" }),
          addC2bMember: async () => {},
          sendC2bMessage: async (_chat, message) => {
            if (gone) throw new ZapChatRejected(404, "zap-api returned 404");
            said.push(message.body);
            return { messageId: "msg_quote", createdAt: 0 };
          },
          listC2bMessages: async () => ({ messages: [] }),
        },
        sendEmail: () => Effect.succeed("taken"),
        vendorPortalOrigin: "https://vendor.test",
        organiserOrigin: "https://host.test",
      });
      const quote = (amountMinor: number, currency: string, read = row!) =>
        run(
          quoting
            .quote({
              enquiry: read,
              senderProfileId: "usr_test",
              amountMinor,
              seenMinor: read.quotedMinor,
              coupleEmail: null,
              vendorName: "Quoting listing",
              currency,
            })
            .pipe(
              Effect.map((quoted) => quoted.enquiry.status as string),
              Effect.catchTag("QuoteCurrencyChanged", (e) => Effect.succeed(e.currency)),
              Effect.catchTag("QuoteChanged", (e) => Effect.succeed(e.quotedMinor)),
              Effect.catchTag("ConversationEnded", (e) => Effect.succeed(e._tag)),
            ),
        );
      const stored = async () => {
        const [e] = await db
          .select()
          .from(vendorEnquiries)
          .where(eq(vendorEnquiries.id, "enq_quote"));
        const [v] = await db.select().from(vendors).where(eq(vendors.id, "ven_enq_quote"));
        return [e!.quotedMinor, e!.status, v!.quotedMinor];
      };

      expect(await quote(5_000_000, "AUD")).toBe("JPY");
      expect(await stored()).toEqual([null, "open", null]);
      expect(said).toEqual([]);

      expect(await quote(50_000, "JPY")).toBe("quoted");
      expect(await stored()).toEqual([50_000, "quoted", 50_000]);
      expect(said).toHaveLength(1);

      expect(await quote(60_000, "JPY")).toBe(50_000);
      expect(await stored()).toEqual([50_000, "quoted", 50_000]);
      expect(said).toHaveLength(1);

      gone = true;
      const [quoted] = await db
        .select()
        .from(vendorEnquiries)
        .where(eq(vendorEnquiries.id, "enq_quote"));
      await db.update(vendors).set({ quotedMinor: 40_000 }).where(eq(vendors.id, "ven_enq_quote"));
      expect(await quote(60_000, "JPY", quoted!)).toBe("ConversationEnded");
      expect(await stored()).toEqual([50_000, "quoted", 40_000]);
    });

    it("hands waiting enquiries to their chats, reusing the one its claim returns and emailing only about the one it says had no email", async () => {
      const now = Temporal.Now.instant();
      await db.insert(directoryVendors).values({
        id: "dv_waiting",
        ownerOrgId: "org_waiting",
        name: "Waiting listing",
        email: "waiting@vendor.test",
        createdAt: now,
        updatedAt: now,
      });
      for (const [id, s] of [
        ["enq_told", 100],
        ["enq_untold", 200],
      ] as const) {
        await enquiry(id, "dv_waiting", `wed_${id}`, s);
        await db
          .update(vendorEnquiries)
          .set({ pendingBody: `body ${id}` })
          .where(eq(vendorEnquiries.id, id));
      }
      const billing = fakeBillingBinding({
        check: async () => {
          await db
            .update(vendorEnquiries)
            .set({
              emailedAt: Temporal.Instant.fromEpochMilliseconds(50_000),
              handoffChatId: "chat_left",
            })
            .where(eq(vendorEnquiries.id, "enq_told"));
          return {
            ok: true,
            allowed: true,
            reason: "subscription",
            status: "active",
            until: null,
          };
        },
      });
      const zap = fakeZapChats();
      zap.hold("chat_left", ["usr_test"]);
      const emailed: SendEmailInput[] = [];

      const swept = await run(
        claimReviewService.sweep(zap.client, {
          resolveDisplays: everyoneHasAProfile,
          gate: {
            billing: createBillingClient(billing.binding, "https://id.musubi.test"),
            enforced: true,
          },
          vendorMail: {
            enquiriesUrl: "https://vendor.test/#/enquiries",
            sendEmail: (msg) =>
              Effect.sync(() => {
                emailed.push(msg);
                return "taken";
              }),
          },
        }),
      );
      expect(swept.handedOff).toBe(2);
      expect(zap.posted.map((m) => m.body).toSorted()).toEqual([
        "body enq_told",
        "body enq_untold",
      ]);
      expect(emailed.map((m) => (m.data as { message: string }).message)).toEqual([
        "body enq_untold",
      ]);
      const rows = await db
        .select({
          id: vendorEnquiries.id,
          chat: vendorEnquiries.zapChatId,
          pendingBody: vendorEnquiries.pendingBody,
          handoffUntil: vendorEnquiries.handoffUntil,
          emailedAt: vendorEnquiries.emailedAt,
        })
        .from(vendorEnquiries)
        .where(eq(vendorEnquiries.directoryVendorId, "dv_waiting"))
        .orderBy(asc(vendorEnquiries.id));
      const delivered = { chat: expect.any(String), pendingBody: null, handoffUntil: null };
      expect(rows).toEqual([
        {
          ...delivered,
          id: "enq_told",
          chat: "chat_left",
          emailedAt: Temporal.Instant.fromEpochMilliseconds(50_000),
        },
        { ...delivered, id: "enq_untold", emailedAt: null },
      ]);
    });

    const listed = async (id: string, ownerOrgId: string | null) => {
      const now = Temporal.Now.instant();
      await db.insert(directoryVendors).values({
        id,
        ownerOrgId,
        name: `Listing ${id}`,
        email: `${id}@vendor.test`,
        listed: "live",
        createdAt: now,
        updatedAt: now,
      });
    };

    const opening = (directoryVendorId: string, details?: { guestCount: number }) => ({
      weddingId: BOOTSTRAP_WEDDING_ID,
      weddingName: "Alex & Sam",
      directoryVendorId,
      category: "florist",
      message: "Are you free on our date?",
      details,
      createdBy: "usr_test",
      listing: {
        id: directoryVendorId,
        ownerOrgId: null,
        reviewOrgId: null,
        email: `${directoryVendorId}@vendor.test`,
        name: `Listing ${directoryVendorId}`,
        phone: null,
        claimedByProfileId: null,
        leadForwardEmail: null,
        listed: "live" as const,
      },
      stored: null,
      claimLink: Effect.succeed("https://claim.test/abc"),
      repliesByEmailShown: true,
    });

    const sendsOf = (weddingId: string) =>
      db.select().from(vendorEnquirySends).where(eq(vendorEnquirySends.weddingId, weddingId));

    const takeRecordsAgain = () => d1.prepare("DROP TRIGGER IF EXISTS record_refused").run();
    it("reads four rows, never the record of the send, for an enquiry that waits on a listing nobody owns", async () => {
      const rowsRead = async () => {
        const read = waitingEnquiriesQuery(db, Temporal.Now.instant(), 10).toSQL();
        const { meta } = await d1
          .prepare(read.sql)
          .bind(...read.params)
          .all();
        return meta.rows_read;
      };
      const wait = async (from: number, to: number) => {
        for (let n = from; n < to; n++) {
          await enquiry(`enq_nobody_${n}`, "dv_nobody", `wed_nobody_${n}`, n);
          await db.insert(vendorEnquirySends).values({
            weddingId: `wed_nobody_${n}`,
            directoryVendorId: "dv_nobody",
            openedAt: Temporal.Now.instant(),
          });
        }
        await db
          .update(vendorEnquiries)
          .set({ pendingBody: "Are you free on our date?" })
          .where(eq(vendorEnquiries.directoryVendorId, "dv_nobody"));
      };
      await listed("dv_nobody", null);
      await wait(0, 1);
      const withOne = await rowsRead();
      await wait(1, 21);
      expect((await rowsRead()) - withOne).toBe(4 * 20);
    });

    it("counts what a run that filled its cap leaves", async () => {
      await listed("dv_capped", "org_capped");
      for (let n = 0; n < 3; n++) {
        await enquiry(`enq_capped_${n}`, "dv_capped", `wed_capped_${n}`, n);
      }
      const capped = eq(vendorEnquiries.directoryVendorId, "dv_capped");
      await db.update(vendorEnquiries).set({ pendingBody: "Are you free?" }).where(capped);
      const waiting = (await waitingEnquiriesQuery(db, Temporal.Now.instant(), 100)).length;
      const logs = await captureLogs(async () => {
        await run(claimReviewService.sweep(null, { limit: 1 }));
      });
      const line = logs.split("\n").find((text) => text.includes("hit a per-run cap"));
      expect(line).toMatch(new RegExp(`handOffsLeft\\D+${waiting - 1}\\b`));
      await db.delete(vendorEnquiries).where(capped);
    });

    const refuseRecordsOf = async (directoryVendorId: string) => {
      await takeRecordsAgain();
      await d1
        .prepare(
          `CREATE TRIGGER record_refused BEFORE INSERT ON vendor_enquiry_sends WHEN new.directory_vendor_id = '${directoryVendorId}' BEGIN SELECT RAISE(ABORT, 'record refused'); END`,
        )
        .run();
    };

    it.each([
      { sends: "with details", details: { guestCount: 120 } },
      { sends: "without details", details: undefined },
    ])(
      "opens one of two enquiries $sends sent at once when 19 were opened in the last 24 hours",
      async ({ details }) => {
        await db.delete(vendorEnquirySends);
        const now = Temporal.Now.instant();
        await db.insert(vendorEnquirySends).values(
          Array.from({ length: 19 }, (_, n) => ({
            weddingId: BOOTSTRAP_WEDDING_ID,
            directoryVendorId: `dv_sent_${n}`,
            openedAt: now.subtract({ hours: 1 }),
          })),
        );
        const listings = ["a", "b"].map(
          (side) => `dv_race_${details ? "details" : "plain"}_${side}`,
        );
        for (const id of listings) await listed(id, null);
        const mailed: string[] = [];
        const svc = createEnquiryService({
          zap: null,
          sendEmail: (msg) => Effect.sync(() => (mailed.push(msg.to), "taken")),
          vendorPortalOrigin: "https://vendor.test",
          organiserOrigin: "https://host.test",
        });
        for (const id of listings) {
          await run(
            checkEnquiryLimit(
              {
                weddingId: BOOTSTRAP_WEDDING_ID,
                directoryVendorId: id,
                createdBy: "usr_test",
              },
              Temporal.Now.instant(),
            ),
          );
        }
        const answers = await Promise.all(
          listings.map((id) =>
            run(
              svc.open(opening(id, details)).pipe(
                Effect.map(({ created }) => (created ? "opened" : "stood")),
                Effect.catchTag("EnquiryRefused", ({ reason }) => Effect.succeed(reason)),
              ),
            ),
          ),
        );
        expect(answers.toSorted()).toEqual(["limit", "opened"]);
        const stored = await db
          .select({ directoryVendorId: vendorEnquiries.directoryVendorId })
          .from(vendorEnquiries)
          .where(inArray(vendorEnquiries.directoryVendorId, jsonEachIn(listings)));
        expect(stored).toEqual([{ directoryVendorId: listings[answers.indexOf("opened")]! }]);
        expect(await sendsOf(BOOTSTRAP_WEDDING_ID)).toHaveLength(20);
        expect(mailed).toEqual([`${stored[0]!.directoryVendorId}@vendor.test`]);
      },
    );

    describe("two enquiries at once from two weddings one person made", () => {
      const SENDER = "usr_two_weddings";
      const [SENDS_A, SENDS_B, THIRD] = ["wed_made_a", "wed_made_b", "wed_made_c"] as const;

      const madeWeddings = async () => {
        await db.delete(vendorEnquirySends);
        const now = Temporal.Now.instant();
        for (const id of [SENDS_A, SENDS_B, THIRD]) {
          await db
            .insert(weddings)
            .values({ id, slug: id, displayName: id, createdAt: now, updatedAt: now })
            .onConflictDoNothing();
          await db.insert(weddingHosts).values(ownerSeat(id, SENDER)).onConflictDoNothing();
        }
      };

      const race = async (toA: string, toB: string) => {
        const mailed: string[] = [];
        const svc = createEnquiryService({
          zap: null,
          sendEmail: (msg) => Effect.sync(() => (mailed.push(msg.to), "taken")),
          vendorPortalOrigin: "https://vendor.test",
          organiserOrigin: "https://host.test",
        });
        const sends = [
          { ...opening(toA), weddingId: SENDS_A, createdBy: SENDER },
          { ...opening(toB), weddingId: SENDS_B, createdBy: SENDER },
        ];
        for (const send of sends) await run(checkEnquiryLimit(send, Temporal.Now.instant()));
        const answers = await Promise.all(
          sends.map((send) =>
            run(
              svc.open(send).pipe(
                Effect.map(({ created }) => (created ? "opened" : "stood")),
                Effect.catchTag("EnquiryRefused", ({ reason }) => Effect.succeed(reason)),
              ),
            ),
          ),
        );
        const stored = await db
          .select({ weddingId: vendorEnquiries.weddingId })
          .from(vendorEnquiries)
          .where(inArray(vendorEnquiries.directoryVendorId, jsonEachIn([toA, toB])));
        expect(stored).toEqual([{ weddingId: sends[answers.indexOf("opened")]!.weddingId }]);
        expect(mailed).toHaveLength(1);
        return answers.toSorted();
      };

      it("opens one when 39 were opened across them in the last 24 hours", async () => {
        await madeWeddings();
        const openedAt = Temporal.Now.instant().subtract({ hours: 1 });
        for (const [weddingId, sent] of [
          [SENDS_A, 19],
          [SENDS_B, 19],
          [THIRD, 1],
        ] as const) {
          await db.insert(vendorEnquirySends).values(
            Array.from({ length: sent }, (_, n) => ({
              weddingId,
              directoryVendorId: `dv_sent_${n}`,
              openedAt,
            })),
          );
        }
        await listed("dv_made_a", null);
        await listed("dv_made_b", null);
        expect(await race("dv_made_a", "dv_made_b")).toEqual(["opened", "sender_limit"]);
        expect(await db.select().from(vendorEnquirySends)).toHaveLength(40);
      });

      it("opens one when both go to one listing", async () => {
        await madeWeddings();
        await listed("dv_made_same", null);
        expect(await race("dv_made_same", "dv_made_same")).toEqual(["opened", "sender_recent"]);
        expect(await db.select().from(vendorEnquirySends)).toHaveLength(1);
      });
    });

    it("stores no enquiry whose record cannot be written, and opens it when the couple tries again", async () => {
      await db.delete(vendorEnquirySends);
      await listed("dv_record", null);
      await refuseRecordsOf("dv_record");
      const enquiries = () =>
        db.select().from(vendorEnquiries).where(eq(vendorEnquiries.directoryVendorId, "dv_record"));
      const failed = await Effect.runPromiseExit(
        inboxes.open(opening("dv_record")).pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(failed) && Cause.hasDies(failed.cause)).toBe(true);
      expect(await enquiries()).toEqual([]);
      expect(await sendsOf(BOOTSTRAP_WEDDING_ID)).toEqual([]);

      await takeRecordsAgain();
      expect((await run(inboxes.open(opening("dv_record")))).created).toBe(true);
      const [row] = await enquiries();
      expect(await sendsOf(BOOTSTRAP_WEDDING_ID)).toEqual([
        {
          weddingId: BOOTSTRAP_WEDDING_ID,
          directoryVendorId: "dv_record",
          openedAt: row!.createdAt,
          emailAt: row!.createdAt,
        },
      ]);
    });

    it("stores no chat whose email cannot be recorded, and the next run uses that chat and emails once", async () => {
      await listed("dv_chat", "org_chat");
      await enquiry("enq_chat", "dv_chat", "wed_enq_chat", 100);
      await db
        .update(vendorEnquiries)
        .set({ pendingBody: "Are you free on our date?" })
        .where(eq(vendorEnquiries.id, "enq_chat"));
      const zap = fakeZapChats();
      const mailed: string[] = [];
      const daily = () =>
        run(
          claimReviewService.sweep(zap.client, {
            resolveDisplays: everyoneHasAProfile,
            vendorMail: {
              enquiriesUrl: "https://vendor.test/#/enquiries",
              sendEmail: (msg) => Effect.sync(() => (mailed.push(msg.to), "taken")),
            },
          }),
        );
      const stored = async () => {
        const [row] = await db
          .select()
          .from(vendorEnquiries)
          .where(eq(vendorEnquiries.id, "enq_chat"));
        return row!;
      };

      await refuseRecordsOf("dv_chat");
      await daily();
      const left = await stored();
      expect(left).toMatchObject({
        zapChatId: null,
        pendingBody: "Are you free on our date?",
        handoffChatId: expect.any(String),
      });
      expect(await sendsOf("wed_enq_chat")).toEqual([]);
      expect(mailed).toEqual([]);

      await takeRecordsAgain();
      await db
        .update(vendorEnquiries)
        .set({ handoffUntil: null })
        .where(eq(vendorEnquiries.id, "enq_chat"));
      await daily();
      expect(await stored()).toMatchObject({ zapChatId: left.handoffChatId, pendingBody: null });
      expect(zap.provisions).toHaveLength(1);
      const [record] = await sendsOf("wed_enq_chat");
      expect(record!.openedAt).toEqual(left.createdAt);
      expect(record!.emailAt).not.toBeNull();
      expect(mailed).toEqual(["dv_chat@vendor.test"]);
    });

    it(
      "walks six listings' inbox page by page, each enquiry once, across ties in one second",
      async () => {
        const now = Temporal.Now.instant();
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
  const PLAN_A = "spl_a";
  const PLAN_B = "spl_b";
  const plan = async (id: string, eventId: string, selected: boolean) => {
    const now = Temporal.Now.instant();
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
    const now = Temporal.Now.instant();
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
      const now = Temporal.Now.instant();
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
      expect(await refusal(seatRow("stb_b1", PLAN_B, EVENT_B, GUEST_2))).toContain(
        "FOREIGN KEY constraint failed",
      );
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
      expect(await run(seat(PLAN_A, GUEST_1, "stb_small"))).toEqual({
        guestId: GUEST_1,
        tableId: "stb_small",
        seat: 0,
      });
      expect(await run(seat(PLAN_A, GUEST_2, "stb_big"))).toEqual({
        guestId: GUEST_2,
        tableId: "stb_big",
        seat: 0,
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

  const chairsAt = async (tableId: string) =>
    (
      await db
        .select({ guestId: seatingAssignments.guestId, seat: seatingAssignments.seat })
        .from(seatingAssignments)
        .where(eq(seatingAssignments.tableId, tableId))
    ).toSorted((a, b) => a.guestId.localeCompare(b.guestId));

  it("gives the seed's chairless guests the lowest free chairs, as the generated seed SQL runs on D1", async () => {
    const seedSql = readFileSync(join(import.meta.dir, "../../../db/seed/dev-seed.sql"), "utf8");
    const start = seedSql.indexOf("WITH RECURSIVE chair");
    const end = seedSql.indexOf("seat IS NULL;", start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    await table("stb_seed", EVENT_A, 3);
    await plan("spl_seed_full", EVENT_A, false);
    await table("stb_seed_full", EVENT_A, 1, "spl_seed_full");
    const now = Temporal.Now.instant();
    await db.insert(seatingAssignments).values([
      {
        tableId: "stb_seed",
        planId: PLAN_A,
        eventId: EVENT_A,
        guestId: GUEST_1,
        seat: 1,
        createdAt: now,
      },
      {
        tableId: "stb_seed",
        planId: PLAN_A,
        eventId: EVENT_A,
        guestId: GUEST_2,
        createdAt: now,
      },
      {
        tableId: "stb_seed_full",
        planId: "spl_seed_full",
        eventId: EVENT_A,
        guestId: GUEST_1,
        seat: 0,
        createdAt: now,
      },
      {
        tableId: "stb_seed_full",
        planId: "spl_seed_full",
        eventId: EVENT_A,
        guestId: GUEST_2,
        createdAt: now,
      },
    ]);
    await d1.prepare(seedSql.slice(start, end + "seat IS NULL;".length)).run();
    expect(await chairsAt("stb_seed")).toEqual([
      { guestId: GUEST_1, seat: 1 },
      { guestId: GUEST_2, seat: 0 },
    ]);
    expect(await chairsAt("stb_seed_full")).toEqual([
      { guestId: GUEST_1, seat: 0 },
      { guestId: GUEST_2, seat: null },
    ]);
  });

  it("seats only one of two guests racing for one chair, and refuses the other as taken", async () => {
    await table("stb_chairs", EVENT_A, 4);
    const results = await Promise.all(
      [GUEST_1, GUEST_2].map((guestId) =>
        Effect.runPromiseExit(
          seatingService
            .seat({
              weddingId: BOOTSTRAP_WEDDING_ID,
              planId: PLAN_A,
              guestId,
              tableId: "stb_chairs",
              seat: 2,
            })
            .pipe(Effect.provideService(DbService, db)),
        ),
      ),
    );
    expect(results.filter(Exit.isSuccess)).toHaveLength(1);
    const refused = results.find(Exit.isFailure);
    expect(refused && Cause.squash(refused.cause)).toBeInstanceOf(SeatingChairTaken);
    expect((await chairsAt("stb_chairs")).map((row) => row.seat)).toEqual([2]);
  });

  it("lands one of two chair-count changes read from the same table, and the other writes nothing", async () => {
    await table("stb_renumber", EVENT_A, 4);
    for (const [guestId, chair] of [
      [GUEST_1, 0],
      [GUEST_2, 3],
    ] as const) {
      await run(
        seatingService.seat({
          weddingId: BOOTSTRAP_WEDDING_ID,
          planId: PLAN_A,
          guestId,
          tableId: "stb_renumber",
          seat: chair,
        }),
      );
    }
    const results = await Promise.all(
      [2, 2].map((capacity) =>
        Effect.runPromiseExit(
          seatingService
            .updateTable({ weddingId: BOOTSTRAP_WEDDING_ID, tableId: "stb_renumber", capacity })
            .pipe(Effect.provideService(DbService, db)),
        ),
      ),
    );
    expect(results.filter(Exit.isSuccess)).toHaveLength(1);
    const refused = results.find(Exit.isFailure);
    expect(refused && Cause.squash(refused.cause)).toBeInstanceOf(SeatingChanged);
    expect(await chairsAt("stb_renumber")).toEqual(
      [
        { guestId: GUEST_1, seat: 0 },
        { guestId: GUEST_2, seat: 1 },
      ].toSorted((a, b) => a.guestId.localeCompare(b.guestId)),
    );
    const [row] = await db
      .select({ capacity: seatingTables.capacity })
      .from(seatingTables)
      .where(eq(seatingTables.id, "stb_renumber"));
    expect(row).toEqual({ capacity: 2 });
  });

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
        createdAt: Temporal.Now.instant(),
      });
      const chart = await run(seatingService.chart(BOOTSTRAP_WEDDING_ID, EVENT_A));
      expect(chart.event).toEqual({ id: EVENT_A, name: "Ceremony" });
      expect(chart.plans).toEqual([
        {
          id: PLAN_A,
          name: PLAN_A,
          selected: true,
          room: { ratio: "3:2", widthCm: null, lengthCm: null },
        },
      ]);
      expect(chart.planId).toBe(PLAN_A);
      expect(chart.tables.map((t) => [t.id, t.capacity])).toEqual([["stb_a1", 8]]);
      expect(chart.guests.map((g) => [g.id, g.firstName, g.rsvp, g.tableId])).toEqual([
        [GUEST_1, "Alice", null, "stb_a1"],
        [GUEST_2, "Bob", "declined", null],
      ]);

      expect(await run(seat(PLAN_A, GUEST_1, null))).toEqual({
        guestId: GUEST_1,
        tableId: null,
        seat: null,
      });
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
      await db
        .update(seatingTables)
        .set({ kind: "long", seatsA: 2, xCm: 300, yCm: 400, rotation: 90 })
        .where(eq(seatingTables.id, "stb_a2"));
      await db
        .update(seatingPlans)
        .set({ roomRatio: "16:9", roomWidthCm: 1600, roomLengthCm: 900 })
        .where(eq(seatingPlans.id, PLAN_A));
      const now = Temporal.Now.instant();
      await db.insert(seatingFeatures).values({
        id: "sft_d1",
        weddingId: BOOTSTRAP_WEDDING_ID,
        planId: PLAN_A,
        kind: "stage",
        name: "Stage",
        xCm: 800,
        yCm: 100,
        widthCm: 600,
        lengthCm: 200,
        createdAt: now,
        updatedAt: now,
      });
      await run(seat(PLAN_A, GUEST_1, "stb_a1"));
      await run(
        seatingService.seat({
          weddingId: BOOTSTRAP_WEDDING_ID,
          planId: PLAN_A,
          guestId: GUEST_2,
          tableId: "stb_a2",
          seat: 3,
        }),
      );
      const copy = await run(
        seatingService.createPlan({
          weddingId: BOOTSTRAP_WEDDING_ID,
          eventId: EVENT_A,
          name: "Copy",
          copyFrom: PLAN_A,
        }),
      );
      expect(copy).toMatchObject({ name: "Copy", selected: false });
      expect(
        await db
          .select({ weddingId: seatingCopyBudget.weddingId, copied: seatingCopyBudget.copied })
          .from(seatingCopyBudget),
      ).toEqual([{ weddingId: BOOTSTRAP_WEDDING_ID, copied: 5 }]);
      await run(
        seatingService.createPlan({
          weddingId: BOOTSTRAP_WEDDING_ID,
          eventId: EVENT_A,
          name: "Copy 2",
          copyFrom: PLAN_A,
        }),
      );
      expect(await db.select({ copied: seatingCopyBudget.copied }).from(seatingCopyBudget)).toEqual(
        [{ copied: 10 }],
      );
      await db.delete(seatingPlans).where(eq(seatingPlans.name, "Copy 2"));
      const read = await run(seatingService.chart(BOOTSTRAP_WEDDING_ID, EVENT_A, copy.id));
      expect(read.tables.map((t) => [t.name, t.capacity])).toEqual([
        ["stb_a1", 8],
        ["stb_a2", 4],
      ]);
      expect(read.tables.map((t) => t.id)).not.toContain("stb_a1");
      const at = new Map(read.tables.map((t) => [t.id, t.name]));
      expect(read.guests.map((g) => [g.id, at.get(g.tableId ?? ""), g.seat])).toEqual([
        [GUEST_1, "stb_a1", 0],
        [GUEST_2, "stb_a2", 3],
      ]);
      expect(read.plans.find((p) => p.id === copy.id)?.room).toEqual({
        ratio: "16:9",
        widthCm: 1600,
        lengthCm: 900,
      });
      expect(read.tables[1]).toMatchObject({
        kind: "long",
        seatsA: 2,
        xCm: 300,
        yCm: 400,
        rotation: 90,
      });
      expect(read.features.map((f) => [f.kind, f.name, f.id === "sft_d1"])).toEqual([
        ["stage", "Stage", false],
      ]);
      expect(
        (await run(seatingService.chart(BOOTSTRAP_WEDDING_ID, EVENT_A))).guests.map((g) => [
          g.id,
          g.tableId,
        ]),
      ).toEqual([
        [GUEST_1, "stb_a1"],
        [GUEST_2, "stb_a2"],
      ]);

      const counts = async () =>
        Promise.all(
          [seatingPlans, seatingTables, seatingAssignments, seatingFeatures].map(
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
      expect(await run(atEvent("stb_a1"))).toEqual({
        guestId: GUEST_1,
        tableId: "stb_a1",
        seat: 0,
      });
      expect(
        (
          await db
            .select({ planId: seatingAssignments.planId })
            .from(seatingAssignments)
            .where(eq(seatingAssignments.guestId, GUEST_1))
        ).map((row) => row.planId),
      ).toEqual([PLAN_A]);
      const wrong = await Effect.runPromiseExit(
        atEvent("stb_alt").pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(wrong) && Cause.squash(wrong.cause)).toBeInstanceOf(
        SeatingTableNotFound,
      );
      expect(await run(atEvent(null))).toEqual({ guestId: GUEST_1, tableId: null, seat: null });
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

  it("charges a layout save to the day's budget once, and a save past it writes and charges nothing", async () => {
    await table("stb_a1", EVENT_A, 8);
    const day = epochMillisecondsToIso(Temporal.Now.instant().epochMilliseconds).slice(0, 10);
    const spent = async () =>
      (
        await db
          .select({ spent: seatingLayoutBudget.spent })
          .from(seatingLayoutBudget)
          .where(eq(seatingLayoutBudget.day, day))
      )[0]?.spent;
    const move = (xCm: number, was: number | null) =>
      Effect.runPromiseExit(
        seatingLayoutService
          .saveLayout({
            weddingId: BOOTSTRAP_WEDDING_ID,
            planId: PLAN_A,
            tables: [
              {
                id: "stb_a1",
                xCm,
                yCm: 300,
                rotation: 0,
                was: { xCm: was, yCm: was === null ? null : 300, rotation: 0 },
              },
            ],
            features: [],
          })
          .pipe(Effect.provideService(DbService, db)),
      );
    expect((await move(400, null))._tag).toBe("Success");
    expect(await spent()).toBe(2);
    await db
      .update(seatingLayoutBudget)
      .set({ spent: MAX_LAYOUT_ROWS_PER_DAY - 1 })
      .where(eq(seatingLayoutBudget.day, day));
    const refused = await move(500, 400);
    expect(refused._tag).toBe("Failure");
    expect(String(refused)).toContain("SeatingLayoutBudget");
    expect(await spent()).toBe(MAX_LAYOUT_ROWS_PER_DAY - 1);
    expect(
      (
        await db
          .select({ x: seatingTables.xCm })
          .from(seatingTables)
          .where(eq(seatingTables.id, "stb_a1"))
      )[0]?.x,
    ).toBe(400);
  });
});

describe("the RSVP view and events export over real D1 (Miniflare)", () => {
  const seedPlusOneReply = async () => {
    const now = Temporal.Now.instant();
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

  it("buildView marks the replies the caterer may be told of, and catering.csv prints those needs alone", async () => {
    const now = Temporal.Now.instant();
    const reply = {
      eventId: EVENT_B,
      status: "attending",
      dietaryPresets: "vegan",
      createdAt: now,
    } as const;
    const consented = {
      dietaryConsentAt: now,
      dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
    };
    await db.insert(families).values({
      id: "fam_withdrawn",
      weddingId: BOOTSTRAP_WEDDING_ID,
      publicId: "WITHDRAWN-FERN-AB3K9",
      familyName: "Withdrawn",
      deactivatedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const more = [
      ["g_withdrawn", "fam_withdrawn", "Wes"],
      ["g_silent", FAMILY_ID, "Sil"],
      ["g_off", FAMILY_ID, "Off"],
      ["g_maybe", FAMILY_ID, "May"],
    ] as const;
    for (const [id, familyId, firstName] of more) {
      await db.insert(guests).values({
        id,
        familyId,
        firstName,
        lastName: "Test",
        sortOrder: 9,
        createdAt: now,
        updatedAt: now,
      });
    }
    await db
      .insert(guestEvents)
      .values(
        ["g_withdrawn", "g_silent", "g_maybe"].map((guestId) => ({ guestId, eventId: EVENT_B })),
      );
    await db.insert(rsvps).values([
      { ...reply, ...consented, id: "r_told", guestId: GUEST_1 },
      { ...reply, ...consented, id: "r_withdrawn", guestId: "g_withdrawn" },
      { ...reply, id: "r_silent", guestId: "g_silent" },
      { ...reply, ...consented, id: "r_off", guestId: "g_off" },
      { ...reply, ...consented, id: "r_maybe", guestId: "g_maybe", status: "maybe" },
    ]);

    const view = await runEffect(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID));
    const told = Object.fromEntries(
      view.events.find((e) => e.id === EVENT_B)!.guests.map((g) => [g.firstName, g.toldToCaterer]),
    );
    expect(told).toEqual({ Alice: true, Wes: false, Sil: false, Off: false, May: false });

    const { csv } = await runEffect(cateringExportService.cateringCsv(BOOTSTRAP_WEDDING_ID));
    const fed = csv
      .split("\r\n")
      .slice(1)
      .filter((row) => row.includes("Vegan"));
    expect(fed).toHaveLength(1);
    expect(fed[0]).toContain("Alice Test");
  });
  it(
    "erases a payout account's holder on D1: the seat delete's RETURNING reads the holder, the preview lists the wedding",
    async () => {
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
          createdAt: Temporal.Now.instant(),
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
          deletesAt: Math.floor(Temporal.Now.instant().epochMilliseconds / 1000),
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
          aiExpected: false,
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
        createdAt: Temporal.Now.instant(),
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
        aiExpected: false,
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

  it("on D1, a replayed seat removal, an account erasure and the purge each queue for the Musubi AI Worker in their own batch, and a pass empties the queue", async () => {
    const leaver = "usr_d1_ai_leaver";
    const other = "usr_d1_ai_other";
    const owned = "wed_d1_ai_owned";
    const edited = "wed_d1_ai_edited";
    const listed = "wed_d1_ai_listed";
    const purged = "wed_d1_ai_purged";
    const now = Temporal.Now.instant();
    const seated = now.subtract({ minutes: 1 });
    const longAgo = now.subtract({ hours: 9 * 24 });
    for (const id of [owned, edited, listed, purged]) {
      await db.insert(weddings).values({
        id,
        slug: id,
        displayName: id,
        createdAt: longAgo,
        updatedAt: longAgo,
        deletedAt: id === purged ? longAgo : null,
      });
      await db.insert(weddingHosts).values(ownerSeat(id, other, seated));
      if (id === purged) continue;
      await db.insert(weddingHosts).values({
        id: `whost_${id}_leaver`,
        weddingId: id,
        osnProfileId: leaver,
        addedByOsnProfileId: other,
        role: id === edited ? "editor" : "owner",
        createdAt: seated,
      });
    }
    const queued = async () =>
      (await db.select().from(aiEndings).orderBy(asc(aiEndings.weddingId))).map(
        ({ weddingId, profileId, failedAt }) => [weddingId, profileId, failedAt],
      );

    await run(
      replayRemoveSeats({
        seats: [
          {
            weddingId: listed,
            profileId: leaver,
            beforeMs: now.add({ minutes: 1 }).epochMilliseconds,
          },
        ],
        dryRun: false,
        queueEndingsAtMs: now.epochMilliseconds,
      }),
    );
    expect(await queued()).toEqual([[listed, leaver, null]]);
    const erased = await run(
      accountErasureService.erase({
        accountId: "acc_d1_ai",
        profileIds: [leaver],
        aiExpected: true,
      }),
    );
    expect(erased.status).toBe("done");
    await run(
      maintenanceSweeps.purgeDeletedWeddings(Temporal.Now.instant(), {}, {}, { aiExpected: true }),
    );
    const rows = [
      [edited, leaver, null],
      [listed, leaver, null],
      [owned, leaver, null],
      [purged, "", null],
    ];
    expect(await queued()).toEqual(rows);

    const calls: string[][] = [];
    const worker = (answers: (call: number) => boolean): AiEndingBinding => ({
      endAccess: async ({ loans, groups }) => {
        calls.push([
          ...loans.map(({ group, profile }) => `${group} ${profile}`),
          ...groups.map((group) => `${group} `),
        ]);
        return answers(calls.length) ? { ok: true } : { ok: false, error: "unavailable" };
      },
    });
    const failedAtMs = Temporal.Now.instant().add({ seconds: 1 }).epochMilliseconds;
    const firstHalvesAlone = worker((call) => call % 3 === 2);
    expect(await run(drainAiEndings(firstHalvesAlone, { nowMs: failedAtMs }))).toEqual({
      called: 7,
      cleared: 3,
      waiting: 1,
    });
    expect(calls.map((asked) => asked.length)).toEqual([4, 2, 2, 2, 1, 1, 1]);
    expect(calls[0]?.toSorted()).toEqual(rows.map(([w, p]) => `${w} ${p}`));
    const [left, ...more] = await queued();
    expect(more).toEqual([]);
    expect(left?.[2]).toBe(failedAtMs);
    calls.length = 0;
    expect(await run(drainAiEndings(worker(() => true)))).toEqual({
      called: 1,
      cleared: 1,
      waiting: 0,
    });
    expect(calls).toEqual([[`${left?.[0]} ${left?.[1]}`]]);
    expect(await queued()).toEqual([]);
  });

  it(
    "erases an account on D1: the preview read, each owned wedding's batch, the clean-up and the purge",
    async () => {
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
        createdAt: Temporal.Now.instant(),
      });
      await db.insert(weddingHosts).values({
        id: `whost_${shared}_editor`,
        weddingId: shared,
        osnProfileId: "usr_d1_editor",
        addedByOsnProfileId: erased,
        role: "editor",
        createdAt: Temporal.Now.instant(),
      });
      await db.run(
        sql.raw(
          `UPDATE rsvp_changes SET actor_osn_profile_id = '${erased}' WHERE wedding_id = '${shared}'`,
        ),
      );

      const actions = await run(
        accountErasureService.preview({
          profileIds: profiles,
          deletesAt: Math.floor(Temporal.Now.instant().epochMilliseconds / 1000),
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
          aiExpected: false,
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

      const result = await run(
        maintenanceSweeps.purgeDeletedWeddings(
          Temporal.Now.instant(),
          {},
          {},
          { aiExpected: false },
        ),
      );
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
        accountErasureService.erase({
          accountId: "acc_d1_held",
          profileIds: [erased],
          aiExpected: false,
        }),
      );
      expect(first).toEqual({ status: "not_finished" });
      const answer = await run(
        accountErasureService.erase({
          accountId: "acc_d1_held",
          profileIds: [erased],
          aiExpected: false,
        }),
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

      await run(
        maintenanceSweeps.purgeDeletedWeddings(
          Temporal.Now.instant(),
          {},
          {},
          { aiExpected: false },
        ),
      );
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
    const now = Temporal.Now.instant();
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

describe("guest comms over real D1 (Miniflare)", () => {
  const COMMS_NOW = Temporal.Instant.from("2026-12-15T10:00:00Z");

  const STOPPED_AT = Temporal.Instant.from("2026-12-14T10:00:00Z");

  async function commsWedding(weddingId: string, seats: number, mailed: boolean) {
    const stamps = { createdAt: COMMS_NOW, updatedAt: COMMS_NOW };
    await db
      .insert(weddings)
      .values({ id: weddingId, slug: weddingId, displayName: "Comms", ...stamps });
    await db.run(
      insertManyViaJsonEach(
        families,
        Array.from({ length: 100 }, (_, i) => ({
          id: `fam_${weddingId}_${i}`,
          weddingId,
          publicId: `${weddingId}-${i}`,
          familyName: `Family ${i}`,
          ...stamps,
        })),
      ),
    );
    const guestRows = await Promise.all(
      Array.from({ length: seats }, async (_, i) => {
        const email = `guest${i}@example.test`;
        return {
          id: `gst_${weddingId}_${String(i).padStart(4, "0")}`,
          familyId: `fam_${weddingId}_${i % 100}`,
          firstName: `Guest ${i}`,
          email,
          emailHash: await hashGuestEmail(weddingId, email),
          emailSource: "guest" as const,
          emailConsentAt: COMMS_NOW,
          ...stamps,
        };
      }),
    );
    for (let i = 0; i < guestRows.length; i += 250) {
      const rows = guestRows.slice(i, i + 250);
      await db.run(insertManyViaJsonEach(guests, rows));
      if (mailed) continue;
      await db.run(
        insertManyViaJsonEach(
          emailSuppressions,
          rows.map((r) => ({
            id: `sup_${r.id}`,
            weddingId,
            emailHash: mailboxKey(r.emailHash),
            reason: "unsubscribed" as const,
            createdAt: STOPPED_AT,
          })),
        ),
      );
    }
  }

  const sendComms = (
    handle: Db,
    weddingId: string,
    hostOsnProfileId: string,
    layer: ReturnType<typeof fakeKeyedEmail>["layer"],
  ) =>
    Effect.runPromise(
      guestCommsService
        .send(
          {
            weddingId,
            kind: "save_the_date",
            households: "all",
            hostOsnProfileId,
            compose: () => ({
              template: "guest-address-confirmation",
              data: { confirmUrl: "https://kind.example.test" },
            }),
          },
          {
            links: {
              apiOrigin: "https://api.example.test",
              keys: guestLinkKeysFor("guest-link-secret-for-d1-tests-0123456789")!,
              privacyNoticeUrl: "https://invite.example.test/privacy",
            },
            now: COMMS_NOW,
            restoreStop: { bucket: undefined, deployed: false },
          },
        )
        .pipe(Effect.provideService(DbService, handle), Effect.provide(layer)),
    );

  const loggedIn = async (weddingId: string) =>
    Object.fromEntries(
      (
        await db
          .select({ kind: guestCommsLog.kind, result: guestCommsLog.result, n: count() })
          .from(guestCommsLog)
          .where(eq(guestCommsLog.weddingId, weddingId))
          .groupBy(guestCommsLog.kind, guestCommsLog.result)
      ).map((r) => [`${r.kind}/${r.result}`, r.n]),
    );

  it("D1 asks 1,000 unsubscribed addresses in 12 D1 calls and 10 keyed batches, and logs every one", async () => {
    const weddingId = "wed_comms_d1";
    await commsWedding(weddingId, 1000, false);
    let prepared = 0;
    let batched = 0;
    let batches = 0;
    const counted = createD1Db({
      prepare: (query) => {
        prepared += 1;
        return d1.prepare(query);
      },
      batch: (statements) => {
        batches += 1;
        batched += statements.length;
        return d1.batch(statements);
      },
    });
    const { calls, layer } = fakeKeyedEmail();
    await sendComms(counted, weddingId, "usr_comms_1000", layer);

    expect(prepared - batched + batches).toBe(12);
    expect(calls.map((c) => c.inputs.length)).toEqual(Array.from({ length: 10 }, () => 100));
    expect(await loggedIn(weddingId)).toEqual({
      "address_confirmation/sent": 1000,
      "save_the_date/skipped": 1000,
    });
    expect(
      await db
        .select({ sent: ownerNoticeBudget.sent })
        .from(ownerNoticeBudget)
        .where(eq(ownerNoticeBudget.key, "guest-mail:usr_comms_1000")),
    ).toEqual([{ sent: 1000 }]);
    expect(
      await db
        .select({ sent: ownerNoticeBudget.sent, mailboxes: count() })
        .from(ownerNoticeBudget)
        .where(like(ownerNoticeBudget.key, "guest-mail-to:%"))
        .groupBy(ownerNoticeBudget.sent),
    ).toEqual([{ sent: 1, mailboxes: 1000 }]);
    expect(
      await db
        .select({ sent: ownerNoticeBudget.sent, mailboxes: count() })
        .from(ownerNoticeBudget)
        .where(like(ownerNoticeBudget.key, "guest-mail-by:usr_comms_1000:%"))
        .groupBy(ownerNoticeBudget.sent),
    ).toEqual([{ sent: 1, mailboxes: 1000 }]);
    await db.delete(weddings).where(eq(weddings.id, weddingId));
  });

  it("two sends at once mail each guest once, and ask each unsubscribed one once", async () => {
    for (const mailed of [true, false]) {
      const weddingId = mailed ? "wed_comms_race" : "wed_comms_race_asks";
      await commsWedding(weddingId, 150, mailed);
      const senders = [fakeKeyedEmail(), fakeKeyedEmail()];
      await Promise.all(
        senders.map(({ layer }, i) => sendComms(db, weddingId, `usr_race_${i}`, layer)),
      );
      const sentTo = senders.flatMap(({ calls }) =>
        calls.flatMap((c) => c.inputs.map((input) => input.to)),
      );
      expect(sentTo).toHaveLength(150);
      expect(new Set(sentTo).size).toBe(150);
      expect(await loggedIn(weddingId)).toEqual(
        mailed
          ? { "save_the_date/sent": 150, "save_the_date/skipped": 150 }
          : { "address_confirmation/sent": 150, "save_the_date/skipped": 300 },
      );
      await db.delete(weddings).where(eq(weddings.id, weddingId));
    }
  });

  it.each([
    [
      "eight hosts, each with their own wedding, mail it 5 times",
      8,
      (i: number) => `usr_many_${i}`,
      5,
    ],
    ["one host with four weddings mails it twice", 4, () => "usr_many", 2],
  ] as const)(
    "sends at once ask one mailbox no more than its day allows: %s",
    async (_, n, hostOf, most) => {
      const stamps = { createdAt: COMMS_NOW, updatedAt: COMMS_NOW };
      const email = `asked.by.${n}@example.test`;
      const weddingIds = Array.from({ length: n }, (_unused, i) => `wed_comms_mailbox_${n}_${i}`);
      for (const weddingId of weddingIds) {
        const familyId = `fam_${weddingId}`;
        await db
          .insert(weddings)
          .values({ id: weddingId, slug: weddingId, displayName: "Comms", ...stamps });
        await db
          .insert(families)
          .values({ id: familyId, weddingId, publicId: weddingId, familyName: "Many", ...stamps });
        await db.insert(guests).values({
          id: `gst_${weddingId}`,
          familyId,
          firstName: "Asked",
          email,
          emailHash: await hashGuestEmail(weddingId, email),
          emailSource: "guest",
          emailConsentAt: COMMS_NOW,
          ...stamps,
        });
        await db.insert(emailSuppressions).values({
          id: `sup_${weddingId}`,
          weddingId,
          emailHash: mailboxKey(await hashGuestEmail(weddingId, email)),
          reason: "unsubscribed",
          createdAt: STOPPED_AT,
        });
      }
      const senders = weddingIds.map((weddingId) => ({ weddingId, ...fakeKeyedEmail() }));
      await Promise.all(
        senders.map(({ weddingId, layer }, i) => sendComms(db, weddingId, hostOf(i), layer)),
      );
      expect(senders.flatMap(({ calls }) => calls.flatMap((c) => c.inputs))).toHaveLength(most);
      for (const weddingId of weddingIds) {
        await db.delete(weddings).where(eq(weddings.id, weddingId));
      }
    },
  );

  it("one host's sends at once, for two weddings, ask no more than 1,000 addresses in a day", async () => {
    const weddingIds = ["wed_comms_cap_a", "wed_comms_cap_b"];
    for (const weddingId of weddingIds) await commsWedding(weddingId, 120, false);
    await db
      .insert(ownerNoticeBudget)
      .values({ key: "guest-mail:usr_cap", day: "2026-12-15", sent: 850 });
    const senders = weddingIds.map((weddingId) => ({ weddingId, ...fakeKeyedEmail() }));
    await Promise.all(
      senders.map(({ weddingId, layer }) => sendComms(db, weddingId, "usr_cap", layer)),
    );
    expect(senders.flatMap(({ calls }) => calls.flatMap((c) => c.inputs))).toHaveLength(150);
    expect(
      await db
        .select({ sent: ownerNoticeBudget.sent })
        .from(ownerNoticeBudget)
        .where(eq(ownerNoticeBudget.key, "guest-mail:usr_cap")),
    ).toEqual([{ sent: 1000 }]);
    for (const weddingId of weddingIds) {
      await db.delete(weddings).where(eq(weddings.id, weddingId));
    }
  });
});

describe("a guest's own save over real D1 (Miniflare)", () => {
  it("keeps the email a rate limit held, sends it an hour later under a count of one, and stops at the household's third", async () => {
    const weddingId = "wed_own_save";
    const now = Temporal.Now.instant();
    const stamps = { createdAt: now, updatedAt: now };
    await db
      .insert(weddings)
      .values({ id: weddingId, slug: weddingId, displayName: "Ama & Jonah", ...stamps });
    await db.insert(weddingHosts).values(ownerSeat(weddingId, "usr_own_a"));
    await db
      .insert(weddingHosts)
      .values({ ...ownerSeat(weddingId, "usr_own_b"), addedByOsnProfileId: "usr_own_a" });
    await db
      .insert(families)
      .values({ id: "fam_own", weddingId, publicId: "OWN", familyName: "Own", ...stamps });
    await db
      .insert(guests)
      .values({ id: "gst_own", familyId: "fam_own", firstName: "Ada", ...stamps });
    const mailer = (layer: ReturnType<typeof fakeKeyedEmail>["layer"]) =>
      createSavedAddressMail({
        emailLayer: layer,
        links: {
          apiOrigin: "https://api.example.test",
          keys: guestLinkKeysFor("guest-link-secret-for-d1-tests-0123456789")!,
          privacyNoticeUrl: "https://invite.example.test/privacy",
        },
        webOrigin: "https://invite.example.test",
        restoreStop: { bucket: undefined, deployed: false },
        alert: null,
      });
    const at = Temporal.Instant.from("2026-12-15T10:00:00Z");
    const limited = mailer(
      fakeKeyedEmail(
        () =>
          new EmailError({
            reason: "rate_limited",
            status: 429,
            providerError: "rate_limit_exceeded",
          }),
      ).layer,
    );
    const save = async () => {
      const counting = await run(limited.counting(weddingId));
      const { promised } = await run(
        guestEmailService.setOwn(
          {
            guestId: "gst_own",
            weddingId,
            familyId: "fam_own",
            email: null,
            rsvpClosed: false,
            optOuts: 0,
          },
          "own@example.test",
          { counting: counting!, now: at },
        ),
      );
      return promised;
    };
    const first = await save();
    await run(limited.send(first!, at));
    expect(await db.select().from(guestMailWaiting)).toMatchObject([
      { guestId: "gst_own", unsureSince: null },
    ]);
    const { calls, layer } = fakeKeyedEmail();
    await run(mailer(layer).drain(at.add({ hours: 1 })));
    expect(calls.map((c) => c.inputs.map((input) => input.to))).toEqual([["own@example.test"]]);
    expect(await db.select().from(guestMailWaiting)).toEqual([]);
    await db.insert(guestMailWaiting).values({
      guestId: "gst_own",
      kind: "address_saved",
      savedAt: at,
      sendId: "outlived",
      nextAt: at.add({ hours: 2 }),
      createdAt: at,
      unsureSince: at.add({ hours: 1 }),
    });
    await run(mailer(layer).drain(at.add({ hours: 2 })));
    expect(calls).toHaveLength(1);
    expect(await db.select().from(guestMailWaiting)).toEqual([]);
    const counts = await db
      .select({ key: ownerNoticeBudget.key, sent: ownerNoticeBudget.sent })
      .from(ownerNoticeBudget)
      .where(like(ownerNoticeBudget.key, "guest-mail%"));
    const own = counts.filter(({ key }) => /own_|saves-to:/.test(key));
    expect(own.map(({ key }) => key.replace(/[0-9a-f]{64}$/, "TAG")).toSorted()).toEqual([
      "guest-mail-saves-to:TAG",
      "guest-mail-saves:usr_own_a",
      `guest-mail-wedding-to:${weddingId}:TAG`,
      `guest-mail-wedding:${weddingId}`,
    ]);
    expect(own.map(({ sent }) => sent)).toEqual([1, 1, 1, 1]);
    expect(await save()).toBeDefined();
    expect(await save()).toBeUndefined();
    await db.delete(weddings).where(eq(weddings.id, weddingId));
    expect(await db.select().from(guestMailWaiting)).toEqual([]);
  });
});

describe("RSVP answers over real D1 (Miniflare)", () => {
  const MEAL = "rq_d1_meal";
  const BUS = "rq_d1_bus";

  async function seedQuestions(): Promise<void> {
    const now = Temporal.Now.instant();
    await db.update(weddings).set({ tier: "gold" });
    await db.insert(rsvpQuestions).values([
      {
        id: MEAL,
        weddingId: BOOTSTRAP_WEDDING_ID,
        eventId: EVENT_A,
        kind: "meal",
        scope: "person",
        prompt: "Dinner",
        rev: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: BUS,
        weddingId: BOOTSTRAP_WEDDING_ID,
        eventId: EVENT_A,
        kind: "yes_no",
        scope: "household",
        prompt: "Bus?",
        rev: 1,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    await db.insert(rsvpQuestionOptions).values([
      {
        id: "rqo_d1_beef",
        questionId: MEAL,
        label: "Beef",
        sortOrder: 0,
        createdAt: now,
      },
      {
        id: "rqo_d1_fish",
        questionId: MEAL,
        label: "Fish",
        sortOrder: 1,
        createdAt: now,
      },
    ]);
  }

  const reply = (guestId: string): RsvpInput => ({
    guestId,
    eventId: EVENT_A,
    status: "attending",
    dietary: "",
    dietaryPresets: [],
    dietaryConsent: true,
    consentVersion: GUEST_RSVP_CONSENT.version,
  });

  const writes = (optionId: string, rev = 1): AnswerWrites => ({
    familyId: FAMILY_ID,
    person: [
      {
        questionId: MEAL,
        eventId: EVENT_A,
        guestId: GUEST_1,
        rev,
        kind: "meal",
        value: { optionId },
        answeredBy: "guest",
        plusOne: false,
      },
    ],
    household: [
      {
        questionId: BUS,
        eventId: EVENT_A,
        rev: 1,
        kind: "yes_no",
        value: { boolValue: true },
        answeredBy: "household",
      },
    ],
    personClears: [],
    householdClears: [],
    pairs: new Set([pairKey(GUEST_1, EVENT_A)]),
  });

  const save = (optionId: string, rev = 1) =>
    rsvpService.submitRsvpsAndList(
      [reply(GUEST_1)],
      FAMILY_ID,
      {
        weddingId: BOOTSTRAP_WEDDING_ID,
        changes: [{ guestId: GUEST_1, eventId: EVENT_A, kind: "reply_edited" }],
      },
      writes(optionId, rev),
    );

  it("writes answers through one json_each upsert each, and a re-save updates them in place", async () => {
    await seedQuestions();
    await run(save("rqo_d1_beef"));
    const saved = await run(save("rqo_d1_fish"));

    const person = await db.select().from(rsvpAnswers);
    expect(person).toHaveLength(1);
    expect(person[0]).toMatchObject({
      questionId: MEAL,
      guestId: GUEST_1,
      optionId: "rqo_d1_fish",
      answeredBy: "guest",
    });
    const household = await db.select().from(rsvpHouseholdAnswers);
    expect(household).toHaveLength(1);
    expect(household[0]).toMatchObject({ familyId: FAMILY_ID, boolValue: true });
    expect(saved.rsvps).toHaveLength(1);
  });

  it("a question changed between the read and the write refuses the whole first batch", async () => {
    await seedQuestions();
    const refused = await run(Effect.flip(save("rqo_d1_beef", 0)));
    expect(refused._tag).toBe("QuestionChanged");
    expect(await db.select().from(rsvps)).toEqual([]);
    expect(await db.select().from(rsvpAnswers)).toEqual([]);
    expect(await db.select().from(rsvpHouseholdAnswers)).toEqual([]);
    expect(await db.select().from(rsvpChanges)).toEqual([]);

    await db
      .update(rsvpQuestionOptions)
      .set({ retiredAt: Temporal.Now.instant() })
      .where(eq(rsvpQuestionOptions.id, "rqo_d1_beef"));
    const retired = await run(Effect.flip(save("rqo_d1_beef")));
    expect(retired._tag).toBe("QuestionChanged");
    expect(await db.select().from(rsvps)).toEqual([]);
    expect(await db.select().from(rsvpAnswers)).toEqual([]);
  });

  for (const path of ["recordStatus", "recordReply"] as const) {
    it(`an answer or a name refused inside the organiser's ${path} leaves nothing of the save`, async () => {
      await seedQuestions();
      const record = (
        rev: number,
        attestedName?: string,
      ): Effect.Effect<unknown, { _tag: string }, DbService> =>
        path === "recordStatus"
          ? rsvpService.recordStatus({
              weddingId: BOOTSTRAP_WEDDING_ID,
              familyId: FAMILY_ID,
              guestId: GUEST_1,
              eventId: EVENT_A,
              status: "attending",
              recordedByOsnProfileId: "usr_host",
              plusOne: false,
              attestedName,
              answers: {
                writes: writes("rqo_d1_beef", rev),
                consentVersion: ORGANISER_RSVP_ATTESTATION.version,
              },
            })
          : rsvpService.recordReply(
              {
                ...reply(GUEST_1),
                consentSource: "organiser_attested",
                consentVersion: ORGANISER_RSVP_ATTESTATION.version,
                recordedByOsnProfileId: "usr_host",
                attestedName,
              },
              writes("rqo_d1_beef", rev),
            );
      const tagOf = (eff: ReturnType<typeof record>) =>
        run(Effect.flip(eff)).then((refused) => refused._tag);

      expect(await tagOf(record(0))).toBe("QuestionChanged");
      expect(await tagOf(record(1, "Somebody Else"))).toBe("PlusOneChanged");
      expect(await db.select().from(rsvps)).toEqual([]);
      expect(await db.select().from(rsvpAnswers)).toEqual([]);
      expect(await db.select().from(rsvpHouseholdAnswers)).toEqual([]);
      expect(await db.select().from(rsvpChanges)).toEqual([]);

      await run(record(1));
      expect(await db.select().from(rsvpAnswers)).toHaveLength(1);
      expect(await db.select().from(rsvpHouseholdAnswers)).toHaveLength(1);
    });
  }

  it("a reply over a row that moved since it was read leaves nothing of the save, and one over the row as read lands", async () => {
    await seedQuestions();
    const over = (onFile: NonNullable<RsvpInput["onFile"]>) =>
      rsvpService.submitRsvpsAndList(
        [{ ...reply(GUEST_1), onFile }, reply(GUEST_2)],
        FAMILY_ID,
        undefined,
        writes("rqo_d1_beef"),
      );
    await run(over({ status: "attending", dietary: "", dietaryPresets: "" }));
    await db.delete(rsvpAnswers);
    await db.update(rsvps).set({ status: "declined" }).where(eq(rsvps.guestId, GUEST_1));
    const before = await db.select().from(rsvps).orderBy(asc(rsvps.guestId));
    const moved = { status: "attending", dietary: "", dietaryPresets: "" };
    for (const onFile of [moved, { dietary: "Halal" }, { dietaryPresets: "halal" }]) {
      expect((await run(Effect.flip(over(onFile))))._tag).toBe("ReplyChanged");
      expect(await db.select().from(rsvps).orderBy(asc(rsvps.guestId))).toEqual(before);
      expect(await db.select().from(rsvpAnswers)).toEqual([]);
    }
    await run(over({ dietary: "", dietaryPresets: "" }));
    expect(await db.select().from(rsvpAnswers)).toHaveLength(1);
  });

  it("a clear or a tick refused inside the write leaves the answer and its record stored, by every path", async () => {
    await seedQuestions();
    await run(save("rqo_d1_beef"));
    const stored = async () => ({
      person: await db.select().from(rsvpAnswers),
      household: await db.select().from(rsvpHouseholdAnswers),
      replies: await db.select().from(rsvps),
    });
    const before = await stored();
    const clears: AnswerWrites = {
      ...writes("rqo_d1_beef"),
      person: [],
      household: [],
      personClears: [{ questionId: MEAL, guestId: GUEST_1 }],
      householdClears: [BUS],
    };
    const unticked = { ...reply(GUEST_1), dietaryConsent: false, consentVersion: undefined };
    const renamed = { ...unticked, attestedName: "Somebody Else" };
    const organisers = {
      consentSource: "organiser_attested",
      recordedByOsnProfileId: "usr_host",
    } as const;
    const dietaryOnly = { ...unticked, dietary: "Halal", dietaryConsent: true, ...organisers };
    const refusals: [string, Effect.Effect<unknown, { _tag: string }, DbService>][] = [
      ["PlusOneChanged", rsvpService.submitRsvpsAndList([renamed], FAMILY_ID, undefined, clears)],
      ["PlusOneChanged", rsvpService.recordReply({ ...renamed, ...organisers }, clears)],
      [
        "PlusOneChanged",
        rsvpService.recordStatus({
          weddingId: BOOTSTRAP_WEDDING_ID,
          familyId: FAMILY_ID,
          guestId: GUEST_1,
          eventId: EVENT_A,
          status: "attending",
          recordedByOsnProfileId: "usr_host",
          plusOne: false,
          attestedName: renamed.attestedName,
          answers: { writes: clears, consentVersion: null },
        }),
      ],
      ["ConsentOutdated", rsvpService.recordReply(dietaryOnly)],
      ["ConsentOutdated", rsvpService.submitRsvpsAndList([reply(GUEST_2), dietaryOnly], FAMILY_ID)],
    ];
    for (const [tag, refusal] of refusals) {
      expect((await run(Effect.flip(refusal)))._tag).toBe(tag);
      expect(await stored()).toEqual(before);
    }

    await run(rsvpService.recordReply({ ...unticked, ...organisers }, clears));
    const after = await stored();
    expect([after.person, after.household]).toEqual([[], []]);
    expect(after.replies.map((r) => r.dietaryConsentVersion)).toEqual([null]);
  });

  it("a no refused inside the write deletes no answer and no record, by every path, and the same no taken deletes them all", async () => {
    await seedQuestions();
    const stored = async () => ({
      person: await db.select().from(rsvpAnswers),
      household: await db.select().from(rsvpHouseholdAnswers),
      replies: await db.select().from(rsvps).orderBy(asc(rsvps.guestId)),
      changes: await db.select().from(rsvpChanges),
    });
    const no = (attestedName: string): RsvpInput => ({
      ...reply(GUEST_1),
      status: "declined",
      dietaryConsent: false,
      consentVersion: undefined,
      attestedName,
    });
    const organisers = {
      consentSource: "organiser_attested",
      recordedByOsnProfileId: "usr_host",
    } as const;
    const paths: ((name: string) => Effect.Effect<unknown, { _tag: string }, DbService>)[] = [
      (name) => rsvpService.submitRsvpsAndList([reply(GUEST_2), no(name)], FAMILY_ID),
      (name) => rsvpService.recordReply({ ...no(name), ...organisers }),
      (name) =>
        rsvpService.recordStatus({
          weddingId: BOOTSTRAP_WEDDING_ID,
          familyId: FAMILY_ID,
          guestId: GUEST_1,
          eventId: EVENT_A,
          status: "declined",
          recordedByOsnProfileId: "usr_host",
          plusOne: false,
          attestedName: name,
        }),
    ];
    for (const path of paths) {
      await db.delete(rsvps);
      await run(save("rqo_d1_beef"));
      await db
        .insert(rsvps)
        .values({
          id: "rsvp_d1_g2",
          guestId: GUEST_2,
          eventId: EVENT_A,
          status: "declined",
          dietaryConsentAt: Temporal.Now.instant(),
          dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
          createdAt: Temporal.Now.instant(),
        })
        .onConflictDoNothing();
      const before = await stored();
      expect([before.person.length, before.household.length]).toEqual([1, 1]);
      expect((await run(Effect.flip(path("Somebody Else"))))._tag).toBe("PlusOneChanged");
      expect(await stored()).toEqual(before);

      await run(path("Alice Test"));
      const after = await stored();
      expect(after.person).toEqual([]);
      expect(after.household).toHaveLength(path === paths[0] ? 1 : 0);
      expect(after.replies.find((r) => r.guestId === GUEST_1)).toMatchObject({
        status: "declined",
        dietaryConsentVersion: path === paths[0] ? GUEST_RSVP_CONSENT.version : null,
      });
    }
  });

  it("an organiser's reply refused before its write or inside it, for anything that moved since it was read, deletes and writes nothing", async () => {
    await seedQuestions();
    await run(save("rqo_d1_beef"));
    await db.insert(guests).values({
      id: "g_d1_sam",
      familyId: FAMILY_ID,
      firstName: "Sam",
      plusOneOfGuestId: GUEST_1,
      createdAt: Temporal.Now.instant(),
      updatedAt: Temporal.Now.instant(),
    });
    await db.insert(guestEvents).values({ guestId: "g_d1_sam", eventId: EVENT_A });
    const key = rsvpBasisKeyFor("oidc-secret")!;
    const stored = async () => ({
      person: await db.select().from(rsvpAnswers),
      household: await db.select().from(rsvpHouseholdAnswers),
      replies: await db.select().from(rsvps).orderBy(asc(rsvps.guestId)),
      changes: await db.select().from(rsvpChanges),
    });
    const replyOf = (guestId: string) => ({
      weddingId: BOOTSTRAP_WEDDING_ID,
      guestId,
      eventId: EVENT_A,
    });
    type Save = Partial<Parameters<typeof organiserRsvpService.record>[0]> & { guestId: string };
    const record = ({ guestId, ...set }: Save) =>
      organiserRsvpService.record(
        {
          ...replyOf(guestId),
          actorOsnProfileId: "usr_host",
          status: "declined",
          dietary: null,
          dietaryConsent: false,
          dietaryAttestation: "",
          dietaryAttestedName: "",
          ...set,
        },
        key,
      );
    const yes = { status: "attending", dietary: { text: "", presets: [] } } as const;
    const membersSay = (status: "attending" | "declined", guestIds: string[]) =>
      db
        .update(rsvps)
        .set({ status })
        .where(inArray(rsvps.guestId, jsonEachIn(guestIds)));
    const turnBus = async () => {
      const [bus] = await db.select().from(rsvpHouseholdAnswers);
      await db.update(rsvpHouseholdAnswers).set({ boolValue: !bus!.boolValue });
    };
    const turnMeal = async () => {
      const [meal] = await db.select().from(rsvpAnswers);
      const optionId = meal!.optionId === "rqo_d1_beef" ? "rqo_d1_fish" : "rqo_d1_beef";
      await db.update(rsvpAnswers).set({ optionId });
    };
    await run(rsvpService.recordReply({ ...reply(GUEST_2), status: "declined" }));
    const races: [Save, () => Promise<unknown>][] = [
      [{ guestId: GUEST_1 }, turnMeal],
      [{ guestId: GUEST_1, ...yes }, turnBus],
      [{ guestId: GUEST_1 }, () => membersSay("attending", [GUEST_2])],
      [{ guestId: "g_d1_sam" }, () => membersSay("declined", [GUEST_1, GUEST_2])],
      [{ guestId: "g_d1_sam", status: "maybe" }, turnBus],
    ];
    for (const [race, move] of races) {
      const { basis, removedBy } = await run(organiserRsvpService.read(replyOf(race.guestId), key));
      const kinds = race.status === "attending" ? [] : removedBy[race.status ?? "declined"];
      if (kinds.length > 0) {
        const before = await stored();
        const refused = await run(Effect.flip(record({ ...race, basis })));
        expect(refused).toMatchObject({ _tag: "RemovalUnconfirmed", removes: kinds });
        expect(await stored()).toEqual(before);
      }
      let moved: Awaited<ReturnType<typeof stored>> | undefined;
      const racing = beforeFirstBatch(async () => {
        await move();
        moved = await stored();
      });
      const refused = await Effect.runPromise(
        Effect.flip(record({ ...race, basis, confirmedRemoval: kinds })).pipe(
          Effect.provideService(DbService, racing),
        ),
      );
      expect(refused._tag).toBe("ReplyChanged");
      expect(moved).toBeDefined();
      expect(await stored()).toEqual(moved!);
    }
    const { basis, removedBy } = await run(organiserRsvpService.read(replyOf("g_d1_sam"), key));
    expect(removedBy.maybe).toEqual(["household_answers"]);
    const taken = { guestId: "g_d1_sam", status: "maybe", basis } as const;
    await run(record({ ...taken, confirmedRemoval: removedBy.maybe }));
    expect((await stored()).household).toEqual([]);

    await membersSay("declined", [GUEST_1, GUEST_2]);
    const giveBus = () =>
      db.insert(rsvpHouseholdAnswers).values({
        questionId: BUS,
        familyId: FAMILY_ID,
        eventId: EVENT_A,
        boolValue: true,
        answeredBy: "household",
        updatedAt: Temporal.Now.instant(),
      });
    const unnamed: [Save, () => Promise<unknown>][] = [
      [
        { guestId: GUEST_2 },
        () => db.update(rsvps).set({ dietary: "Halal" }).where(eq(rsvps.guestId, GUEST_2)),
      ],
      [{ guestId: "g_d1_sam", status: "maybe" }, giveBus],
      [
        { guestId: "g_d1_sam", status: "maybe" },
        async () => {
          await membersSay("declined", [GUEST_1]);
          await giveBus();
        },
      ],
    ];
    for (const [i, [race, move]] of unnamed.entries()) {
      if (i === 2) {
        await db.delete(rsvpHouseholdAnswers);
        await membersSay("attending", [GUEST_1]);
      }
      let moved: Awaited<ReturnType<typeof stored>> | undefined;
      const racing = beforeFirstBatch(async () => {
        await move();
        moved = await stored();
      });
      const refused = await Effect.runPromise(
        Effect.flip(record(race)).pipe(Effect.provideService(DbService, racing)),
      );
      expect(refused._tag).toBe("ReplyChanged");
      expect(moved).toBeDefined();
      expect(await stored()).toEqual(moved!);
    }
  });

  function cutShort(after: number) {
    const sizes: number[] = [];
    const real = (db as unknown as { batch: (s: unknown[]) => Promise<unknown[]> }).batch.bind(db);
    const handle: Db = Object.create(db);
    Object.defineProperty(handle, "batch", {
      value: async (statements: unknown[]) => {
        if (sizes.length === after) throw new Error("the Worker stopped here");
        sizes.push(statements.length);
        return real(statements);
      },
    });
    return { handle, sizes };
  }
  const declined = (guestId: string, eventId: string): RsvpInput => ({
    guestId,
    eventId,
    status: "declined",
    dietary: "",
    dietaryPresets: [],
    dietaryConsent: false,
  });
  const declineOn = (handle: Db, replies: RsvpInput[]) =>
    Effect.runPromiseExit(
      rsvpService
        .submitRsvpsAndList(replies, FAMILY_ID)
        .pipe(Effect.provideService(DbService, handle)),
    );

  it("a save of more noes than one batch holds keeps each event's noes and deletes together, wherever it stops", async () => {
    await db.update(weddings).set({ tier: "gold" });
    const now = Temporal.Now.instant();
    const eventIds = Array.from({ length: 30 }, (_, i) => `evt_no_${i}`);
    const eventRow = (i: number) => ({
      id: `evt_no_${i}`,
      weddingId: BOOTSTRAP_WEDDING_ID,
      slug: `no-${i}`,
      name: `No ${i}`,
      description: "",
      startAt: "",
      endAt: "",
      timezone: "",
      sortOrder: 30 + i,
    });
    const question = (i: number) =>
      ({
        weddingId: BOOTSTRAP_WEDDING_ID,
        eventId: `evt_no_${i}`,
        kind: "yes_no",
        prompt: "?",
        createdAt: now,
        updatedAt: now,
      }) as const;
    await commitBatch(db, [
      db.insert(events).values(eventRow(0)),
      ...eventIds.slice(1).map((_, i) => db.insert(events).values(eventRow(i + 1))),
      ...eventIds.map((eventId) =>
        db.insert(guestEvents).values([
          { guestId: GUEST_1, eventId },
          { guestId: GUEST_2, eventId },
        ]),
      ),
      ...eventIds.map((_, i) =>
        db.insert(rsvpQuestions).values([
          { ...question(i), id: `rq_me_${i}`, scope: "person" },
          { ...question(i), id: `rq_us_${i}`, scope: "household" },
        ]),
      ),
    ]);
    const yes = { boolValue: true, answeredBy: "guest", updatedAt: now } as const;
    const answered = async () => {
      await commitBatch(db, [
        db.delete(rsvps),
        db.delete(rsvpAnswers),
        db.delete(rsvpHouseholdAnswers),
        ...eventIds.map((eventId, i) =>
          db.insert(rsvps).values(
            [GUEST_1, GUEST_2].map((guestId) => ({
              id: `rsvp_${guestId}_${i}`,
              guestId,
              eventId,
              status: "attending" as const,
              dietaryConsentAt: now,
              dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
              createdAt: now,
            })),
          ),
        ),
        ...eventIds.map((eventId, i) =>
          db
            .insert(rsvpAnswers)
            .values({ ...yes, eventId, questionId: `rq_me_${i}`, guestId: GUEST_1 }),
        ),
        ...eventIds.map((eventId, i) =>
          db
            .insert(rsvpHouseholdAnswers)
            .values({ ...yes, eventId, questionId: `rq_us_${i}`, familyId: FAMILY_ID }),
        ),
      ]);
    };
    const replies = [GUEST_1, GUEST_2].flatMap((g) => eventIds.map((e) => declined(g, e)));
    const stateOf = async () => {
      const rows = await db.select().from(rsvps);
      const person = new Set(
        (await db.select({ e: rsvpAnswers.eventId }).from(rsvpAnswers)).map((a) => a.e),
      );
      const household = new Set(
        (await db.select({ e: rsvpHouseholdAnswers.eventId }).from(rsvpHouseholdAnswers)).map(
          (a) => a.e,
        ),
      );
      return eventIds.map((e) => {
        const here = rows.filter((r) => r.eventId === e);
        return [
          here.filter((r) => r.status === "declined").length,
          person.has(e),
          household.has(e),
          here.filter((r) => r.dietaryConsentVersion !== null).length,
        ].join(" ");
      });
    };

    await answered();
    const whole = cutShort(Infinity);
    expect((await declineOn(whole.handle, replies))._tag).toBe("Success");
    expect(new Set(await stateOf())).toEqual(new Set(["2 false false 0"]));
    expect(whole.sizes.length).toBeGreaterThan(1);
    expect(Math.max(...whole.sizes)).toBeLessThanOrEqual(50);

    await answered();
    const stopped = cutShort(1);
    expect((await declineOn(stopped.handle, replies))._tag).toBe("Failure");
    expect(new Set(await stateOf())).toEqual(new Set(["2 false false 0", "0 true true 2"]));
  });

  it("one event's noes past a batch keep the household's answers until the last of them lands", async () => {
    await seedQuestions();
    const now = Temporal.Now.instant();
    const more = Array.from({ length: 57 }, (_, i) => `g_big_${i}`);
    await commitBatch(db, [
      db.insert(guests).values({
        id: "g_big",
        familyId: FAMILY_ID,
        firstName: "Big",
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(guestEvents).values({ guestId: "g_big", eventId: EVENT_A }),
      ...more.flatMap((id) => [
        db
          .insert(guests)
          .values({ id, familyId: FAMILY_ID, firstName: id, createdAt: now, updatedAt: now }),
        db.insert(guestEvents).values({ guestId: id, eventId: EVENT_A }),
      ]),
    ]);
    const everyone = [GUEST_1, GUEST_2, "g_big", ...more];
    const replies = everyone.map((g) => declined(g, EVENT_A));
    await run(save("rqo_d1_beef"));

    const stopped = cutShort(1);
    expect((await declineOn(stopped.handle, replies))._tag).toBe("Failure");
    expect(await db.select().from(rsvpHouseholdAnswers)).toHaveLength(1);
    expect((await db.select().from(rsvps)).length).toBeLessThan(everyone.length);

    const whole = cutShort(Infinity);
    expect((await declineOn(whole.handle, replies))._tag).toBe("Success");
    expect(Math.max(...whole.sizes)).toBeLessThanOrEqual(50);
    expect(await db.select().from(rsvpAnswers)).toEqual([]);
    expect(await db.select().from(rsvpHouseholdAnswers)).toEqual([]);
    const rows = await db.select().from(rsvps);
    expect(rows).toHaveLength(everyone.length);
    expect(rows.filter((r) => r.dietaryConsentVersion !== null)).toEqual([]);
  });

  it("un-inviting a guest drops their answers there through the composite key, and keeps the household's", async () => {
    await seedQuestions();
    await run(save("rqo_d1_beef"));
    await db
      .delete(guestEvents)
      .where(and(eq(guestEvents.guestId, GUEST_1), eq(guestEvents.eventId, EVENT_A)));
    expect(await db.select().from(rsvpAnswers)).toEqual([]);
    expect(await db.select().from(rsvpHouseholdAnswers)).toHaveLength(1);
  });

  it("an editor save that keeps an invitation keeps its answers, and the household's go with its last invitation", async () => {
    await seedQuestions();
    await run(save("rqo_d1_beef"));
    const desired = (aliceEvents: string[], bobEvents: string[]) => [
      {
        id: FAMILY_ID,
        publicId: PUBLIC_ID,
        familyName: "Test",
        guests: [
          {
            id: GUEST_1,
            firstName: "Alice",
            lastName: "Test",
            nickname: null,
            eventNames: aliceEvents,
          },
          {
            id: GUEST_2,
            firstName: "Robert",
            lastName: "Test",
            nickname: null,
            eventNames: bobEvents,
          },
        ],
      },
    ];
    const reconcile = async (importId: string, aliceEvents: string[], bobEvents: string[]) => {
      const plan = await run(
        diffAgainstDb([], desired(aliceEvents, bobEvents), BOOTSTRAP_WEDDING_ID, {
          scope: "guests",
          matchByName: false,
        }),
      );
      await run(applyImport(importId, plan, BOOTSTRAP_WEDDING_ID));
    };

    await reconcile("imp_keep", ["Ceremony", "Reception"], []);
    expect(await db.select({ q: rsvpAnswers.questionId }).from(rsvpAnswers)).toEqual([{ q: MEAL }]);
    expect(await db.select().from(rsvpHouseholdAnswers)).toHaveLength(1);

    await reconcile("imp_drop", ["Reception"], []);
    expect(await db.select().from(rsvpAnswers)).toEqual([]);
    expect(await db.select().from(rsvpHouseholdAnswers)).toEqual([]);
  });
});

describe("the writers of a household's code over real D1 (Miniflare)", () => {
  const CODES = 30;
  const codeOf = async (id: string) =>
    (await db.select().from(families).where(eq(families.id, id)))[0]!;

  it("counts and guards what each one changed", async () => {
    const now = Temporal.Now.instant();
    for (let i = 0; i < CODES; i += 1) {
      await db.insert(families).values({
        id: `fam_code_${i}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: `CODE-${i}`,
        familyName: `Code ${i}`,
        createdAt: now,
        updatedAt: now,
      });
    }
    const guestHouseholds = (await db.select().from(families)).filter(
      ({ weddingId, kind }) => weddingId === BOOTSTRAP_WEDDING_ID && kind === "guest",
    );
    const marked = await run(
      markSharedService.markShared(BOOTSTRAP_WEDDING_ID, "fam_code_0", "CODE-0"),
    );
    expect(marked.familyId).toBe("fam_code_0");
    expect((await codeOf("fam_code_0")).codeSharedAt).not.toBeNull();

    const signedIn = await run(
      sessionService.create({ familyId: "fam_code_0", publicId: "CODE-0" }),
    );
    expect((await run(sessionService.validate(signedIn.token))).familyId).toBe("fam_code_0");

    const fresh = await run(regenerateCodeService.regenerate(BOOTSTRAP_WEDDING_ID, "fam_code_0"));
    expect(await codeOf("fam_code_0")).toMatchObject({
      publicId: fresh.publicId,
      codeSharedAt: null,
      firstOpenedAt: null,
    });
    const refusals = await Promise.all([
      run(Effect.flip(sessionService.validate(signedIn.token))),
      run(Effect.flip(sessionService.create({ familyId: "fam_code_0", publicId: "CODE-0" }))),
      run(Effect.flip(markSharedService.markShared(BOOTSTRAP_WEDDING_ID, "fam_code_0", "CODE-0"))),
    ]);
    expect(refusals.map(({ _tag }) => _tag)).toEqual([
      "SessionInvalid",
      "SessionInvalid",
      "CodeReplaced",
    ]);

    const all = await run(remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple"));
    expect(all.reminted).toBe(guestHouseholds.length);
    expect(all.changedAt).toBeGreaterThan(fresh.changedAt);
    const [wedding] = await db.select().from(weddings).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID));
    expect(wedding!.codeStyle).toBe("simple");

    const previews = await Promise.all(
      [1, 2].map(() => run(hostCodeService.ensureForWedding(BOOTSTRAP_WEDDING_ID, "w"))),
    );
    expect(previews[0]!.publicId).toBe(previews[1]!.publicId);
    expect((await run(remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "secure"))).reminted).toBe(
      guestHouseholds.length,
    );
  });
});

describe("moving guests between households over real D1 (Miniflare)", () => {
  const FILL = 58;
  const filler = (i: number) => `g_fill_${i}`;

  const wanted = async (move: Readonly<Record<string, string>>): Promise<DesiredFamily[]> => {
    const households = await db
      .select()
      .from(families)
      .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID));
    const rows = (await db.select().from(guests)).filter((g) => g.plusOneOfGuestId === null);
    const invitations = await db.select().from(guestEvents);
    return households.map((h) => ({
      id: h.id,
      familyName: h.familyName,
      settled: true,
      guests: rows
        .filter((g) => (move[g.id] ?? g.familyId) === h.id)
        .map((g) => ({
          id: g.id,
          firstName: g.firstName,
          lastName: g.lastName,
          nickname: g.nickname,
          eventNames: [],
          eventIds: invitations.filter((i) => i.guestId === g.id).map((i) => i.eventId),
          sortOrder: g.sortOrder,
          moved: h.id !== g.familyId,
        })),
    }));
  };
  const move = async (importId: string, moves: Readonly<Record<string, string>>) => {
    const plan = await run(
      diffAgainstDb([], await wanted(moves), BOOTSTRAP_WEDDING_ID, { scope: "guests" }),
    );
    await run(applyImport(importId, plan, BOOTSTRAP_WEDDING_ID));
    return plan;
  };
  const replyBy = (guestId: string, submittedByGuestId: string, viaLink = false) => ({
    id: `rsvp_${guestId}`,
    guestId,
    eventId: EVENT_A,
    status: "attending" as const,
    submittedByGuestId,
    submittedViaLink: viaLink,
    createdAt: Temporal.Now.instant(),
  });

  it("reads the change log of each household somebody leaves once, however many leave", async () => {
    const { group } = moveGuestsGroup(
      db,
      { weddingId: BOOTSTRAP_WEDDING_ID, moves: [], removedGuestIds: [] },
      Temporal.Now.instant(),
    );
    const log = group
      .map((statement) => (statement as unknown as { toSQL(): Query }).toSQL())
      .find((query) => query.sql.includes('update "rsvp_changes"'))!;
    const { results } = await d1
      .prepare(`EXPLAIN QUERY PLAN ${log.sql}`)
      .bind(...log.params)
      .all<{ detail: string }>();
    const plan = results.map((r) => r.detail);
    expect(plan).toContain("MATERIALIZE everyone");
    expect(plan).toContain("SEARCH rsvp_changes USING INDEX rsvp_changes_family_idx (family_id=?)");
    expect(plan.at(-1)).toBe(
      "SEARCH everyone USING AUTOMATIC COVERING INDEX (person_leaves=? AND person_id=?)",
    );
  });

  it("moves 60 at once with all that is theirs, keeps one link an account in a household, and ends their sessions", async () => {
    const now = Temporal.Now.instant();
    await fillGuests(FILL);
    await db.insert(families).values({
      id: "fam_other",
      weddingId: BOOTSTRAP_WEDDING_ID,
      publicId: "OTHER-0001",
      familyName: "Other",
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(guests).values(
      ["g_other_1", "g_other_2"].map((id) => ({
        id,
        familyId: "fam_other",
        firstName: id,
        createdAt: now,
        updatedAt: now,
      })),
    );
    await db.insert(guests).values({
      id: "g_pat",
      familyId: "fam_fill",
      firstName: "Pat",
      source: "manual",
      plusOneOfGuestId: filler(0),
      createdAt: now,
      updatedAt: now,
    });
    await db
      .update(guests)
      .set({
        nickname: "Fil",
        plusOneAllowed: true,
        email: "fil@example.test",
        emailSource: "guest",
        emailConsentAt: now,
        emailConsentVersion: "guest-email-test",
        emailHash: "hash_fil",
      })
      .where(eq(guests.id, filler(0)));
    await db.insert(guestEvents).values([
      { guestId: filler(0), eventId: EVENT_A },
      { guestId: "g_pat", eventId: EVENT_A },
    ]);
    await db
      .insert(rsvps)
      .values([replyBy(filler(0), filler(1), true), replyBy(GUEST_2, GUEST_1, true)]);
    await db.insert(rsvpQuestions).values({
      id: "rq_move",
      weddingId: BOOTSTRAP_WEDDING_ID,
      eventId: EVENT_A,
      kind: "text",
      scope: "person",
      prompt: "A song?",
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(rsvpAnswers).values({
      questionId: "rq_move",
      eventId: EVENT_A,
      guestId: filler(0),
      textValue: "A song",
      answeredBy: "guest",
      updatedAt: now,
    });
    await db.insert(seatingPlans).values({
      id: "spl_move",
      weddingId: BOOTSTRAP_WEDDING_ID,
      eventId: EVENT_A,
      name: "Plan 1",
      selected: true,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(seatingTables).values({
      id: "stb_move",
      weddingId: BOOTSTRAP_WEDDING_ID,
      eventId: EVENT_A,
      planId: "spl_move",
      name: "Table 1",
      capacity: 8,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(seatingAssignments).values({
      tableId: "stb_move",
      planId: "spl_move",
      eventId: EVENT_A,
      guestId: filler(0),
      createdAt: now,
      seat: 0,
    });
    await db.insert(rsvpChanges).values(
      [filler(0), "g_pat"].map((guestId) => ({
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: "fam_fill",
        guestId,
        kind: "reply_new" as const,
        createdAt: now,
      })),
    );
    for (const [guestId, familyId, osnAccountId] of [
      [GUEST_1, FAMILY_ID, "acc_swap"],
      [filler(0), "fam_fill", "acc_swap"],
      [GUEST_2, FAMILY_ID, "acc_stay"],
      [filler(1), "fam_fill", "acc_stay"],
      [filler(2), "fam_fill", "acc_two"],
      ["g_other_1", "fam_other", "acc_two"],
    ] as const) {
      await db.insert(guestAccountLinks).values({
        id: `gal_${guestId}`,
        guestId,
        familyId,
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnAccountId,
        osnProfileId: `usr_${guestId}`,
        linkedAt: now,
        updatedAt: now,
      });
    }
    const open = (familyId: string, publicId: string, member: string | null) =>
      run(sessionService.create({ familyId, publicId }, undefined, member));
    await open("fam_fill", "FILL-0001", filler(5));
    await open("fam_other", "OTHER-0001", null);
    const bobs = await open(FAMILY_ID, PUBLIC_ID, GUEST_2);
    const [was] = await db
      .select()
      .from(guests)
      .where(eq(guests.id, filler(0)));
    const theirs = async () => ({
      answers: await db.select().from(rsvpAnswers),
      seats: await db.select().from(seatingAssignments),
      replies: (await db.select().from(rsvps).orderBy(asc(rsvps.id))).map(
        ({ submittedViaLink: _mark, ...row }) => row,
      ),
    });
    const before = await theirs();

    const plan = await move("imp_move", {
      [GUEST_1]: "fam_fill",
      g_other_1: FAMILY_ID,
      g_other_2: FAMILY_ID,
      ...Object.fromEntries(Array.from({ length: FILL }, (_, i) => [filler(i), FAMILY_ID])),
    });

    expect(plan.guestMoves).toHaveLength(FILL + 3);
    const homes = await db
      .select({ familyId: guests.familyId, n: count() })
      .from(guests)
      .groupBy(guests.familyId);
    expect(new Map(homes.map((h) => [h.familyId, h.n]))).toEqual(
      new Map([
        [FAMILY_ID, FILL + 4],
        ["fam_fill", 1],
      ]),
    );
    const [is] = await db
      .select()
      .from(guests)
      .where(eq(guests.id, filler(0)));
    expect(is).toEqual({ ...was!, familyId: FAMILY_ID, updatedAt: is!.updatedAt });
    expect(await theirs()).toEqual(before);
    expect((await db.select().from(rsvpChanges)).map((c) => c.familyId)).toEqual([
      FAMILY_ID,
      FAMILY_ID,
    ]);
    const linked = await db.select().from(guestAccountLinks).orderBy(asc(guestAccountLinks.id));
    expect(linked.map((l) => [l.guestId, l.familyId, l.osnAccountId])).toEqual([
      [GUEST_1, "fam_fill", "acc_swap"],
      [GUEST_2, FAMILY_ID, "acc_stay"],
      [filler(0), FAMILY_ID, "acc_swap"],
      [filler(2), FAMILY_ID, "acc_two"],
    ]);
    const marked = await db.select().from(rsvps).where(eq(rsvps.submittedViaLink, true));
    expect(marked.map((r) => r.guestId)).toEqual([GUEST_2]);
    expect((await db.select().from(sessions)).map((s) => s.memberGuestId)).toEqual([GUEST_2]);
    expect(await run(sessionService.validate(bobs.token))).toMatchObject({
      familyId: FAMILY_ID,
    });
    const invite = await run(claimService.lookup(PUBLIC_ID));
    expect(invite.rsvps.find((r) => r.guestId === GUEST_2)?.submittedBy).toBeNull();
    expect(invite.rsvps.find((r) => r.guestId === filler(0))?.submittedBy?.guestId).toBe(filler(1));
  });

  it("refuses a link, and hides the sender of a reply, written as the move commits", async () => {
    await fillGuests(1);
    const racing = (importId: string, moves: Readonly<Record<string, string>>) =>
      beforeFirstBatch(() => move(importId, moves));

    const refused = await Effect.runPromise(
      Effect.flip(
        accountLinkService.link({
          familyId: FAMILY_ID,
          guestId: GUEST_2,
          osnAccountId: "acc_race",
          osnProfileId: "usr_race",
          signIn: null,
          confirmed: true,
          emailNoticeVersion: null,
        }),
      ).pipe(Effect.provideService(DbService, racing("imp_race_link", { [GUEST_2]: "fam_fill" }))),
    );
    expect(refused._tag).toBe("GuestNotInFamily");
    expect(await db.select().from(guestAccountLinks)).toEqual([]);

    await move("imp_back", { [GUEST_2]: FAMILY_ID });
    await Effect.runPromise(
      rsvpService
        .submitRsvpsAndList(
          [
            {
              guestId: GUEST_2,
              eventId: EVENT_A,
              status: "attending",
              dietary: "",
              dietaryPresets: [],
              dietaryConsent: false,
              submittedByGuestId: GUEST_1,
            },
          ],
          FAMILY_ID,
        )
        .pipe(
          Effect.provideService(DbService, racing("imp_race_reply", { [GUEST_2]: "fam_fill" })),
        ),
    );
    const [stored] = await db.select().from(rsvps);
    expect(stored?.submittedByGuestId).toBe(GUEST_1);
    const theirs = await run(claimService.lookup("FILL-0001"));
    expect(theirs.rsvps.map((r) => [r.guestId, r.submittedBy])).toEqual([[GUEST_2, null]]);
    for (const saved of [
      await run(rsvpService.getRsvpsForFamily("fam_fill")),
      (await run(rsvpService.submitRsvpsAndList([], "fam_fill"))).rsvps,
    ]) {
      expect(saved.map((r) => [r.guestId, r.submittedBy])).toEqual([[GUEST_2, null]]);
    }
  });
});

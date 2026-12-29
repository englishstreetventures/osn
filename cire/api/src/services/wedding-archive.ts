import {
  budgetItems,
  events,
  families,
  imports,
  payments,
  registryItems,
  runOfShowItems,
  seatingAssignments,
  seatingPlans,
  tasks,
  vendors,
  weddingFaqs,
  weddingInviteCustomisations,
  weddings,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { Effect } from "effect";

import { DbService, dbQuery } from "../db";
import type { EffectDbService } from "../db/effect-handle";
import { serialiseCsv } from "../lib/csv";
import { startOrder } from "../lib/event-order";
import { StoredZip } from "../lib/stored-zip";
import { metricWeddingArchiveDownload, metricWeddingArchiveFile } from "../metrics";
import type { WeddingArchiveFileStatus } from "../metrics";
import { runCire } from "../observability";
import { INVITE_IMAGE_SLOTS } from "../schemas/invite";
import {
  cateringExportService,
  cateringRowCount,
  MAX_CATERING_EXPORT_ROWS,
} from "./catering-export";
import { giftCountSql, giftExportService, MAX_GIFT_EXPORT_ROWS } from "./gift-export";
import { SLOT_COLUMNS } from "./invite";
import { detectImageType } from "./invite-assets";
import type { OsnProfileDisplayResolver } from "./osn-bridge";
import { MAX_PLANNING_EXPORT_ROWS, planningExportService } from "./planning-export";
import { MAX_REGISTRY_EXPORT_ROWS, registryExportService } from "./registry-export";
import type { GiftPicture } from "./registry-export";
import { MAX_HOUSEHOLD_EXPORT_ROWS, rosterExportService } from "./roster-export";
import {
  MAX_RSVP_ANSWER_ROWS,
  rsvpAnswersViewService,
  shownAnswerCount,
} from "./rsvp-answers-view";
import { rsvpExportService, toCsv } from "./rsvp-export";
import { listedOnRunSheet } from "./run-sheet";
import { MAX_RUN_SHEET_EXPORT_ROWS, runSheetExportService } from "./run-sheet-export";
import { allPlansRowCount, MAX_SEATING_EXPORT_ROWS, seatingExportService } from "./seating-export";
import {
  inviteCsvOf,
  MAX_QUESTION_EXPORT_ROWS,
  settingsExportService,
  WEDDING_SETTINGS_COLUMNS,
  weddingCsvOf,
} from "./settings-export";
import { parseCsv } from "./spreadsheet";
import { stateExportService } from "./state-export";
import { tableExportService } from "./table-export";
import { MAX_VENDOR_EXPORT_ROWS, vendorExportService } from "./vendor-export";

/** How much of a wedding's R2 objects one archive holds. */
export interface ArchiveLimits {
  /** Objects read from R2, each one call to a Cloudflare service. */
  readonly files: number;
  /** Bytes of those objects in all. */
  readonly bytes: number;
}

export const ARCHIVE_LIMITS: ArchiveLimits = { files: 900, bytes: 256 * 1024 * 1024 };

const MAX_UPLOAD_ROWS = Math.ceil(ARCHIVE_LIMITS.files / 2);

/**
 * An image as the archive reads it: R2's object body, which also reports its
 * `size` and holds its unread `body`, so one too large for the archive's byte
 * limit is let go unread. `AssetsBucket`'s objects satisfy it without them.
 */
export interface ArchiveAssetObject {
  arrayBuffer(): Promise<ArrayBuffer>;
  readonly httpMetadata?: { contentType?: string };
  readonly size?: number;
  readonly body?: ReadableStream<Uint8Array> | null;
}

/** The image bucket as the archive reads it. `AssetsBucket` satisfies it. */
export interface ArchiveAssetsSource {
  get(key: string): Promise<ArchiveAssetObject | null> | ArchiveAssetObject | null;
}

/** The sheets bucket as the archive reads it. `R2Bucket` (`r2-imports.ts`) satisfies it. */
export interface ArchiveSheetsSource {
  get(
    key: string,
  ): Promise<{ text(): Promise<string> } | null> | { text(): Promise<string> } | null;
}

export interface ArchiveSources {
  readonly assets?: ArchiveAssetsSource;
  readonly sheets?: ArchiveSheetsSource;
}

/** One CSV in the archive, and whether its export's ceiling cut it. */
interface DataFile {
  readonly path: string;
  readonly text: string;
  readonly complete: boolean;
  readonly rowsInWedding?: number;
  readonly rowsInFile?: number;
}

/** One R2 object the archive will try to fetch. */
interface PlannedFile {
  /** What it is, in words a person reads in the manifest. */
  readonly what: string;
  /** Its path in the archive without an extension: an image's comes from its type, a sheet's is `.csv`. */
  readonly stem: string;
  readonly bucket: "assets" | "sheets";
  readonly key: string;
}

export interface ArchivePlan {
  /** The archive's one top folder, `cire-wedding-<slug>/`. */
  readonly folder: string;
  readonly wedding: { readonly id: string; readonly name: string; readonly slug: string };
  readonly createdAt: Temporal.Instant;
  readonly data: readonly DataFile[];
  readonly files: readonly PlannedFile[];
}

const IMAGE_EXTENSIONS = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

/**
 * `name` as one path segment: ASCII letters and digits joined by hyphens, at
 * most 40 characters, or `fallback` when nothing is left. No separator, dot or
 * other character from the wedding's own text reaches a path.
 */
export function pathSegment(name: string, fallback: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug || fallback;
}

const position = (index: number): string => String(index + 1).padStart(3, "0");

const day = (ms: number): string => epochMillisecondsToIso(ms).slice(0, 10);

function dataFile(path: string, text: string, rows?: { count: number; ceiling: number }): DataFile {
  if (!rows || rows.count <= rows.ceiling) return { path, text, complete: true };
  return { path, text, complete: false, rowsInWedding: rows.count, rowsInFile: rows.ceiling };
}

function readCounts(weddingId: string) {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const budgetIds = db
      .select({ id: budgetItems.id })
      .from(budgetItems)
      .where(eq(budgetItems.weddingId, weddingId));
    const eventIds = db
      .select({ id: events.id })
      .from(events)
      .where(eq(events.weddingId, weddingId));
    const selectedPlanIds = db
      .select({ id: seatingPlans.id })
      .from(seatingPlans)
      .where(and(inArray(seatingPlans.eventId, eventIds), eq(seatingPlans.selected, true)));
    const [row] = yield* dbQuery(() =>
      db
        .select({
          ...WEDDING_SETTINGS_COLUMNS,
          budget:
            sql<number>`(${db.$count(budgetItems, eq(budgetItems.weddingId, weddingId))} + ${db.$count(payments, inArray(payments.budgetItemId, budgetIds))})`.mapWith(
              Number,
            ),
          tasks: db.$count(tasks, eq(tasks.weddingId, weddingId)),
          gifts: giftCountSql(db, weddingId),
          seats: db.$count(seatingAssignments, inArray(seatingAssignments.planId, selectedPlanIds)),
          planRows: allPlansRowCount(weddingId),
          households: db.$count(
            families,
            and(eq(families.weddingId, weddingId), ne(families.kind, "host")),
          ),
          vendors: db.$count(vendors, eq(vendors.weddingId, weddingId)),
          registry: db.$count(registryItems, eq(registryItems.weddingId, weddingId)),
          questions: db.$count(weddingFaqs, eq(weddingFaqs.weddingId, weddingId)),
        })
        .from(weddings)
        .where(eq(weddings.id, weddingId))
        .all(),
    );
    if (!row) return yield* Effect.die(new Error("wedding archive: the wedding is gone"));
    return {
      settings: row,
      name: row.displayName,
      slug: row.slug,
      budget: row.budget,
      tasks: row.tasks,
      gifts: row.gifts,
      seats: row.seats,
      planRows: row.planRows,
      households: row.households,
      vendors: row.vendors,
      registry: row.registry,
      questions: row.questions,
    };
  });
}

function readCutCounts(
  weddingId: string,
  cut: { rsvpAnswers: boolean; catering: boolean; runSheet: boolean },
) {
  return Effect.gen(function* () {
    const uncounted = { rsvpAnswers: 0, catering: 0, runSheet: 0 };
    if (!cut.rsvpAnswers && !cut.catering && !cut.runSheet) return uncounted;
    const db = yield* DbService;
    const none = sql<number>`0`.mapWith(Number);
    const eventIds = db
      .select({ id: events.id })
      .from(events)
      .where(eq(events.weddingId, weddingId));
    const [row] = yield* dbQuery(() =>
      db
        .select({
          rsvpAnswers: cut.rsvpAnswers ? shownAnswerCount(weddingId) : none,
          catering: cut.catering ? cateringRowCount(db, weddingId) : none,
          runSheet: cut.runSheet
            ? sql<number>`(${db.$count(events, eq(events.weddingId, weddingId))} + ${db.$count(runOfShowItems, inArray(runOfShowItems.eventId, eventIds))} + ${db.$count(tasks, listedOnRunSheet(weddingId))})`.mapWith(
                Number,
              )
            : none,
        })
        .from(weddings)
        .where(eq(weddings.id, weddingId))
        .all(),
    );
    return row ?? uncounted;
  });
}

function readFileRows(weddingId: string) {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [customisations, eventRows, uploadRows] = yield* Effect.all(
      [
        dbQuery(() =>
          db
            .select()
            .from(weddingInviteCustomisations)
            .where(eq(weddingInviteCustomisations.weddingId, weddingId))
            .limit(1)
            .all(),
        ),
        dbQuery(() =>
          db
            .select({ name: events.name, key: events.eventImageKey })
            .from(events)
            .where(eq(events.weddingId, weddingId))
            .orderBy(...startOrder)
            .all(),
        ),
        dbQuery(() =>
          db
            .select({
              uploadedAt: imports.uploadedAt,
              eventsKey: imports.eventsR2Key,
              guestsKey: imports.guestsR2Key,
            })
            .from(imports)
            .where(
              and(
                eq(imports.weddingId, weddingId),
                eq(imports.kind, "import"),
                inArray(imports.status, ["applied", "reverted"]),
              ),
            )
            .orderBy(desc(imports.uploadedAt), asc(imports.id))
            .limit(MAX_UPLOAD_ROWS)
            .all(),
        ),
      ],
      { concurrency: "unbounded" },
    );
    return { customisation: customisations[0], eventRows, uploadRows };
  });
}

function planFiles(
  rows: {
    readonly customisation: typeof weddingInviteCustomisations.$inferSelect | undefined;
    readonly eventRows: ReadonlyArray<{ name: string; key: string | null }>;
    readonly uploadRows: ReadonlyArray<{
      uploadedAt: number;
      eventsKey: string;
      guestsKey: string;
    }>;
  },
  pictures: ReadonlyArray<GiftPicture>,
): PlannedFile[] {
  const files: PlannedFile[] = [];
  for (const slot of INVITE_IMAGE_SLOTS) {
    const key = rows.customisation?.[SLOT_COLUMNS[slot].key];
    if (key) {
      files.push({
        what: `Invite image: ${slot}`,
        stem: `files/invite/${slot}`,
        bucket: "assets",
        key,
      });
    }
  }
  rows.eventRows.forEach((event, i) => {
    if (!event.key) return;
    files.push({
      what: `Event image: ${event.name}`,
      stem: `files/events/${position(i)}-${pathSegment(event.name, "event")}`,
      bucket: "assets",
      key: event.key,
    });
  });
  pictures.forEach((item, i) => {
    if (!item.imageKey) return;
    files.push({
      what: `Gift image: ${item.title}`,
      stem: `files/registry/${position(i)}-${pathSegment(item.title, "gift")}`,
      bucket: "assets",
      key: item.imageKey,
    });
  });
  rows.uploadRows.forEach((upload, i) => {
    const stem = `files/uploads/${day(upload.uploadedAt)}-${position(i)}`;
    files.push({
      what: `Uploaded events sheet, ${day(upload.uploadedAt)}`,
      stem: `${stem}-events`,
      bucket: "sheets",
      key: upload.eventsKey,
    });
    files.push({
      what: `Uploaded guest sheet, ${day(upload.uploadedAt)}`,
      stem: `${stem}-guests`,
      bucket: "sheets",
      key: upload.guestsKey,
    });
  });
  return files;
}

const README = (name: string, createdAt: Temporal.Instant): string =>
  [
    `${name}: everything Cire holds for this wedding`,
    `Downloaded ${epochMillisecondsToIso(createdAt.epochMilliseconds)}`,
    "",
    "The .csv files open in Excel, Numbers or Google Sheets.",
    "",
    "wedding.csv                the wedding's settings",
    "guests.csv                 every guest, with their household's code and invitations",
    "households.csv             every household, with its code",
    "events.csv                 the schedule",
    "rsvps.csv                  every guest's reply to each event",
    "rsvp-question-answers.csv  what guests answered to your RSVP questions",
    "catering.csv               every guest coming to each event, with their table, meal and dietary needs",
    "catering-totals.csv        how many of each meal each event needs",
    "seating.csv                the seating plans in use, for the venue",
    "seating-plans.csv          every seating plan, in use or not",
    "registry.csv               the gift list",
    "gifts.csv                  what guests gave",
    "budget.csv                 the budget and its payments",
    "tasks.csv                  the checklist",
    "run-sheet.csv              the day itself: when each event and task starts, and who has it",
    "vendors.csv                the vendor list",
    "invite.csv                 the invitation's words and look",
    "questions.csv              the invitation's questions and answers",
    "for-import/                the schedule and guest list as Cire imports them, to set the wedding up again",
    "files/                     the pictures on the invitation, the schedule and the gift list,",
    "                           and the spreadsheets you uploaded",
    "",
    "manifest.json lists every file. Where a file is not complete, or a picture or",
    "spreadsheet was left out, it says why.",
    "",
  ].join("\r\n");

export const weddingArchiveService = {
  /**
   * Every database read the archive needs: each file's CSV, the counts that
   * say whether a ceiling cut one, and the R2 objects to fetch. The answers,
   * catering and run sheet files say themselves whether they were cut, and only
   * a cut one is counted, since that count reads every row the file did. A failed read
   * dies, and the route answers 500 before any byte of the archive.
   */
  read(
    weddingId: string,
    now: Temporal.Instant = Temporal.Now.instant(),
    resolveDisplays?: OsnProfileDisplayResolver,
  ): Effect.Effect<ArchivePlan, never, DbService | EffectDbService> {
    return Effect.gen(function* () {
      const [
        counts,
        fileRows,
        registry,
        guestsCsv,
        householdsCsv,
        eventsCsv,
        rsvps,
        rsvpAnswers,
        catering,
        cateringTotalsCsv,
        seatingCsv,
        seatingPlansCsv,
        giftsCsv,
        budgetCsv,
        tasksCsv,
        runSheet,
        vendorsCsv,
        questionsCsv,
        importEventsCsv,
        importGuestsCsv,
      ] = yield* Effect.all(
        [
          readCounts(weddingId),
          readFileRows(weddingId),
          registryExportService.items(weddingId),
          tableExportService.guestsCsv(weddingId),
          rosterExportService.householdsCsv(weddingId),
          tableExportService.eventsCsv(weddingId),
          rsvpExportService.build(weddingId),
          rsvpAnswersViewService.answersCsv(weddingId),
          cateringExportService.cateringCsv(weddingId),
          cateringExportService.totalsCsv(weddingId),
          seatingExportService.seatingCsv(weddingId),
          seatingExportService.allPlansCsv(weddingId),
          giftExportService.giftsCsv(weddingId),
          planningExportService.budgetCsv(weddingId),
          planningExportService.tasksCsv(weddingId, resolveDisplays),
          runSheetExportService.csv(
            { weddingId, scope: "full", viewerHostId: "", output: "archive" },
            resolveDisplays,
          ),
          vendorExportService.vendorsCsv(weddingId),
          settingsExportService.questionsCsv(weddingId),
          stateExportService.downloadEventsCsv(weddingId, "import"),
          stateExportService.downloadGuestsCsv(weddingId, "import"),
        ],
        { concurrency: 4 },
      );
      const cutCounts = yield* readCutCounts(weddingId, {
        rsvpAnswers: rsvpAnswers.cut,
        catering: catering.cut,
        runSheet: runSheet.cut,
      });
      const data = [
        dataFile("wedding.csv", weddingCsvOf(counts.settings)),
        dataFile("guests.csv", guestsCsv),
        dataFile("households.csv", householdsCsv, {
          count: counts.households,
          ceiling: MAX_HOUSEHOLD_EXPORT_ROWS,
        }),
        dataFile("events.csv", eventsCsv),
        dataFile("rsvps.csv", toCsv(rsvps)),
        dataFile("rsvp-question-answers.csv", rsvpAnswers.csv, {
          count: cutCounts.rsvpAnswers,
          ceiling: MAX_RSVP_ANSWER_ROWS,
        }),
        dataFile("catering.csv", catering.csv, {
          count: cutCounts.catering,
          ceiling: MAX_CATERING_EXPORT_ROWS,
        }),
        dataFile("catering-totals.csv", cateringTotalsCsv),
        dataFile("seating.csv", seatingCsv, {
          count: counts.seats,
          ceiling: MAX_SEATING_EXPORT_ROWS,
        }),
        dataFile("seating-plans.csv", seatingPlansCsv, {
          count: counts.planRows,
          ceiling: MAX_SEATING_EXPORT_ROWS,
        }),
        dataFile("registry.csv", registry.csv, {
          count: counts.registry,
          ceiling: MAX_REGISTRY_EXPORT_ROWS,
        }),
        dataFile("gifts.csv", giftsCsv, { count: counts.gifts, ceiling: MAX_GIFT_EXPORT_ROWS }),
        dataFile("budget.csv", budgetCsv, {
          count: counts.budget,
          ceiling: MAX_PLANNING_EXPORT_ROWS,
        }),
        dataFile("tasks.csv", tasksCsv, { count: counts.tasks, ceiling: MAX_PLANNING_EXPORT_ROWS }),
        dataFile("run-sheet.csv", runSheet.csv, {
          count: cutCounts.runSheet,
          ceiling: MAX_RUN_SHEET_EXPORT_ROWS,
        }),
        dataFile("vendors.csv", vendorsCsv, {
          count: counts.vendors,
          ceiling: MAX_VENDOR_EXPORT_ROWS,
        }),
        dataFile("invite.csv", inviteCsvOf(fileRows.customisation)),
        dataFile("questions.csv", questionsCsv, {
          count: counts.questions,
          ceiling: MAX_QUESTION_EXPORT_ROWS,
        }),
        dataFile("for-import/events.csv", importEventsCsv),
        dataFile("for-import/guests.csv", importGuestsCsv),
      ];
      return {
        folder: `cire-wedding-${counts.slug}/`,
        wedding: { id: weddingId, name: counts.name, slug: counts.slug },
        createdAt: now,
        data,
        files: planFiles(fileRows, registry.pictures),
      };
    }).pipe(Effect.withSpan("cire.wedding.archive.read"));
  },

  /**
   * The archive as a byte stream, one entry per pull (a high-water mark of
   * zero, so nothing is fetched before the reader asks): the README, each CSV,
   * each R2 object the limits admit, then the manifest and the ZIP's central
   * directory. A failure the entries cannot absorb errors the stream, so the
   * download ends without the central directory and no reader takes it for a
   * whole archive.
   */
  stream(
    plan: ArchivePlan,
    sources: ArchiveSources,
    limits: ArchiveLimits = ARCHIVE_LIMITS,
  ): ReadableStream<Uint8Array> {
    const zip = new StoredZip();
    const listed: { what: string; path: string | null; status: WeddingArchiveFileStatus }[] = [];
    const encoder = new TextEncoder();
    const entry = (path: string, bytes: Uint8Array) =>
      zip.add(`${plan.folder}${path}`, bytes, plan.createdAt.epochMilliseconds);
    const record = (file: PlannedFile, status: WeddingArchiveFileStatus, path: string | null) => {
      listed.push({ what: file.what, path, status });
      metricWeddingArchiveFile(status);
    };

    let reads = 0;
    let bytesIn = 0;
    const assetPrefix = `assets/${plan.wedding.id}/`;
    const fetchFile = async (
      file: PlannedFile,
    ): Promise<{ path: string; bytes: Uint8Array } | null> => {
      const leftOut = (status: WeddingArchiveFileStatus) => {
        record(file, status, null);
        return null;
      };
      const source = file.bucket === "assets" ? sources.assets : sources.sheets;
      if (!source) return leftOut("unavailable");
      if (file.bucket === "assets" && !file.key.startsWith(assetPrefix)) return leftOut("missing");
      if (reads >= limits.files) return leftOut("over_limit");
      reads += 1;
      let bytes: Uint8Array;
      let path: string;
      try {
        if (file.bucket === "assets") {
          const object = await (source as ArchiveAssetsSource).get(file.key);
          if (!object) return leftOut("missing");
          if (object.size !== undefined && bytesIn + object.size > limits.bytes) {
            await object.body?.cancel();
            return leftOut("over_limit");
          }
          const buffer = await object.arrayBuffer();
          bytes = new Uint8Array(buffer);
          const type = object.httpMetadata?.contentType ?? detectImageType(buffer) ?? "";
          path = `${file.stem}.${IMAGE_EXTENSIONS.get(type) ?? "bin"}`;
        } else {
          const object = await (source as ArchiveSheetsSource).get(file.key);
          if (!object) return leftOut("missing");
          const [header = [], ...rows] = parseCsv(await object.text());
          bytes = encoder.encode(serialiseCsv(header, rows));
          path = `${file.stem}.csv`;
        }
      } catch {
        return leftOut("unreadable");
      }
      if (bytesIn + bytes.byteLength > limits.bytes) return leftOut("over_limit");
      bytesIn += bytes.byteLength;
      record(file, "included", path);
      return { path, bytes };
    };

    async function* entries(): AsyncGenerator<Uint8Array[]> {
      yield entry("README.txt", encoder.encode(README(plan.wedding.name, plan.createdAt)));
      for (const file of plan.data) yield entry(file.path, encoder.encode(file.text));
      for (const file of plan.files) {
        // oxlint-disable-next-line no-await-in-loop -- one object at a time keeps one in memory
        const fetched = await fetchFile(file);
        if (fetched) yield entry(fetched.path, fetched.bytes);
      }
      const manifest = {
        format: "cire-wedding-archive",
        version: 1,
        wedding: plan.wedding,
        createdAt: epochMillisecondsToIso(plan.createdAt.epochMilliseconds),
        data: plan.data.map(({ text: _text, ...file }) => file),
        files: listed,
        limits,
      };
      yield entry("manifest.json", encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`));
      yield zip.end();
    }

    const steps = entries();
    const weddingId = plan.wedding.id;
    return new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          try {
            for (;;) {
              // oxlint-disable-next-line no-await-in-loop -- steps are inherently sequential
              const step = await steps.next();
              if (step.done) {
                metricWeddingArchiveDownload("ok");
                controller.close();
                return;
              }
              for (const chunk of step.value) controller.enqueue(chunk);
              return;
            }
          } catch (cause) {
            metricWeddingArchiveDownload("error");
            await runCire(
              Effect.logError("wedding archive stream failed").pipe(
                Effect.annotateLogs({ weddingId }),
              ),
            );
            controller.error(cause);
          }
        },
        async cancel() {
          await steps.return(undefined);
        },
      },
      { highWaterMark: 0 },
    );
  },
};

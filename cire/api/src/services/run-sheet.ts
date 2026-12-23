import { events, taskAssignees, tasks, weddingHosts } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, asc, eq, inArray, isNotNull, or } from "drizzle-orm";
import { Effect } from "effect";

import { commitBatchResults, DbService, dbQuery } from "../db";
import { mentionedSeats } from "../lib/mentions";
import { orderRunSheet } from "../lib/run-sheet";
import type { RunSheetEventRow, RunSheetItem } from "../lib/run-sheet";
import { metricRunSheetRead } from "../metrics";
import type { RunSheetOutput } from "../metrics";
import { runSheetVisibleTo } from "../middleware/wedding-role";
import type { RunSheetScope } from "./hosts";
import type { OsnProfileDisplay, OsnProfileDisplayResolver } from "./osn-bridge";
import { runOfShowColumn, runOfShowFrom } from "./run-of-show";
import { eventTimesOf, weddingAssignees, withAssignees } from "./tasks";
import type { AssigneeRow, TaskRow } from "./tasks";

interface SeatRow {
  hostId: string;
  osnProfileId: string;
}

/** A seat holding one of the reader's tasks, or mentioned in the notes of one,
 *  before its name is looked up. */
interface RunSheetSeat extends SeatRow {
  /** False for a seat only mentioned: its photo is never answered. */
  holds: boolean;
}

interface RunSheetRead {
  scope: RunSheetScope;
  viewerHostId: string;
  /** When it was read, by this server's clock, from just before the read: a
   *  printed or downloaded copy says how old it is by this. */
  readAt: string;
  /** There are more tasks than the read's `taskLimit`, and they are left out. */
  tasksCut: boolean;
  items: RunSheetItem[];
  /** The holders of the answered tasks, then the seats only mentioned in them. */
  people: RunSheetSeat[];
}

/** Who reads a run sheet: their seat, and how much of the day it entitles
 *  them to. */
export interface RunSheetReader {
  weddingId: string;
  scope: RunSheetScope;
  /** The reader's seat. Decides what an `own` read holds; a `full` one
   *  ignores it. */
  viewerHostId: string;
}

/** The tasks a wedding's run sheet lists: those with a time of their own, those
 *  linked to an event, and those filed under the day itself. */
export const listedOnRunSheet = (weddingId: string) =>
  and(
    eq(tasks.weddingId, weddingId),
    or(isNotNull(tasks.runAt), isNotNull(tasks.eventId), eq(tasks.timeframeBucket, "day_of")),
  );

export const runSheetService = {
  /**
   * One batch of four reads — the listed tasks, their holders, the events and
   * the seats — then the narrowing, the derived times and the order, in the
   * Worker. For `own` the first three already keep to the reader's tasks (the
   * tasks they hold, those tasks' holders and events). The seats are read
   * whole for either scope: a wedding has few, and matching each against the
   * notes in SQL would read every held task once per seat. The Worker's
   * narrowing below decides what is answered. The tasks are read unsorted:
   * `orderRunSheet` puts the whole day in order. `taskLimit` bounds the tasks
   * and their holders for a file with a row ceiling: the read stops one past it
   * and answers whether there were more. Only then are they sorted, so that the
   * same tasks are kept each time. A database failure is logged with the
   * wedding, the scope and the output alone: a task's text, a person and an
   * event's address never reach a log.
   */
  read(
    input: RunSheetReader & { output?: RunSheetOutput; taskLimit?: number },
  ): Effect.Effect<RunSheetRead, never, DbService> {
    const { weddingId, scope, viewerHostId, output = "view", taskLimit } = input;
    return Effect.gen(function* () {
      const db = yield* DbService;
      const own = scope === "own";
      const held = () =>
        db
          .select({ taskId: taskAssignees.taskId })
          .from(taskAssignees)
          .where(
            and(eq(taskAssignees.hostId, viewerHostId), eq(taskAssignees.weddingId, weddingId)),
          );
      const listed = and(listedOnRunSheet(weddingId), own ? inArray(tasks.id, held()) : undefined);
      const everyTask = db.select().from(tasks).where(listed);
      const kept = [asc(tasks.sortOrder), asc(tasks.id)];
      const heldTasks =
        taskLimit === undefined
          ? own
            ? inArray(taskAssignees.taskId, held())
            : undefined
          : inArray(
              taskAssignees.taskId,
              db
                .select({ id: tasks.id })
                .from(tasks)
                .where(listed)
                .orderBy(...kept)
                .limit(taskLimit + 1),
            );
      const readAt = Temporal.Now.instant().toString({ smallestUnit: "millisecond" });
      const [taskRows, assigned, eventRows, seats] = yield* dbQuery(() =>
        commitBatchResults(db, [
          taskLimit === undefined ? everyTask : everyTask.orderBy(...kept).limit(taskLimit + 1),
          weddingAssignees(db, weddingId, heldTasks),
          db
            .select({
              id: events.id,
              name: events.name,
              startAt: events.startAt,
              endAt: events.endAt,
              timezone: events.timezone,
              venueName: events.venueName,
              address: events.address,
              sortOrder: events.sortOrder,
              runOfShow: runOfShowColumn,
            })
            .from(events)
            .where(
              and(
                eq(events.weddingId, weddingId),
                own
                  ? inArray(
                      events.id,
                      db
                        .select({ eventId: tasks.eventId })
                        .from(tasks)
                        .where(and(eq(tasks.weddingId, weddingId), inArray(tasks.id, held()))),
                    )
                  : undefined,
              ),
            ),
          db
            .select({ hostId: weddingHosts.id, osnProfileId: weddingHosts.osnProfileId })
            .from(weddingHosts)
            .where(eq(weddingHosts.weddingId, weddingId))
            .orderBy(asc(weddingHosts.createdAt), asc(weddingHosts.id)),
        ]),
      );

      const weddingEvents = (
        eventRows as Array<Omit<RunSheetEventRow, "runOfShow"> & { runOfShow: string | null }>
      ).map((row): RunSheetEventRow => ({
        id: row.id,
        name: row.name,
        startAt: row.startAt,
        endAt: row.endAt,
        timezone: row.timezone,
        venueName: row.venueName,
        address: row.address,
        sortOrder: row.sortOrder,
        runOfShow: runOfShowFrom(row.runOfShow),
      }));
      const withHolders = withAssignees(
        (taskRows as TaskRow[]).slice(0, taskLimit),
        assigned as AssigneeRow[],
        eventTimesOf(weddingEvents),
      );
      const visible = runSheetVisibleTo(scope, viewerHostId, withHolders);

      const linked = new Set(visible.flatMap((task) => (task.eventId ? [task.eventId] : [])));
      const shownEvents =
        scope === "full" ? weddingEvents : weddingEvents.filter((event) => linked.has(event.id));
      const holding = new Set(visible.flatMap((task) => task.assigneeHostIds));
      const mentioned = new Set(visible.flatMap((task) => mentionedSeats(task.notes)));
      const rows = seats as SeatRow[];
      const holders = rows.filter((seat) => holding.has(seat.hostId));
      const onlyMentioned = rows.filter(
        (seat) => mentioned.has(seat.hostId) && !holding.has(seat.hostId),
      );

      return {
        scope,
        viewerHostId,
        readAt,
        tasksCut: taskLimit !== undefined && (taskRows as TaskRow[]).length > taskLimit,
        items: orderRunSheet(shownEvents, visible),
        people: [
          ...holders.map(({ hostId, osnProfileId }) => ({ hostId, osnProfileId, holds: true })),
          ...onlyMentioned.map(({ hostId, osnProfileId }) => ({
            hostId,
            osnProfileId,
            holds: false,
          })),
        ],
      };
    }).pipe(
      Effect.tap(() => Effect.sync(() => metricRunSheetRead(scope, output, "ok"))),
      Effect.tapDefect(() =>
        Effect.sync(() => metricRunSheetRead(scope, output, "error")).pipe(
          Effect.andThen(Effect.logError("run sheet read failed")),
          Effect.annotateLogs({ weddingId, scope, output }),
        ),
      ),
      Effect.withSpan("cire.run_sheet.read"),
    );
  },

  /**
   * How to show each person of a read, by OSN profile id. Never fails the
   * read: with no resolver, nobody to look up, or a lookup that fails, the
   * answer is empty and each reader falls back to words for a person with no
   * name.
   */
  displays(
    weddingId: string,
    people: readonly RunSheetSeat[],
    resolveDisplays: OsnProfileDisplayResolver | undefined,
  ): Effect.Effect<ReadonlyMap<string, OsnProfileDisplay>> {
    const ids = [...new Set(people.map((person) => person.osnProfileId))];
    const nobody: ReadonlyMap<string, OsnProfileDisplay> = new Map();
    if (!resolveDisplays || ids.length === 0) return Effect.succeed(nobody);
    return Effect.tryPromise(() => resolveDisplays(ids)).pipe(
      Effect.catch(() =>
        Effect.logWarning("run sheet names unresolved").pipe(
          Effect.annotateLogs({ weddingId }),
          Effect.as(nobody),
        ),
      ),
    );
  },
};

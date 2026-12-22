import { events, taskAssignees, tasks, weddingHosts } from "@cire/db";
import { and, asc, eq, inArray, isNotNull, or } from "drizzle-orm";
import { Effect } from "effect";

import { commitBatchResults, DbService, dbQuery } from "../db";
import { mentionedSeats } from "../lib/mentions";
import { orderRunSheet } from "../lib/run-sheet";
import type { RunSheetEventRow, RunSheetItem } from "../lib/run-sheet";
import { metricRunSheetRead } from "../metrics";
import { runSheetVisibleTo } from "../middleware/wedding-role";
import type { RunSheetScope } from "./hosts";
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
  items: RunSheetItem[];
  /** The holders of the answered tasks, then the seats only mentioned in them. */
  people: RunSheetSeat[];
}

export const runSheetService = {
  /**
   * One batch of four reads — the listed tasks, their holders, the events and
   * the seats — then the narrowing, the derived times and the order, in the
   * Worker. For `own` the first three already keep to the reader's tasks (the
   * tasks they hold, those tasks' holders and events). The seats are read
   * whole for either scope: a wedding has few, and matching each against the
   * notes in SQL would read every held task once per seat. The Worker's
   * narrowing below decides what is answered. The tasks are read unsorted:
   * `orderRunSheet` puts the whole day in order. A database failure is logged
   * with the wedding and the scope alone: a task's text, a person and an
   * event's address never reach a log.
   */
  read(input: {
    weddingId: string;
    scope: RunSheetScope;
    viewerHostId: string;
  }): Effect.Effect<RunSheetRead, never, DbService> {
    const { weddingId, scope, viewerHostId } = input;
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
      const [taskRows, assigned, eventRows, seats] = yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .select()
            .from(tasks)
            .where(
              and(
                eq(tasks.weddingId, weddingId),
                or(
                  isNotNull(tasks.runAt),
                  isNotNull(tasks.eventId),
                  eq(tasks.timeframeBucket, "day_of"),
                ),
                own ? inArray(tasks.id, held()) : undefined,
              ),
            ),
          weddingAssignees(db, weddingId, own ? viewerHostId : undefined),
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
      const listed = withAssignees(
        taskRows as TaskRow[],
        assigned as AssigneeRow[],
        eventTimesOf(weddingEvents),
      );
      const visible = runSheetVisibleTo(scope, viewerHostId, listed);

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
      Effect.tap(() => Effect.sync(() => metricRunSheetRead(scope, "ok"))),
      Effect.tapDefect(() =>
        Effect.sync(() => metricRunSheetRead(scope, "error")).pipe(
          Effect.andThen(Effect.logError("run sheet read failed")),
          Effect.annotateLogs({ weddingId, scope }),
        ),
      ),
      Effect.withSpan("cire.run_sheet.read"),
    );
  },
};

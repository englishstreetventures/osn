import { events, taskAssignees, tasks, weddingHosts } from "@cire/db";
import { and, asc, eq, exists, inArray, isNotNull, or, sql } from "drizzle-orm";
import { Effect } from "effect";

import { commitBatchResults, DbService, dbQuery } from "../db";
import { MENTION_END, MENTION_START, mentionedSeats } from "../lib/mentions";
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
   * Worker. For `own` each read already keeps to the reader's tasks (the
   * tasks they hold, those tasks' holders and events, the seats holding
   * them or mentioned in their notes), so a helper's read does not grow with the rest of the wedding; the
   * Worker's narrowing below still decides what is answered. The tasks are
   * read unsorted: `orderRunSheet` puts the whole day in order. A database
   * failure is logged with the wedding and the scope alone: a task's text, a
   * person and an event's address never reach a log.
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
            .where(
              and(
                eq(weddingHosts.weddingId, weddingId),
                own
                  ? or(
                      inArray(
                        weddingHosts.id,
                        db
                          .select({ hostId: taskAssignees.hostId })
                          .from(taskAssignees)
                          .where(
                            and(
                              eq(taskAssignees.weddingId, weddingId),
                              inArray(taskAssignees.taskId, held()),
                            ),
                          ),
                      ),
                      exists(
                        db
                          .select({ one: sql`1` })
                          .from(tasks)
                          .where(
                            and(
                              eq(tasks.weddingId, weddingId),
                              inArray(tasks.id, held()),
                              sql`instr(${tasks.notes}, ${MENTION_START} || ${weddingHosts.id} || ${MENTION_END}) > 0`,
                            ),
                          ),
                      ),
                    )
                  : undefined,
              ),
            )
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
          ...holders.map((seat) => ({ ...seat, holds: true })),
          ...onlyMentioned.map((seat) => ({ ...seat, holds: false })),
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

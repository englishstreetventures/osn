import { Effect } from "effect";

/** `csv` as a download called `filename`, which nothing on the way may keep. */
export const csvAttachment = (csv: string, filename: string) =>
  new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

/** A download that failed: a 500 as JSON, and a log line naming the file and
 *  the wedding and nothing in either. */
export const exportDefect = (
  set: { status?: number | string },
  exportName: string,
  weddingId: string,
) =>
  Effect.gen(function* () {
    yield* Effect.logError("csv export failed", { export: exportName, weddingId });
    set.status = 500;
    return { error: "Internal error" };
  });

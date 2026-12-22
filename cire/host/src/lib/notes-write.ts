import { apiUrl, isAuthExpired, weddingPath } from "./api";
import {
  beginTaskWrite,
  peekCachedTasks,
  readTaskRow,
  setCachedTasks,
  type TaskWire,
} from "./tasks-store";

/** The most characters a task's notes hold as stored, each mention counted as
 *  its seat id (`MAX_NOTES_CHARS` in cire-api's `schemas/tasks.ts`). */
export const MAX_NOTES_CHARS = 2000;

type NotesSaveResult = { ok: true } | { ok: false; reason: "signed_out" | "failed" };

type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Save a task's notes, `null` for none, as one of the portal's own task writes
 * ({@link beginTaskWrite}). The last save wins, as for a task's other fields.
 * The answer replaces the cached row. Never throws: a signed-out answer is
 * `signed_out`, for the caller to send the organiser to sign in.
 */
export async function saveTaskNotes(
  authFetch: AuthFetch,
  weddingId: string,
  taskId: string,
  notes: string | null,
): Promise<NotesSaveResult> {
  const done = beginTaskWrite(weddingId);
  try {
    const res = await authFetch(
      apiUrl(weddingPath(weddingId, `/tasks/${encodeURIComponent(taskId)}`)),
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes }),
      },
    );
    if (res.status === 401) return { ok: false, reason: "signed_out" };
    if (!res.ok) return { ok: false, reason: "failed" };
    const saved = readTaskRow(((await res.json()) as { task: TaskWire }).task);
    const rows = peekCachedTasks(weddingId);
    if (rows)
      setCachedTasks(
        weddingId,
        rows.map((t) => (t.id === saved.id ? saved : t)),
      );
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: isAuthExpired(err) ? "signed_out" : "failed" };
  } finally {
    done();
  }
}

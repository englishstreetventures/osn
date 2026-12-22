import { apiUrl, type AuthFetch, isAuthExpired, weddingPath } from "./api";
import {
  beginTaskWrite,
  peekCachedTasks,
  readTaskRow,
  setCachedTasks,
  type TaskRow,
  type TaskWire,
} from "./tasks-store";

export type TaskPatch = Partial<Pick<TaskRow, "title" | "dueAt" | "notes">>;

/** `status` is cire-api's, and 0 when no answer came. */
export type TaskPatchResult =
  | { ok: true }
  | { ok: false; reason: "signed_out" }
  | { ok: false; reason: "failed"; status: number };

/**
 * Change a task's own fields as one of the portal's task writes
 * ({@link beginTaskWrite}). The last save wins. The answer replaces the cached
 * row. Never throws: a signed-out answer is `signed_out`, for the caller to
 * send the organiser to sign in.
 */
export async function patchTask(
  authFetch: AuthFetch,
  weddingId: string,
  taskId: string,
  patch: TaskPatch,
): Promise<TaskPatchResult> {
  const done = beginTaskWrite(weddingId);
  try {
    const res = await authFetch(
      apiUrl(weddingPath(weddingId, `/tasks/${encodeURIComponent(taskId)}`)),
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      },
    );
    if (res.status === 401) return { ok: false, reason: "signed_out" };
    if (!res.ok) return { ok: false, reason: "failed", status: res.status };
    const saved = readTaskRow(((await res.json()) as { task: TaskWire }).task);
    const rows = peekCachedTasks(weddingId);
    if (rows)
      setCachedTasks(
        weddingId,
        rows.map((t) => (t.id === saved.id ? saved : t)),
      );
    return { ok: true };
  } catch (err) {
    return isAuthExpired(err)
      ? { ok: false, reason: "signed_out" }
      : { ok: false, reason: "failed", status: 0 };
  } finally {
    done();
  }
}

import { apiUrl, type AuthFetch, isAuthExpired, weddingPath } from "./api";
import {
  beginTaskWrite,
  peekCachedTasks,
  readTaskRow,
  setCachedTasks,
  type TaskRow,
  type TaskWire,
} from "./tasks-store";
import { createWriteQueue } from "./write-queue";

export type TaskPatch = Partial<Pick<TaskRow, "title" | "dueAt" | "notes" | "status">>;

/** `status` is cire-api's, and 0 when no answer came. */
export type TaskPatchResult =
  | { ok: true }
  | { ok: false; reason: "signed_out" }
  | { ok: false; reason: "failed"; status: number };

/** The turn of a write to one task: {@link createWriteQueue}. */
export const inTaskTurn = createWriteQueue();

const sentOf = (saved: TaskRow, patch: TaskPatch): Partial<TaskRow> => ({
  ...Object.fromEntries(
    Object.keys(patch).map((field) => [field, saved[field as keyof TaskPatch]]),
  ),
  ...("status" in patch ? { completedAt: saved.completedAt } : undefined),
});

/**
 * Change a task's own fields as one of the portal's task writes
 * ({@link beginTaskWrite}). The last save wins. Of the answer, only the
 * fields sent go into the cached row, so a tick waiting its turn stays. Never
 * throws: a signed-out answer is `signed_out`, for the caller to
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
    const res = await inTaskTurn(taskId, () =>
      authFetch(apiUrl(weddingPath(weddingId, `/tasks/${encodeURIComponent(taskId)}`)), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      }),
    );
    if (res.status === 401) return { ok: false, reason: "signed_out" };
    if (!res.ok) return { ok: false, reason: "failed", status: res.status };
    const saved = readTaskRow(((await res.json()) as { task: TaskWire }).task);
    const rows = peekCachedTasks(weddingId);
    if (rows)
      setCachedTasks(
        weddingId,
        rows.map((t) => (t.id === saved.id ? Object.assign({}, t, sentOf(saved, patch)) : t)),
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

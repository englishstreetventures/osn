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

const newest = new Map<string, symbol>();
const slot = (taskId: string, field: string) => `${taskId}.${field}`;

/**
 * Change a task's own fields as one of the portal's task writes
 * ({@link beginTaskWrite}). The last save wins. Of the answer, only the fields
 * sent go into the cached row, less any that a later write has sent since, so an
 * untick waiting its turn stays. A status brings with it the two dates the
 * server sets by it. Never throws: a signed-out answer is `signed_out`, for the
 * caller to send the organiser to sign in.
 */
export async function patchTask(
  authFetch: AuthFetch,
  weddingId: string,
  taskId: string,
  patch: TaskPatch,
): Promise<TaskPatchResult> {
  const done = beginTaskWrite(weddingId);
  const mine = Symbol(taskId);
  for (const field of Object.keys(patch)) newest.set(slot(taskId, field), mine);
  const isNewest = (field: string) => (newest.get(slot(taskId, field)) ?? mine) === mine;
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
    const sent = Object.keys(patch).filter(isNewest);
    const fields = sent.includes("status")
      ? [...sent, "completedAt", ...["dueAt"].filter(isNewest)]
      : sent;
    const written = Object.fromEntries(fields.map((field) => [field, saved[field as "id"]]));
    const rows = peekCachedTasks(weddingId);
    const shown = rows?.find((t) => t.id === saved.id);
    if (rows && shown && fields.some((field) => shown[field as "id"] !== saved[field as "id"]))
      setCachedTasks(
        weddingId,
        rows.map((t) => (t.id === saved.id ? Object.assign({}, t, written) : t)),
      );
    return { ok: true };
  } catch (err) {
    return isAuthExpired(err)
      ? { ok: false, reason: "signed_out" }
      : { ok: false, reason: "failed", status: 0 };
  } finally {
    for (const field of Object.keys(patch))
      if (newest.get(slot(taskId, field)) === mine) newest.delete(slot(taskId, field));
    done();
  }
}

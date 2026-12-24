import type { AuthFetch } from "./api";
import { patchTask, type TaskPatchResult } from "./task-patch";

/** The most characters a task's notes hold as stored, each mention counted as
 *  its seat id (`MAX_NOTES_CHARS` in cire-api's `schemas/tasks.ts`). */
export const MAX_NOTES_CHARS = 2000;

/** Save a task's notes, `null` for none, as {@link patchTask} does. */
export const saveTaskNotes = (
  authFetch: AuthFetch,
  weddingId: string,
  taskId: string,
  notes: string | null,
): Promise<TaskPatchResult> => patchTask(authFetch, weddingId, taskId, { notes });

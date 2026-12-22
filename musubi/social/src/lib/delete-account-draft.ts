import type { Answers } from "./account-deletion";

const STORAGE_KEY = "musubi.delete_account.draft";

/** What the last step of the account's deletion sends, beside the step-up it waits on. */
export interface DeleteAccountDraft {
  readonly profileId: string;
  readonly everything: boolean;
  readonly answers: Answers;
}

/**
 * Keeps the person's answers while the deletion waits on an emailed step-up
 * link, so a reload can come back to them. Per tab, never sent anywhere, and
 * gone with the wait.
 */
export function writeDeleteAccountDraft(draft: DeleteAccountDraft): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
  } catch {}
}

/** Forgets the kept answers. */
export function clearDeleteAccountDraft(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {}
}

function isAnswers(value: unknown): value is Answers {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((answer: unknown) => {
    if (typeof answer !== "object" || answer === null) return false;
    return (
      "choice" in answer &&
      typeof answer.choice === "string" &&
      (!("successorProfileId" in answer) || typeof answer.successorProfileId === "string")
    );
  });
}

/** The answers kept for `profileId`, when they are whole. */
export function readDeleteAccountDraft(profileId: string): DeleteAccountDraft | null {
  try {
    const stored = JSON.parse(
      sessionStorage.getItem(STORAGE_KEY) ?? "null",
    ) as Partial<DeleteAccountDraft> | null;
    if (stored?.profileId !== profileId) return null;
    const { everything, answers } = stored;
    if (typeof everything !== "boolean" || !isAnswers(answers)) return null;
    return { profileId, everything, answers };
  } catch {
    return null;
  }
}

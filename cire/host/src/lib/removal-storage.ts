const ANSWERS_KEY = "cire.removal.answers";
const CODE_KEY = "cire.removal.code";

/** The person's answers before they went to Musubi: the action ids answered, and the switch. */
export interface KeptAnswers {
  readonly answered: readonly string[];
  readonly deleteEverything: boolean;
}

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function keepAnswers(answers: KeptAnswers): void {
  storage()?.setItem(ANSWERS_KEY, JSON.stringify(answers));
}

export function keptAnswers(): KeptAnswers | null {
  const raw = storage()?.getItem(ANSWERS_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<KeptAnswers>;
    if (!Array.isArray(parsed.answered) || typeof parsed.deleteEverything !== "boolean") {
      return null;
    }
    return {
      answered: parsed.answered.filter((id): id is string => typeof id === "string"),
      deleteEverything: parsed.deleteEverything,
    };
  } catch {
    return null;
  }
}

/** Keeps the code Musubi sent the person back with, before the address loses it. */
export function keepCode(code: string): void {
  storage()?.setItem(CODE_KEY, code);
}

export function keptCode(): string | null {
  return storage()?.getItem(CODE_KEY) ?? null;
}

/** Forgets the answers and the code: the removal finished, or the person started again. */
export function forgetRemoval(): void {
  storage()?.removeItem(ANSWERS_KEY);
  storage()?.removeItem(CODE_KEY);
}

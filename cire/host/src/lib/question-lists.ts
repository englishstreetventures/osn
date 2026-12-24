import type { QuestionsApi, RsvpQuestion } from "./rsvp-questions-api";
import { createSharedSignal } from "./shared-signal";

type Lists = ReadonlyMap<string, readonly RsvpQuestion[]>;

/**
 * Each event's questions as the Questions page holds them, in their order.
 *
 * A write's answer goes into its own place in the list, and writes to one
 * question go out one after another, so an older answer never lands on a newer
 * one. A read whose answer was worked out before a write landed is thrown away
 * and made again, so a list never goes back to what it was before the write.
 * One that comes back while a write is still out waits for it: `takeOwed` names
 * the events to read again once every write has landed. `read` rejects only
 * where the newest read of an event fails.
 */
export function createQuestionLists(api: QuestionsApi) {
  const [lists, setLists] = createSharedSignal<Lists>(new Map());
  const lastRead = new Map<string, number>();
  const owed = new Set<string>();
  const turns = new Map<string, Promise<void>>();
  let writing = 0;
  let written = 0;

  const of = (eventId: string) => lists().get(eventId);

  const set = (eventId: string, rows: readonly RsvpQuestion[]) =>
    setLists((was) => new Map(was).set(eventId, rows));

  async function read(eventId: string): Promise<void> {
    const turn = (lastRead.get(eventId) ?? 0) + 1;
    lastRead.set(eventId, turn);
    owed.delete(eventId);
    const before = written;
    const overtaken = () => lastRead.get(eventId) !== turn;
    let rows: readonly RsvpQuestion[];
    try {
      rows = await api.list(eventId);
    } catch (err) {
      if (overtaken()) return;
      throw err;
    }
    if (overtaken()) return;
    if (writing > 0) owed.add(eventId);
    else if (written === before) set(eventId, rows);
    else await read(eventId);
  }

  async function write<T>(key: string, task: () => Promise<T>): Promise<T> {
    writing += 1;
    const answer = (turns.get(key) ?? Promise.resolve()).then(task);
    turns.set(
      key,
      answer.then(
        () => undefined,
        () => undefined,
      ),
    );
    try {
      return await answer;
    } finally {
      writing -= 1;
      written += 1;
    }
  }

  function takeOwed(): readonly string[] {
    if (writing > 0) return [];
    const events = [...owed];
    owed.clear();
    return events;
  }

  const put = (question: RsvpQuestion) => {
    const rows = of(question.eventId) ?? [];
    const held = rows.some(({ id }) => id === question.id);
    set(
      question.eventId,
      held ? rows.map((row) => (row.id === question.id ? question : row)) : [...rows, question],
    );
  };

  const drop = (question: RsvpQuestion) =>
    set(
      question.eventId,
      (of(question.eventId) ?? []).filter(({ id }) => id !== question.id),
    );

  return { of, set, read, write, takeOwed, put, drop };
}

export type QuestionLists = ReturnType<typeof createQuestionLists>;

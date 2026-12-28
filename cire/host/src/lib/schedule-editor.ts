import { createSignal, onCleanup, onSettled, untrack } from "solid-js";

import type {
  ApplyChangeBody,
  ChangeChoice,
  ChangePlan,
  RemovalCounts,
} from "../components/ChangePreview";
import { afterPaint } from "./after-paint";
import { apiUrl, type AuthFetch, isAuthExpired, redirectToLogin, weddingPath } from "./api";
import { basisFor, recordBasis } from "./change-basis";
import {
  HeadRefusedError,
  isChangeInProgress,
  isHeadMoved,
  isPreviewExpired,
  loadHeadRevision,
  revisionOf,
} from "./change-revision";
import {
  ensureEventsLoaded,
  type EventRow,
  eventsAccessor,
  hasCachedEvents,
  invalidateEvents,
  markEventsStale,
  noteEventsUnread,
  patchCachedEvent,
} from "./events-store";
import { createGuestEventDraft, type DesiredStateWire, type DraftEvent } from "./guest-event-draft";
import { guestListChanged } from "./guest-list-changed";
import { invalidateGuests } from "./guests-store";
import type { ImageCrop } from "./image-crop";
import { scheduleChanged } from "./schedule-changed";
import { haptic } from "./touch-feedback";

/** What a save of events would change, as `changes/preview` answers it. */
export interface SchedulePreview {
  changeId: string;
  plan: ChangePlan;
  warnings: string[];
  clears: RemovalCounts | null;
  /** Absent from an API that cannot say, and then the host is asked. */
  loses?: boolean;
  invitationRemoves?: number;
  replyRemoves?: number;
  budgetLinesLost?: number;
}

/** A change that needs the host's word before it is stored. */
export interface ScheduleQuestion {
  kind: "save" | "delete";
  /** The event's name; empty for one stored without. */
  name: string;
  preview: SchedulePreview;
}

/** Why the last press of Save or Delete stored nothing, or not all of it. */
export interface ScheduleProblem {
  message: string;
  /** Someone else's change came first, so the events have to be read again. */
  stale: boolean;
}

/** The photo a form holds until Save: a chosen file, or word to take off the stored one. */
export type HeldPhoto = File | "remove";

/** What a save stored. */
export interface SavedEvent {
  /** The event's id, `null` for a new one the API did not name. */
  id: string | null;
  photo: "stored" | "refused" | "unsent" | "none";
}

class Refused extends Error {
  readonly stale: boolean;
  constructor(message: string, stale = false) {
    super(message);
    this.stale = stale;
  }
}

class SignedOut extends Error {}

const signedOut = (err: unknown): boolean => err instanceof SignedOut || isAuthExpired(err);

type Asked = Pick<ScheduleQuestion, "kind" | "name">;

interface Stored {
  createdId: string | null;
  unread: boolean;
}

const KEEP_ALL: ChangeChoice = { removeLinkedTasks: [] };

const UNREAD = "your events could not be read again. Refresh to see them.";

const SOMEONE_ELSE = "Someone else changed the events since you opened this one.";

const named = (name: string) => name.trim() || "this event";

/**
 * The Events page's reads and writes, with none of its drawing: the draft, read
 * at the change head and checked against it; a save, which goes in two steps
 * (`changes/preview`, then `changes/apply`) with a question between them where
 * something would be lost; a delete, which always asks; and an event's photo,
 * which has endpoints of its own and follows the details.
 *
 * `ask` puts a question to the host and answers with their choice, or `null`
 * for no. `edited` says whether the page holds anything unsaved: the draft
 * alone cannot, since a new event nobody has typed in counts as a change there.
 *
 * `letGo` drops a form's draft and what was said about it, and reads the events
 * again where a refusal said they had changed: a save made before they are in
 * waits for them. `clear` drops the same and reads nothing.
 */
export function createScheduleEditor(options: {
  weddingId: string;
  authFetch: AuthFetch;
  ask: (question: ScheduleQuestion) => Promise<ChangeChoice | null>;
  edited: () => boolean;
}) {
  const { weddingId, authFetch } = options;
  const store = createGuestEventDraft(
    untrack(() => {
      const rows = cachedRows();
      return rows && { ...rows, guests: [], households: [] };
    }),
  );
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [problem, setProblem] = createSignal<ScheduleProblem | null>(null);
  const [notes, setNotes] = createSignal<string[]>([]);
  const [busy, setBusy] = createSignal(false);
  const [deleting, setDeleting] = createSignal<string | null>(null);
  let working = false;
  let gone = false;
  onCleanup(() => {
    gone = true;
  });

  const post = (step: string, body: unknown) =>
    authFetch(apiUrl(weddingPath(weddingId, `/changes/${step}`)), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  function cachedRows() {
    const events = eventsAccessor(weddingId)();
    const revision = basisFor(weddingId, {
      events: { rows: events, fresh: hasCachedEvents(weddingId) },
    });
    return revision && events ? { revision, events } : null;
  }

  async function fetchRows(knownRevision?: string) {
    const revision =
      knownRevision ??
      (await loadHeadRevision(authFetch, weddingId).catch((err: unknown) => {
        noteEventsUnread(weddingId);
        throw err;
      }));
    markEventsStale(weddingId);
    const fresh = await ensureEventsLoaded(weddingId, async () => {
      const res = await authFetch(apiUrl(weddingPath(weddingId, "/events")));
      if (res.status === 401) throw new SignedOut();
      if (!res.ok) throw new Error(`events ${res.status}`);
      return (await res.json()) as EventRow[];
    });
    const events = eventsAccessor(weddingId)();
    if (!fresh || events === null) throw new Error("events changed while they were read");
    recordBasis(weddingId, revision, { events });
    return { revision, events };
  }

  async function loadInto(knownRevision?: string) {
    const { events, revision } = await fetchRows(knownRevision);
    store.load(events, [], [], revision);
  }

  async function read() {
    try {
      await loadInto();
    } catch (err) {
      if (signedOut(err)) return redirectToLogin();
      setLoadError("Couldn't load your events. Refresh to try again.");
    }
  }

  let catchingUp: Promise<void> | null = null;

  function catchUp(knownRevision?: string) {
    const reading = (async () => {
      const { events, revision } = await fetchRows(knownRevision);
      if (gone) return;
      if (store.dirty()) replay(events, revision);
      else store.load(events, [], [], revision);
    })().finally(() => {
      if (catchingUp === reading) catchingUp = null;
    });
    catchingUp = reading;
    return reading;
  }

  function replay(events: EventRow[], revision: string) {
    const left = store.rebase(events, [], [], revision);
    setNotes(options.edited() ? left : []);
  }

  function notCaughtUp(err: unknown) {
    if (signedOut(err)) return redirectToLogin();
    if (err instanceof HeadRefusedError && !gone) {
      store.reset();
      setLoadError(
        "You can no longer edit the events. Reload the page to see your current access.",
      );
    }
  }

  async function checkHead() {
    const from = store.baseRevision();
    try {
      const head = await loadHeadRevision(authFetch, weddingId);
      if (gone || working || from === null || store.baseRevision() !== from || head === from) {
        return;
      }
      if (options.edited()) {
        setProblem({ message: SOMEONE_ELSE, stale: true });
        return;
      }
      await catchUp(head);
    } catch (err) {
      notCaughtUp(err);
    }
  }

  const seeded = untrack(store.loaded);
  onSettled(() => {
    if (seeded) afterPaint(() => void checkHead());
    else void read();
  });

  async function exclusively<T>(work: () => Promise<T | null>): Promise<T | null> {
    if (working) return null;
    working = true;
    setBusy(true);
    try {
      if (catchingUp) await catchingUp.catch(() => {});
      return await work();
    } finally {
      working = false;
      setBusy(false);
    }
  }

  async function refusalOf(res: Response, question: Asked) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; reason?: string };
    const press = question.kind === "save" ? "Save" : "Delete";
    if (res.status === 409) {
      if (body.reason === "stale_draft" || isHeadMoved(body))
        return new Refused(SOMEONE_ELSE, true);
      if (isPreviewExpired(body)) {
        return new Refused(`That took too long, so nothing was stored. Press ${press} again.`);
      }
      if (isChangeInProgress(body)) {
        return new Refused(`Another save is going through. Press ${press} again in a moment.`);
      }
      return new Refused(
        body.error ?? `The events changed elsewhere. Press ${press} to try again.`,
      );
    }
    return new Refused(res.status < 500 && body.error ? body.error : couldNot(question));
  }

  const couldNot = ({ kind, name }: Asked) => `Couldn't ${kind} ${named(name)}. Try again.`;

  function sawRefusal(err: unknown, question: Asked): null {
    if (signedOut(err)) {
      redirectToLogin();
      return null;
    }
    haptic("reject");
    setProblem(
      err instanceof Refused
        ? { message: err.message, stale: err.stale }
        : { message: couldNot(question), stale: false },
    );
    return null;
  }

  async function change(desiredState: DesiredStateWire, question: Asked): Promise<Stored | null> {
    const seen = await post("preview", {
      desiredState,
      scope: "events",
      removeManual: true,
      baseRevision: store.baseRevision(),
    });
    if (seen.status === 401) throw new SignedOut();
    if (!seen.ok) throw await refusalOf(seen, question);
    const preview = (await seen.json()) as SchedulePreview;
    const asks = question.kind === "delete" || preview.loses !== false;
    const choice = asks ? await options.ask({ ...question, preview }) : KEEP_ALL;
    if (choice === null) return null;

    const body: ApplyChangeBody = { changeId: preview.changeId };
    if (preview.clears) body.confirmClears = preview.clears;
    if (choice.removeLinkedTasks.length > 0) body.removeLinkedTasks = choice.removeLinkedTasks;
    const res = await post("apply", body);
    if (res.status === 401) throw new SignedOut();
    if (!res.ok) throw await refusalOf(res, question);
    const applied = (await res.json().catch(() => null)) as { createdEventIds?: string[] } | null;
    haptic("commit");
    invalidateEvents(weddingId);
    scheduleChanged(weddingId);
    invalidateGuests(weddingId);
    guestListChanged(weddingId);
    const createdId = applied?.createdEventIds?.[0] ?? null;
    try {
      await loadInto(revisionOf(applied));
      setNotes([]);
      return { createdId, unread: false };
    } catch (err) {
      store.reset();
      if (signedOut(err)) redirectToLogin();
      return { createdId, unread: true };
    }
  }

  const photoUrl = (eventId: string, op = "") =>
    apiUrl(weddingPath(weddingId, `/events/${encodeURIComponent(eventId)}/image${op}`));

  async function sendPhoto(eventId: string, photo: HeldPhoto) {
    const res = await authFetch(
      photoUrl(eventId),
      photo === "remove" ? { method: "DELETE" } : { method: "POST", body: photo },
    );
    if (res.status === 401) throw new SignedOut();
    if (!res.ok) {
      const { error } = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Refused(res.status < 500 && error ? ` (${error.replace(/\.$/, "")})` : "");
    }
    const { imageUrl } = (await res.json()) as { imageUrl: string | null };
    patchCachedEvent(weddingId, eventId, { imageUrl, imageCrop: null });
  }

  const draftOf = (id: string | null) => store.draft.events.find((event) => event.id === id);

  const save = (event: Pick<DraftEvent, "id" | "name">, photo: HeldPhoto | null) => {
    const question: Asked = { kind: "save", name: event.name };
    return exclusively<SavedEvent>(async () => {
      setProblem(null);
      let { id } = event;
      if (id !== null && draftOf(id) === undefined) return null;
      const details = store.dirty();
      let unread = false;
      if (details) {
        try {
          const stored = await change(store.toWire("events"), question);
          if (stored === null) return null;
          id ??= stored.createdId;
          unread = stored.unread;
        } catch (err) {
          return sawRefusal(err, question);
        }
      }
      const sent = photo === null ? "none" : await photoSent(id, photo, details);
      if (unread) {
        const without = sent === "refused" || sent === "unsent" ? " without its photo" : "";
        setLoadError(`Saved${without}, but ${UNREAD}`);
      }
      return { id, photo: sent };
    });
  };

  async function photoSent(id: string | null, photo: HeldPhoto, details: boolean) {
    if (id === null) return "unsent" as const;
    try {
      await sendPhoto(id, photo);
      if (!details) haptic("commit");
      return "stored" as const;
    } catch (err) {
      if (signedOut(err)) redirectToLogin();
      haptic("reject");
      const why = err instanceof Refused ? err.message : "";
      setProblem({
        message: `${details ? "The details are saved, but the photo is not" : "The photo is not saved"}${why}. Press Save to send it again.`,
        stale: false,
      });
      return "refused" as const;
    }
  }

  const remove = (event: Pick<DraftEvent, "id" | "name">) => {
    const question: Asked = { kind: "delete", name: event.name };
    return exclusively(async () => {
      setProblem(null);
      const drafted = draftOf(event.id);
      if (drafted === undefined) return null;
      setDeleting(event.id);
      try {
        const stored = await change(store.wireWithout(drafted.key), question);
        if (stored?.unread) setLoadError(`Deleted, but ${UNREAD}`);
        return stored !== null;
      } catch (err) {
        return sawRefusal(err, question);
      } finally {
        setDeleting(null);
      }
    });
  };

  const keepEdits = () =>
    exclusively(async () => {
      try {
        const { events, revision } = await fetchRows();
        replay(events, revision);
        setProblem(null);
        haptic("commit");
        return true;
      } catch (err) {
        if (signedOut(err)) redirectToLogin();
        haptic("reject");
        setProblem({ message: "Couldn't read the events again. Try once more.", stale: true });
        return null;
      }
    });

  const clear = () => {
    store.discard();
    setProblem(null);
    setNotes([]);
  };

  const letGo = () => {
    const behind = untrack(problem)?.stale === true;
    clear();
    if (behind) catchUp().catch(notCaughtUp);
  };

  async function saveCrop(eventId: string, crop: ImageCrop | null): Promise<void> {
    const res = await authFetch(photoUrl(eventId, "/crop"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ crop }),
    });
    if (res.status === 401) {
      redirectToLogin();
      throw new SignedOut();
    }
    if (!res.ok) {
      const { error } = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(error ?? "Couldn't save the crop. Try again.");
    }
    patchCachedEvent(weddingId, eventId, { imageCrop: crop });
  }

  return {
    store,
    loadError,
    problem,
    notes,
    busy,
    deleting,
    save,
    remove,
    keepEdits,
    clear,
    letGo,
    saveCrop,
  };
}

export type ScheduleEditor = ReturnType<typeof createScheduleEditor>;

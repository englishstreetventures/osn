import { toast } from "@shared/toast";
import { createSignal, onCleanup, onSettled, untrack } from "solid-js";

import type {
  ApplyChangeBody,
  ChangeChoice,
  ChangePlan,
  RemovalCounts,
} from "../components/ChangePreview";
import { afterPaint } from "./after-paint";
import { apiUrl, type AuthFetch, redirectToLogin, weddingPath } from "./api";
import { basisFor, recordBasis } from "./change-basis";
import {
  HeadRefusedError,
  isChangeInProgress,
  isHeadMoved,
  isPreviewExpired,
  loadHeadRevision,
  revisionOf,
} from "./change-revision";
import { type CropOutcome, imageVersionOf, isImageChanged } from "./crop-save";
import { eventTimesChanged } from "./event-times-changed";
import {
  ensureEvents,
  type EventRow,
  eventsAccessor,
  eventsRead,
  hasCachedEvents,
  invalidateEvents,
  markEventsStale,
  noteEventsUnread,
  patchCachedEvent,
} from "./events-store";
import { createGuestEventDraft, type DesiredStateWire, type DraftEvent } from "./guest-event-draft";
import { guestListChanged } from "./guest-list-changed";
import { isStoredTimestamp } from "./guest-validation";
import { invalidateGuests } from "./guests-store";
import type { ImageCrop } from "./image-crop";
import { scheduleChanged } from "./schedule-changed";
import { shortName } from "./short-name";
import { haptic } from "./touch-feedback";
import { needsSignIn } from "./wedding-read";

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
  readonly why: string;
  readonly stale: boolean;
  constructor(message: string, why: string, stale = false) {
    super(message);
    this.why = why;
    this.stale = stale;
  }
}

class SignedOut extends Error {}

const signedOut = (err: unknown): boolean => err instanceof SignedOut || needsSignIn(err);

const undated = ({ startAt, endAt }: EventRow) =>
  !isStoredTimestamp(startAt) || (endAt !== "" && !isStoredTimestamp(endAt));

function changesDating(stored: readonly EventRow[] | null, sent: DesiredStateWire["events"]) {
  if (stored === null || stored.length !== sent.length) return true;
  const rows = new Map(stored.map((row) => [row.id, row]));
  return sent.some((event) => {
    const row = event.id === undefined ? undefined : rows.get(event.id);
    return (
      row === undefined ||
      row.startAt !== event.startAt ||
      row.endAt !== event.endAt ||
      row.timezone !== event.timezone ||
      (row.name !== event.name && undated(row))
    );
  });
}

type Asked = Pick<ScheduleQuestion, "kind" | "name">;

interface Stored {
  createdId: string | null;
  unread: boolean;
}

const KEEP_ALL: ChangeChoice = { removeLinkedTasks: [] };

const UNREAD = "your events could not be read again. Refresh to see them.";

const SOMEONE_ELSE = "Someone else changed the events since you opened this one.";

const named = (name: string) => name.trim() || "this event";

const asSentence = (words: string | undefined) => (words ? `${words.replace(/\.$/, "")}.` : "");

const DONE = { save: "saved", delete: "deleted" } as const satisfies Record<Asked["kind"], string>;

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
 * `justRead` says the rows it opens on were read for this visit, so nothing
 * checks them against the head again.
 *
 * An answer that names the head its rows were read at needs no read of the head
 * before it, so a page opening beside the portal shell's own read of the events
 * waits for that one and asks nothing itself.
 *
 * `letGo` drops a form's draft and what was said about it, and reads the events
 * again where a refusal said they had changed: a save made before they are in
 * waits for them. `clear` drops the same and reads nothing.
 *
 * `leave` says the host is going to another page. A change not sent by then
 * never is; one that was sent (`sending`) goes on to its end, the photo after
 * the details included, and a refusal is then told in a toast, since its form
 * has gone. A page taken away with no `leave`, as the browser's Back does, ends
 * the same way, and says so where a save was stopped short.
 */
export function createScheduleEditor(options: {
  weddingId: string;
  authFetch: AuthFetch;
  ask: (question: ScheduleQuestion) => Promise<ChangeChoice | null>;
  edited: () => boolean;
  justRead?: () => boolean;
}) {
  const { weddingId, authFetch } = options;
  const store = createGuestEventDraft(
    untrack(() => {
      const rows = cachedRows();
      return rows && { ...rows, guests: [], households: [] };
    }),
    { undo: false },
  );
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [problem, setProblem] = createSignal<ScheduleProblem | null>(null);
  const [notes, setNotes] = createSignal<string[]>([]);
  const [busy, setBusy] = createSignal(false);
  const [deleting, setDeleting] = createSignal<string | null>(null);
  let working = false;
  let gone = false;
  let left = false;
  let sent: Asked | null = null;
  const away = () => gone || left;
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
    const fresh = await ensureEvents(weddingId, authFetch);
    const events = eventsAccessor(weddingId)();
    if (!fresh || events === null) throw new Error("events changed while they were read");
    const atItsHead = cachedRows();
    if (atItsHead) return atItsHead;
    recordBasis(weddingId, revision, { events });
    return { revision, events };
  }

  async function loadInto(knownRevision?: string) {
    const { events, revision } = await fetchRows(knownRevision);
    store.load(events, [], [], revision);
  }

  async function sharedRows() {
    await Promise.resolve();
    await eventsRead(weddingId);
    return cachedRows();
  }

  async function read() {
    try {
      const shared = await sharedRows();
      if (gone) return;
      if (shared) store.load(shared.events, [], [], shared.revision);
      else await loadInto();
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
    const lost = store.rebase(events, [], [], revision);
    setNotes(options.edited() ? lost : []);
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
    if (!seeded) void read();
    else if (!options.justRead?.()) afterPaint(() => void checkHead());
  });

  async function exclusively<T>(work: () => Promise<T | null>): Promise<T | null> {
    if (working) return null;
    working = true;
    left = false;
    setBusy(true);
    try {
      if (catchingUp) await catchingUp.catch(() => {});
      return await work();
    } finally {
      working = false;
      sent = null;
      setBusy(false);
    }
  }

  async function refusalOf(res: Response, question: Asked) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; reason?: string };
    const press = question.kind === "save" ? "Save" : "Delete";
    if (res.status === 409) {
      if (body.reason === "stale_draft" || isHeadMoved(body))
        return new Refused(SOMEONE_ELSE, "Someone else changed the events first.", true);
      if (isPreviewExpired(body)) {
        return new Refused(
          `That took too long, so nothing was stored. Press ${press} again.`,
          "That took too long.",
        );
      }
      if (isChangeInProgress(body)) {
        return new Refused(
          `Another save is going through. Press ${press} again in a moment.`,
          "Another save was going through.",
        );
      }
      return new Refused(
        body.error ?? `The events changed elsewhere. Press ${press} to try again.`,
        asSentence(body.error),
      );
    }
    if (res.status >= 500) return new Error(`${question.kind} ${res.status}`);
    return new Refused(body.error ?? couldNot(question), asSentence(body.error));
  }

  const couldNot = ({ kind, name }: Asked) => `Couldn't ${kind} ${named(name)}. Try again.`;

  const titled = (name: string) => shortName(name) || "An event";

  function stoppedShort({ kind, name }: Asked): null {
    if (kind === "save" && !left) {
      toast.error(
        `${titled(name)} was not saved, because you left the page first. Try again on the Events page.`,
      );
    }
    return null;
  }

  function sawRefusal(err: unknown, question: Asked): null {
    if (signedOut(err)) {
      redirectToLogin();
      return null;
    }
    if (away()) {
      if (sent === null) return stoppedShort(question);
      const { kind, name } = question;
      toast.error(
        err instanceof Refused
          ? `${titled(name)} was not ${DONE[kind]}. ${err.why && `${err.why} `}Try again on the Events page.`
          : `${titled(name)} may not have been ${DONE[kind]}. Check it on the Events page.`,
      );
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
    if (away()) return stoppedShort(question);
    if (!seen.ok) throw await refusalOf(seen, question);
    const preview = (await seen.json()) as SchedulePreview;
    if (away()) return stoppedShort(question);
    const asks = question.kind === "delete" || preview.loses !== false;
    const choice = asks ? await options.ask({ ...question, preview }) : KEEP_ALL;
    if (choice === null || left) return null;

    const body: ApplyChangeBody = { changeId: preview.changeId };
    if (preview.clears) body.confirmClears = preview.clears;
    if (choice.removeLinkedTasks.length > 0) body.removeLinkedTasks = choice.removeLinkedTasks;
    sent = question;
    const res = await post("apply", body);
    if (res.status === 401) throw new SignedOut();
    if (!res.ok) throw await refusalOf(res, question);
    const applied = (await res.json().catch(() => null)) as { createdEventIds?: string[] } | null;
    haptic("commit");
    const redated = changesDating(eventsAccessor(weddingId)(), desiredState.events);
    invalidateEvents(weddingId);
    scheduleChanged(weddingId);
    if (redated) eventTimesChanged(weddingId);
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

  function patchRow(eventId: string, patch: Pick<EventRow, "imageCrop"> & Partial<EventRow>) {
    const was = cachedRows();
    patchCachedEvent(weddingId, eventId, patch);
    const events = eventsAccessor(weddingId)();
    if (was && events) recordBasis(weddingId, was.revision, { events });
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
      if (res.status >= 500) throw new Error(`photo ${res.status}`);
      const { error } = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Refused("", error ? ` (${error.replace(/\.$/, "")})` : "");
    }
    const { imageUrl } = (await res.json()) as { imageUrl: string | null };
    patchRow(eventId, { imageUrl, imageCrop: null });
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
      const took = photo === null ? "none" : await photoSent(id, photo, details, question);
      if (unread) {
        const without = took === "refused" || took === "unsent" ? " without its photo" : "";
        setLoadError(`Saved${without}, but ${UNREAD}`);
      }
      return { id, photo: took };
    });
  };

  function photoLost(photo: HeldPhoto, details: boolean, name: string, why: string | null) {
    const again = photo === "remove" ? "try again" : "add the photo again";
    if (why !== null) {
      return details
        ? `${titled(name)} is saved, but its photo is not${why}. Open it to ${again}.`
        : `The photo of ${shortName(name) || "an event"} is not saved${why}. Open it to ${again}.`;
    }
    return details
      ? `${titled(name)} is saved, but its photo may not be. Check it on the Events page.`
      : `The photo of ${shortName(name) || "an event"} may not have been saved. Check it on the Events page.`;
  }

  async function photoSent(
    id: string | null,
    photo: HeldPhoto,
    details: boolean,
    question: Asked,
  ): Promise<SavedEvent["photo"]> {
    if (id === null) {
      if (away()) toast.error(photoLost(photo, details, question.name, ""));
      return "unsent";
    }
    sent = question;
    try {
      await sendPhoto(id, photo);
      if (!details) haptic("commit");
      return "stored";
    } catch (err) {
      if (signedOut(err)) redirectToLogin();
      const why = err instanceof Refused ? err.why : null;
      if (away()) {
        if (!signedOut(err)) toast.error(photoLost(photo, details, question.name, why));
        return "refused";
      }
      haptic("reject");
      setProblem({
        message: `${details ? "The details are saved, but the photo is not" : "The photo is not saved"}${why ?? ""}. Press Save to send it again.`,
        stale: false,
      });
      return "refused";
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

  async function saveCrop(
    eventId: string,
    drawnOn: string,
    crop: ImageCrop | null,
  ): Promise<CropOutcome> {
    const res = await authFetch(photoUrl(eventId, "/crop"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ crop, imageVersion: imageVersionOf(drawnOn) }),
    });
    if (res.status === 401) {
      redirectToLogin();
      throw new SignedOut();
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        reason?: string;
        imageUrl?: string | null;
        imageCrop?: ImageCrop | null;
      };
      if (isImageChanged(res, body)) {
        patchRow(eventId, { imageUrl: body.imageUrl ?? null, imageCrop: body.imageCrop ?? null });
        return "image-changed";
      }
      throw new Error(body.error ?? "Couldn't save the crop. Try again.");
    }
    const shown = eventsAccessor(weddingId)()?.find((row) => row.id === eventId)?.imageUrl;
    if (shown && imageVersionOf(shown) === imageVersionOf(drawnOn)) {
      patchRow(eventId, { imageCrop: crop });
    }
    return "saved";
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
    sending: () => sent,
    leave: () => {
      left = true;
    },
    saveCrop,
  };
}

export type ScheduleEditor = ReturnType<typeof createScheduleEditor>;

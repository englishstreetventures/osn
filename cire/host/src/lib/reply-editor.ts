import type { AuthFetch } from "@shared/rp-auth";
import { type Accessor, createSignal } from "solid-js";

import { apiUrl, isAuthExpired, weddingPath } from "./api";
import {
  asksConsent,
  change,
  consentRefusal,
  giveAnswer,
  isGone,
  isReplyRead,
  land,
  landed,
  movedWords,
  NOT_ALLOWED,
  openForm,
  type OpenedRow,
  QUESTIONS_MOVED,
  refusalOf,
  type RemovalKind,
  removals,
  renamedTo,
  type ReplyBody,
  type ReplyForm,
  type ReplyRead,
  SAVE_FAILED,
  savable,
  saveBody,
  type SaveBody,
  textFault,
  tick,
  TOO_MANY,
} from "./record-reply";
import { isSavedReply, type SavedReply } from "./rsvp-save";
import { haptic } from "./touch-feedback";

/** How long a form waits for its read before it offers to try again. */
export const READ_LIMIT_MS = 8_000;

/** Why a form has no read, and whether trying again could help. */
export interface ReadFailure {
  /** Null for a plain failure, which the form words by what may still be saved. */
  text: string | null;
  retry: boolean;
}

/** Why a save went nowhere, and the part of the form it is about: the consent
 *  box, one typed answer by its question's id, or null for the whole reply. */
export interface SaveError {
  text: string;
  about: string | null;
}

/** {@link SaveError.about} for the consent box. */
export const CONSENT_BOX = "consent";

/** One form as it stands, for the component that draws it. */
export interface EditorView {
  form: ReplyForm;
  reading: boolean;
  unread: ReadFailure | null;
  error: SaveError | null;
  /** The kinds the host is asked to confirm, or null. */
  confirming: readonly RemovalKind[] | null;
  saving: boolean;
}

/** A save that landed; `saved` is null when the list has to be read again to
 *  show it. */
export interface Landed {
  saved: SavedReply | null;
}

/**
 * One open reply form: its drafts, its read and its save. The view that opens
 * it holds it, not the component that draws it, so a form outlives its row being
 * redrawn.
 */
export interface ReplyEditor {
  opened: OpenedRow;
  view: Accessor<EditorView>;
  change: (drafts: Parameters<typeof change>[1]) => void;
  answer: (questionId: string, draft?: string | null) => void;
  tick: (on: boolean) => void;
  retry: () => void;
  keepForm: () => void;
  /** Save, or ask for a confirmation first. `confirmed` is the list the host
   *  was shown. Null when the form stays open. */
  save: (confirmed?: readonly RemovalKind[]) => Promise<Landed | null>;
  close: () => void;
}

interface EditorOptions {
  weddingId: string;
  opened: OpenedRow;
  authFetch: AuthFetch;
  onSignedOut: () => void;
  /** The guest, the event or the invitation is no longer there. */
  onGone: () => void;
  /** The API said no to this seat, or knows no such wedding: it may have lost it. */
  onRefused?: () => void;
  /** The read names another person than the row the form was opened on. */
  onRenamed: () => void;
  /** A save went nowhere after its form had closed, so no form can say so.
   *  `why` is null where only opening the reply again would tell. */
  onLost: (why: string | null) => void;
  /** The connection went before the answer to a save whose form had closed, so
   *  whether it landed is not known. */
  onUnheard: () => void;
}

type Got = { read: ReplyRead } | { failure: ReadFailure } | "gone" | "signedOut";

const FAILED: Got = { failure: { text: null, retry: true } };

const bodyOf = async (res: Response): Promise<ReplyBody | null> =>
  (await res.json().catch(() => null)) as ReplyBody | null;

const isSeatRefused = (status: number) => status === 403 || status === 404;

/** Open a form on a row, and start its read. */
export function createReplyEditor(options: EditorOptions): ReplyEditor {
  const { weddingId, opened, authFetch } = options;
  const url = apiUrl(
    weddingPath(
      weddingId,
      `/guests/${encodeURIComponent(opened.guestId)}/rsvps/${encodeURIComponent(opened.eventId)}`,
    ),
  );

  let now: EditorView = {
    form: openForm(opened),
    reading: true,
    unread: null,
    error: null,
    confirming: null,
    saving: false,
  };
  const [view, setView] = createSignal<EditorView>(now);
  const put = (next: Partial<EditorView>) => {
    now = { ...now, ...next };
    setView(now);
  };

  let attempt = 0;
  let closed = false;
  let opening = Promise.resolve();

  async function fetchRead(): Promise<Got> {
    try {
      const res = await authFetch(url);
      if (res.status === 401) return "signedOut";
      const body = await bodyOf(res);
      if (res.ok && isReplyRead(body)) return { read: body };
      if (isGone(body)) return "gone";
      if (isSeatRefused(res.status)) options.onRefused?.();
      if (res.status === 403) return { failure: { text: NOT_ALLOWED, retry: false } };
      return res.status === 429 ? { failure: { text: TOO_MANY, retry: true } } : FAILED;
    } catch (err) {
      return isAuthExpired(err) ? "signedOut" : FAILED;
    }
  }

  function limited(reading: Promise<Got>): Promise<Got> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(FAILED), READ_LIMIT_MS);
      void reading.finally(() => clearTimeout(timer)).then(resolve);
    });
  }

  function take(read: ReplyRead): void {
    const form = land(now.form, read);
    put({ form, reading: false, unread: null });
    if (renamedTo(form) !== null) options.onRenamed();
  }

  function receive(got: Got): void {
    if (got === "signedOut") options.onSignedOut();
    else if (got === "gone") options.onGone();
    else if ("read" in got) take(got.read);
    else put({ reading: false, unread: got.failure });
  }

  async function takeLate(reading: Promise<Got>, receiveMine: (got: Got) => void): Promise<void> {
    const got = await reading;
    if (now.unread !== null && typeof got === "object" && "read" in got) receiveMine(got);
  }

  function startRead(): void {
    const mine = ++attempt;
    put({ reading: true, unread: null });
    const reading = fetchRead();
    const receiveMine = (got: Got) => {
      if (mine === attempt) receive(got);
    };
    opening = limited(reading).then(receiveMine);
    void takeLate(reading, receiveMine);
  }

  function lose(why: string | null = null): null {
    haptic("reject");
    options.onLost(why);
    return null;
  }

  function refuse(text: string, about: string | null = null): null {
    if (closed) return lose(text === SAVE_FAILED ? null : text);
    haptic("reject");
    put({ saving: false, error: { text, about } });
    return null;
  }

  function unfit(): SaveError | null {
    const { form } = now;
    if (asksConsent(form) && form.ticked === null) {
      return { text: consentRefusal(form), about: CONSENT_BOX };
    }
    const fault = textFault(form);
    return fault && { text: fault.text, about: fault.questionId };
  }

  async function readAgain(then: (read: ReplyRead) => Landed | null): Promise<Landed | null> {
    attempt += 1;
    const got = await limited(fetchRead());
    if (typeof got === "string") {
      receive(got);
      return null;
    }
    return "read" in got ? then(got.read) : refuse(got.failure.text ?? SAVE_FAILED);
  }

  async function refused(res: Response, sent: SaveBody): Promise<Landed | null> {
    const refusal = refusalOf(res.status, await bodyOf(res));
    if (refusal.kind !== "gone" && isSeatRefused(res.status)) options.onRefused?.();
    switch (refusal.kind) {
      case "gone":
        options.onGone();
        return null;
      case "consent":
        return refuse(consentRefusal(now.form), CONSENT_BOX);
      case "said":
        return refuse(refusal.text);
      case "unconfirmed":
        if (closed) return lose();
        put({ saving: false, confirming: refusal.removes });
        return null;
      case "questions":
        return readAgain((read) => {
          take(read);
          return refuse(QUESTIONS_MOVED);
        });
      case "moved":
        return readAgain((read) => {
          if (landed(sent, read)) return { saved: null };
          const words = movedWords(now.form, read);
          take(read);
          return refuse(words);
        });
    }
  }

  async function send(confirmed: readonly RemovalKind[]): Promise<Landed | null> {
    const sent = saveBody(now.form, confirmed);
    const res = await authFetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sent),
    });
    if (res.status === 401) {
      options.onSignedOut();
      return null;
    }
    if (!res.ok) return refused(res, sent);
    const rsvp = (await bodyOf(res))?.rsvp;
    return { saved: isSavedReply(rsvp) ? rsvp : null };
  }

  async function save(confirmed: readonly RemovalKind[] = []): Promise<Landed | null> {
    if (now.saving) return null;
    const early = unfit();
    if (early) return refuse(early.text, early.about);
    put({ saving: true, error: null, confirming: null });
    await opening;
    if (closed) return lose();
    const late = unfit();
    if (late) return refuse(late.text, late.about);
    const removes = removals(now.form);
    const asks = confirmed.length === 0 && removes.length > 0;
    if (asks || !savable(now.form) || renamedTo(now.form) !== null) {
      put({ saving: false, confirming: asks ? removes : null });
      return null;
    }
    try {
      return await send(confirmed);
    } catch (err) {
      if (isAuthExpired(err)) {
        options.onSignedOut();
        return null;
      }
      if (!closed) return refuse(SAVE_FAILED);
      haptic("reject");
      options.onUnheard();
      return null;
    }
  }

  const edit = (form: typeof now.form) => {
    const settled = form.ticked !== null || !asksConsent(form);
    put({ form, error: settled && now.error?.about === CONSENT_BOX ? null : now.error });
  };

  startRead();

  return {
    opened,
    view,
    change: (drafts) => edit(change(now.form, drafts)),
    answer: (questionId, draft) => edit(giveAnswer(now.form, questionId, draft)),
    tick: (on) => edit(tick(now.form, on)),
    retry: startRead,
    keepForm: () => put({ confirming: null }),
    save,
    close: () => {
      closed = true;
      attempt += 1;
    },
  };
}

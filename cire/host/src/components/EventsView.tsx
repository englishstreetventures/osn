import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import lazyPart from "@cire/ui/lazy-part";
import Reveal from "@cire/ui/reveal";
import { useAuth } from "@shared/rp-auth/solid";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Notice } from "@shared/ui/ui/notice";
import { Portal } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  Loading,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { apiUrl, redirectToLogin } from "../lib/api";
import { eventCount, eventDays } from "../lib/event-days";
import { dayOn } from "../lib/event-times";
import { ensureEvents, type EventRow, eventsAccessor } from "../lib/events-store";
import type { DraftEvent, FieldError } from "../lib/guest-event-draft";
import { rsvpsAccessor, rsvpsFailedAccessor } from "../lib/rsvps-store";
import {
  createScheduleEditor,
  type HeldPhoto,
  type ScheduleQuestion,
} from "../lib/schedule-editor";
import { isolated, shortName } from "../lib/short-name";
import { registerUnsavedGuard } from "../lib/unsaved-guard";
import { needsSignIn } from "../lib/wedding-read";
import { whenNoModalOpen } from "../lib/when-no-modal";
import { Bench, createPick, PickedHere, SidePanel } from "./Bench";
import type { ChangeChoice } from "./ChangePreview";
import { CsvExportButton } from "./CsvExportButton";
import EventCard, { type CardReplies, type EventPlaces, UNNAMED_EVENT } from "./EventCard";
import EventDetails from "./EventDetails";
import EventForm from "./EventForm";
import EventLoss from "./EventLoss";
import type { ShownPhoto } from "./EventPhotoField";
import EventsToFinish from "./EventsToFinish";
import PanelLoading from "./PanelLoading";
import { createAtLeast } from "./ViewBar";

const ImportPanel = lazyPart(() => import("./ImportPanel"), { what: "The spreadsheet import" });

const NEW_EVENT = "new";

const TWO_ACROSS_REM = 92;

const CLEAR_OF_BARS =
  "[&_:is(button,a)]:scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+0.5rem)] [&_:is(button,a)]:scroll-mb-[calc(var(--foot-h,0px)+0.5rem)]";

const inView = (el: Element | null | undefined) => el?.scrollIntoView?.({ block: "nearest" });

const UNREAD = "Couldn't load your events. Refresh to try again.";

interface EventsViewProps extends EventPlaces {
  weddingId: string;
  /** The wedding's address name, which the CSV file is called after. */
  weddingSlug?: string;
  /** Owners and editors add, change and delete events, by hand or from a spreadsheet. */
  canEdit?: boolean;
  /** An owner may download the events. */
  canManage?: boolean;
  /** Whether the shell read the events for this visit, so that nothing checks
   *  them again as the page opens. Asked once the page is drawn. */
  justRead?: () => boolean;
}

/**
 * The wedding's events in date order, by day. An event opens in place: to its
 * form for owners and editors, to its details for everyone else, beside the
 * list or under its own card. The spreadsheet takes the list's place while it
 * is open.
 *
 * What focus reaches is scrolled clear of the bars here, on Tab and after a
 * save or a delete: Chromium counts a text field under a bar as in view, and
 * WebKit does so for everything, whatever its `scroll-margin`.
 */
export default function EventsView(props: EventsViewProps) {
  const [sheet, setSheet] = createSignal(false);
  const [returned, setReturned] = createSignal(false);
  return (
    <Show
      when={props.canEdit && sheet()}
      fallback={<EventsList {...props} fromSheet={returned()} onSheet={() => setSheet(true)} />}
    >
      <EventsSheet
        weddingId={props.weddingId}
        weddingSlug={props.weddingSlug}
        canManage={props.canManage}
        onBack={() => {
          setReturned(true);
          setSheet(false);
        }}
      />
    </Show>
  );
}

function EventsSheet(props: {
  weddingId: string;
  weddingSlug?: string;
  canManage?: boolean;
  onBack: () => void;
}) {
  const events = createMemo(eventsAccessor(untrack(() => props.weddingId)));
  let heading!: HTMLHeadingElement;
  onSettled(() => heading.focus({ preventScroll: true }));
  return (
    <div class="flex flex-col gap-6">
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <h3
          ref={(el) => (heading = el)}
          tabindex="-1"
          class="text-text text-ui-md rounded-ui-sm font-medium"
        >
          Events from a spreadsheet
        </h3>
        <div class="flex flex-wrap items-center gap-2">
          <Show when={props.canManage && (events()?.length ?? 0) > 0}>
            <CsvExportButton
              weddingId={props.weddingId}
              weddingSlug={props.weddingSlug}
              kind="events"
            />
          </Show>
          <Button variant="quiet" size="form" type="button" onClick={() => props.onBack()}>
            Back to events
          </Button>
        </div>
      </div>
      <Loading fallback={<PanelLoading />}>
        <ImportPanel weddingId={props.weddingId} kind="events" canManage={props.canManage} />
      </Loading>
    </div>
  );
}

type Held = { photo: HeldPhoto; url: string | null };

function EventsList(props: EventsViewProps & { fromSheet: boolean; onSheet: () => void }) {
  const { authFetch } = useAuth();
  const weddingId = untrack(() => props.weddingId);
  const mayEdit = untrack(() => props.canEdit === true);
  let list!: HTMLDivElement;
  let heading: HTMLHeadingElement | undefined;
  let noticeBox: HTMLDivElement | undefined;

  const [question, setQuestion] = createSignal<ScheduleQuestion | null>(null);
  let settle: ((choice: ChangeChoice | null) => void) | null = null;
  const answer = (choice: ChangeChoice | null) => {
    if (choice !== null) setQuestion(null);
    settle?.(choice);
    settle = null;
  };
  let gone = false;
  onCleanup(() => {
    gone = true;
    settle?.(null);
  });

  const [held, setHeld] = createSignal<Held | null>(null);
  const hold = (photo: HeldPhoto | null) => {
    const was = untrack(held)?.url;
    if (was) URL.revokeObjectURL(was);
    const url =
      photo instanceof File && typeof URL.createObjectURL === "function"
        ? URL.createObjectURL(photo)
        : null;
    setHeld(photo === null ? null : { photo, url });
  };
  onCleanup(() => {
    const url = untrack(held)?.url;
    if (url) URL.revokeObjectURL(url);
  });

  const editor = mayEdit
    ? createScheduleEditor({
        weddingId,
        authFetch,
        edited: () => untrack(unsaved),
        justRead: untrack(() => props.justRead),
        ask: (asked) =>
          new Promise((resolve) => {
            settle = resolve;
            setQuestion(asked);
          }),
      })
    : null;
  const store = editor?.store;

  const [unread, setUnread] = createSignal(false);
  if (!editor) {
    onSettled(() => {
      ensureEvents(weddingId, authFetch).catch((err: unknown) => {
        if (needsSignIn(err)) return redirectToLogin();
        setUnread(true);
      });
    });
  }
  const loadError = () => editor?.loadError() ?? (unread() && cached() === null ? UNREAD : null);

  const cached = createMemo(eventsAccessor(weddingId));
  const rows = createMemo<readonly EventRow[] | null>((was) =>
    loadError() === null ? (cached() ?? was ?? null) : null,
  );
  const rowOf = (id: string | null) => rows()?.find((row) => row.id === id);
  const days = createMemo(() => eventDays(rows() ?? []));
  const nameOf = (name: string | undefined) => name?.trim() || UNNAMED_EVENT;

  const [newKey, setNewKey] = createSignal<string | null>(null);
  const [blank, setBlank] = createSignal<string | null>(null);
  const [said, setSaid] = createSignal("");
  const [notice, setNotice] = createSignal<string | null>(null);

  const draftOf = (id: string | null): DraftEvent | undefined =>
    store?.draft.events.find((event) =>
      id === NEW_EVENT ? event.key === newKey() : id !== null && event.id === id,
    );
  const newWords = createMemo(() => {
    const event = draftOf(NEW_EVENT);
    return event ? JSON.stringify({ ...event, key: undefined, sortOrder: undefined }) : null;
  });

  function unsaved(): boolean {
    const id = pick.id();
    if (!store || id === null) return false;
    if (held() !== null) return true;
    if (id !== NEW_EVENT) return store.dirty();
    const words = newWords();
    return blank() !== null && words !== null && words !== blank();
  }
  const dropNew = () => {
    setNewKey(null);
    setBlank(null);
  };
  const letGo = () => {
    hold(null);
    dropNew();
    editor?.letGo();
  };
  const nameToAskAbout = (name = "") => shortName(name) || UNNAMED_EVENT;
  const leavingWords = () => {
    const out = editor?.sending();
    if (out) {
      const done = out.kind === "save" ? "saved" : "deleted";
      return `${nameToAskAbout(out.name)} is still being ${done}. Leave anyway?`;
    }
    const id = untrack(pick.id);
    return id === NEW_EVENT
      ? "You have an unsaved new event. Leave without saving it?"
      : `You have unsaved changes to ${nameToAskAbout(untrack(() => draftOf(id)?.name))}. Leave without saving them?`;
  };

  let lastField: HTMLElement | null = null;
  const pick = createPick({
    mayLeave: () => {
      if (!editor) return true;
      if (untrack(editor.busy)) return false;
      flush();
      if (untrack(unsaved) && !window.confirm(leavingWords())) {
        if (lastField?.isConnected) lastField.focus({ preventScroll: true });
        return false;
      }
      letGo();
      return true;
    },
  });
  pick.details.addEventListener("focusin", ({ target }) => {
    if (target instanceof HTMLElement && target.closest("[data-event-fields]")) lastField = target;
  });

  createEffect(pick.id, (id) => {
    lastField = null;
    if (id === null) return;
    setSaid("");
    setNotice(null);
  });
  createEffect(
    () => pick.id() === NEW_EVENT && newKey() === null && store?.loaded() === true,
    (starts) => {
      if (starts && store) setNewKey(store.addEvent());
    },
  );
  createEffect(
    () => (blank() === null && newWords() !== null ? untrack(newWords) : null),
    (words) => {
      if (words !== null) setBlank(words);
    },
  );

  onSettled(() =>
    editor ? registerUnsavedGuard(unsaved, undefined, leavingWords, editor.leave) : undefined,
  );
  createEffect(unsaved, (on) => {
    if (!on) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  });

  const focusHeading = () => {
    heading?.focus({ preventScroll: true });
    inView(heading);
  };
  const focusCard = (id: string | null) => {
    flush();
    const name =
      id && list?.isConnected
        ? list.querySelector<HTMLElement>(`[data-pick="${CSS.escape(id)}"]`)
        : null;
    if (!name) {
      focusHeading();
      return;
    }
    name.focus({ preventScroll: true });
    inView(name.closest("[data-event]"));
  };

  const twoAcross = createAtLeast(TWO_ACROSS_REM);
  const heldBy = (at: HTMLElement) =>
    at.closest<HTMLElement>("[data-event]")?.dataset.event ??
    at.dataset.pick ??
    (pick.details.contains(at) ? untrack(pick.id) : null);
  createEffect(
    () => {
      days();
      twoAcross();
      const at = document.activeElement;
      return at instanceof HTMLElement && list?.contains(at) ? { at, id: heldBy(at) } : null;
    },
    (had) => {
      if (had === null) return;
      queueMicrotask(() => {
        if (document.activeElement !== document.body || !list.isConnected) return;
        const { at, id } = had;
        const name = id && list.querySelector<HTMLElement>(`[data-pick="${CSS.escape(id)}"]`);
        (at.isConnected ? at : name || heading)?.focus({ preventScroll: true });
      });
    },
  );

  let mine: string | null = null;
  const openGone = createMemo(() => {
    const id = pick.id();
    return id !== null && id !== NEW_EVENT && cached() !== null && !rowOf(id);
  });
  const openRow = createMemo<EventRow | undefined>((was) => {
    const id = pick.id();
    return id === null || id === NEW_EVENT ? undefined : (rowOf(id) ?? was);
  });
  const closeGone = () => {
    if (!untrack(openGone) || untrack(pick.id) === mine) return;
    const lost = untrack(unsaved);
    const name = nameOf(untrack(openRow)?.name);
    const inside = pick.drop();
    hold(null);
    editor?.clear();
    setNotice(
      `Someone else deleted ${isolated(name)}.${lost ? " Your changes to it were not kept." : ""}`,
    );
    if (inside || document.activeElement === document.body) {
      flush();
      whenNoModalOpen(() => {
        focusHeading();
        inView(noticeBox);
      });
    }
  };
  createEffect(openGone, (isGone) => {
    if (isGone) queueMicrotask(closeGone);
  });

  const openDraft = createMemo<DraftEvent | undefined>(
    (was) => draftOf(pick.id()) ?? (editor?.busy() ? was : undefined),
  );
  const toFix = createMemo(() => {
    const keys = new Set(store?.storedErrors().map((error) => error.key));
    return new Set(store?.draft.events.filter(({ key }) => keys.has(key)).map(({ id }) => id));
  });
  const faultsOf = (all: readonly FieldError[]) => {
    const key = openDraft()?.key;
    return all.filter((error) => error.key === key);
  };
  const photo = (): ShownPhoto | null => {
    const now = held();
    if (now !== null) {
      return now.photo === "remove" || now.url === null
        ? null
        : { src: now.url, crop: null, stored: false, waits: now.photo.name };
    }
    const row = openRow();
    return row?.imageUrl ? { src: apiUrl(row.imageUrl), crop: row.imageCrop, stored: true } : null;
  };
  const choosePhoto = (chosen: HeldPhoto) =>
    hold(chosen === "remove" && !openRow()?.imageUrl ? null : chosen);

  const save = async (): Promise<boolean> => {
    const from = untrack(pick.id);
    const event = untrack(openDraft);
    if (!editor || !event || from === null) return false;
    if (!untrack(unsaved)) {
      pick.close();
      return true;
    }
    const name = nameOf(event.name);
    const saved = await editor.save(
      { id: event.id, name: event.name },
      untrack(held)?.photo ?? null,
    );
    if (gone) return true;
    if (saved === null) {
      setQuestion(null);
      return false;
    }
    if (saved.photo === "refused" && untrack(editor.loadError) === null) {
      if (from === NEW_EVENT && saved.id) {
        pick.show(saved.id, "photo", { saved: true });
        dropNew();
        return true;
      }
      return false;
    }
    pick.drop();
    letGo();
    if (untrack(editor.loadError) !== null) return true;
    setSaid(`${name} saved`);
    if (saved.photo === "unsent") {
      setNotice(
        `${isolated(name)} is saved, but its photo is not. Open it to add the photo again.`,
      );
    }
    whenNoModalOpen(() => {
      focusCard(saved.id);
      if (saved.photo === "unsent") inView(noticeBox);
    });
    return true;
  };

  const remove = async (): Promise<boolean> => {
    const event = untrack(openDraft);
    if (!editor || !event || untrack(editor.busy)) return false;
    mine = event.id;
    const removed = await editor.remove({ id: event.id, name: event.name });
    if (gone) return true;
    if (!removed) {
      mine = null;
      setQuestion(null);
      closeGone();
      return false;
    }
    pick.drop();
    mine = null;
    letGo();
    setSaid(`${nameOf(event.name)} deleted`);
    whenNoModalOpen(() => focusCard(null));
    return true;
  };

  let wanted: string | null = null;
  const showOnceGrown = async () => {
    const at = document.activeElement;
    const card = at?.closest("[data-event]");
    const growing = (card?.getAnimations?.({ subtree: true }) ?? []).filter(
      (animation) => animation instanceof CSSTransition,
    );
    if (growing.length === 0) return;
    await Promise.allSettled(growing.map((animation) => animation.finished));
    if (document.activeElement === at) at?.scrollIntoView({ block: "nearest" });
  };
  const openAt = (id: string, field: string) => {
    pick.show(id, field);
    void showOnceGrown();
    wanted = untrack(() => draftOf(id)) ? null : field;
  };
  createEffect(
    () => openDraft()?.id,
    (id) => {
      const field = wanted;
      wanted = null;
      if (!id || field === null) return;
      queueMicrotask(() => {
        if (untrack(pick.id) !== id) return;
        pick.show(id, field);
        void showOnceGrown();
      });
    },
  );

  const openNew = (click: MouseEvent & { pointerType?: string }) => {
    pick.toggle(NEW_EVENT, click);
    flush();
    if (untrack(pick.id) !== NEW_EVENT) return;
    if (click.detail === 0 || click.pointerType === "mouse") {
      pick.details.querySelector<HTMLElement>('[data-pick-field="name"] input')?.focus();
    }
  };
  const openSheet = () => {
    if (editor && untrack(editor.busy)) return;
    if (untrack(pick.id) !== null) {
      pick.close();
      if (untrack(pick.id) !== null) return;
    }
    props.onSheet();
  };

  const replies = createMemo(rsvpsAccessor(weddingId));
  const repliesFailed = createMemo(rsvpsFailedAccessor(weddingId));
  const repliesById = createMemo(
    () => new Map(replies()?.events.map((event) => [event.id, event])),
  );
  const repliesOf = (id: string): CardReplies => {
    if (replies() === null) return repliesFailed() ? "unread" : "waiting";
    return repliesById().get(id) ?? null;
  };

  const card = (event: () => EventRow, tall = false) => (
    <EventCard
      event={event()}
      pick={pick}
      tall={tall}
      replies={repliesOf(event().id)}
      places={props}
      toFix={toFix().has(event().id)}
      onAddPhoto={mayEdit ? () => openAt(event().id, "photo") : undefined}
    />
  );

  const doing = () => {
    if (!editor?.busy()) return null;
    if (question() !== null) return "asking" as const;
    return editor.deleting() === null ? ("saving" as const) : ("deleting" as const);
  };
  const form = () => (
    <Show
      when={mayEdit}
      fallback={<Show when={openRow()}>{(row) => <EventDetails event={row()} />}</Show>}
    >
      <Show when={openDraft()} fallback={<PanelLoading />}>
        {(event) => (
          <EventForm
            event={event()}
            errors={faultsOf(store!.errors())}
            stored={faultsOf(store!.storedErrors())}
            eventDetails={store!.eventDetails()}
            eventPlaces={store!.eventPlaces()}
            opensOn={dayOn(rows()?.[0]?.startAt ?? "")}
            photo={photo()}
            onPhoto={choosePhoto}
            onSaveCrop={(crop) => editor!.saveCrop(event().id!, crop)}
            pane={pick.pane()}
            busy={doing()}
            problem={editor!.problem()}
            notes={editor!.notes()}
            onReload={async () => (await editor!.keepEdits()) === true}
            onPatch={(patch) => store!.updateEvent(event().key, patch)}
            onSave={save}
            onCancel={pick.close}
            onDelete={pick.id() === NEW_EVENT ? undefined : remove}
          />
        )}
      </Show>
    </Show>
  );

  return (
    <div
      class={`flex flex-col gap-6 @3xl/panel:gap-8 ${CLEAR_OF_BARS}`}
      onKeyUp={({ key, target }) => {
        if (key === "Tab") inView(target as HTMLElement);
      }}
    >
      <Show when={loadError()}>
        {(words) => (
          <Notice tone="danger" alert>
            {words()}
          </Notice>
        )}
      </Show>
      <Show when={notice()}>
        {(words) => (
          <div
            ref={(el) => (noticeBox = el)}
            class="scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+1rem)]"
          >
            <Notice tone="warn" size="sm" alert>
              {words()}
            </Notice>
          </div>
        )}
      </Show>

      <Show when={rows()} fallback={loadError() === null ? <PanelLoading /> : undefined}>
        {(events) => (
          <>
            <Show when={mayEdit ? events().length > 0 : pick.pane()}>
              <Portal mount={pick.resting}>
                <Show
                  when={mayEdit}
                  fallback={
                    <SidePanel title="Event details">
                      <p class="text-text-muted text-ui-sm">Pick an event to read it here.</p>
                    </SidePanel>
                  }
                >
                  <EventsToFinish
                    events={events()}
                    beside={pick.pane()}
                    onOpen={(event, at) => openAt(event.id, at)}
                  />
                </Show>
              </Portal>
            </Show>
            <Show when={pick.id()} keyed>
              {(_id) => <Portal mount={pick.details}>{form()}</Portal>}
            </Show>
            <Bench
              pick={pick}
              label={mayEdit ? "Details to finish, and the event's form" : "The event's details"}
              title={pick.id() === NEW_EVENT ? "Add an event" : nameOf(openRow()?.name)}
            >
              <div
                ref={(el) => (list = el)}
                class="@container/list flex flex-col gap-6 @3xl/panel:gap-8"
              >
                <div>
                  <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
                    <div class="relative flex min-h-8.5 min-w-0 flex-col justify-center">
                      <h3
                        ref={(el) => (heading = el)}
                        tabindex="-1"
                        class="text-text text-ui-md leading-ui-snug rounded-ui-sm scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+1rem)] font-medium"
                      >
                        {eventCount(days())}
                      </h3>
                      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is for the result of a form's own fields */}
                      <p role="status" class="sr-only">
                        {said()}
                      </p>
                    </div>
                    <Show when={mayEdit}>
                      <div class="flex flex-wrap items-center gap-2">
                        <Button
                          ref={(el) => {
                            if (untrack(() => props.fromSheet)) {
                              queueMicrotask(() => el.focus({ preventScroll: true }));
                            }
                          }}
                          variant="quiet"
                          size="form"
                          type="button"
                          onClick={openSheet}
                        >
                          Spreadsheet
                        </Button>
                        <Button
                          variant="primary"
                          size="form"
                          type="button"
                          data-pick={NEW_EVENT}
                          aria-expanded={pick.id() === NEW_EVENT ? "true" : "false"}
                          onClick={openNew}
                        >
                          Add event
                        </Button>
                      </div>
                    </Show>
                  </div>
                  <div class="overflow-x-clip">
                    <Reveal when={!pick.pane() && pick.id() === NEW_EVENT}>
                      <div class={`${cardClass({ padding: "sm" })} mt-6`}>
                        <PickedHere pick={pick} />
                      </div>
                    </Reveal>
                  </div>
                </div>
                <Show
                  when={events().length > 0}
                  fallback={
                    <EmptyState
                      title="No events yet"
                      description={
                        mayEdit
                          ? "Add your first event above, or bring them in from a spreadsheet. Guests are invited to events, so add these before your guests."
                          : "The wedding's owners and editors add its events here."
                      }
                    />
                  }
                >
                  <Show
                    when={twoAcross()}
                    fallback={
                      <ol class="flex flex-col gap-8">
                        <For each={days()} keyed={(day) => day.key}>
                          {(day) => (
                            <li
                              data-day={day().key}
                              class="grid gap-3 @3xl/list:grid-cols-[7rem_minmax(0,1fr)] @3xl/list:gap-6"
                            >
                              <h4 class="flex flex-wrap items-baseline gap-x-2 @3xl/list:block @3xl/list:pt-4">
                                <span class="text-text text-ui-md leading-ui-tight block font-medium">
                                  {day().title}
                                </span>
                                <Show when={day().weekday}>
                                  <span class="text-text-muted text-ui-sm block">
                                    {day().weekday}
                                  </span>
                                </Show>
                              </h4>
                              <ul class="flex min-w-0 flex-col gap-3">
                                <For each={day().events} keyed={(event) => event.id}>
                                  {(event) => card(event)}
                                </For>
                              </ul>
                            </li>
                          )}
                        </For>
                      </ol>
                    }
                  >
                    <ul class="grid grid-cols-2 gap-6">
                      <For each={days().flatMap((day) => day.events)} keyed={(event) => event.id}>
                        {(event) => card(event, true)}
                      </For>
                    </ul>
                  </Show>
                </Show>
              </div>
            </Bench>
          </>
        )}
      </Show>

      <EventLoss
        question={question()}
        photo={Boolean(openRow()?.imageUrl)}
        only={rows()?.length === 1}
        onAnswer={answer}
      />
    </div>
  );
}

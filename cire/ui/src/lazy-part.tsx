import { Modal } from "@shared/ui/ui/modal";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import {
  type Component,
  createComponent,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import Button from "./button";
import WriteToUs from "./help/write-to-us";
import { focusAround, keepFocusThrough } from "./lib/panel-focus";

type Load<P extends object> = () => Promise<{ readonly default: Component<P> }>;

/** A part of a portal whose code is a file of its own. */
export type LazyPart<P extends object> = Component<P> & {
  /** Fetches the code now. Rejects when it does not come. */
  preload: () => Promise<void>;
  /** Fetches the code before it is asked for. A failure stays quiet, and the
   *  part asks again when it is drawn. */
  warm: () => void;
};

function createChunk<P extends object>(load: Load<P>) {
  let part: Component<P> | undefined;
  const preload = async () => {
    part ??= (await load()).default;
  };
  return { part: () => part, preload, warm: () => void preload().catch(() => {}) };
}

function createOnline() {
  const [online, setOnline] = createSignal(navigator.onLine);
  onSettled(() => {
    const read = () => setOnline(navigator.onLine);
    window.addEventListener("online", read);
    window.addEventListener("offline", read);
    return () => {
      window.removeEventListener("online", read);
      window.removeEventListener("offline", read);
    };
  });
  return online;
}

function createTries(options: {
  load: () => Promise<void>;
  failed: number;
  counts?: () => boolean;
  onLoad: () => void;
}) {
  const [failures, setFailures] = createSignal(untrack(() => options.failed));
  const [trying, setTrying] = createSignal(false);
  const online = createOnline();
  let busy = false;
  return {
    failures,
    label: () => (trying() ? "Trying…" : "Try again"),
    canReload: () => failures() > 1 && online(),
    attempt: async () => {
      if (busy) return;
      busy = true;
      setTrying(true);
      const loaded = await options.load().then(
        () => true,
        () => false,
      );
      busy = false;
      setTrying(false);
      if (loaded) options.onLoad();
      else if (options.counts?.() ?? true) setFailures((n) => n + 1);
    },
  };
}

type Tries = ReturnType<typeof createTries>;

const reload = () => window.location.reload();

function WayRound(props: { supportEmail: string | undefined }) {
  return (
    <Show when={props.supportEmail}>
      {(address) => (
        <p class="base:font-ui-body base:text-ui-sm base:leading-ui-normal base:text-ui-ink-secondary">
          <WriteToUs supportEmail={address()} />
        </p>
      )}
    </Show>
  );
}

function NotLoaded(props: {
  what: string;
  size?: "sm";
  besideForm?: boolean;
  supportEmail?: string;
  load: () => Promise<void>;
  onLoad: () => void;
}) {
  let box: HTMLDivElement | undefined;
  const tries = createTries({
    load: () => props.load(),
    failed: 1,
    onLoad: () => {
      const around = box?.contains(document.activeElement) ? box.parentElement : null;
      props.onLoad();
      flush();
      focusAround(around);
    },
  });
  keepFocusThrough(
    tries.canReload,
    () => box,
    () => box?.querySelector("button") ?? undefined,
  );
  return (
    <div ref={box} class="base:flex base:flex-col base:gap-3">
      <Notice
        tone="danger"
        size={props.size}
        alert
        action={
          <>
            <NoticeAction onClick={() => void tries.attempt()}>{tries.label()}</NoticeAction>
            <Show when={tries.canReload()}>
              {" or "}
              <NoticeAction onClick={reload}>reload the page</NoticeAction>
            </Show>
          </>
        }
      >
        <Show when={tries.failures()} keyed>
          {(count) => (
            <span>
              {count > 1
                ? `${props.what} still didn't load. Check your connection.`
                : `${props.what} didn't load.`}
              <Show when={props.besideForm && tries.canReload()}>
                {" Reloading loses anything not saved."}
              </Show>
            </span>
          )}
        </Show>
      </Notice>
      <WayRound supportEmail={props.supportEmail} />
    </div>
  );
}

function NotLoadedDialog(props: {
  what: string;
  supportEmail: string | undefined;
  open: boolean;
  tries: Tries;
  onClosed: () => void;
}) {
  const titleId = createUniqueId();
  let body: HTMLDivElement | undefined;
  const [leaving, setLeaving] = createSignal(false);
  const leave = () => setLeaving(true);
  keepFocusThrough(
    () => props.tries.canReload(),
    () => body,
    () => body?.querySelector<HTMLElement>("[autofocus]") ?? undefined,
  );
  return (
    <Modal
      open={props.open && !leaving()}
      onClose={leave}
      afterClose={props.onClosed}
      labelledBy={titleId}
      class="w-full max-w-md"
    >
      <div ref={body} class="base:flex base:flex-col base:gap-4">
        <h2
          id={titleId}
          class="base:font-ui-display base:text-ui-md base:leading-ui-tight base:font-light base:text-ui-ink base:wrap-anywhere"
        >
          {props.what} didn't load
        </h2>
        <Show
          when={props.tries.failures() > 1 && props.tries.failures()}
          keyed
          fallback={
            <p class="base:font-ui-body base:text-ui-sm base:leading-ui-normal base:text-ui-ink-secondary">
              Check your connection, then try again.
            </p>
          }
        >
          {(_failures) => (
            <Notice
              tone="danger"
              size="sm"
              alert
              action={
                <Show when={props.tries.canReload()}>
                  <NoticeAction onClick={reload}>Reload the page</NoticeAction>
                </Show>
              }
            >
              It failed again. Check your connection.
              <Show when={props.tries.canReload()}>
                {" Reloading the page may help, but loses anything not saved."}
              </Show>
            </Notice>
          )}
        </Show>
        <WayRound supportEmail={props.supportEmail} />
        <div class="base:flex base:flex-wrap base:justify-end base:gap-2">
          <Button variant="quiet" type="button" onClick={leave}>
            Close
          </Button>
          <Button
            variant="primary"
            type="button"
            autofocus
            onClick={() => void props.tries.attempt()}
          >
            {props.tries.label()}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Solid's `lazy` for a view, or a part of one, that says so when its code does
 * not load. It draws the view, or a notice in the view's place with "Try
 * again", which asks for the file once more. After a second failure it offers
 * a reload too: after a deploy the open page asks for a file that is gone, and
 * some browsers never ask twice for a file that failed. It never reloads on
 * its own, and offers none while the browser is offline.
 *
 * Only the load is caught. An error the loaded view throws goes where it went
 * before. Put it under a `Loading`, as a `lazy` view.
 *
 * `what` starts the notice's sentence: "This page", "The floor plan". Set
 * `besideForm` for a part drawn next to a form it does not replace: the offer
 * to reload then says what a reload loses. Set `supportEmail` for a part that is
 * the way to support: the code that failed held the address, so the notice gives
 * it.
 */
export default function lazyPart<P extends object>(
  load: Load<P>,
  words: { what?: string; size?: "sm"; besideForm?: boolean; supportEmail?: string } = {},
): LazyPart<P> {
  const chunk = createChunk(load);
  const Part = (props: P) => {
    const loaded = chunk.part()
      ? () => true
      : createMemo(() =>
          chunk.preload().then(
            () => true,
            () => false,
          ),
        );
    const [retried, setRetried] = createSignal(false);
    return (
      <Show
        when={loaded() || retried()}
        fallback={
          <NotLoaded
            what={words.what ?? "This page"}
            size={words.size}
            besideForm={words.besideForm}
            supportEmail={words.supportEmail}
            load={chunk.preload}
            onLoad={() => setRetried(true)}
          />
        }
      >
        {createComponent(chunk.part()!, props)}
      </Show>
    );
  };
  return Object.assign(Part, { preload: chunk.preload, warm: chunk.warm });
}

/**
 * {@link lazyPart} for a dialog: a load that fails is said in a dialog of its
 * own, in the place of the one that was asked for, and closing it closes that
 * one. One mounted before it is open loads early, and a failure then says
 * nothing: opening it asks for the file again.
 *
 * Needs no `Loading`: until the code lands it draws nothing.
 */
export function lazyDialog<P extends object>(
  load: Load<P>,
  dialog: {
    /** Starts the title: "The menu" for "The menu didn't load". */
    what: string;
    isOpen: (props: P) => boolean;
    /** Tells the page the dialog is closed, as the dialog itself would. */
    close: (props: P) => void;
    /** Given for a dialog that is the way to support: the words then end on it. */
    supportEmail?: string;
  },
): LazyPart<P> {
  const chunk = createChunk(load);
  const Part = (props: P) => {
    const [ready, setReady] = createSignal(chunk.part() !== undefined);
    const [said, setSaid] = createSignal(false);
    const asked = () => dialog.isOpen(props);
    const tries = createTries({
      load: chunk.preload,
      failed: 0,
      counts: () => {
        const isAsked = untrack(asked);
        if (isAsked) setSaid(true);
        return isAsked;
      },
      onLoad: () => {
        setSaid(false);
        flush();
        setReady(true);
      },
    });
    createEffect(asked, (open, before) => {
      if ((open || before === undefined) && !untrack(ready)) void tries.attempt();
    });
    return (
      <>
        <Show when={said()}>
          <NotLoadedDialog
            what={dialog.what}
            supportEmail={dialog.supportEmail}
            open={asked()}
            tries={tries}
            onClosed={() => {
              setSaid(false);
              if (untrack(asked)) dialog.close(props);
            }}
          />
        </Show>
        <Show when={ready()}>{createComponent(chunk.part()!, props)}</Show>
      </>
    );
  };
  return Object.assign(Part, { preload: chunk.preload, warm: chunk.warm });
}

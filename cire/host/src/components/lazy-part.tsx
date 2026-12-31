import Button from "@cire/ui/button";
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
  Show,
  untrack,
} from "solid-js";

import { focusAround } from "../lib/panel-focus";

type Load<P extends object> = () => Promise<{ readonly default: Component<P> }>;

/** A part of the portal whose code is a file of its own. */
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
  return {
    part: () => part,
    early: { preload, warm: () => void preload().catch(() => {}) },
  };
}

function createTries(options: {
  read: () => Promise<void>;
  failed: number;
  counts?: () => boolean;
  onRead: () => void;
}) {
  const [failures, setFailures] = createSignal(untrack(() => options.failed));
  const [trying, setTrying] = createSignal(false);
  let busy = false;
  return {
    failures,
    word: () => (trying() ? "Trying…" : "Try again"),
    canReload: () => failures() > 1 && navigator.onLine,
    attempt: async () => {
      if (busy) return;
      busy = true;
      setTrying(true);
      const came = await options.read().then(
        () => true,
        () => false,
      );
      busy = false;
      setTrying(false);
      if (came) options.onRead();
      else if (options.counts?.() ?? true) setFailures((n) => n + 1);
    },
  };
}

type Tries = ReturnType<typeof createTries>;

const reload = () => window.location.reload();

function NotLoaded(props: {
  what: string;
  size?: "sm";
  read: () => Promise<void>;
  onRead: () => void;
}) {
  let box: HTMLDivElement | undefined;
  const tries = createTries({
    read: () => props.read(),
    failed: 1,
    onRead: () => {
      const around = box?.contains(document.activeElement) ? box.parentElement : null;
      props.onRead();
      flush();
      focusAround(around);
    },
  });
  return (
    <div ref={box}>
      <Notice
        tone="danger"
        size={props.size}
        alert
        action={
          <>
            <NoticeAction onClick={() => void tries.attempt()}>{tries.word()}</NoticeAction>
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
            </span>
          )}
        </Show>
      </Notice>
    </div>
  );
}

function NotLoadedDialog(props: {
  what: string;
  open: boolean;
  tries: Tries;
  onClosed: () => void;
}) {
  const titleId = createUniqueId();
  const [leaving, setLeaving] = createSignal(false);
  const leave = () => setLeaving(true);
  return (
    <Modal
      open={props.open && !leaving()}
      onClose={leave}
      afterClose={props.onClosed}
      labelledBy={titleId}
      class="w-full max-w-md"
    >
      <div class="flex flex-col gap-4">
        <h3
          id={titleId}
          class="font-display text-text text-ui-md leading-ui-tight font-light wrap-anywhere"
        >
          {props.what} didn't load
        </h3>
        <Show
          when={props.tries.failures() > 1 && props.tries.failures()}
          keyed
          fallback={
            <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
              Check your connection, then try again.
            </p>
          }
        >
          {(_failures) => (
            <Notice tone="danger" size="sm" alert>
              {props.what} still didn't load. Check your connection.
            </Notice>
          )}
        </Show>
        <div class="flex flex-wrap justify-end gap-2">
          <Button variant="quiet" type="button" onClick={leave}>
            Close
          </Button>
          <Show when={props.tries.canReload()}>
            <Button variant="quiet" type="button" onClick={reload}>
              Reload the page
            </Button>
          </Show>
          <Button
            variant="primary"
            type="button"
            autofocus
            onClick={() => void props.tries.attempt()}
          >
            {props.tries.word()}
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
 * `what` starts the notice's sentence: "This page", "The floor plan".
 */
export default function lazyPart<P extends object>(
  load: Load<P>,
  words: { what?: string; size?: "sm" } = {},
): LazyPart<P> {
  const chunk = createChunk(load);
  const Part = (props: P) => {
    const came = chunk.part()
      ? () => true
      : createMemo(() =>
          chunk.early.preload().then(
            () => true,
            () => false,
          ),
        );
    const [retried, setRetried] = createSignal(false);
    return (
      <Show
        when={came() || retried()}
        fallback={
          <NotLoaded
            what={words.what ?? "This page"}
            size={words.size}
            read={chunk.early.preload}
            onRead={() => setRetried(true)}
          />
        }
      >
        {createComponent(chunk.part()!, props)}
      </Show>
    );
  };
  return Object.assign(Part, chunk.early);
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
  },
): LazyPart<P> {
  const chunk = createChunk(load);
  const Part = (props: P) => {
    const [ready, setReady] = createSignal(chunk.part() !== undefined);
    const [said, setSaid] = createSignal(false);
    const asked = () => dialog.isOpen(props);
    const tries = createTries({
      read: chunk.early.preload,
      failed: 0,
      counts: () => {
        const isAsked = untrack(asked);
        if (isAsked) setSaid(true);
        return isAsked;
      },
      onRead: () => {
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
            open={asked()}
            tries={tries}
            onClosed={() => {
              setSaid(false);
              dialog.close(props);
            }}
          />
        </Show>
        <Show when={ready()}>{createComponent(chunk.part()!, props)}</Show>
      </>
    );
  };
  return Object.assign(Part, chunk.early);
}

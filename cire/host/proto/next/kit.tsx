import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Reveal from "@cire/ui/reveal";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, flush, Show, untrack } from "solid-js";

import { ChevronDown } from "../../src/components/icons";
import { createPane } from "../../src/components/ViewBar";

export interface Pick {
  id: () => string | null;
  pane: () => boolean;
  open: (id: string, field?: string) => void;
  close: () => void;
}

type Entry = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const entries = () => [
  ...document.querySelectorAll<Entry>(
    "[data-open-form] :is(input:not([type=file]), select, textarea)",
  ),
];

function carryForm(turn: () => void) {
  const at = entries().findIndex((el) => el === document.activeElement);
  const from = entries()[at];
  const range =
    from && !(from instanceof HTMLSelectElement) && from.selectionStart !== null
      ? ([from.selectionStart, from.selectionEnd] as const)
      : null;
  from?.blur();
  flush();
  const kept = entries().map((el) => ({ kind: `${el.localName} ${el.type}`, value: el.value }));
  turn();
  flush();
  const now = entries();
  if (now.length !== kept.length) return;
  now.forEach((el, i) => {
    const was = kept[i]!;
    if (`${el.localName} ${el.type}` !== was.kind || el.value === was.value) return;
    el.value = was.value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  flush();
  const to = entries()[at];
  to?.focus();
  if (range && to && !(to instanceof HTMLSelectElement)) to.setSelectionRange(...range);
}

export function createPick(): Pick {
  const wide = createPane();
  const [id, setId] = createSignal<string | null>(null);
  const [pane, setPane] = createSignal(untrack(wide));
  createEffect(wide, (next) => {
    queueMicrotask(() => {
      if (next !== untrack(pane)) carryForm(() => setPane(next));
    });
  });
  return {
    id,
    pane,
    open: (next, field) => {
      setId(id() === next && !field ? null : next);
      flush();
      if (field)
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLElement>(
              `[data-field="${field}"] :is(input, textarea, select, button)`,
            )
            ?.focus(),
        );
    },
    close: () => {
      const from = id();
      setId(null);
      flush();
      document
        .querySelector<HTMLElement>(`[data-pick="${CSS.escape(from ?? "")}"]`)
        ?.focus({ preventScroll: true });
    },
  };
}

export function Bench(props: {
  children: JSX.Element;
  side: JSX.Element;
  label: string;
  late?: boolean;
  lead?: boolean;
}) {
  return (
    <div class="bench">
      <div class="short:gap-4 @container/list flex min-w-0 flex-col gap-8">{props.children}</div>
      <aside
        data-companion
        aria-label={props.label}
        class={[
          "bench-pane min-w-0",
          {
            "order-first @3xl/panel:order-none": props.lead === true,
            "short:order-none": props.late === true,
          },
        ]}
      >
        <div class="flex flex-col gap-4">{props.side}</div>
      </aside>
    </div>
  );
}

export function Split(props: { children: JSX.Element; second: JSX.Element; class?: string }) {
  return (
    <div class={`grid items-start gap-8 ${props.class ?? "@min-[92rem]/panel:grid-cols-2"}`}>
      <div class="@container/list flex min-w-0 flex-col gap-8">{props.children}</div>
      <div class="@container/list flex min-w-0 flex-col gap-8">{props.second}</div>
    </div>
  );
}

export function TopRow(props: { children: JSX.Element; actions: JSX.Element }) {
  return (
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div class="min-w-0">{props.children}</div>
      <div class="flex shrink-0 items-center gap-2">{props.actions}</div>
    </div>
  );
}

export const LIST = "border-border bg-surface/30 rounded-ui-lg overflow-clip border";
export const LATE_LIST = "border-error/20 bg-error/10 rounded-ui-lg overflow-clip border";

export function Head(props: {
  children: JSX.Element;
  end?: JSX.Element;
  late?: boolean;
  id?: string;
}) {
  return (
    <div class="mb-2 flex items-baseline justify-between gap-3 px-1">
      <h3 id={props.id} class={["text-ui-md font-medium", props.late ? "text-error" : "text-text"]}>
        {props.children}
      </h3>
      <Show when={props.end}>
        <span class="text-text-muted text-ui-sm">{props.end}</span>
      </Show>
    </div>
  );
}

export function Row(props: {
  id: string;
  pick: Pick;
  title: JSX.Element;
  meta?: JSX.Element;
  lead?: JSX.Element;
  end?: JSX.Element;
  struck?: boolean;
  detail: () => JSX.Element;
}) {
  const on = () => props.pick.id() === props.id;
  return (
    <li class="border-border/60 border-t first:border-t-0">
      <div
        class={[
          "transition-ui-colors relative flex min-h-13 items-center gap-3 px-4 py-2.5 duration-(--dur-fast)",
          on() ? "bg-brand-wash" : "hover:bg-surface/60",
        ]}
      >
        {props.lead}
        <div class="min-w-0 flex-1">
          <button
            type="button"
            data-pick={props.id}
            aria-expanded={on() ? "true" : "false"}
            onClick={() => props.pick.open(props.id)}
            class={[
              "text-ui-base leading-ui-snug focus-visible:after:outline-focus cursor-pointer text-left wrap-anywhere outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2",
              props.struck ? "text-text-muted line-through" : "text-text",
            ]}
          >
            {props.title}
          </button>
          <Show when={props.meta}>
            <p class="text-text-muted text-ui-sm leading-ui-snug wrap-anywhere">{props.meta}</p>
          </Show>
        </div>
        {props.end}
      </div>
      <Reveal when={!props.pick.pane() && on()}>
        <div data-open-form class="border-border/60 border-t px-4 py-4">
          {props.detail()}
        </div>
      </Reveal>
    </li>
  );
}

export function Ledger(props: { name: JSX.Element; note?: JSX.Element; children: JSX.Element }) {
  return (
    <section class="border-border/60 grid border-t first:border-t-0 @lg/list:grid-cols-[10rem_minmax(0,1fr)]">
      <div class="px-4 pt-3 pb-1 @lg/list:py-3">
        <h4 class="text-text text-ui-sm leading-ui-snug font-medium">{props.name}</h4>
        <Show when={props.note}>
          <p class="text-text-muted text-ui-sm leading-ui-snug">{props.note}</p>
        </Show>
      </div>
      <div class="min-w-0">{props.children}</div>
    </section>
  );
}

export function Panel(props: {
  title: JSX.Element;
  sub?: JSX.Element;
  children: JSX.Element;
  onClose?: () => void;
}) {
  return (
    <div class={`${cardClass({ padding: "md" })} gap-4 overflow-clip`}>
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h3 class="font-display text-text text-ui-lg leading-ui-tight font-light wrap-anywhere">
            {props.title}
          </h3>
          <Show when={props.sub}>
            <p class="text-text-muted text-ui-sm leading-ui-snug">{props.sub}</p>
          </Show>
        </div>
        <Show when={props.onClose}>
          <Button variant="quiet" size="sm" type="button" onClick={() => props.onClose?.()}>
            Close
          </Button>
        </Show>
      </div>
      <div data-open-form={props.onClose ? "" : undefined} class="contents">
        {props.children}
      </div>
    </div>
  );
}

export const FieldSlot = (props: { name: string; class?: string; children: JSX.Element }) => (
  <div data-field={props.name} class={props.class}>
    {props.children}
  </div>
);

export function Fold(props: {
  id?: string;
  name: string;
  preview: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: JSX.Element;
}) {
  return (
    <section id={props.id} class="border-border/60 border-t first:border-t-0">
      <button
        type="button"
        aria-expanded={props.open ? "true" : "false"}
        onClick={() => props.onToggle()}
        class="hover:bg-surface/60 focus-visible:outline-focus flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2"
      >
        <ChevronDown
          aria-hidden="true"
          class={`text-text-muted size-4 shrink-0 transition-transform duration-(--dur-base) ease-(--ease-in-out) ${props.open ? "" : "-rotate-90"}`}
        />
        <span class="text-text text-ui-base w-20 shrink-0">{props.name}</span>
        <span class="text-text-muted text-ui-sm min-w-0 flex-1 truncate">
          {props.open ? "" : props.preview}
        </span>
        <span class="text-text-muted text-ui-sm">{props.count}</span>
      </button>
      <Reveal when={props.open}>
        <div class="border-border/60 border-t">{props.children}</div>
      </Reveal>
    </section>
  );
}

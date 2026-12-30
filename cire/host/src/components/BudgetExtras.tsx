import Button from "@cire/ui/button";
import Reveal from "@cire/ui/reveal";
import { Chip } from "@shared/ui/ui/chip";
import { createMemo, createSignal, flush, For, Show, untrack } from "solid-js";

import { type BudgetExtra, extraKeyOf } from "../lib/budget-store";
import { SERVICE_CATEGORIES } from "../lib/service-categories";
import { IconButton } from "./ActionTip";
import RowEnter from "./RowEnter";

/** The list's name: its heading, and the words of both ways in to it. */
export const EXTRAS_TITLE = "Costs couples often miss";

/** The line under the list's heading. */
export const EXTRAS_SUB = "Add the ones you expect to pay for. You can put in a price later.";

const nothing: ReadonlySet<string> = new Set();
const withKey = (key: string) => (keys: ReadonlySet<string>) => new Set(keys).add(key);
const withoutKey = (key: string) => (keys: ReadonlySet<string>) =>
  new Set([...keys].filter((held) => held !== key));

/**
 * The costs couples often miss, by service: each is added to the budget at one
 * press, or dismissed. One added stays where it is and says so. One dismissed
 * leaves, and can be shown again and added from the list's foot.
 *
 * The control pressed leaves with the press, so focus moves on to the next cost
 * that can be added, as it does down Payments due.
 */
export default function BudgetExtras(props: {
  weddingId: string;
  extras: readonly BudgetExtra[];
  /** Add a cost. Settles once it is on the page, or has been refused and said so. */
  onAdd: (extra: BudgetExtra) => Promise<void>;
  /** Take a cost off the list. It must have gone when this returns. */
  onDismiss: (extra: BudgetExtra, click: MouseEvent) => void;
  /** Focus has nowhere left to go in the list. */
  onNoneLeft: () => void;
  /** Close the list from its foot, where its heading can be a screen away. */
  onDone?: () => void;
}) {
  const [out, setOut] = createSignal(nothing);
  const [said, setSaid] = createSignal("");
  const [open, setOpen] = createSignal(false);
  const [addedBelow, setAddedBelow] = createSignal(nothing);
  let root!: HTMLDivElement;

  const isBelow = (extra: BudgetExtra) =>
    extra.state === "dismissed" || addedBelow().has(extra.key);
  const below = createMemo(() => props.extras.filter(isBelow));
  const dismissed = () => props.extras.filter((extra) => extra.state === "dismissed").length;
  const groups = createMemo(() =>
    SERVICE_CATEGORIES.map(({ key, label }) => ({
      key,
      label,
      extras: props.extras.filter((extra) => extra.category === key && !isBelow(extra)),
    })).filter((group) => group.extras.length > 0),
  );

  const nextTo = (row: HTMLElement): HTMLElement | undefined => {
    const adds = [...root.querySelectorAll<HTMLElement>("[data-extra-add]")].filter(
      (button) => !row.contains(button),
    );
    const after = (button: HTMLElement) =>
      row.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING;
    return adds.find(after) ?? adds.at(-1);
  };
  const moveOn = (next: HTMLElement | undefined) => {
    if (document.activeElement !== document.body) return;
    if (next) next.focus({ preventScroll: true });
    else props.onNoneLeft();
  };

  const add = async (extra: BudgetExtra, button: HTMLElement) => {
    if (out().has(extra.key)) return;
    const row = button.closest("li")!;
    if (extra.state === "dismissed") setAddedBelow(withKey(extra.key));
    setOut(withKey(extra.key));
    setSaid("");
    await props.onAdd(extra);
    setOut(withoutKey(extra.key));
    flush();
    if (!root.isConnected || button.isConnected) return;
    setSaid(`Added “${extra.name}” to your budget.`);
    moveOn(nextTo(row));
  };

  const dismiss = (extra: BudgetExtra, click: MouseEvent & { currentTarget: HTMLElement }) => {
    if (out().has(extra.key)) return;
    const next = nextTo(click.currentTarget.closest("li")!);
    props.onDismiss(extra, click);
    if (click.detail !== 0) moveOn(next);
  };

  const row = (extra: () => BudgetExtra) => {
    const busy = () => (out().has(extra().key) ? "true" : undefined);
    return (
      <RowEnter
        as="li"
        rowKey={extraKeyOf(props.weddingId, extra().key)}
        class="flex items-start gap-3 py-2.5 max-[20rem]:flex-wrap"
      >
        <div class="min-w-0 flex-1 max-[20rem]:basis-40">
          <p
            data-extra-name
            dir="auto"
            class="text-text text-ui-base leading-ui-snug text-left wrap-anywhere"
          >
            {extra().name}
          </p>
          <p dir="auto" class="text-text-muted text-ui-sm leading-ui-snug text-left wrap-anywhere">
            {extra().ask}
          </p>
        </div>
        <div class="flex min-w-24 shrink-0 items-center justify-end gap-2 max-[20rem]:ml-auto">
          <Show when={extra().state !== "added"} fallback={<Chip tone="success">Added</Chip>}>
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-extra-add
              aria-label={`Add ${extra().name} to your budget`}
              aria-disabled={busy()}
              onClick={(e) => void add(extra(), e.currentTarget)}
            >
              Add
            </Button>
            <Show when={extra().state === "new"}>
              <IconButton
                variant="quiet"
                size="icon"
                label={`Dismiss ${extra().name}`}
                data-undo-key={extraKeyOf(props.weddingId, extra().key)}
                aria-disabled={busy()}
                onClick={(e) => dismiss(extra(), e)}
              >
                ✕
              </IconButton>
            </Show>
          </Show>
        </div>
      </RowEnter>
    );
  };

  const toggle = () => {
    if (untrack(open)) setAddedBelow(nothing);
    setOpen(!untrack(open));
  };

  return (
    <div ref={root} class="flex flex-col gap-4">
      <output class="sr-only">{said()}</output>
      <Show when={groups().length === 0}>
        <p class="text-text-muted text-ui-sm">You've dismissed every cost in the list.</p>
      </Show>
      <For each={groups()} keyed={(group) => group.key}>
        {(group) => (
          <section>
            <h4 class="text-text-muted text-ui-sm font-medium">{group().label}</h4>
            <ul aria-label={`${group().label} costs`}>
              <For each={group().extras} keyed={(extra) => extra.key}>
                {(extra) => row(extra)}
              </For>
            </ul>
          </section>
        )}
      </For>
      <Show when={below().length > 0 || props.onDone}>
        <div class="flex flex-col gap-2">
          <Show when={below().length > 0}>
            <Button
              variant="link"
              size="form"
              type="button"
              class="self-start"
              aria-expanded={open() ? "true" : "false"}
              onClick={toggle}
            >
              {open() ? "Hide dismissed" : `Show ${dismissed()} dismissed`}
            </Button>
            <Reveal when={open()}>
              <ul aria-label="Dismissed costs">
                <For each={below()} keyed={(extra) => extra.key}>
                  {(extra) => row(extra)}
                </For>
              </ul>
            </Reveal>
          </Show>
          <Show when={props.onDone}>
            <Button
              variant="outline"
              size="sm"
              type="button"
              class="self-end"
              onClick={() => props.onDone?.()}
            >
              Done
            </Button>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/** What to ask about a quote: the costs its service often leaves out of one. */
export function ExtraQuestions(props: { asks: readonly string[] }) {
  return (
    <Reveal when={props.asks.length > 0}>
      <section class="pt-4">
        <h4 class="text-text text-ui-sm leading-ui-snug font-medium">Ask about extras</h4>
        <ul
          aria-label="Ask about extras"
          class="text-text-muted text-ui-sm leading-ui-snug mt-1 flex list-disc flex-col gap-1 pl-5"
        >
          <For each={props.asks}>{(ask) => <li class="wrap-anywhere">{ask}</li>}</For>
        </ul>
      </section>
    </Reveal>
  );
}

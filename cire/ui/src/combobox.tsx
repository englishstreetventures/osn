import { CONTROL_HEIGHT, controlClass } from "@shared/ui/ui/control";
import { menuPanelClass, menuRowClass } from "@shared/ui/ui/menu-classes";
import {
  Combobox as Root,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  createComboboxController,
} from "@ui-sdk/solid/combobox";
import { createEffect, createMemo, createSignal, flush, For, onSettled, Show } from "solid-js";

/** One row of a {@link Combobox}. */
export interface ComboboxOption {
  value: string;
  /** What the row says. The field says `labelOf` once it is chosen. */
  label: string;
  /** A short note at the row's end. It is seen and not read out. */
  detail?: string;
}

/**
 * How a {@link Combobox}'s value changed: a row was pressed or entered, or the
 * text was cleared (`chosen`); text left in the field meant one value
 * (`settled`), which can be long after it was typed when the rows come late; or
 * Escape brought back the choice that clearing the text had taken away
 * (`put-back`).
 */
export type ComboboxChange = "chosen" | "settled" | "put-back";

interface ComboboxProps {
  /** With the two below, what `Field` gives its control. */
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: "true";
  /** The input's name, for a form that looks for its fields. */
  name?: string;
  placeholder?: string;
  /** The chosen value, or null for none. */
  value: string | null;
  onChange: (value: string | null, how: ComboboxChange) => void;
  /**
   * Told of text in the field that no choice has been made for, as it is typed,
   * and null once there is a choice, the text is cleared or the old choice is
   * back. Refuse to send a form while there is some: `value` is still the choice
   * before it.
   */
  onUnmatched?: (text: string | null) => void;
  /** The rows for the text typed, the likeliest first, or every row for none. */
  search: (typed: string) => readonly ComboboxOption[];
  /** What the field shows for a chosen value. */
  labelOf: (value: string) => string;
  /**
   * The value a text means on its own, or null. Asked when the field is left
   * with text in it and no row chosen. A single row left is taken without it,
   * unless `chosenOnly`.
   */
  meantBy?: (typed: string) => string | null;
  /**
   * For a list that arrives while someone types, and a choice nobody may make
   * for them. A single row left is not taken when the field is left: only what
   * `meantBy` returns is. When `search` gives new rows while the list is closed
   * over text left behind, that text is settled again.
   */
  chosenOnly?: boolean;
  /** What the list says when no row matches. Blank draws no list then, for a
   *  caller that says why beside the field. */
  empty: string;
  disabled?: boolean;
}

const ROW =
  `${menuRowClass("accent")} [@media(max-width:40rem),(pointer:coarse)]:min-h-11 ` +
  "forced-colors:data-highlighted:outline-2 forced-colors:data-highlighted:-outline-offset-2 forced-colors:data-highlighted:outline-solid";

const LEFT: ReadonlySet<string> = new Set(["focus-out", "outside-press"]);

/**
 * One choice from a list that narrows as you type: a form-height field over the
 * portals' menu. Clearing the text clears the choice, and Escape closes the list
 * and puts the choice back, also when the list is closed over text left behind.
 * Text left in the field, or sent from it, is taken when it means one value.
 * Otherwise it stays, and `onUnmatched` has been told. `search` may read a
 * signal, and is asked again when that changes. A row is 44px tall for a
 * thumb: in a window 40rem wide or less, or with a coarse pointer.
 */
export default function Combobox(props: ComboboxProps) {
  const [typed, setTyped] = createSignal("");
  const [said, setSaid] = createSignal("");
  const list = createComboboxController<string>();
  let input!: HTMLInputElement;
  let unmatched: string | null = null;
  let typing = false;

  const tell = (text: string | null) => {
    if (text === unmatched) return;
    unmatched = text;
    props.onUnmatched?.(text);
  };

  const choose = (value: string | null, how: ComboboxChange) => {
    tell(null);
    setSaid(value === null ? "" : `${props.labelOf(value)} chosen`);
    props.onChange(value, how);
  };

  const rows = createMemo(() => [...props.search(typed())]);
  const undrawn = () => rows().length === 0 && props.empty === "";

  const meant = (text: string) => {
    const value = props.meantBy?.(text) ?? null;
    if (value !== null || props.chosenOnly) return value;
    const found = props.search(text);
    return found.length === 1 ? found[0]!.value : null;
  };

  const settle = () => {
    if (unmatched === null) return;
    const value = meant(unmatched);
    if (value === null) return;
    if (value === props.value) tell(null);
    else choose(value, "settled");
  };

  const type = (text: string) => {
    typing = true;
    setTyped(text);
    setSaid("");
    const spaces = text !== "" && text.trim() === "";
    tell(text.trim() === "" ? null : text);
    if (spaces && props.value !== null) choose(null, "chosen");
  };

  createEffect(
    () => (props.chosenOnly ? rows() : null),
    (found) => {
      if (found !== null && !list.isOpen()) settle();
    },
  );

  const blank = () => typed().trim() === "";

  createEffect(
    () => blank() && props.value === null,
    (nothing) => {
      if (nothing) list.highlight(null);
    },
  );

  onSettled(() => {
    const { form } = input;
    const send = () => {
      settle();
      flush();
    };
    form?.addEventListener("submit", send, true);
    return () => {
      form?.removeEventListener("submit", send, true);
      tell(null);
    };
  });

  const putBack = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || unmatched === null || list.isOpen()) return;
    event.preventDefault();
    list.open();
    list.close({ reason: "escape-key" });
  };

  return (
    <>
      <Root
        controller={list}
        items={rows()}
        value={props.value}
        onValueChange={(value, { reason }) =>
          choose(value, reason === "escape-key" ? "put-back" : "chosen")
        }
        onQueryChange={(text, details) => {
          if (details.reason === "input-change") return type(text);
          const left = LEFT.has(details.reason) && unmatched !== null && meant(unmatched) === null;
          if (left) details.cancel();
          else tell(null);
        }}
        onOpenChange={(open, { reason }) => {
          if (open) {
            setSaid("");
            if (reason === "input-change") return;
            typing = false;
            if (unmatched === null) setTyped("");
            else list.setQuery(unmatched);
          } else if (LEFT.has(reason)) settle();
          else if (reason === "item-press") setSaid(`${list.getQuery()} chosen`);
        }}
        itemToLabel={props.labelOf}
        filter={false}
        autoHighlight={blank() ? "selected" : true}
        onHighlight={(row, { event }) => {
          if (row !== null && !event && typing && blank()) list.highlight(null);
        }}
        disabled={props.disabled}
      >
        <ComboboxInput
          ref={input}
          id={props.id}
          name={props.name}
          aria-describedby={props["aria-describedby"]}
          aria-invalid={props["aria-invalid"]}
          autocorrect="off"
          spellcheck="false"
          placeholder={props.placeholder}
          class={controlClass("form", CONTROL_HEIGHT.form)}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={putBack}
        />
        <ComboboxContent
          sideOffset={4}
          collisionPadding={8}
          class={["w-(--anchor-width)", undrawn() ? "hidden" : menuPanelClass("accent")]}
        >
          <ComboboxList class="max-h-[min(16rem,calc(var(--available-height,16rem)-1rem))] overflow-y-auto overscroll-contain">
            {(state) => (
              <For each={state.items as readonly ComboboxOption[]}>
                {(row) => (
                  <ComboboxItem value={row.value} label={row.label} class={ROW}>
                    <span class="flex-1">{row.label}</span>
                    <Show when={row.detail}>
                      <span aria-hidden="true" class="text-ui-ink-secondary tabular-nums">
                        {row.detail}
                      </span>
                    </Show>
                  </ComboboxItem>
                )}
              </For>
            )}
          </ComboboxList>
          <ComboboxEmpty class="font-ui-body text-ui-ink-secondary text-ui-sm px-3 py-2 empty:hidden">
            {props.empty}
          </ComboboxEmpty>
        </ComboboxContent>
      </Root>
      <span aria-live="polite" class="sr-only">
        {said()}
      </span>
    </>
  );
}

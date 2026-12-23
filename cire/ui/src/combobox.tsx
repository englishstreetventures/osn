import { CONTROL_HEIGHT, controlClass } from "@shared/ui/ui/control";
import { menuPanelClass, menuRowClass } from "@shared/ui/ui/menu-classes";
import {
  Combobox as Root,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@ui-sdk/solid/combobox";
import { createSignal, For, Show } from "solid-js";

/** One row of a {@link Combobox}. */
export interface ComboboxOption {
  value: string;
  /** What the row says, and the field once it is chosen. */
  label: string;
  /** A short note at the row's end. It is seen and not read out. */
  detail?: string;
}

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
  onChange: (value: string | null) => void;
  /** The rows for the text typed, the likeliest first, or every row for none. */
  search: (typed: string) => readonly ComboboxOption[];
  /** What the field shows for a chosen value. */
  labelOf: (value: string) => string;
  /**
   * The value a text means on its own, or null. Asked when the field is left
   * with text in it and no row chosen. A single row left is taken without it.
   */
  meantBy?: (typed: string) => string | null;
  /** What the list says when no row matches. */
  empty: string;
  disabled?: boolean;
}

const LEFT: ReadonlySet<string> = new Set(["focus-out", "outside-press"]);

/**
 * One choice from a list that narrows as you type: a form-height field over the
 * portals' menu. Clearing the text clears the choice, Escape closes the list
 * alone, and text left in the field that could mean several rows goes back to
 * the choice before it.
 */
export default function Combobox(props: ComboboxProps) {
  const [typed, setTyped] = createSignal("");
  const [said, setSaid] = createSignal("");

  const choose = (value: string | null) => {
    setSaid(value === null ? "" : `${props.labelOf(value)} chosen`);
    props.onChange(value);
  };

  const settle = () => {
    if (typed().trim() === "") return;
    const rows = props.search(typed());
    const meant = props.meantBy?.(typed()) ?? (rows.length === 1 ? rows[0]!.value : null);
    if (meant !== null && meant !== props.value) choose(meant);
  };

  return (
    <>
      <Root
        items={[...props.search(typed())]}
        value={props.value}
        onValueChange={choose}
        onQueryChange={(text, { reason }) => {
          if (reason === "input-change") setTyped(text);
        }}
        onOpenChange={(open, { reason }) => {
          if (open && reason !== "input-change") setTyped("");
          if (!open && LEFT.has(reason)) settle();
        }}
        itemToLabel={props.labelOf}
        filter={false}
        autoHighlight="always"
        disabled={props.disabled}
      >
        <ComboboxInput
          id={props.id}
          name={props.name}
          aria-describedby={props["aria-describedby"]}
          aria-invalid={props["aria-invalid"]}
          autocorrect="off"
          spellcheck="false"
          placeholder={props.placeholder}
          class={controlClass("form", CONTROL_HEIGHT.form)}
          onFocus={(event) => event.currentTarget.select()}
        />
        <ComboboxContent
          sideOffset={4}
          collisionPadding={8}
          class={`${menuPanelClass("accent")} w-(--anchor-width)`}
        >
          <ComboboxList class="max-h-[min(16rem,calc(var(--available-height,16rem)-1rem))] overflow-y-auto overscroll-contain">
            {(state) => (
              <For each={state.items as readonly ComboboxOption[]}>
                {(row) => (
                  <ComboboxItem value={row.value} label={row.label} class={menuRowClass("accent")}>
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

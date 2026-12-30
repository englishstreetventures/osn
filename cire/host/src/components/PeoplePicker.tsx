import PersonAvatar from "@cire/ui/person-avatar";
import { CONTROL_HEIGHT, controlClass } from "@shared/ui/ui/control";
import type { FieldControlProps } from "@shared/ui/ui/field";
import { menuPanelClass, menuRowClass } from "@shared/ui/ui/menu-classes";
import {
  Select as Root,
  SelectContent,
  SelectEmpty,
  SelectInput,
  SelectItem,
  SelectItemIndicator,
  SelectList,
  SelectTrigger,
} from "@ui-sdk/solid/select";
import { createMemo, For, Show } from "solid-js";

import type { SeatFace } from "../lib/hosts-store";
import { listOfNames, listOfNamesInParts } from "../lib/list-of-names";
import FaceStack from "./FaceStack";
import { FILTER_EDGE } from "./FilterField";
import { Check, ChevronDown } from "./icons";

/** One row of a {@link PeoplePicker}. */
export interface PersonChoice {
  value: string;
  /** What the row and the button say. */
  label: string;
  /** Beside the label: a handle where two names match, "(you)", "(helper)". */
  aside?: string;
  /** The person's face. Absent for "Everyone" and "Nobody yet". */
  seat?: SeatFace;
  /** How many open tasks, for a filter. */
  count?: number;
}

type PeoplePickerProps = {
  /** What is being chosen, said before the choice in the button's name. */
  label: string;
  choices: readonly PersonChoice[];
  /** What `Field` hands its control, where the picker stands in a form. */
  field?: FieldControlProps;
} & (
  | { value: string; onChange: (value: string) => void }
  | {
      values: readonly string[];
      /** One person was put on, or taken off. */
      onToggle: (value: string) => void;
      /** What the button says with nobody chosen. */
      none: string;
      /** A change is still on its way. */
      busy?: boolean;
    }
);

const SEARCH_FROM = 8;

const BUTTON = "flex max-w-full min-w-0 cursor-pointer items-center gap-2 text-left";
const FORM_BUTTON = controlClass("form", `${CONTROL_HEIGHT.form} ${BUTTON}`);
const FILTER_BUTTON = controlClass(
  "sm",
  `${BUTTON} relative h-(--strip-h) w-auto rounded-[calc(var(--strip-h)/2)] px-2.5 text-(length:--strip-field-text) ${FILTER_EDGE} ` +
    "[@media(max-width:40rem),(pointer:coarse)]:after:absolute [@media(max-width:40rem),(pointer:coarse)]:after:inset-x-0 [@media(max-width:40rem),(pointer:coarse)]:after:-inset-y-2.5",
);

const ROW =
  `${menuRowClass("accent")} min-h-10 gap-2.5 py-1.5 [@media(max-width:40rem),(pointer:coarse)]:min-h-11 ` +
  "forced-colors:data-highlighted:outline-2 forced-colors:data-highlighted:-outline-offset-2 forced-colors:data-highlighted:outline-solid";

const said = (choice: PersonChoice) => [choice.label, choice.aside].filter(Boolean).join(" ");
const toDo = (count: number | undefined) => (count === undefined ? "" : `, ${count} to do`);

/**
 * Who, chosen from the wedding's people: one of them, as a filter, or any
 * number, for work that several people can hold. One button on one line, a
 * filter's or a form field's, which says the choice and is cut with an ellipsis
 * before it widens its row, over the portal's menu. From eight people up the
 * menu has a search field.
 *
 * A filter's choice closes the list. A person put on or taken off leaves it
 * open for the next, and is told to `onToggle` one at a time.
 */
export default function PeoplePicker(props: PeoplePickerProps) {
  let root!: HTMLDivElement;
  const chosen = createMemo(() => {
    const values = "values" in props ? props.values : [props.value];
    return values.flatMap((value) => props.choices.find((choice) => choice.value === value) ?? []);
  });
  const faces = () =>
    chosen().flatMap(({ value, seat }) => (seat ? { id: value, avatarUrl: seat.avatarUrl } : []));
  const none = () => ("values" in props ? props.none : "");
  const count = () => ("values" in props ? undefined : chosen()[0]?.count);
  const words = () => listOfNames(chosen().map(said)) || none();
  const items = () => props.choices.map((choice) => ({ value: choice.value, label: said(choice) }));
  const searched = () => props.choices.filter((choice) => choice.seat).length >= SEARCH_FROM;

  const parts = () => (
    <div ref={root} class={["relative flex max-w-full min-w-0", { "w-full": "values" in props }]}>
      <SelectTrigger
        {...props.field}
        aria-label={`${props.label}: ${words()}${toDo(count())}`}
        aria-busy={"values" in props && props.busy ? "true" : undefined}
        class={"values" in props ? FORM_BUTTON : FILTER_BUTTON}
      >
        <Show when={faces().length > 0}>
          <Show
            when={"values" in props}
            fallback={<PersonAvatar fallback="blank" url={faces()[0]?.avatarUrl} class="size-5" />}
          >
            <FaceStack size="field" people={faces()} />
          </Show>
        </Show>
        <span class="min-w-0 grow truncate">
          <Show when={chosen().length > 0} fallback={none()}>
            <For each={listOfNamesInParts(chosen().map(said))}>
              {(part) => (part.type === "element" ? <bdi>{part.value}</bdi> : part.value)}
            </For>
          </Show>
        </span>
        <Show when={count() !== undefined}>
          <span class="font-ui-mono text-text-muted text-ui-sm shrink-0 tabular-nums">
            {count()}
          </span>
        </Show>
        <ChevronDown
          aria-hidden="true"
          strokeWidth={1.75}
          class="text-text-muted size-3.5 shrink-0"
        />
      </SelectTrigger>
      <SelectContent
        container={root.closest("dialog") ?? document.body}
        align="start"
        sideOffset={4}
        collisionPadding={8}
        class={`${menuPanelClass("accent")} w-max max-w-[min(22rem,var(--available-width))] min-w-(--anchor-width) [--list-height:var(--available-height)]`}
      >
        <Show when={searched()}>
          <SelectInput
            aria-label="Find a person"
            placeholder="Find a person"
            autocomplete="off"
            spellcheck="false"
            class={controlClass(
              "form",
              `${CONTROL_HEIGHT.form} mb-1.5 [@media(max-width:40rem),(pointer:coarse)]:h-11`,
            )}
          />
        </Show>
        <SelectList class="max-h-[min(20rem,calc(var(--list-height,20rem)-4.5rem))] overflow-y-auto overscroll-contain">
          <For each={props.choices} keyed={(choice) => choice.value}>
            {(choice) => (
              <SelectItem
                value={choice().value}
                label={said(choice())}
                aria-label={`${said(choice())}${toDo(choice().count)}`}
                class={ROW}
              >
                <Show when={choice().seat}>
                  {(seat) => (
                    <PersonAvatar fallback="blank" url={seat().avatarUrl} class="size-7" />
                  )}
                </Show>
                <span class="min-w-0 grow wrap-anywhere">
                  <bdi>{choice().label}</bdi>
                  <Show when={choice().aside}>
                    {(aside) => (
                      <>
                        {" "}
                        <bdi class="text-ui-ink-secondary">{aside()}</bdi>
                      </>
                    )}
                  </Show>
                </span>
                <Show when={choice().count !== undefined}>
                  <span class="font-ui-mono text-ui-ink-secondary shrink-0 tabular-nums">
                    {choice().count}
                  </span>
                </Show>
                <span class="text-ui-accent-ink flex size-4 shrink-0 items-center">
                  <SelectItemIndicator>
                    <Check aria-hidden="true" strokeWidth={1.75} class="size-4" />
                  </SelectItemIndicator>
                </span>
              </SelectItem>
            )}
          </For>
        </SelectList>
        <SelectEmpty class="font-ui-body text-ui-ink-secondary text-ui-sm px-3 py-2 empty:hidden">
          Nobody by that name
        </SelectEmpty>
      </SelectContent>
    </div>
  );

  if ("values" in props) {
    const toggleEach = (next: readonly string[]) => {
      const { values, onToggle } = props;
      for (const { value } of props.choices) {
        if (next.includes(value) !== values.includes(value)) onToggle(value);
      }
    };
    return (
      <Root multiple items={items()} value={[...props.values]} onValueChange={toggleEach}>
        {parts()}
      </Root>
    );
  }
  return (
    <Root
      items={items()}
      value={props.value}
      onValueChange={(next) => {
        if (next !== null) props.onChange(next);
      }}
    >
      {parts()}
    </Root>
  );
}

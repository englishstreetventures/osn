import PersonAvatar from "@cire/ui/person-avatar";
import { For, Show } from "solid-js";

/** One face of a {@link FaceStack}. */
export interface Face {
  id: string;
  avatarUrl?: string | null;
  /** Shown under the pointer, in the shell's tooltip. */
  name?: string;
}

const FACES = 3;

const SIZE = {
  row: { overlap: "-space-x-2", face: "size-7", more: "h-7 min-w-7" },
  field: { overlap: "-space-x-1.5", face: "size-6", more: "h-6 min-w-6" },
} as const;

/**
 * People as overlapping faces: three of them, then "+N" for the rest. `row` is
 * 28px, on a list's row, and `field` is 24px, inside a form field. Pictures
 * only: what draws it says the names in text.
 */
export default function FaceStack(props: { people: readonly Face[]; size: keyof typeof SIZE }) {
  const rest = () => props.people.slice(FACES);
  return (
    <span aria-hidden="true" class={`flex shrink-0 items-center ${SIZE[props.size].overlap}`}>
      <For each={props.people.slice(0, FACES)} keyed={(person) => person.id}>
        {(person) => (
          <span data-face={person().id} data-tip={person().name} class="rounded-full">
            <PersonAvatar
              fallback="blank"
              ring
              url={person().avatarUrl}
              class={SIZE[props.size].face}
            />
          </span>
        )}
      </For>
      <Show when={rest().length > 0}>
        <span
          data-more
          data-tip={
            rest()
              .flatMap(({ name }) => name ?? [])
              .join(", ") || undefined
          }
          class={`bg-surface-raised text-text border-border-strong ring-bg font-body text-ui-xs relative flex shrink-0 items-center justify-center rounded-full border px-1 font-medium tabular-nums ring-2 ${SIZE[props.size].more}`}
        >
          {`+${rest().length}`}
        </span>
      </Show>
    </span>
  );
}

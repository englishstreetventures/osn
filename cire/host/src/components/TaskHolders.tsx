import PersonAvatar from "@cire/ui/person-avatar";
import { createMemo, For, Show } from "solid-js";

import { type SeatFace, seatName } from "../lib/hosts-store";
import { listOfNames } from "../lib/list-of-names";

/** One holder of a task, in stack order. `seat` is absent while the wedding's
 *  seats have not loaded, and there is no name or photo to give yet. A face
 *  and a name are all a holder needs, so the run sheet's people, who carry no
 *  role, are holders too. */
export interface Holder {
  hostId: string;
  seat?: SeatFace;
}

const FACES = 3;

/**
 * Who holds a task, on its row: an overlapping stack of faces, the reader
 * first, three of them and then a "+N" bubble. An open task nobody holds shows
 * an empty dotted circle, and a done one nothing at all.
 *
 * The faces are pictures only. The names are in text beside them: "Held by Sam
 * Lee and @jo".
 */
export default function TaskHolders(props: {
  /** The task is open, not done. */
  open: boolean;
  /** Who holds it, reader first, then in the order they were put on it. A
   *  seat that has gone is left out once the seats have loaded. */
  holders: readonly Holder[];
}) {
  const faces = createMemo(() => props.holders.slice(0, FACES).map((h) => h.hostId));
  const rest = () => props.holders.slice(FACES);
  const holderById = createMemo(() => new Map(props.holders.map((h) => [h.hostId, h])));
  const nameOf = (holder: Holder | undefined) => (holder?.seat ? seatName(holder.seat) : undefined);

  const heldBy = () => {
    const holders = props.holders;
    if (holders.length === 0) return null;
    if (holders.some((h) => !h.seat)) {
      return `Held by ${holders.length} ${holders.length === 1 ? "person" : "people"}`;
    }
    return `Held by ${listOfNames(holders.map((h) => nameOf(h)!))}`;
  };

  return (
    <div class="flex shrink-0 items-center">
      <Show when={heldBy()}>{(words) => <span class="sr-only">{words()}</span>}</Show>
      <Show
        when={props.holders.length > 0}
        fallback={
          <Show when={props.open}>
            <span
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
              role="img"
              aria-label="Nobody assigned yet"
              class="border-border-strong block size-7 rounded-full border-2 border-dotted"
            />
          </Show>
        }
      >
        <span aria-hidden="true" class="flex items-center -space-x-2">
          <For each={faces()}>
            {(hostId) => {
              const holder = () => holderById().get(hostId);
              return (
                <span data-holder={hostId} title={nameOf(holder())} class="rounded-full">
                  <PersonAvatar
                    fallback="blank"
                    ring
                    url={holder()?.seat?.avatarUrl}
                    class="size-7"
                  />
                </span>
              );
            }}
          </For>
          <Show when={rest().length > 0}>
            <span
              data-more
              title={rest()
                .map((h) => nameOf(h))
                .filter(Boolean)
                .join(", ")}
              class="bg-surface-raised text-text border-border-strong ring-bg font-body text-ui-xs relative flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full border ps-1 pe-1 font-medium tabular-nums ring-2"
            >
              {`+${rest().length}`}
            </span>
          </Show>
        </span>
      </Show>
    </div>
  );
}

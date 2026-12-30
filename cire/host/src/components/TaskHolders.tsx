import { Show } from "solid-js";

import { type SeatFace, seatName } from "../lib/hosts-store";
import { listOfNames } from "../lib/list-of-names";
import FaceStack from "./FaceStack";

/** One holder of a task, in stack order. `seat` is absent while the wedding's
 *  seats have not loaded, and there is no name or photo to give yet. A face
 *  and a name are all a holder needs, so the run sheet's people, who carry no
 *  role, are holders too. */
export interface Holder {
  hostId: string;
  seat?: SeatFace;
}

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
  const nameOf = (holder: Holder) => (holder.seat ? seatName(holder.seat) : undefined);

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
        <FaceStack
          size="row"
          people={props.holders.map((holder) => ({
            id: holder.hostId,
            avatarUrl: holder.seat?.avatarUrl,
            name: nameOf(holder),
          }))}
        />
      </Show>
    </div>
  );
}

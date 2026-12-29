import ReorderControls, { reorderRowClass, StillGrip } from "@cire/ui/reorder-controls";
import {
  closestCenter,
  createSortable,
  createSortableList,
  DragDropProvider,
  DragDropSensors,
  maybeTransformStyle,
  type SortableItem,
  SortableProvider,
  useDragDropContext,
} from "@shared/sortable";
import type { JSX } from "@solidjs/web";
import { createSignal, For } from "solid-js";

import { Eyebrow } from "../design-system/chrome.tsx";
import { type CireTheme, cireStyle } from "./cire-mapping.ts";

export const meta = { title: "cire/ui/ReorderControls", layout: "padded" as const };

const THEMES = ["dark", "light"] as const satisfies readonly CireTheme[];

const INSIDE = "flex items-center gap-2 p-3";

function BothThemes(props: { children: (theme: CireTheme) => JSX.Element }) {
  return (
    <div class="flex flex-wrap items-start gap-6">
      <For each={THEMES}>
        {(theme) => (
          <div
            class="rounded-ui-lg border-ui-hairline bg-ui-ground text-ui-ink flex min-w-0 flex-1 basis-80 flex-col gap-5 border p-5"
            style={{ ...cireStyle(theme), "color-scheme": theme }}
            data-theme-panel={theme}
          >
            <Eyebrow>cire · {theme}</Eyebrow>
            {props.children(theme)}
          </div>
        )}
      </For>
    </div>
  );
}

function Row(props: { id: string; item: SortableItem }) {
  const sortable = createSortable(props.id);
  const [dnd] = useDragDropContext()!;
  return (
    <li
      ref={sortable.ref}
      style={maybeTransformStyle(sortable.transform())}
      class={`${reorderRowClass({ lifted: sortable.isActiveDraggable(), dragging: dnd.dragging() })} ${INSIDE}`}
    >
      <ReorderControls sortable={sortable} item={props.item} />
      {props.id}
    </li>
  );
}

function List() {
  const [ids, setIds] = createSignal(["Ceremony", "Drinks", "Dinner"]);
  const list = createSortableList({
    ids,
    labelFor: String,
    noun: "event",
    onMove: (from, to) => {
      const next = [...ids()];
      next.splice(to, 0, ...next.splice(from, 1));
      setIds(next);
    },
  });
  return (
    <DragDropProvider {...list.dragHandlers} collisionDetector={closestCenter}>
      <DragDropSensors />
      <SortableProvider ids={ids()}>
        <ol class="m-0 flex list-none flex-col gap-2 p-0">
          <For each={ids()}>
            {(id, index) => <Row id={id} item={list.item(id, index, () => ids().length)} />}
          </For>
        </ol>
      </SortableProvider>
      <p {...list.hintProps()}>{list.hintText}</p>
      <p {...list.liveRegionProps()}>{list.announcement()}</p>
    </DragDropProvider>
  );
}

/** A list to drag; Tab past a grip shows the two move buttons as they take focus. */
export const InAList = () => <BothThemes>{() => <List />}</BothThemes>;

/** The grip alone, as a row in a loading outline draws it: it moves nothing. */
export const Still = () => (
  <BothThemes>
    {() => (
      <div class={`${reorderRowClass({ lifted: false, dragging: false })} ${INSIDE}`}>
        <StillGrip />
        Ceremony
      </div>
    )}
  </BothThemes>
);

/** The row's two looks that hold still: at rest, and lifted while it is dragged. */
export const Rows = () => (
  <BothThemes>
    {() => (
      <div class="flex flex-col gap-4">
        <div class={`${reorderRowClass({ lifted: false, dragging: false })} ${INSIDE}`}>
          <StillGrip />
          At rest
        </div>
        <div class={`${reorderRowClass({ lifted: true, dragging: true })} ${INSIDE}`}>
          <StillGrip />
          Lifted
        </div>
      </div>
    )}
  </BothThemes>
);

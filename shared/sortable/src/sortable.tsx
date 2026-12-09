import {
  createContext,
  createMemo,
  onCleanup,
  type JSX,
  type ParentProps,
  useContext,
} from "solid-js";

import { useDragDropContext } from "./context";
import type { Id, Sortable, Transform } from "./types";

const GroupContext = createContext<symbol>();

/**
 * One sortable list. `ids` is the list's order, and is load-bearing twice over:
 * it scopes collision detection to this list, and it is what lets the provider
 * work out which rows sit between the dragged one and its target, so they can
 * shift aside to open the gap.
 */
export function SortableProvider(props: ParentProps<{ ids: Id[] }>) {
  const ctx = useDragDropContext();
  if (!ctx) throw new Error("<SortableProvider> must be used inside a <DragDropProvider>");
  const [, registry] = ctx;

  const group = Symbol("sortable-group");
  registry.registerGroup(group, () => props.ids);
  onCleanup(() => registry.unregisterGroup(group));

  return <GroupContext.Provider value={group}>{props.children}</GroupContext.Provider>;
}

/**
 * Wire one row into the drag.
 *
 * Put `ref` on the ROW and spread `dragActivators` onto the HANDLE. That split
 * is the point: making the whole row the drag affordance swallows text
 * selection and the row's own buttons.
 *
 * Because `ref` only registers the node, the row must paint its own offset —
 * `style={maybeTransformStyle(sortable.transform())}`.
 */
export function createSortable(id: Id): Sortable {
  const ctx = useDragDropContext();
  if (!ctx) throw new Error("createSortable must be used inside a <DragDropProvider>");
  const [state, registry] = ctx;
  const group = useContext(GroupContext);
  if (!group) throw new Error("createSortable must be used inside a <SortableProvider>");

  const isActiveDraggable = createMemo(() => state.isDragged(id) || state.isSettling(id));

  let node: HTMLElement | undefined;
  onCleanup(() => registry.unregister(id, node));

  return {
    ref: (el: HTMLElement) => {
      node = el;
      registry.register(id, el, group);
    },
    transform: createMemo(
      (): Transform | null => {
        if (state.isDragged(id)) return state.transform();
        const dy = state.displacement(id);
        return dy === 0 ? null : { x: 0, y: dy };
      },
      undefined,
      { equals: sameTransform },
    ),
    isActiveDraggable,
    dragActivators: {
      onPointerDown: (event: PointerEvent) => {
        if (event.button !== 0) return;
        registry.startDrag(id, event);
      },
    },
  };
}

/** Two offsets that paint the same. Shared with `createDraggable`. */
export function sameTransform(a: Transform | null, b: Transform | null): boolean {
  return a === b || (a !== null && b !== null && a.x === b.x && a.y === b.y);
}

/**
 * The style map for a row's current offset.
 *
 * Returns `{}` rather than an identity `translate(0, 0)` when there is no
 * transform: writing one anyway would make every row a containing block and a
 * stacking context for its own descendants, permanently, for the sake of a
 * no-op.
 */
export function maybeTransformStyle(transform: Transform | null): JSX.CSSProperties {
  if (!transform) return {};
  return { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` };
}

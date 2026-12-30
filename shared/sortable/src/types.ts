import type { Accessor } from "solid-js";

export type Id = string | number;

export interface DragTarget {
  id: Id;
  /** The registered node, so a collision detector can measure it. An SVG drop zone is an `Element`. */
  node: Element;
}

/**
 * The shape `onDragStart` / `onDragOver` / `onDragEnd` receive.
 *
 * `droppable` is the item the pointer is currently OVER — for a sortable list
 * that means the row the dragged one would land on, and the move is a
 * splice-to-index rather than a swap. It is `null` before the pointer has
 * reached any registered item, and on a drop outside every list.
 */
export interface DragEvent {
  draggable: DragTarget;
  droppable: DragTarget | null;
}

export interface Transform {
  x: number;
  y: number;
}

/**
 * A droppable plus the geometry it had when the drag STARTED.
 *
 * Measured once rather than per pointer event, for two reasons. Reading a rect
 * right after writing a transform forces a synchronous layout flush, and at a
 * few hundred rows that is the drag's whole frame budget. And a live read
 * during a drag includes the transforms this package itself writes — which is
 * how a drag can measure its own displacement and compute nonsense.
 */
export interface MeasuredTarget extends DragTarget {
  rect: DOMRect;
}

export interface DragActivators {
  onPointerDown: (event: PointerEvent) => void;
}

export interface Sortable {
  /** Registers the node. Put this on the ROW, not on the handle. */
  ref: (el: HTMLElement) => void;
  /**
   * The offset this row should paint at, or `null` when no drag is moving it.
   * A row settling into its slot after a drop is moved by an inline style the
   * provider writes and clears itself, with this already `null`.
   */
  transform: Accessor<Transform | null>;
  /**
   * Spread onto whatever should START a drag. Put it on a handle to keep the
   * row's own text selection and buttons working.
   *
   * Typed as exactly the handlers it supplies rather than as a broad
   * `HTMLAttributes`: the wide type carries a `ref?: HTMLElement` that clashes
   * with the narrower `ref` on whatever element it is spread onto.
   */
  dragActivators: DragActivators;
  /**
   * True for the row being dragged, and for a list row after a pointer drop
   * until it has settled into its slot, so a row that draws its lifted look
   * from this keeps it while it moves. That look must raise the row (a
   * `z-index`): the provider writes no stacking of its own, and a later row
   * that is positioned would otherwise paint over it. A free item
   * (`createDraggable`) never settles: for it this is true only while dragged.
   */
  isActiveDraggable: Accessor<boolean>;
}

export interface Droppable {
  /** Registers the zone's node, HTML or SVG, to be measured when a free item is picked up. */
  ref: (el: Element) => void;
  /** True while a free item is dragged over this zone. */
  isOver: Accessor<boolean>;
}

export interface DroppableOptions {
  /**
   * Read when a free item is picked up: a zone that answers `false` is not
   * measured and cannot be the drop target for that drag. A thousand chairs
   * can stay registered while only those of tables on screen are measured.
   */
  enabled?: () => boolean;
}

/**
 * Picks the drop target from the targets measured at drag start and the pointer, or `null`.
 * `pointer` less `origin` is how far the dragged item stands from its own place.
 */
export type CollisionDetector = (
  draggable: DragTarget,
  droppables: MeasuredTarget[],
  pointer: { x: number; y: number },
  origin: { x: number; y: number },
) => DragTarget | null;

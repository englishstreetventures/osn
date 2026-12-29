import {
  createContext,
  createMemo,
  createSignal,
  createStore,
  flush,
  onCleanup,
  reconcile,
  useContext,
  type Accessor,
  type ParentProps,
} from "solid-js";

import { closestCenter, pointerWithin } from "./collision";
import { createSelected } from "./selected";
import type {
  CollisionDetector,
  DragEvent,
  DragTarget,
  DroppableOptions,
  Id,
  MeasuredTarget,
  Transform,
} from "./types";

/**
 * How far the pointer must travel before a press becomes a drag.
 *
 * Not decoration: without it a plain click on the handle starts and ends a
 * drag, and any list where the handle is also a button loses the button. The
 * events list's tests press without moving and assert the order is untouched.
 */
export const ACTIVATION_DISTANCE = 4;

/**
 * The group every free item (`createDraggable`) registers under. A drag that
 * starts on one measures the drop zones instead of a list: see `startDrag`.
 */
export const FREE_GROUP: unique symbol = Symbol("free-draggables");

const SHARED_EDGE_PX = 1;

const SETTLE_TRANSITION =
  "transform var(--dur-base, var(--ui-dur-base)) var(--ease-out, var(--ui-ease-out))";

const translate = (t: Transform) => `translate3d(${t.x}px, ${t.y}px, 0)`;

const reducedMotion = () =>
  globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

interface DragState {
  active: Accessor<{ draggable: DragTarget | null; droppable: DragTarget | null }>;
  dragging: Accessor<boolean>;
  isDragged: (id: Id) => boolean;
  isSettling: (id: Id) => boolean;
  transform: Accessor<Transform | null>;
  displacement: (id: Id) => Transform | null;
  isOver: (id: Id) => boolean;
}

interface Registry {
  register: (id: Id, node: HTMLElement, group: symbol) => void;
  unregister: (id: Id, node: HTMLElement | undefined) => void;
  registerGroup: (group: symbol, ids: Accessor<Id[]>) => void;
  unregisterGroup: (group: symbol) => void;
  registerZone: (id: Id, node: Element, options?: DroppableOptions) => void;
  unregisterZone: (id: Id, node: Element | undefined) => void;
  startDrag: (id: Id, event: PointerEvent) => void;
}

const DragDropContext = createContext<[DragState, Registry] | null>(null);

/** The drag state and registry of the `DragDropProvider` above, or `null` with none. */
export function useDragDropContext() {
  return useContext(DragDropContext);
}

export interface DragDropProviderProps {
  onDragStart?: (event: DragEvent) => void;
  onDragOver?: (event: DragEvent) => void;
  onDragEnd?: (event: DragEvent) => void;
  /** Picks the target for a sortable row's drag. Default `closestCenter`. */
  collisionDetector?: CollisionDetector;
  /**
   * Picks the zone for a free item's drag (`createDraggable`), from the zones
   * measured at its start. Default `pointerWithin`. Sortable drags never use it.
   */
  freeCollisionDetector?: CollisionDetector;
}

/**
 * Owns one drag gesture and the set of items that can take part in it.
 *
 * ## Groups, and why multi-container is nearly free
 *
 * Every item registers with the `SortableProvider` it sits under, identified by
 * a `symbol`. Collision detection only ever considers items sharing the
 * dragged item's group, so N lists on one page are N independent sortables
 * with no cross-talk — a task dragged inside "3 months out" cannot land in
 * "1 month out", which is right, because moving between buckets is a
 * re-bucketing (a semantic change), not a re-order.
 *
 * That also means one `DragDropProvider` can wrap several lists.
 *
 * ## Drop zones
 *
 * Moving an item BETWEEN containers is the other gesture: a guest dragged onto
 * a table. That item is a free item (`createDraggable`), the containers are
 * zones (`createDroppable`), and its drag measures the zones instead of a list.
 * Lists under the same provider are untouched by it, and it by them.
 */
export function DragDropProvider(props: ParentProps<DragDropProviderProps>) {
  const items = new Map<Id, { node: HTMLElement; group: symbol }>();
  const groups = new Map<symbol, Accessor<Id[]>>();
  const zones = new Map<Id, { node: Element; enabled?: () => boolean }>();

  const [active, setActive] = createSignal<{
    draggable: DragTarget | null;
    droppable: DragTarget | null;
  }>({ draggable: null, droppable: null });
  const draggedId = createMemo(() => active().draggable?.id ?? null);
  const dragging = createMemo(() => draggedId() !== null);
  const isDragged = createSelected(draggedId);
  const [transform, setTransform] = createSignal<Transform | null>(null);
  const [overZone, setOverZone] = createSignal<Id | null>(null);
  const isOver = createSelected(overZone);
  const [movedAcross, setMovedAcross] = createStore<Record<string, number>>({});
  const [movedDown, setMovedDown] = createStore<Record<string, number>>({});

  const register = (id: Id, node: HTMLElement, group: symbol) => items.set(id, { node, group });
  const unregister = (id: Id, node: HTMLElement | undefined) => {
    if (items.get(id)?.node === node) items.delete(id);
  };
  const registerGroup = (group: symbol, ids: Accessor<Id[]>) => groups.set(group, ids);
  const unregisterGroup = (group: symbol) => groups.delete(group);
  const registerZone = (id: Id, node: Element, options?: DroppableOptions) =>
    zones.set(id, { node, enabled: options?.enabled });
  const unregisterZone = (id: Id, node: Element | undefined) => {
    if (zones.get(id)?.node === node) zones.delete(id);
  };

  function measure(group: symbol): MeasuredTarget[] {
    const ids = groups.get(group)?.() ?? [];
    const out: MeasuredTarget[] = [];
    for (const id of ids) {
      const entry = items.get(id);
      if (entry) out.push({ id, node: entry.node, rect: entry.node.getBoundingClientRect() });
    }
    return out;
  }

  function measureZones(): MeasuredTarget[] {
    const out: MeasuredTarget[] = [];
    for (const [id, { node, enabled }] of zones) {
      if (enabled?.() === false) continue;
      out.push({ id, node, rect: node.getBoundingClientRect() });
    }
    return out;
  }

  function strideOf(measured: MeasuredTarget[]): number {
    if (measured.length < 2) return measured[0]?.rect.height ?? 0;
    return Math.abs(measured[1]!.rect.top - measured[0]!.rect.top);
  }

  function shiftOf(measured: MeasuredTarget[]): (from: number, to: number) => Transform {
    const [first] = measured;
    const isGrid = measured.some(
      ({ rect }) => Math.abs(rect.left - first!.rect.left) > SHARED_EDGE_PX,
    );
    if (isGrid) {
      return (from, to) => {
        const [here, there] = [measured[from]!.rect, measured[to]!.rect];
        return { x: there.left - here.left, y: there.top - here.top };
      };
    }
    const stride = strideOf(measured);
    return (from, to) => ({ x: 0, y: (to - from) * stride });
  }

  function makeRoom(
    measured: MeasuredTarget[],
    shift: (from: number, to: number) => Transform,
    fromId: Id,
    toId: Id | null,
  ) {
    const across: Record<string, number> = {};
    const down: Record<string, number> = {};
    const from = measured.findIndex((m) => m.id === fromId);
    const to = measured.findIndex((m) => m.id === toId);
    if (from !== -1 && to !== -1) {
      const step = from < to ? 1 : -1;
      for (let i = from; i !== to; i += step) {
        const { x, y } = shift(i + step, i);
        const id = String(measured[i + step]!.id);
        if (x !== 0) across[id] = x;
        if (y !== 0) down[id] = y;
      }
    }
    setMovedAcross(reconcile(across));
    setMovedDown(reconcile(down));
  }

  const displacement = (id: Id): Transform | null => {
    const x = movedAcross[String(id)] ?? 0;
    const y = movedDown[String(id)] ?? 0;
    return x === 0 && y === 0 ? null : { x, y };
  };

  let endGesture: (() => void) | null = null;

  onCleanup(() => endGesture?.());

  let settling: { node: HTMLElement } | null = null;
  const [settlingId, setSettlingId] = createSignal<Id | null>(null);
  const isSettling = createSelected(settlingId);

  function settle(node: HTMLElement, from: DOMRect) {
    node.style.transition = "none";
    node.style.transform = "";
    const slot = node.getBoundingClientRect();
    const offset = { x: from.left - slot.left, y: from.top - slot.top };
    if ((offset.x === 0 && offset.y === 0) || reducedMotion()) {
      node.style.transition = "";
      setSettlingId(null);
      return;
    }
    node.style.transform = translate(offset);
    void getComputedStyle(node).transform;
    node.style.transition = SETTLE_TRANSITION;
    node.style.transform = "";

    const record = { node };
    settling = record;
    const landed = () => {
      if (settling !== record) return;
      settling = null;
      setSettlingId(null);
      node.style.transition = "";
    };
    const run = node
      .getAnimations?.()
      .find((a) => "transitionProperty" in a && a.transitionProperty === "transform");
    if (run) run.finished.then(landed, landed);
    else landed();
  }

  function stopSettle(node: HTMLElement): Transform | null {
    const live = settling;
    if (!live) return null;
    settling = null;
    const seen = live.node === node ? node.getBoundingClientRect() : null;
    live.node.style.transition = "none";
    live.node.style.transform = "";
    const slot = live.node.getBoundingClientRect();
    if (!seen) {
      live.node.style.transition = "";
      setSettlingId(null);
      return null;
    }
    return { x: seen.left - slot.left, y: seen.top - slot.top };
  }

  function startDrag(id: Id, event: PointerEvent) {
    const entry = items.get(id);
    if (!entry) return;

    const draggable: DragTarget = { id, node: entry.node };
    const free = entry.group === FREE_GROUP;
    const detect = free
      ? (props.freeCollisionDetector ?? pointerWithin)
      : (props.collisionDetector ?? closestCenter);
    const origin = { x: event.clientX, y: event.clientY };
    const pointerId = event.pointerId;
    let activated = false;
    let latest: DragEvent = { draggable, droppable: null };

    const captureTarget = event.currentTarget instanceof Element ? event.currentTarget : entry.node;
    captureTarget.setPointerCapture?.(pointerId);

    const isOurs = (e: PointerEvent) => e.pointerId === pointerId;

    const caught = stopSettle(entry.node);

    const measured = free ? measureZones() : measure(entry.group);
    const shift = shiftOf(measured);
    const carry = caught ?? { x: 0, y: 0 };
    const start = { x: origin.x - carry.x, y: origin.y - carry.y };
    if (caught) entry.node.style.transform = translate(caught);

    const scrollOrigin = { x: window.scrollX, y: window.scrollY };
    const scrolled = () =>
      free
        ? { x: window.scrollX - scrollOrigin.x, y: window.scrollY - scrollOrigin.y }
        : { x: 0, y: 0 };
    let pointer = origin;

    const detach = () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("scroll", onScroll);
      captureTarget.releasePointerCapture?.(pointerId);
      endGesture = null;
    };

    const reset = () => {
      detach();
      setTransform(null);
      setMovedAcross(reconcile({}));
      setMovedDown(reconcile({}));
      setOverZone(null);
      setActive({ draggable: null, droppable: null });
    };

    const track = () => {
      const scroll = scrolled();
      setTransform({
        x: pointer.x - origin.x + scroll.x + carry.x,
        y: pointer.y - origin.y + scroll.y + carry.y,
      });
      const droppable = detect(
        draggable,
        measured,
        { x: pointer.x + scroll.x, y: pointer.y + scroll.y },
        start,
      );
      if (droppable?.id !== latest.droppable?.id) {
        latest = { draggable, droppable };
        setActive({ draggable, droppable });
        if (free) setOverZone(droppable?.id ?? null);
        else makeRoom(measured, shift, id, droppable?.id ?? null);
        props.onDragOver?.(latest);
      }
    };

    const onMove = (moveEvent: PointerEvent) => {
      if (!isOurs(moveEvent)) return;
      pointer = { x: moveEvent.clientX, y: moveEvent.clientY };

      if (!activated) {
        if (Math.hypot(pointer.x - origin.x, pointer.y - origin.y) < ACTIVATION_DISTANCE) return;
        activated = true;
        setActive({ draggable, droppable: null });
        props.onDragStart?.({ draggable, droppable: null });
      }
      track();
    };

    const onScroll = () => {
      if (activated) track();
    };

    const released = () => {
      if (free || !(activated || caught)) return null;
      setSettlingId(id);
      return entry.node.getBoundingClientRect();
    };

    const land = (from: DOMRect | null) => {
      if (!from) return;
      flush();
      const node = items.get(id)?.node;
      if (node?.isConnected) settle(node, from);
      else setSettlingId(null);
    };

    const onUp = (upEvent: PointerEvent) => {
      if (!isOurs(upEvent)) return;
      const from = released();
      reset();
      try {
        if (activated) props.onDragEnd?.(latest);
      } finally {
        land(from);
      }
    };

    const onCancel = (cancelEvent: PointerEvent) => {
      if (!isOurs(cancelEvent)) return;
      const from = released();
      reset();
      land(from);
    };

    endGesture = detach;
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onCancel);
    if (free) window.addEventListener("scroll", onScroll, { passive: true });
  }

  return (
    <DragDropContext
      value={[
        { active, dragging, isDragged, isSettling, transform, displacement, isOver },
        {
          register,
          unregister,
          registerGroup,
          unregisterGroup,
          registerZone,
          unregisterZone,
          startDrag,
        },
      ]}
    >
      {props.children}
    </DragDropContext>
  );
}

/**
 * Registers the pointer sensor.
 *
 * Kept as a component rather than folded into the provider so the call site
 * reads the same as the library this replaced, and so a future keyboard or
 * touch sensor can be opted into the same way. It renders nothing.
 */
export function DragDropSensors() {
  return null;
}

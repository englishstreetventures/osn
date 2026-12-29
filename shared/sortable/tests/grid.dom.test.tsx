import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { createSignal, For } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  closestSlot,
  createSortable,
  DragDropProvider,
  maybeTransformStyle,
  SortableProvider,
  type DragEvent,
} from "../src/index";
import { createSortableList } from "../src/list";

const WIDTH = 100;
const HEIGHT = 40;
const GAP = 10;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const slot = (index: number, across: number) => ({
  left: (index % across) * (WIDTH + GAP),
  top: Math.floor(index / across) * (HEIGHT + GAP),
});

function layOut(across: number, nudge = 0) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const cards = [...document.querySelectorAll("[data-card]")];
    const index = Math.max(0, cards.indexOf(this));
    const { left, top } = slot(index, across);
    return new DOMRect(left + (index % 2) * nudge, top, WIDTH, HEIGHT);
  });
}

function Card(props: { id: string }) {
  const sortable = createSortable(props.id);
  return (
    <li data-card={props.id} ref={sortable.ref} style={maybeTransformStyle(sortable.transform())}>
      <button {...sortable.dragActivators} data-grip={props.id}>
        grip
      </button>
    </li>
  );
}

const IDS = ["a", "b", "c", "d", "e"];

function Grid(props: { onDragEnd?: (e: DragEvent) => void }) {
  return (
    <DragDropProvider onDragEnd={props.onDragEnd} collisionDetector={closestSlot}>
      <ul>
        <SortableProvider ids={IDS}>
          <For each={IDS}>{(id) => <Card id={id} />}</For>
        </SortableProvider>
      </ul>
    </DragDropProvider>
  );
}

const card = (id: string) => document.querySelector<HTMLElement>(`[data-card="${id}"]`)!;
const shifts = (dragged: string) =>
  Object.fromEntries(
    IDS.filter((id) => id !== dragged && card(id).style.transform !== "").map((id) => [
      id,
      /translate3d\((-?[\d.]+)px, (-?[\d.]+)px/
        .exec(card(id).style.transform)!
        .slice(1)
        .map(Number),
    ]),
  );

const pointer = (type: string, clientX: number, clientY: number) =>
  fireEvent(document, new PointerEvent(type, { pointerId: 1, clientX, clientY }));

function pickUp(id: string, across: number, at = { x: 5, y: 20 }) {
  const { left, top } = slot(IDS.indexOf(id), across);
  const from = { x: left + at.x, y: top + at.y };
  fireEvent.pointerDown(document.querySelector(`[data-grip="${id}"]`)!, {
    pointerId: 1,
    button: 0,
    clientX: from.x,
    clientY: from.y,
  });
  return {
    by: (x: number, y: number) => pointer("pointermove", from.x + x, from.y + y),
    drop: (x: number, y: number) => pointer("pointerup", from.x + x, from.y + y),
  };
}

const ACROSS = WIDTH + GAP;
const DOWN = HEIGHT + GAP;

describe("a list two across", () => {
  it("moves the one beside into the place left empty", () => {
    layOut(2);
    render(() => <Grid />);
    pickUp("a", 2).by(ACROSS, 0);
    expect(shifts("a")).toEqual({ b: [-ACROSS, 0] });
  });

  it("carries one round the end of a line, going on", () => {
    layOut(2);
    render(() => <Grid />);
    pickUp("a", 2).by(ACROSS, DOWN);
    expect(shifts("a")).toEqual({
      b: [-ACROSS, 0],
      c: [ACROSS, -DOWN],
      d: [-ACROSS, 0],
    });
  });

  it("carries one round the end of a line, going back", () => {
    layOut(2);
    render(() => <Grid />);
    pickUp("d", 2).by(0, -DOWN);
    expect(shifts("d")).toEqual({
      b: [-ACROSS, DOWN],
      c: [ACROSS, 0],
    });
  });

  it("lands where the card is let go", () => {
    layOut(2);
    const onDragEnd = vi.fn();
    render(() => <Grid onDragEnd={onDragEnd} />);
    const held = pickUp("a", 2);
    held.by(ACROSS, DOWN);
    held.drop(ACROSS, DOWN);
    const event = onDragEnd.mock.calls[0]![0] as DragEvent;
    expect([event.draggable.id, event.droppable?.id]).toEqual(["a", "d"]);
    expect(shifts("a")).toEqual({});
  });

  it("makes room by where a card caught on its way back is seen, not by its place", () => {
    const onItsWay = 50;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const { left, top } = slot(IDS.indexOf(this.getAttribute("data-card")!), 2);
      const { transform, transition } = (this as HTMLElement).style;
      const isEasing = transform !== "" || transition.startsWith("transform");
      return new DOMRect(left + (isEasing ? onItsWay : 0), top, WIDTH, HEIGHT);
    });
    const running = { transitionProperty: "transform", finished: new Promise(() => {}) };
    HTMLElement.prototype.getAnimations = () => [running as unknown as Animation];
    onTestFinished(() => void Reflect.deleteProperty(HTMLElement.prototype, "getAnimations"));
    render(() => <Grid />);
    const first = pickUp("a", 2);
    first.by(20, 0);
    first.drop(20, 0);
    pickUp("a", 2).by(10, 0);
    expect(shifts("a")).toEqual({ b: [-ACROSS, 0] });
  });
});

describe("the slot a card is over", () => {
  it.each([
    ["the left end", { x: 5, y: 20 }],
    ["the right end", { x: 95, y: 20 }],
  ])("is its own until the card is half-way, held by %s", (_, at) => {
    layOut(2);
    render(() => <Grid />);
    const held = pickUp("b", 2, at);
    held.by(-(ACROSS / 2 - 2), 0);
    expect(shifts("b")).toEqual({});
    held.by(-(ACROSS / 2 + 2), 0);
    expect(shifts("b")).toEqual({ a: [ACROSS, 0] });
  });

  it("is its own again when the card is brought back, and nothing has moved", () => {
    layOut(2);
    const moves = vi.fn();
    function Whole() {
      const list = createSortableList({
        ids: () => IDS,
        labelFor: String,
        noun: "card",
        onMove: moves,
      });
      return <Grid onDragEnd={list.dragHandlers.onDragEnd} />;
    }
    render(() => <Whole />);
    const held = pickUp("b", 2);
    held.by(-ACROSS, 0);
    held.by(4, 6);
    expect(shifts("b")).toEqual({});
    held.drop(4, 6);
    expect(moves).not.toHaveBeenCalled();
  });
});

describe("a list one across", () => {
  it("still moves by one step down when its edges differ by a hair", () => {
    layOut(1, 0.4);
    render(() => <Grid />);
    pickUp("a", 1).by(0, DOWN * 2);
    expect(shifts("a")).toEqual({ b: [0, -DOWN], c: [0, -DOWN] });
  });
});

describe("the arrow keys", () => {
  function Keys(props: { across?: boolean; onMove: (from: number, to: number) => void }) {
    const [ids] = createSignal(IDS);
    const list = createSortableList({
      ids,
      labelFor: String,
      noun: "gift",
      onMove: props.onMove,
      across: props.across,
    });
    return (
      <>
        <button
          {...list
            .item(
              "b",
              () => 1,
              () => IDS.length,
            )
            .gripProps()}
        >
          grip
        </button>
        <p {...list.hintProps()}>{list.hintText}</p>
      </>
    );
  }
  const press = (key: string) => fireEvent.keyDown(screen.getByRole("button"), { key });
  const hint = () =>
    document.getElementById(screen.getByRole("button").getAttribute("aria-describedby")!)!
      .textContent;

  it("move a card in a grid by all four, and the hint says so", () => {
    const onMove = vi.fn();
    render(() => <Keys across onMove={onMove} />);
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) press(key);
    expect(onMove.mock.calls).toEqual([
      [1, 0],
      [1, 2],
      [1, 0],
      [1, 2],
    ]);
    expect(hint()).toMatch(/press the arrow keys to move this gift/);
  });

  it("move a row in a plain list by up and down alone, as its hint says", () => {
    const onMove = vi.fn();
    render(() => <Keys onMove={onMove} />);
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowDown"]) press(key);
    expect(onMove.mock.calls).toEqual([[1, 2]]);
    expect(hint()).toMatch(/press the up and down arrow keys to move this gift/);
  });
});

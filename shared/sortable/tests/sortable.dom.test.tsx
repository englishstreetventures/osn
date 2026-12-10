import { cleanup, fireEvent, render } from "@tools/solid-testing";
import { createEffect, createSignal, For } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  closestCenter,
  createSortable,
  DragDropProvider,
  DragDropSensors,
  maybeTransformStyle,
  SortableProvider,
  useDragDropContext,
  type DragEvent,
} from "../src/index";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function stubRowGeometry(height = 40) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const rows = [...document.querySelectorAll("[data-row]")];
    const index = rows.indexOf(this);
    const offset = Number(
      /translate3d\(0px, (-?[\d.]+)px/.exec((this as HTMLElement).style?.transform ?? "")?.[1] ?? 0,
    );
    const top = (index === -1 ? 0 : index * height) + offset;
    return {
      top,
      bottom: top + height,
      left: 0,
      right: 100,
      width: 100,
      height,
      x: 0,
      y: top,
      toJSON: () => ({}),
    } as DOMRect;
  });
}

function Row(props: { id: string; label: string }) {
  const sortable = createSortable(props.id);
  return (
    <li data-row ref={sortable.ref} style={maybeTransformStyle(sortable.transform())}>
      <button {...sortable.dragActivators} data-grip={props.id}>
        grip {props.label}
      </button>
    </li>
  );
}

function List(props: { onDragEnd?: (e: DragEvent) => void; onDragOver?: (e: DragEvent) => void }) {
  const [ids] = createSignal(["a", "b", "c"]);
  return (
    <DragDropProvider
      onDragEnd={props.onDragEnd}
      onDragOver={props.onDragOver}
      collisionDetector={closestCenter}
    >
      <DragDropSensors />
      <ul>
        <SortableProvider ids={ids()}>
          <For each={ids()}>{(id) => <Row id={id} label={id} />}</For>
        </SortableProvider>
      </ul>
    </DragDropProvider>
  );
}

function drag(grip: Element, toY: number) {
  fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
  fireEvent(document, new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 30 }));
  fireEvent(document, new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: toY }));
  fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: toY }));
}

describe("pointer dragging", () => {
  it("reports the row dragged and the row it landed on", () => {
    stubRowGeometry();
    const onDragEnd = vi.fn();
    render(() => <List onDragEnd={onDragEnd} />);
    drag(document.querySelector("[data-grip=a]")!, 100);
    expect(onDragEnd).toHaveBeenCalledOnce();
    const event = onDragEnd.mock.calls[0]![0] as DragEvent;
    expect(event.draggable.id).toBe("a");
    expect(event.droppable?.id).toBe("c");
  });

  it("leaves the order untouched when a press never moves", () => {
    stubRowGeometry();
    const onDragEnd = vi.fn();
    render(() => <List onDragEnd={onDragEnd} />);
    const grip = document.querySelector("[data-grip=a]")!;
    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 10 }));
    expect(onDragEnd).not.toHaveBeenCalled();
  });

  it("does not activate on a movement below the threshold", () => {
    stubRowGeometry();
    const onDragEnd = vi.fn();
    render(() => <List onDragEnd={onDragEnd} />);
    const grip = document.querySelector("[data-grip=a]")!;
    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 11, clientY: 11 }),
    );
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 11, clientY: 11 }));
    expect(onDragEnd).not.toHaveBeenCalled();
  });

  it("ignores a non-primary button, so right-click keeps its context menu", () => {
    stubRowGeometry();
    const onDragEnd = vi.fn();
    render(() => <List onDragEnd={onDragEnd} />);
    const grip = document.querySelector("[data-grip=a]")!;
    fireEvent.pointerDown(grip, { pointerId: 1, button: 2, clientX: 10, clientY: 10 });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 90 }),
    );
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 90 }));
    expect(onDragEnd).not.toHaveBeenCalled();
  });

  it("reports each slot change once, not once per pointer event", () => {
    stubRowGeometry();
    const onDragOver = vi.fn();
    render(() => <List onDragOver={onDragOver} />);
    const grip = document.querySelector("[data-grip=a]")!;
    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 30 }),
    );
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 31 }),
    );
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 32 }),
    );
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 32 }));
    const slots = onDragOver.mock.calls.map((c) => (c[0] as DragEvent).droppable?.id);
    expect(new Set(slots).size).toBe(slots.length);
  });

  it("does not commit a cancelled gesture", () => {
    stubRowGeometry();
    const onDragEnd = vi.fn();
    render(() => <List onDragEnd={onDragEnd} />);
    const grip = document.querySelector("[data-grip=a]")!;
    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 90 }),
    );
    fireEvent(
      document,
      new PointerEvent("pointercancel", { pointerId: 1, clientX: 10, clientY: 90 }),
    );
    expect(onDragEnd).not.toHaveBeenCalled();
  });
});

describe("the dragged row paints its offset", () => {
  it("writes a translate on the row while it is being dragged, and clears it after", () => {
    stubRowGeometry();
    render(() => <List />);
    const grip = document.querySelector("[data-grip=a]")!;
    const row = grip.closest("[data-row]") as HTMLElement;

    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 30 }),
    );
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 15, clientY: 50 }),
    );
    expect(row.style.transform).toBe("translate3d(5px, 40px, 0)");

    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 15, clientY: 50 }));
    expect(row.style.transform, "the offset outlived the drop").toBe("");
  });

  it("shifts the rows between the dragged one and its target, to open the gap", () => {
    stubRowGeometry();
    render(() => <List />);
    const grip = document.querySelector("[data-grip=a]")!;
    const rows = () => [...document.querySelectorAll("[data-row]")] as HTMLElement[];

    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 30 }),
    );
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 100 }),
    );

    expect(rows()[1]!.style.transform).toBe("translate3d(0px, -40px, 0)");
    expect(rows()[2]!.style.transform).toBe("translate3d(0px, -40px, 0)");
    expect(rows()[0]!.style.transform).toBe("translate3d(0px, 90px, 0)");

    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 100 }));
    for (const row of rows()) expect(row.style.transform).toBe("");
  });

  it("shifts the other way when dragging upwards", () => {
    stubRowGeometry();
    render(() => <List />);
    const grip = document.querySelector("[data-grip=c]")!;
    const rows = () => [...document.querySelectorAll("[data-row]")] as HTMLElement[];

    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 90 });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 70 }),
    );
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 10 }),
    );

    expect(rows()[0]!.style.transform).toBe("translate3d(0px, 40px, 0)");
    expect(rows()[1]!.style.transform).toBe("translate3d(0px, 40px, 0)");
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 10 }));
  });

  it("measures the stride from slot geometry, not from the dragged row's offset", () => {
    stubRowGeometry();
    render(() => <List />);
    const grip = document.querySelector("[data-grip=a]")!;
    const rows = () => [...document.querySelectorAll("[data-row]")] as HTMLElement[];

    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 50 }),
    );

    expect(rows()[1]!.style.transform, "the stride collapsed — row 1 never moved aside").toBe(
      "translate3d(0px, -40px, 0)",
    );
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 50 }));
  });

  it("measures once per gesture, not once per pointer event", () => {
    stubRowGeometry();
    render(() => <List />);
    const grip = document.querySelector("[data-grip=a]")!;
    const spy = vi.spyOn(Element.prototype, "getBoundingClientRect");

    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    const afterPress = spy.mock.calls.length;
    expect(afterPress, "the gesture never measured the list").toBeGreaterThan(0);

    for (let y = 20; y <= 120; y += 10) {
      fireEvent(
        document,
        new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: y }),
      );
    }
    expect(spy.mock.calls.length - afterPress, "geometry was re-measured mid-drag").toBe(0);
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 120 }));
  });

  it("leaves rows outside the moved range alone", () => {
    stubRowGeometry();
    render(() => <List />);
    const grip = document.querySelector("[data-grip=a]")!;
    const rows = () => [...document.querySelectorAll("[data-row]")] as HTMLElement[];

    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 30 }),
    );
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 55 }),
    );

    expect(rows()[1]!.style.transform).toBe("translate3d(0px, -40px, 0)");
    expect(rows()[2]!.style.transform, "an untouched row must write no transform").toBe("");
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 55 }));
  });
});

describe("the dropped row settles", () => {
  function ReorderingList() {
    const [ids, setIds] = createSignal(["a", "b", "c"]);
    return (
      <DragDropProvider
        collisionDetector={closestCenter}
        onDragEnd={({ draggable, droppable }) => {
          if (!droppable) return;
          const order = ids().filter((id) => id !== draggable.id);
          order.splice(ids().indexOf(String(droppable.id)), 0, String(draggable.id));
          setIds(order);
        }}
      >
        <DragDropSensors />
        <ul>
          <SortableProvider ids={ids()}>
            <For each={ids()}>{(id) => <Row id={id} label={id} />}</For>
          </SortableProvider>
        </ul>
      </DragDropProvider>
    );
  }

  it("from where it was let go to its new slot, not its old one", () => {
    expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(false);
    stubRowGeometry();
    render(() => <ReorderingList />);
    const grip = document.querySelector("[data-grip=a]")!;
    const row = grip.closest("[data-row]") as HTMLElement;
    const watch = new MutationObserver(() => {});
    watch.observe(row, { attributes: true, attributeFilter: ["style"], attributeOldValue: true });

    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 30 }),
    );
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 100 }),
    );
    watch.takeRecords();
    expect(row.style.transform).toBe("translate3d(0px, 90px, 0)");
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 100 }));
    const written = [
      ...watch
        .takeRecords()
        .slice(1)
        .map((record) => record.oldValue ?? ""),
      row.getAttribute("style") ?? "",
    ];
    watch.disconnect();

    expect([...document.querySelectorAll("[data-row]")].indexOf(row)).toBe(2);
    expect(written.find((style) => style.includes("translate3d"))).toContain(
      "translate3d(0px, 10px, 0)",
    );
  });
});

describe("gesture lifecycle", () => {
  it("ignores a second pointer, so one finger cannot drive another's drag", () => {
    stubRowGeometry();
    const onDragEnd = vi.fn();
    render(() => <List onDragEnd={onDragEnd} />);
    const grip = document.querySelector("[data-grip=a]")!;
    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 2, clientX: 10, clientY: 90 }),
    );
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 2, clientX: 10, clientY: 90 }));
    expect(onDragEnd, "a foreign pointer ended the drag").not.toHaveBeenCalled();

    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 30 }),
    );
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 90 }),
    );
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 90 }));
    expect(onDragEnd).toHaveBeenCalledOnce();
  });

  it("captures the pointer, so a release outside the window still ends the drag", () => {
    stubRowGeometry();
    render(() => <List />);
    const grip = document.querySelector("[data-grip=a]") as HTMLElement;
    const capture = vi.fn();
    const release = vi.fn();
    grip.setPointerCapture = capture;
    grip.releasePointerCapture = release;

    fireEvent.pointerDown(grip, { pointerId: 7, button: 0, clientX: 10, clientY: 10 });
    expect(capture).toHaveBeenCalledWith(7);
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 7, clientX: 10, clientY: 10 }));
    expect(release).toHaveBeenCalledWith(7);
  });

  it("tears the gesture down when the provider unmounts mid-drag", () => {
    stubRowGeometry();
    const onDragEnd = vi.fn();
    const { unmount } = render(() => <List onDragEnd={onDragEnd} />);
    const grip = document.querySelector("[data-grip=a]")!;
    fireEvent.pointerDown(grip, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 90 }),
    );

    unmount();
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 90 }));
    expect(onDragEnd, "a disposed provider still committed a drop").not.toHaveBeenCalled();
  });
});

describe("multi-container", () => {
  function TwoLists(props: { onDragEnd: (e: DragEvent) => void }) {
    return (
      <DragDropProvider onDragEnd={props.onDragEnd} collisionDetector={closestCenter}>
        <DragDropSensors />
        <ul>
          <SortableProvider ids={["a1", "a2"]}>
            <Row id="a1" label="a1" />
            <Row id="a2" label="a2" />
          </SortableProvider>
        </ul>
        <ul>
          <SortableProvider ids={["b1", "b2"]}>
            <Row id="b1" label="b1" />
            <Row id="b2" label="b2" />
          </SortableProvider>
        </ul>
      </DragDropProvider>
    );
  }

  it("never lands an item from one list in another", () => {
    stubRowGeometry();
    const onDragEnd = vi.fn();
    render(() => <TwoLists onDragEnd={onDragEnd} />);
    drag(document.querySelector("[data-grip=a1]")!, 300);
    const event = onDragEnd.mock.calls[0]![0] as DragEvent;
    expect(event.draggable.id).toBe("a1");
    expect(["a2"]).toContain(event.droppable?.id);
  });
});

describe("row computations wake only when their own value changes", () => {
  function CountingList(props: { runs: Record<string, number> }) {
    const ids = ["a", "b", "c", "d"];
    const bump = (key: string) => (props.runs[key] = (props.runs[key] ?? 0) + 1);
    function CountingRow(rowProps: { id: string }) {
      const sortable = createSortable(rowProps.id);
      const [state] = useDragDropContext()!;
      createEffect(
        () => {
          state.dragging();
          bump(`dragging:${rowProps.id}`);
        },
        () => {},
      );
      createEffect(
        () => {
          sortable.isActiveDraggable();
          bump(`active:${rowProps.id}`);
        },
        () => {},
      );
      createEffect(
        () => {
          sortable.transform();
          bump(`transform:${rowProps.id}`);
        },
        () => {},
      );
      createEffect(
        () => {
          state.displacement(rowProps.id);
          bump(`displacement:${rowProps.id}`);
        },
        () => {},
      );
      return (
        <li data-row ref={sortable.ref} style={maybeTransformStyle(sortable.transform())}>
          <button {...sortable.dragActivators} data-grip={rowProps.id}>
            grip
          </button>
        </li>
      );
    }
    return (
      <DragDropProvider collisionDetector={closestCenter}>
        <ul>
          <SortableProvider ids={ids}>
            <For each={ids}>{(id) => <CountingRow id={id} />}</For>
          </SortableProvider>
        </ul>
      </DragDropProvider>
    );
  }

  it("runs a row's drag-state effects on pick-up and drop, not on every slot crossed", () => {
    stubRowGeometry();
    const runs: Record<string, number> = {};
    render(() => <CountingList runs={runs} />);
    const mounted = { ...runs };

    fireEvent.pointerDown(document.querySelector("[data-grip=a]")!, {
      pointerId: 1,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    for (const y of [30, 60, 100, 140]) {
      fireEvent(
        document,
        new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: y }),
      );
    }
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 140 }));

    const since = (key: string) => (runs[key] ?? 0) - (mounted[key] ?? 0);
    for (const id of ["a", "b", "c", "d"]) {
      expect(since(`dragging:${id}`)).toBe(2);
    }
    expect(since("active:a")).toBe(2);
    for (const id of ["b", "c", "d"]) expect(since(`active:${id}`)).toBe(0);
    expect(since("transform:b")).toBe(2);
  });

  it("wakes only the rows whose shift changes as the target moves", () => {
    stubRowGeometry();
    const runs: Record<string, number> = {};
    render(() => <CountingList runs={runs} />);
    const mounted = { ...runs };

    fireEvent.pointerDown(document.querySelector("[data-grip=a]")!, {
      pointerId: 1,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    for (const y of [30, 60, 100]) {
      fireEvent(
        document,
        new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: y }),
      );
    }
    const since = (key: string) => (runs[key] ?? 0) - (mounted[key] ?? 0);
    expect(since("displacement:b")).toBe(1);
    expect(since("displacement:c")).toBe(1);
    expect(since("displacement:d")).toBe(0);
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 100 }));
  });

  it("reports whether a drag is live and which row it is", () => {
    stubRowGeometry();
    let state: ReturnType<typeof useDragDropContext>;
    const sortables: Record<string, ReturnType<typeof createSortable>> = {};
    function Probe(props: { id: string }) {
      const sortable = createSortable(props.id);
      sortables[props.id] = sortable;
      state = useDragDropContext();
      return (
        <li data-row ref={sortable.ref}>
          <button {...sortable.dragActivators} data-grip={props.id}>
            grip
          </button>
        </li>
      );
    }
    render(() => (
      <DragDropProvider collisionDetector={closestCenter}>
        <ul>
          <SortableProvider ids={["a", "b"]}>
            <Probe id="a" />
            <Probe id="b" />
          </SortableProvider>
        </ul>
      </DragDropProvider>
    ));
    const snapshot = () => [
      state![0].dragging(),
      sortables.a!.isActiveDraggable(),
      sortables.b!.isActiveDraggable(),
    ];
    expect(snapshot()).toEqual([false, false, false]);

    fireEvent.pointerDown(document.querySelector("[data-grip=a]")!, {
      pointerId: 1,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 30 }),
    );
    expect(snapshot()).toEqual([true, true, false]);

    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: 30 }));
    expect(snapshot()).toEqual([false, false, false]);
  });
});

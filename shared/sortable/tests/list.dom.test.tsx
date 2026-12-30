import { cleanup, fireEvent, render } from "@tools/solid-testing";
import { createSignal, flush, For, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createSortableList } from "../src/list";
import type { Id } from "../src/types";

afterEach(() => cleanup());

function setup(
  initial = ["Ceremony", "Reception", "Brunch"],
  labels: Record<string, string> = {},
  movedName?: (id: Id, from: number) => string,
) {
  const [ids, setIds] = createSignal(initial);
  const onPhase = vi.fn();
  let list!: ReturnType<typeof createSortableList>;

  function Harness() {
    list = createSortableList({
      ids,
      labelFor: (id) => labels[String(id)] ?? String(id),
      noun: "event",
      onMove: (from, to) => {
        const next = [...ids()];
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved!);
        setIds(next);
      },
      onPhase,
      ...(movedName && { movedName }),
    });
    return (
      <div>
        <p {...list.hintProps()}>{list.hintText}</p>
        <ul>
          <For each={ids()}>
            {(id, index) => {
              const item = list.item(id, index, () => ids().length);
              return (
                <li>
                  <button {...item.gripProps()} data-grip={id}>
                    grip
                  </button>
                  <button {...item.moveProps(-1)} data-up={id}>
                    {item.moveLabel(-1)}
                  </button>
                  <button {...item.moveProps(1)} data-down={id}>
                    {item.moveLabel(1)}
                  </button>
                </li>
              );
            }}
          </For>
        </ul>
        <Show when={true}>
          <p {...list.liveRegionProps()}>{list.announcement()}</p>
        </Show>
      </div>
    );
  }

  render(() => <Harness />);
  return { ids, onPhase, list: () => list };
}

const grip = (id: string) => document.querySelector(`[data-grip="${id}"]`) as HTMLButtonElement;

describe("keyboard re-ordering", () => {
  it("moves a row down on ArrowDown", () => {
    const { ids } = setup();
    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowDown" });
    expect(ids()).toEqual(["Reception", "Ceremony", "Brunch"]);
  });

  it("moves a row up on ArrowUp", () => {
    const { ids } = setup();
    fireEvent.keyDown(grip("Brunch"), { key: "ArrowUp" });
    expect(ids()).toEqual(["Ceremony", "Brunch", "Reception"]);
  });

  it("does nothing at the ends of the list", () => {
    const { ids } = setup();
    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowUp" });
    fireEvent.keyDown(grip("Brunch"), { key: "ArrowDown" });
    expect(ids()).toEqual(["Ceremony", "Reception", "Brunch"]);
  });

  it("ignores keys that are not the arrows", () => {
    const { ids } = setup();
    fireEvent.keyDown(grip("Ceremony"), { key: "Enter" });
    fireEvent.keyDown(grip("Ceremony"), { key: "j" });
    expect(ids()).toEqual(["Ceremony", "Reception", "Brunch"]);
  });

  it("ignores auto-repeat — one press, one move", () => {
    const { ids } = setup();
    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowDown", repeat: true });
    expect(ids()).toEqual(["Ceremony", "Reception", "Brunch"]);
  });

  it("claims the arrows even at a boundary, so the page never scrolls instead", () => {
    setup();
    const event = new KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true, bubbles: true });
    grip("Ceremony").dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("restores focus to the grip that moved", () => {
    setup();
    grip("Ceremony").focus();
    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(grip("Ceremony"));
  });
});

describe("screen-reader move controls", () => {
  it("moves the row when activated", () => {
    const { ids } = setup();
    (document.querySelector('[data-down="Ceremony"]') as HTMLButtonElement).click();
    flush();
    expect(ids()).toEqual(["Reception", "Ceremony", "Brunch"]);
  });

  it("is disabled at the list ends, so AT reports the boundary", () => {
    setup();
    expect((document.querySelector('[data-up="Ceremony"]') as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((document.querySelector('[data-down="Brunch"]') as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((document.querySelector('[data-down="Ceremony"]') as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("names the row it moves", () => {
    setup();
    expect(document.querySelector('[data-up="Reception"]')?.textContent).toBe("Move Reception up");
  });
});

describe("announcements", () => {
  it("announces a completed move with its new position", () => {
    const { list } = setup();
    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowDown" });
    expect(list().announcement()).toBe("Ceremony moved to position 2 of 3.");
  });

  it("announces a move under the name the list gives a moved item, by where it was", () => {
    const { list } = setup(undefined, {}, (id, from) => `${id}, once at ${from + 1},`);
    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowDown" });
    expect(list().announcement()).toBe("Ceremony, once at 1, moved to position 2 of 3.");
    expect(grip("Ceremony").getAttribute("aria-label")).toBe("Reorder Ceremony, position 2 of 3");
  });

  it("re-announces an identical consecutive move", () => {
    setup(["x", "y", "z"], { x: "Reception", y: "Reception", z: "Brunch" });
    const region = document.querySelector('[aria-live="polite"]')!;
    const observer = new MutationObserver(() => {});
    observer.observe(region, { childList: true, characterData: true, subtree: true });

    fireEvent.keyDown(grip("x"), { key: "ArrowDown" });
    observer.takeRecords();
    expect(region.textContent).toBe("Reception moved to position 2 of 3.");

    fireEvent.keyDown(grip("y"), { key: "ArrowDown" });
    const secondPress = observer.takeRecords();
    observer.disconnect();

    expect(secondPress.length, "the second, identical sentence wrote nothing").toBeGreaterThan(0);
    expect(region.textContent).toBe("Reception moved to position 2 of 3.");
  });

  it("clears rather than re-announcing, for an undo", () => {
    const { list } = setup();
    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowDown" });
    expect(list().announcement()).not.toBe("");
    list().clearAnnouncement();
    flush();
    expect(list().announcement()).toBe("");
  });

  it("carries the live position in each grip's label", () => {
    setup();
    expect(grip("Reception").getAttribute("aria-label")).toBe("Reorder Reception, position 2 of 3");
    fireEvent.keyDown(grip("Reception"), { key: "ArrowUp" });
    expect(grip("Reception").getAttribute("aria-label")).toBe("Reorder Reception, position 1 of 3");
  });

  it("points every grip at the shared instructions", () => {
    const { list } = setup();
    expect(grip("Ceremony").getAttribute("aria-describedby")).toBe(list().hintId);
    expect(document.getElementById(list().hintId)?.textContent).toContain("arrow keys");
  });

  it("generates a distinct hint id per list, so several can share a page", () => {
    const a = setup();
    const b = setup();
    expect(a.list().hintId).not.toBe(b.list().hintId);
  });
});

describe("phase callbacks", () => {
  it("confirms a keyboard move", () => {
    const { onPhase } = setup();
    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowDown" });
    expect(onPhase).toHaveBeenCalledWith("commit");
  });

  it("does not confirm a move that was refused at a boundary", () => {
    const { onPhase } = setup();
    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowUp" });
    expect(onPhase).not.toHaveBeenCalled();
  });

  const row = (id: string) => ({ id, node: document.createElement("li") });
  const phases = (onPhase: ReturnType<typeof vi.fn>) => onPhase.mock.calls.map(([phase]) => phase);

  it("steps for each place a dragged row passes, and not for the one it starts in", () => {
    const { list, onPhase } = setup();
    const { onDragStart, onDragOver, onDragEnd } = list().dragHandlers;
    const draggable = row("Ceremony");
    onDragStart({ draggable });
    onDragOver({ droppable: draggable });
    expect(phases(onPhase)).toEqual(["pickup"]);
    onDragOver({ droppable: row("Reception") });
    onDragOver({ droppable: row("Brunch") });
    onDragEnd({ draggable, droppable: row("Brunch") });
    expect(phases(onPhase)).toEqual(["pickup", "step", "step", "commit"]);
  });

  it("steps as a row comes back to where it started, and commits nothing there", () => {
    const { ids, list, onPhase } = setup();
    const { onDragStart, onDragOver, onDragEnd } = list().dragHandlers;
    const draggable = row("Ceremony");
    onDragStart({ draggable });
    onDragOver({ droppable: draggable });
    onDragOver({ droppable: row("Reception") });
    onDragOver({ droppable: draggable });
    onDragEnd({ draggable, droppable: draggable });
    expect(phases(onPhase)).toEqual(["pickup", "step", "step"]);
    expect(ids()).toEqual(["Ceremony", "Reception", "Brunch"]);
  });
});

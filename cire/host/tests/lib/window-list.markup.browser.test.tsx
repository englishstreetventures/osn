import { cleanup, render, screen } from "@tools/solid-testing";
import { createStore, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { createWindowList, type WindowList } from "../../src/lib/window-list";
import { WINDOW_ROW, WindowedRows } from "../../src/lib/windowed-rows";

import "../../src/styles/global.css";

const ROW_PX = 40;
const ITEMS = Array.from({ length: 200 }, (_, i) => ({ id: `row-${i}` }));

function List() {
  const list = createWindowList({
    items: () => ITEMS,
    key: (item) => item.id,
    parts: () => 1,
    layout: () => "wide",
    guess: () => ({ fixed: ROW_PX, perPart: 0 }),
    pins: () => [],
    stack: "0px",
  });
  return (
    <WindowedRows list={list} noun="rows" data-testid="box">
      {(item) => (
        <div
          ref={list.row(item)}
          data-index={list.place(item)?.index}
          class={WINDOW_ROW}
          style={{ top: `${list.place(item)?.top ?? 0}px`, height: `${ROW_PX}px` }}
        >
          {item.id}
        </div>
      )}
    </WindowedRows>
  );
}

type Renamed = { id: string };

function renamable() {
  const [items, setItems] = createStore<Renamed[]>(ITEMS.map(({ id }) => ({ id })));
  let list!: WindowList<Renamed>;
  render(() => {
    list = createWindowList<Renamed>({
      items: () => items,
      key: (item) => item.id,
      parts: () => 1,
      layout: () => "wide",
      guess: () => ({ fixed: ROW_PX, perPart: 0 }),
      pins: () => [],
      stack: "0px",
    });
    return (
      <WindowedRows list={list} noun="rows" data-testid="box">
        {(item) => (
          <div
            ref={list.row(item)}
            data-index={list.place(item)?.index}
            class={WINDOW_ROW}
            style={{ top: `${list.place(item)?.top ?? 0}px`, height: `${ROW_PX}px` }}
          >
            {item.id}
          </div>
        )}
      </WindowedRows>
    );
  });
  const rename = (index: number, id: string) => {
    setItems((all) => {
      all[index]!.id = id;
    });
    flush();
  };
  return { list, rename };
}

function drawn(): { run: string; misplaced: string[] } {
  const rows = [...screen.getByTestId("box").children] as HTMLElement[];
  const indices = rows.map((row) => Number(row.dataset.index));
  const misplaced = rows
    .filter((row) => row.style.top !== `${Number(row.dataset.index) * ROW_PX}px`)
    .map((row) => `${row.dataset.index}: ${row.style.top}`);
  return { run: `${indices[0]}–${indices.at(-1)} (${rows.length})`, misplaced };
}

const frame = () => new Promise((done) => requestAnimationFrame(done));

function markup(el: Element): string {
  const attrs = [...el.attributes].map((a) => ` ${a.name}="${a.value}"`).toSorted();
  const inner = el.children.length ? [...el.children].map(markup).join("") : el.textContent;
  return `<${el.localName}${attrs.join("")}>${inner}</${el.localName}>`;
}

beforeEach(async () => {
  await page.viewport(1280, 800);
  window.scrollTo(0, 0);
});

afterEach(cleanup);

describe("window-list's rows", () => {
  it("draws the rows on the first screen, at their places, in a box as tall as every row", async () => {
    render(() => <List />);
    await frame();
    await frame();
    expect(drawn()).toEqual({ run: "0–23 (24)", misplaced: [] });
    expect(screen.getByTestId("box").style.height).toBe("8000px");
    expect(markup(screen.getByTestId("box").firstElementChild!)).toBe(
      '<div class="absolute inset-x-0 print:static! print:top-auto!" data-index="0" style="height: 40px; top: 0px;">row-0</div>',
    );
    expect(document.querySelector("p.sr-only")!.textContent).toBe(
      "Showing rows 1–24 of 200; scroll or Tab for more",
    );
  });

  it("draws the rows near the screen after a scroll", async () => {
    render(() => <List />);
    await frame();
    window.scrollTo(0, 4000);
    await expect.poll(() => drawn().run).not.toMatch(/^0–/);
    await frame();
    expect(drawn()).toEqual({ run: "96–123 (28)", misplaced: [] });
    expect(document.querySelector("p.sr-only")!.textContent).toBe(
      "Showing rows 97–124 of 200; scroll or Tab for more",
    );
  });

  it("answers a reveal with the same row once its item's key has changed in place", async () => {
    const { list, rename } = renamable();
    await frame();
    await frame();
    const row = screen.getByText("row-3");
    rename(3, "saved-3");
    expect(row.textContent).toBe("saved-3");
    expect(await list.reveal(3, 0, { settle: true })).toBe(row);
  });
});

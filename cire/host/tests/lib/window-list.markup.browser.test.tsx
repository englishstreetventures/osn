import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { createWindowList } from "../../src/lib/window-list";
import { WINDOW_ROW, WindowedRows } from "../../src/lib/windowed-rows";

import "../../src/styles/global.css";

/**
 * The rows `createWindowList` drew through `@tanstack/solid-virtual`: which
 * rows are drawn at the top of the page and after a scroll, where each sits,
 * the box's height and the line a screen reader reads. Its wrapper over
 * `@tanstack/virtual-core` replaced the library and has to draw the same, so
 * these hold whatever works out the rows. Every row is the height the list guesses, so no measurement moves
 * anything, and the rows are drawn as the household list draws its own
 * (`GuestTable`): `WINDOW_ROW`, `data-index` and `top` from `place`.
 */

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

/** The drawn rows as `first–last`, and every row whose `top` is not its index's place. */
function drawn(): { run: string; misplaced: string[] } {
  const rows = [...screen.getByTestId("box").children] as HTMLElement[];
  const indices = rows.map((row) => Number(row.dataset.index));
  const misplaced = rows
    .filter((row) => row.style.top !== `${Number(row.dataset.index) * ROW_PX}px`)
    .map((row) => `${row.dataset.index}: ${row.style.top}`);
  return { run: `${indices[0]}–${indices.at(-1)} (${rows.length})`, misplaced };
}

const frame = () => new Promise((done) => requestAnimationFrame(done));

/** `el` and every element under it, each element's attributes in name order:
 *  what is drawn, not the order the compiler writes it in. */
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
});

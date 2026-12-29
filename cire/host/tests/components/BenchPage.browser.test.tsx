import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import { BenchPage } from "../../src/components/Bench";
import { frames, panelTo, rect } from "../test-support/guests-stack";
import { PanelShell } from "../test-support/panel-shell";

const REM = 16;
const root = document.documentElement;

afterEach(async () => {
  cleanup();
  root.removeAttribute("style");
  window.scrollTo(0, 0);
  await commands.emulateMedia({ media: null });
});

function Side() {
  let dialog!: HTMLDialogElement;
  return (
    <div style={{ height: "1600px" }}>
      <button type="button" onClick={() => dialog.showModal()}>
        Delete it
      </button>
      <dialog ref={(el) => (dialog = el)} aria-label="Sure?">
        <button type="button">Keep it</button>
      </dialog>
    </div>
  );
}

async function open(width = 1920, height = 800) {
  await page.viewport(width, height);
  render(() => (
    <div class="chrome-scope @container/frame">
      <main>
        <PanelShell>
          <BenchPage label="Beside it" side={<Side />}>
            <div data-page style={{ height: "2400px" }}>
              <label>
                Name <input />
              </label>
            </div>
          </BenchPage>
        </PanelShell>
      </main>
    </div>
  ));
  await frames(3);
}

const side = () => screen.getByRole("complementary", { name: "Beside it" });
const content = () => document.querySelector<HTMLElement>("[data-page]")!;
const field = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Name" });
const beside = () => rect(side()).left >= rect(content()).right;
const under = () => rect(side()).top >= rect(content()).bottom;

describe("a page with a column beside it", () => {
  it("has the column beside it from 48rem of panel, and under it below", async () => {
    await open();
    await panelTo(48 * REM);
    expect([beside(), under()]).toEqual([true, false]);
    await panelTo(48 * REM - 1);
    expect([beside(), under()]).toEqual([false, true]);
  });

  it("scrolls inside the screen beside the page, and is drawn whole under it", async () => {
    await open();
    await panelTo(60 * REM);
    expect(rect(side()).height).toBeLessThan(innerHeight);
    expect(side().scrollHeight).toBeGreaterThan(side().clientHeight);
    window.scrollTo(0, 400);
    await frames(3);
    expect(rect(side()).top).toBeGreaterThanOrEqual(0);

    window.scrollTo(0, 0);
    await panelTo(40 * REM);
    expect(side().scrollHeight).toBeLessThanOrEqual(side().clientHeight);
    const top = rect(side()).top;
    window.scrollTo(0, 400);
    await frames(3);
    expect(rect(side()).top).toBeCloseTo(top - 400, 0);
  });

  it("goes under the page when larger text leaves no room for two", async () => {
    root.style.setProperty("font-size", "32px");
    await open(1280);
    expect(under()).toBe(true);
    expect(root.scrollWidth).toBeLessThanOrEqual(innerWidth);
  });

  it("is near the page's own width from 92rem of panel", async () => {
    await open();
    await panelTo(92 * REM);
    const share = rect(side()).width / rect(content()).width;
    expect(share).toBeGreaterThan(0.85);
    expect(share).toBeLessThanOrEqual(1);
    expect(rect(side()).left - rect(content()).right).toBeCloseTo(3 * REM, 0);
  });

  it.each([
    ["from beside", 60, 40],
    ["from under", 40, 60],
  ])("leaves a field alone as the column moves %s", async (_, from, to) => {
    await open();
    await panelTo(from * REM);
    const name = field();
    await userEvent.fill(name, "Rosa and Viktor");
    name.setSelectionRange(4, 4);
    await panelTo(to * REM);
    expect(field()).toBe(name);
    expect(document.activeElement).toBe(name);
    await userEvent.keyboard("!");
    expect(name.value).toBe("Rosa! and Viktor");
  });

  it("keeps a dialog opened from the column in front as the column moves", async () => {
    await open();
    await panelTo(60 * REM);
    await userEvent.click(screen.getByRole("button", { name: "Delete it" }));
    const dialog = screen.getByRole("dialog", { name: "Sure?" });
    await panelTo(40 * REM);
    expect(dialog.matches(":modal")).toBe(true);
    await panelTo(60 * REM);
    expect(dialog.matches(":modal")).toBe(true);
  });

  it.each([60, 92])("prints on one column, the page first, from %irem", async (rem) => {
    await open();
    await panelTo(rem * REM);
    await commands.emulateMedia({ media: "print" });
    await frames(3);
    expect(under()).toBe(true);
    expect(rect(side()).left).toBeCloseTo(rect(content()).left, 0);
    expect(side().scrollHeight).toBeLessThanOrEqual(side().clientHeight);
  });

  it("cuts no card of the column between two sheets", async () => {
    await page.viewport(1280, 800);
    render(() => (
      <PanelShell>
        <BenchPage label="Beside it" side={<section>A card</section>}>
          <p>The page</p>
        </BenchPage>
      </PanelShell>
    ));
    await frames(3);
    const card = screen.getByText("A card");
    expect(getComputedStyle(card).breakInside).toBe("auto");
    await commands.emulateMedia({ media: "print" });
    expect(getComputedStyle(card).breakInside).toBe("avoid");
  });
});

/**
 * The portal keeps a classic scrollbar's width whether or not the page
 * scrolls, and an overlay's scroll lock does not narrow the page a second time.
 *
 * `global.css` gives the root `scrollbar-gutter: stable`, so a view that is
 * shorter than the window (Edit's Spreadsheet import) is as wide as one that
 * scrolls (Edit's Web editor). Every modal Kobalte overlay locks the page
 * through `solid-prevent-scroll`, which pads the root by `innerWidth −
 * clientWidth` to stand in for the scrollbar it hides; with a gutter that
 * difference is the gutter itself, still there under `overflow: hidden`, so
 * the stylesheet cancels the padding wherever the browser has a gutter.
 *
 * This Chromium runs with `--hide-scrollbars`, and its root gutter is 15px
 * where scrollbars are classic (Linux, as in CI) and 0px where they overlay
 * the page (macOS by default), so the lock pads in one and not the other. The
 * stub fixes that one reading on both: a window 15px wider than its root, as a
 * classic scrollbar's gutter makes it, set before the overlay opens because the lock
 * reads it once as it engages. The trigger sits in flow at the right edge of a
 * full-width row, so padding on the root moves it; a fixed box would not.
 */

import { Dialog, DialogContent, DialogTitle } from "@shared/ui/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@shared/ui/ui/dropdown-menu";
import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../../src/styles/global.css";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const root = () => document.documentElement;
const bodyWidth = () => document.body.getBoundingClientRect().width;

/** A full-width row with its trigger in flow at the right edge. */
function Row(props: { children: JSX.Element }) {
  return <div class="flex justify-end">{props.children}</div>;
}

/**
 * Open the overlay `open` drives, and hand back the body's width and the
 * trigger's left edge closed, open and closed again.
 */
async function measure(setOpen: (open: boolean) => void, trigger: () => HTMLElement) {
  const at = () => ({ body: bodyWidth(), x: trigger().getBoundingClientRect().x });
  const closed = at();
  vi.stubGlobal("innerWidth", root().clientWidth + 15);
  setOpen(true);
  await vi.waitFor(() => expect(getComputedStyle(root()).overflow).toBe("hidden"));
  const open = at();
  setOpen(false);
  await vi.waitFor(() => expect(getComputedStyle(root()).overflow).not.toBe("hidden"));
  const after = at();
  return { closed, open, after };
}

describe("the portal's scrollbar gutter", () => {
  it("keeps a classic scrollbar's width on the root, scrolling or not", () => {
    expect(getComputedStyle(root()).scrollbarGutter).toMatch(/^stable/);
  });

  it("cancels the lock's padding only where the browser has a gutter", () => {
    /** Every `html` rule with an important `padding-right`, and whether a
     * `@supports (scrollbar-gutter: stable)` holds it. */
    const found: boolean[] = [];
    const walk = (list: CSSRuleList, guarded: boolean) => {
      for (const rule of Array.from(list)) {
        if (rule instanceof CSSStyleRule) {
          if (
            rule.selectorText === "html" &&
            rule.style.getPropertyPriority("padding-right") === "important"
          ) {
            found.push(guarded && rule.style.getPropertyValue("padding-right") === "0px");
          }
        } else if ("cssRules" in rule) {
          const inside =
            rule instanceof CSSSupportsRule &&
            /scrollbar-gutter:\s*stable/.test(rule.conditionText);
          walk((rule as CSSGroupingRule).cssRules, guarded || inside);
        }
      }
    };
    for (const sheet of Array.from(document.styleSheets)) walk(sheet.cssRules, false);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every(Boolean)).toBe(true);
  });
});

describe("an overlay's scroll lock under the gutter", () => {
  it("leaves the page's width and a menu's trigger where they were", async () => {
    const [open, setOpen] = createSignal(false);
    render(() => (
      <Row>
        <DropdownMenu open={open()} onOpenChange={setOpen}>
          <DropdownMenuTrigger>Options</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Rename</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </Row>
    ));
    const {
      closed,
      open: opened,
      after,
    } = await measure(setOpen, () => screen.getByRole("button", { name: "Options", hidden: true }));
    expect(opened.body).toBeCloseTo(closed.body, 0);
    expect(opened.x).toBeCloseTo(closed.x, 0);
    expect(after).toEqual(closed);
  });

  it("leaves the page's width and a dialog's trigger where they were", async () => {
    const [open, setOpen] = createSignal(false);
    render(() => (
      <Row>
        <button type="button">Menu</button>
        <Dialog open={open()} onOpenChange={setOpen}>
          <DialogContent presentation="bottom">
            <DialogTitle>Wedding modules</DialogTitle>
          </DialogContent>
        </Dialog>
      </Row>
    ));
    const {
      closed,
      open: opened,
      after,
    } = await measure(setOpen, () => screen.getByRole("button", { name: "Menu", hidden: true }));
    expect(opened.body).toBeCloseTo(closed.body, 0);
    expect(opened.x).toBeCloseTo(closed.x, 0);
    expect(after).toEqual(closed);
  });
});

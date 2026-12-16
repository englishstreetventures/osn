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

function Row(props: { children: JSX.Element }) {
  return <div class="flex justify-end">{props.children}</div>;
}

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
  it("opening a menu leaves the root's overflow alone", async () => {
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
    const trigger = screen.getByRole("button", { name: "Options" });
    const before = {
      overflow: getComputedStyle(root()).overflow,
      body: bodyWidth(),
      x: trigger.getBoundingClientRect().x,
    };
    expect(before.overflow).not.toBe("hidden");
    setOpen(true);
    await screen.findByRole("menuitem", { name: "Rename" });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect({
      overflow: getComputedStyle(root()).overflow,
      body: bodyWidth(),
      x: trigger.getBoundingClientRect().x,
    }).toEqual(before);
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

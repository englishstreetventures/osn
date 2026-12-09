import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../src/ui/dialog";

import "./test-support/tailwind.css";

const shot = (name: string) => `__screenshots__/dialog.browser.test.tsx/${name}.png`;

function finishTimed() {
  for (const animation of document.getAnimations()) {
    if (animation.timeline instanceof DocumentTimeline) animation.finish();
  }
}

async function openDialog(presentation?: "centred" | "sheet") {
  render(() => (
    <Dialog defaultOpen>
      <DialogContent presentation={presentation}>
        <DialogHeader>
          <DialogTitle>Share event</DialogTitle>
        </DialogHeader>
        <p>Pick where to send it.</p>
      </DialogContent>
    </Dialog>
  ));
  const panel = await vi.waitFor(() => screen.getByRole("dialog"));
  finishTimed();
  const scrim = panel.previousElementSibling;
  if (!(scrim instanceof HTMLElement) || getComputedStyle(scrim).position !== "fixed") {
    throw new Error("no overlay drawn before the panel");
  }
  return { panel, scrim };
}

function corners(element: Element): string[] {
  const s = getComputedStyle(element);
  return [
    s.borderTopLeftRadius,
    s.borderTopRightRadius,
    s.borderBottomRightRadius,
    s.borderBottomLeftRadius,
  ];
}

describe("DialogTitle's weight", () => {
  it("follows `--ui-weight-title` set on an ancestor", async () => {
    render(() => (
      <Dialog defaultOpen>
        <DialogContent style={{ "--ui-weight-title": "500" }}>
          <DialogHeader>
            <DialogTitle>Switch profile</DialogTitle>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    ));
    const title = await vi.waitFor(() => screen.getByRole("heading", { name: "Switch profile" }));
    finishTimed();
    await page.screenshot({
      path: "__screenshots__/dialog.browser.test.tsx/title-500.png",
      element: screen.getByRole("dialog"),
    });
    expect(getComputedStyle(title).fontWeight).toBe("500");
  });
});

describe("DialogContent's shadow", () => {
  it("follows `--ui-elev-2` where an app maps it", async () => {
    document.documentElement.style.setProperty("--ui-elev-2", "0 0 0 7px rgb(1 2 3)");
    const { panel } = await openDialog();
    const shadow = getComputedStyle(panel).boxShadow;
    expect(shadow.endsWith("rgb(1, 2, 3) 0px 0px 0px 7px")).toBe(true);
    expect(shadow).not.toContain("0px 20px 25px -5px");
  });

  it("casts the contract's raised elevation where no app maps it", async () => {
    const { panel } = await openDialog();
    await page.screenshot({ path: shot("shadow-unmapped"), element: panel });
    expect(getComputedStyle(panel).boxShadow).toMatch(/rgba\(0, 0, 0, 0\.12\) 0px 8px 24px 0px$/);
  });
});

describe("DialogOverlay's scrim", () => {
  it("follows `--ui-scrim` where an app maps it", async () => {
    document.documentElement.style.setProperty("--ui-scrim", "rgb(1 2 3 / 0.25)");
    const { scrim } = await openDialog();
    expect(getComputedStyle(scrim).backgroundColor).toBe("rgba(1, 2, 3, 0.25)");
  });

  it("is black at 50% where no app maps it", async () => {
    const { scrim } = await openDialog();
    await page.screenshot({ path: shot("scrim-unmapped") });
    expect(getComputedStyle(scrim).backgroundColor).toBe("rgba(0, 0, 0, 0.5)");
  });
});

describe("DialogContent's corners", () => {
  it.each([390, 700, 767])("the sheet is square along the bottom edge at %ipx", async (width) => {
    await page.viewport(width, 900);
    const { panel } = await openDialog("sheet");
    await page.screenshot({ path: shot(`sheet-${width}`) });
    expect(corners(panel)).toEqual(["10px", "10px", "0px", "0px"]);
  });

  it.each([768, 1440])("the sheet is the centred card again from `md`, at %ipx", async (width) => {
    await page.viewport(width, 900);
    const { panel } = await openDialog("sheet");
    await page.screenshot({ path: shot(`sheet-${width}`) });
    expect(corners(panel)).toEqual(["10px", "10px", "10px", "10px"]);
  });

  it.each([390, 700, 1440])("the centred card is round on all four at %ipx", async (width) => {
    await page.viewport(width, 900);
    const { panel } = await openDialog("centred");
    await page.screenshot({ path: shot(`centred-${width}`) });
    expect(corners(panel)).toEqual(["10px", "10px", "10px", "10px"]);
  });
});

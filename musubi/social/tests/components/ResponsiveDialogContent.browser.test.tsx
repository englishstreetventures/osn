import { epochMilliseconds } from "@shared/temporal/now";
import { Dialog, DialogHeader, DialogTitle } from "@shared/ui/ui/dialog";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, Show } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

import { ResponsiveDialogContent } from "../../src/components/ResponsiveDialogContent";

import "../../src/App.css";

afterEach(async () => {
  await cdp()
    .send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] })
    .catch(() => {});
  cleanup();
});

function renderDialog() {
  render(() => (
    <Dialog open onOpenChange={() => {}}>
      <ResponsiveDialogContent>
        <p>sheet body</p>
      </ResponsiveDialogContent>
    </Dialog>
  ));
  return screen.getByRole("dialog").offsetWidth;
}

describe("<ResponsiveDialogContent /> width", () => {
  it("fills a phone, and caps the desktop card at 384px", async () => {
    await page.viewport(390, 844);
    expect(renderDialog()).toBe(390);
    cleanup();

    await page.viewport(1440, 900);
    expect(renderDialog()).toBe(384);
  });
});

function renderOpener(
  options: { removeOpenerOnOpen?: boolean; finalFocus?: () => HTMLElement | null } = {},
) {
  const [open, setOpen] = createSignal(false);
  const [openerShown, setOpenerShown] = createSignal(true);
  render(() => (
    <>
      <Show when={openerShown()}>
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            if (options.removeOpenerOnOpen) setOpenerShown(false);
          }}
        >
          Edit
        </button>
      </Show>
      <button type="button">Elsewhere</button>
      <Dialog open={open()} onOpenChange={setOpen}>
        <ResponsiveDialogContent finalFocus={options.finalFocus}>
          <input aria-label="Name" />
        </ResponsiveDialogContent>
      </Dialog>
    </>
  ));
}

describe("<ResponsiveDialogContent /> focus", () => {
  it("gives focus back to the control that opened it", async () => {
    await page.viewport(1440, 900);
    renderOpener();
    const opener = screen.getByRole("button", { name: "Edit" });

    await userEvent.click(opener);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeNull());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("leaves focus on the page when the opener has gone", async () => {
    await page.viewport(1440, 900);
    renderOpener({ removeOpenerOnOpen: true });

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeNull());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(document.body);
  });

  it("lets a caller name where focus goes back", async () => {
    await page.viewport(1440, 900);
    renderOpener({ finalFocus: () => screen.getByRole("button", { name: "Elsewhere" }) });

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeNull());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Elsewhere" })),
    );
  });
});

async function dragDown(sheet: HTMLElement, dy: number) {
  const title = within(sheet).getByRole("heading").getBoundingClientRect();
  const x = title.left + title.width / 2;
  const y = title.top + title.height / 2;
  let t = epochMilliseconds() / 1000 + 0.02;
  const send = async (type: "touchStart" | "touchMove" | "touchEnd", at?: number) => {
    const ahead = t * 1000 - epochMilliseconds();
    if (ahead > 0) await new Promise((r) => setTimeout(r, ahead));
    await cdp().send("Input.dispatchTouchEvent", {
      type,
      timestamp: t,
      touchPoints: at === undefined ? [] : [{ x, y: at, id: 1, radiusX: 1, radiusY: 1, force: 1 }],
    });
  };
  await send("touchStart", y);
  for (let i = 1; i <= 10; i++) {
    t += 0.016;
    await send("touchMove", y + (dy * i) / 10);
  }
  t += 0.15;
  await send("touchEnd");
}

describe("<ResponsiveDialogContent /> dragged down below md", () => {
  for (const width of [390, 700]) {
    it(`is a sheet as wide as the window that slides out when let go past a quarter, at ${width}px`, async () => {
      await page.viewport(width, 844);
      const [open, setOpen] = createSignal(true);
      render(() => (
        <Dialog open={open()} onOpenChange={setOpen}>
          <ResponsiveDialogContent>
            <DialogHeader>
              <DialogTitle>Edit profile</DialogTitle>
            </DialogHeader>
            <p>sheet body</p>
          </ResponsiveDialogContent>
        </Dialog>
      ));
      const sheet = await waitFor(() => screen.getByRole("dialog", { name: "Edit profile" }));
      await waitFor(() => expect(sheet.hasAttribute("data-starting-style")).toBe(false));
      await Promise.all(sheet.getAnimations().map((run) => run.finished));
      const box = sheet.getBoundingClientRect();
      expect(box.width).toBe(width);
      expect(box.bottom).toBeCloseTo(innerHeight, 0);

      const slid: string[] = [];
      const listen = (event: TransitionEvent) => {
        if (event.target === sheet && sheet.hasAttribute("data-ending-style")) {
          slid.push(event.propertyName);
        }
      };
      document.addEventListener("transitionrun", listen, true);
      try {
        await dragDown(sheet, sheet.offsetHeight * 0.5);
        await waitFor(() => expect(open()).toBe(false));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 2000 });
      } finally {
        document.removeEventListener("transitionrun", listen, true);
      }
      expect(slid, "the sheet did not slide out").toContain("transform");
    });
  }
});

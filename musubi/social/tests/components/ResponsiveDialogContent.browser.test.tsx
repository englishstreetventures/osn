import { Dialog } from "@shared/ui/ui/dialog";
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal, Show } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ResponsiveDialogContent } from "../../src/components/ResponsiveDialogContent";

import "../../src/App.css";

afterEach(() => {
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
  options: { removeOpenerOnOpen?: boolean; onCloseAutoFocus?: (event: Event) => void } = {},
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
        <ResponsiveDialogContent onCloseAutoFocus={options.onCloseAutoFocus}>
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

  it("leaves focus to Kobalte when the opener has gone", async () => {
    await page.viewport(1440, 900);
    renderOpener({ removeOpenerOnOpen: true });

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeNull());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(document.body);
  });

  it("lets a caller that prevents the default put focus elsewhere", async () => {
    await page.viewport(1440, 900);
    renderOpener({
      onCloseAutoFocus: (event) => {
        event.preventDefault();
        screen.getByRole("button", { name: "Elsewhere" }).focus();
      },
    });

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeNull());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Elsewhere" })),
    );
  });
});

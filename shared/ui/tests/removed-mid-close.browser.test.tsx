import { render, screen } from "@tools/solid-testing";
import { createSignal, flush, Show } from "solid-js";
import { expect, it, vi } from "vitest";

import { Dialog, DialogContent, DialogTitle } from "../src/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "../src/ui/dropdown-menu";
import { wait } from "./test-support/motion";

import "./test-support/tailwind.css";

const LONGER_THAN_AN_EXIT = 600;

function mount() {
  const [open, setOpen] = createSignal(true);
  const [whole, setWhole] = createSignal(true);
  const [content, setContent] = createSignal(true);
  const change = (write: () => void) => {
    write();
    flush();
  };
  let hasClosed!: () => void;
  const closed = new Promise<void>((resolve) => (hasClosed = resolve));
  return {
    open,
    whole,
    content,
    close: () => change(() => setOpen(false)),
    removeWhole: () => change(() => setWhole(false)),
    removeContent: () => change(() => setContent(false)),
    closed,
    complete: vi.fn((isOpen: boolean) => {
      if (!isOpen) hasClosed();
    }),
  };
}

function renderDialog() {
  const host = mount();
  render(() => (
    <Show when={host.whole()}>
      <Dialog open={host.open()} onOpenChangeComplete={host.complete}>
        <Show when={host.content()}>
          <DialogContent>
            <DialogTitle>Share event</DialogTitle>
          </DialogContent>
        </Show>
      </Dialog>
    </Show>
  ));
  return host;
}

const shield = () => document.querySelector("[data-dialog-shield]");

it("a dialog removed while it closes tells its host nothing", async () => {
  const host = renderDialog();
  await screen.findByRole("dialog");
  host.close();
  expect(shield()).not.toBeNull();
  host.removeWhole();
  await wait(LONGER_THAN_AN_EXIT);
  expect(host.complete).not.toHaveBeenCalledWith(false);
  expect(shield()).toBeNull();
});

it("a dialog whose content is removed while it closes finishes the close once", async () => {
  const host = renderDialog();
  await screen.findByRole("dialog");
  host.close();
  expect(shield()).not.toBeNull();
  host.removeContent();
  await host.closed;
  await wait(LONGER_THAN_AN_EXIT);
  expect(host.complete.mock.calls.filter(([open]) => !open)).toHaveLength(1);
  expect(shield()).toBeNull();
});

it("a menu removed while it closes tells its host nothing", async () => {
  const host = mount();
  render(() => (
    <Show when={host.whole()}>
      <DropdownMenu
        open={host.open()}
        anchor={{ x: 60, y: 60 }}
        onOpenChangeComplete={host.complete}
      >
        <DropdownMenuContent aria-label="Actions">
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </Show>
  ));
  await screen.findByRole("menu");
  host.close();
  host.removeWhole();
  await wait(LONGER_THAN_AN_EXIT);
  expect(host.complete).not.toHaveBeenCalledWith(false);
});

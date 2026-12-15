import { render } from "@tools/solid-testing";
import { createSignal, flush, Show } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { Modal, type ModalProps } from "../src/ui/modal";

import "./test-support/tailwind.css";

type Extra = Partial<Omit<ModalProps, "open" | "onClose" | "children">>;

function mount(options: { open?: boolean; busy?: () => boolean; extra?: Extra } = {}) {
  const [open, setOpen] = createSignal(options.open ?? true);
  const onClose = vi.fn(() => {
    if (options.busy?.()) return;
    setOpen(false);
  });
  const result = render(() => (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <Modal open={open()} onClose={onClose} label="Escape test" {...options.extra}>
        <p>Some words to press on.</p>
        <button type="button">inside</button>
      </Modal>
    </>
  ));
  const dialog = result.container.querySelector("dialog");
  if (!dialog) throw new Error("no dialog rendered");
  return { ...result, open, setOpen, onClose, dialog };
}

const frame = () => new Promise((r) => requestAnimationFrame(r));
const afterTheCloseEvent = () => new Promise((r) => setTimeout(r, 0));

async function entered(dialog: HTMLDialogElement) {
  await frame();
  await Promise.allSettled(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
}

async function waitForClosed(dialog: HTMLDialogElement, budgetMs = 2000) {
  const deadline = performance.now() + budgetMs;
  while (dialog.open) {
    if (performance.now() > deadline) throw new Error("dialog never closed");
    await frame();
  }
  await afterTheCloseEvent();
}

function exiting(dialog: HTMLDialogElement) {
  expect(dialog.open, "Escape closed the dialog at once").toBe(true);
  expect(dialog.matches(":modal")).toBe(true);
  expect(dialog.hasAttribute("data-closing"), "no exit is running").toBe(true);
}

describe("Escape, before the page has had a press", () => {
  it("plays the exit, then closes, calling `onClose` once", async () => {
    expect(navigator.userActivation.hasBeenActive).toBe(false);
    const { dialog, onClose } = mount();
    await entered(dialog);

    await userEvent.keyboard("{Escape}");
    await frame();
    exiting(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);

    await waitForClosed(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open, press after press, when the caller refuses the `cancel` it is asked", async () => {
    const refuse = (event: Event) => event.preventDefault();
    const { dialog, onClose } = mount({ extra: { onCancel: refuse } as Extra });
    await entered(dialog);

    for (const _press of [1, 2, 3]) {
      await userEvent.keyboard("{Escape}");
      await frame();
      await afterTheCloseEvent();
    }

    expect(dialog.matches(":modal")).toBe(true);
    expect(dialog.hasAttribute("data-closing")).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays open while a busy caller ignores `onClose`, and closes once it is not", async () => {
    let busy = true;
    const { dialog, onClose, setOpen } = mount({ busy: () => busy });
    await entered(dialog);

    await userEvent.keyboard("{Escape}");
    await frame();
    await afterTheCloseEvent();
    expect(dialog.matches(":modal")).toBe(true);
    expect(dialog.hasAttribute("data-closing")).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);

    busy = false;
    setOpen(false);
    flush();
    await waitForClosed(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('does nothing under `closedby="none"`, and asks nothing', async () => {
    const { dialog, onClose } = mount({ extra: { closedby: "none" } as Extra });
    let cancels = 0;
    dialog.addEventListener("cancel", () => cancels++);
    await entered(dialog);

    await userEvent.keyboard("{Escape}");
    await frame();
    await afterTheCloseEvent();

    expect(dialog.matches(":modal")).toBe(true);
    expect(dialog.hasAttribute("data-closing")).toBe(false);
    expect(cancels).toBe(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("leaves an Escape that something inside already took", async () => {
    const { dialog, onClose, getByText } = mount();
    getByText("inside").addEventListener("keydown", (event) => {
      if (event.key === "Escape") event.preventDefault();
    });
    await entered(dialog);
    getByText("inside").focus();

    await userEvent.keyboard("{Escape}");
    await frame();
    await afterTheCloseEvent();

    expect(dialog.matches(":modal")).toBe(true);
    expect(dialog.hasAttribute("data-closing")).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("lets the next key through after an Escape something inside stopped", async () => {
    const { dialog, onClose, getByText } = mount();
    const field = document.createElement("input");
    field.setAttribute("aria-label", "Name");
    getByText("inside").after(field);
    getByText("inside").addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
    });
    await entered(dialog);
    getByText("inside").focus();
    await userEvent.keyboard("{Escape}");
    await frame();
    expect(dialog.hasAttribute("data-closing")).toBe(false);

    field.focus();
    await userEvent.keyboard("a");
    expect(field.value).toBe("a");
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.keyboard("{Escape}");
    await frame();
    exiting(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls `onClose` once however often Escape is pressed while it leaves", async () => {
    const { dialog, onClose } = mount();
    await entered(dialog);

    await userEvent.keyboard("{Escape}");
    await userEvent.keyboard("{Escape}");
    await frame();
    exiting(dialog);
    await userEvent.keyboard("{Escape}");

    await waitForClosed(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves an Escape pressed to cancel an input method's candidate", async () => {
    const { dialog, onClose, getByText } = mount();
    const field = document.createElement("input");
    field.setAttribute("aria-label", "Name");
    getByText("inside").after(field);
    await entered(dialog);
    field.focus();

    field.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await frame();
    await afterTheCloseEvent();

    expect(dialog.matches(":modal")).toBe(true);
    expect(dialog.hasAttribute("data-closing")).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Escape, after a press", () => {
  it("plays the exit when opened by a press, and gives the focus back", async () => {
    const { dialog, onClose, getByText } = mount({ open: false });
    const opener = getByText("Open");
    await userEvent.click(opener);
    await entered(dialog);
    expect(dialog.contains(document.activeElement)).toBe(true);

    await userEvent.keyboard("{Escape}");
    await frame();
    exiting(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);

    await waitForClosed(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
  });

  it("takes no key or click while it leaves", async () => {
    const pressed = vi.fn();
    const [open, setOpen] = createSignal(false);
    const { container, getByText } = render(() => (
      <div style={{ "--ui-modal-exit": "1s" }}>
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
        <Modal open={open()} onClose={() => setOpen(false)} label="Confirm test">
          <button type="button" onClick={pressed}>
            Confirm
          </button>
        </Modal>
      </div>
    ));
    const dialog = container.querySelector("dialog");
    if (!dialog) throw new Error("no dialog rendered");
    await userEvent.click(getByText("Open"));
    await entered(dialog);
    const confirm = getByText("Confirm");
    confirm.focus();

    await userEvent.keyboard("{Escape}");
    await frame();
    exiting(dialog);
    await userEvent.keyboard("{Enter}");
    await userEvent.click(confirm, { force: true });

    expect(pressed).not.toHaveBeenCalled();
    await waitForClosed(dialog);
    expect(pressed).not.toHaveBeenCalled();
  });

  it("plays the exit for a native `cancel` when an inner handler stops the Escape keydown", async () => {
    const { dialog, onClose, getByText } = mount();
    const inside = getByText("inside");
    inside.addEventListener("keydown", (event) => {
      if (event.key === "Escape") event.stopPropagation();
    });
    await entered(dialog);
    await userEvent.click(inside);

    await userEvent.keyboard("{Escape}");
    await frame();
    exiting(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);

    await waitForClosed(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open for a native `cancel` the caller refuses", async () => {
    const refuse = (event: Event) => event.preventDefault();
    const { dialog, onClose, getByText } = mount({ extra: { onCancel: refuse } as Extra });
    const inside = getByText("inside");
    inside.addEventListener("keydown", (event) => {
      if (event.key === "Escape") event.stopPropagation();
    });
    await entered(dialog);
    await userEvent.click(inside);

    await userEvent.keyboard("{Escape}");
    await frame();
    await afterTheCloseEvent();

    expect(dialog.matches(":modal")).toBe(true);
    expect(dialog.hasAttribute("data-closing")).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("plays the exit when the focus has fallen to the page", async () => {
    const { dialog, onClose, getByText } = mount({ open: false });
    await userEvent.click(getByText("Open"));
    await entered(dialog);
    await userEvent.click(getByText("Some words to press on."));
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);

    await userEvent.keyboard("{Escape}");
    await frame();
    exiting(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);

    await waitForClosed(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Escape with the focus on the page", () => {
  async function bodyFocused(options: Parameters<typeof mount>[0] = {}) {
    const mounted = mount({ ...options, open: false });
    await userEvent.click(mounted.getByText("Open"));
    await entered(mounted.dialog);
    await userEvent.click(mounted.getByText("Some words to press on."));
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    return mounted;
  }

  it("keeps a busy caller's dialog open, press after press", async () => {
    const { dialog, onClose } = await bodyFocused({ busy: () => true });
    for (const _press of [1, 2, 3]) {
      await userEvent.keyboard("{Escape}");
      await frame();
      await afterTheCloseEvent();
    }
    expect(dialog.matches(":modal")).toBe(true);
    expect(dialog.hasAttribute("data-closing")).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("does not cut an exit short with a second press", async () => {
    const { dialog, onClose } = await bodyFocused();
    await userEvent.keyboard("{Escape}");
    await frame();
    exiting(dialog);
    await userEvent.keyboard("{Escape}");
    await frame();
    exiting(dialog);
    await waitForClosed(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes only the upper of two open modals", async () => {
    const lower = vi.fn();
    const upper = vi.fn();
    const [lowerOpen, setLowerOpen] = createSignal(false);
    const [upperOpen, setUpperOpen] = createSignal(false);
    const result = render(() => (
      <>
        <button type="button" onClick={() => setLowerOpen(true)}>
          Open lower
        </button>
        <Modal open={lowerOpen()} onClose={lower} label="Lower">
          <button type="button" onClick={() => setUpperOpen(true)}>
            Open upper
          </button>
        </Modal>
        <Modal open={upperOpen()} onClose={upper} label="Upper">
          <p>Words on top.</p>
        </Modal>
      </>
    ));
    await userEvent.click(result.getByText("Open lower"));
    await userEvent.click(result.getByText("Open upper"));
    const [below, above] = [...document.querySelectorAll("dialog")];
    await entered(above!);
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("{Escape}");
    await frame();
    expect(upper).toHaveBeenCalledTimes(1);
    expect(lower).not.toHaveBeenCalled();
    expect(below!.matches(":modal")).toBe(true);
    expect(below!.hasAttribute("data-closing")).toBe(false);
  });

  it("closes the lower modal by its own Escape handling once the upper has closed", async () => {
    const lower = vi.fn();
    const [lowerOpen, setLowerOpen] = createSignal(false);
    const [upperOpen, setUpperOpen] = createSignal(false);
    const result = render(() => (
      <>
        <button type="button" onClick={() => setLowerOpen(true)}>
          Open lower
        </button>
        <Modal
          open={lowerOpen()}
          onClose={() => {
            lower();
            setLowerOpen(false);
          }}
          label="Lower"
        >
          <button type="button" onClick={() => setUpperOpen(true)}>
            Open upper
          </button>
        </Modal>
        <Modal open={upperOpen()} onClose={() => setUpperOpen(false)} label="Upper">
          <p>Words on top.</p>
        </Modal>
      </>
    ));
    await userEvent.click(result.getByText("Open lower"));
    await userEvent.click(result.getByText("Open upper"));
    const [below, above] = [...document.querySelectorAll("dialog")];
    const cancels: boolean[] = [];
    below!.addEventListener("cancel", (event) => cancels.push(event.isTrusted));
    await entered(above!);
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("{Escape}");
    await waitForClosed(above!);
    expect(below!.matches(":modal")).toBe(true);

    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("{Escape}");
    await frame();
    exiting(below!);
    expect(lower).toHaveBeenCalledTimes(1);

    await waitForClosed(below!);
    expect(lower).toHaveBeenCalledTimes(1);
    expect(cancels).toEqual([false]);
  });
});

describe("`onClose`, once per close", () => {
  it("once for a backdrop press", async () => {
    const { dialog, onClose } = mount();
    await entered(dialog);
    dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 2, clientY: 2 }));
    flush();
    await waitForClosed(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("once, after the exit, for a close the caller started", async () => {
    const { dialog, onClose, setOpen } = mount();
    await entered(dialog);
    setOpen(false);
    flush();
    await frame();
    expect(onClose).not.toHaveBeenCalled();
    await waitForClosed(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("once for a close the element makes itself", async () => {
    const { dialog, onClose, open } = mount();
    await entered(dialog);
    dialog.close();
    await afterTheCloseEvent();
    expect(open()).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("`afterClose`", () => {
  function held() {
    const [mounted, setMounted] = createSignal(true);
    const [open, setOpen] = createSignal(true);
    let left = () => {};
    const gone = new Promise<void>((resolve) => {
      left = resolve;
    });
    const afterClose = vi.fn(() => {
      setMounted(false);
      left();
    });
    const result = render(() => (
      <Show when={mounted()}>
        <Modal open={open()} onClose={() => setOpen(false)} afterClose={afterClose} label="Held">
          <button type="button" onClick={() => setOpen(false)}>
            Done
          </button>
        </Modal>
      </Show>
    ));
    const dialog = result.container.querySelector("dialog")!;
    return { ...result, dialog, afterClose, gone, setOpen, setMounted };
  }

  it("lets a caller that mounts the modal only while wanted play the exit on Escape", async () => {
    const { dialog, afterClose, gone } = held();
    await entered(dialog);
    await userEvent.keyboard("{Escape}");
    await frame();
    exiting(dialog);
    expect(afterClose).not.toHaveBeenCalled();
    await gone;
    expect(afterClose).toHaveBeenCalledTimes(1);
    expect(dialog.isConnected).toBe(false);
  });

  it("runs once after the exit of a close the caller started", async () => {
    const { dialog, afterClose, gone, getByText } = held();
    await entered(dialog);
    await userEvent.click(getByText("Done"));
    await frame();
    exiting(dialog);
    await gone;
    expect(afterClose).toHaveBeenCalledTimes(1);
  });

  it("does not run when the caller unmounts an open modal", async () => {
    const { dialog, afterClose, setMounted } = held();
    await entered(dialog);
    setMounted(false);
    flush();
    await afterTheCloseEvent();
    expect(dialog.isConnected).toBe(false);
    expect(afterClose).not.toHaveBeenCalled();
  });
});

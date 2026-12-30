import type { JSX } from "@solidjs/web";
import { render, screen } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { Dialog, DialogContent, DialogTitle } from "../src/ui/dialog";
import { Modal } from "../src/ui/modal";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "../src/ui/popover";
import { emulateMedia, frames, wait } from "./test-support/motion";

import "./test-support/tailwind.css";

const trigger = (name = "Open the panel") => screen.getByRole("button", { name });
const panel = () => document.querySelector<HTMLElement>('[data-slot="popover-content"]');

async function opened(name?: string): Promise<HTMLElement> {
  await userEvent.click(trigger(name));
  const found = await vi.waitFor(() => {
    const el = panel();
    if (!el) throw new Error("no panel");
    return el;
  });
  await Promise.all(found.getAnimations().map((a) => a.finished.catch(() => undefined)));
  await frames();
  return found;
}

async function gone() {
  await vi.waitFor(() => expect(panel()).toBeNull(), { timeout: 2000 });
}

function basic(content: JSX.Element = "Inside the panel") {
  return (
    <Popover>
      <PopoverTrigger>Open the panel</PopoverTrigger>
      <PopoverContent>{content}</PopoverContent>
    </Popover>
  );
}

function hits(el: HTMLElement): boolean {
  const box = el.getBoundingClientRect();
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return hit !== null && (hit === el || el.contains(hit));
}

let showPopover: PropertyDescriptor | undefined;
let unstyled: HTMLStyleElement | undefined;
function withoutPopoverApi() {
  showPopover = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "showPopover");
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  unstyled = document.createElement("style");
  unstyled.textContent = "[popover]:not(:popover-open) { display: block; }";
  document.head.append(unstyled);
}

afterEach(async () => {
  if (showPopover) Object.defineProperty(HTMLElement.prototype, "showPopover", showPopover);
  showPopover = undefined;
  unstyled?.remove();
  unstyled = undefined;
  await page.viewport(1280, 800);
});

beforeEach(async () => {
  await page.viewport(1280, 800);
});

describe("opening and closing", () => {
  it("opens on a press of its trigger, which says so, and leaves the focus on the trigger", async () => {
    render(() => basic());
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    const el = await opened();
    expect(el.textContent).toBe("Inside the panel");
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(trigger());
  });

  it("hands its trigger and its panel to a caller's ref, with no untracked read", async () => {
    const warned = vi.spyOn(console, "warn");
    onTestFinished(() => warned.mockRestore());
    const button = vi.fn();
    const content = vi.fn();
    const [attrs] = createSignal({ button: { ref: button }, content: { ref: content } });
    render(() => (
      <Popover>
        <PopoverTrigger {...attrs().button}>Open the panel</PopoverTrigger>
        <PopoverContent {...attrs().content}>Inside the panel</PopoverContent>
      </Popover>
    ));
    const el = await opened();
    expect(button.mock.calls).toEqual([[trigger()]]);
    expect(content.mock.calls).toEqual([[el]]);
    const untracked = warned.mock.calls.filter(([text]) =>
      String(text).includes("[STRICT_READ_UNTRACKED]"),
    );
    expect(untracked).toEqual([]);
  });

  it("closes on Escape with the focus on its trigger", async () => {
    render(() => basic());
    trigger().focus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(panel()).not.toBeNull());
    expect(document.activeElement).toBe(trigger());
    await userEvent.keyboard("{Escape}");
    await gone();
    expect(document.activeElement).toBe(trigger());
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
  });

  it("is a native button that never submits the form it sits in", async () => {
    const submit = vi.fn((event: SubmitEvent) => event.preventDefault());
    render(() => <form onSubmit={submit}>{basic()}</form>);
    expect(trigger().getAttribute("type")).toBe("button");
    await opened();
    expect(submit).not.toHaveBeenCalled();
  });
});

describe("focus", () => {
  it("moves into the panel with initialFocus, and back to the element finalFocus names on Escape", async () => {
    const [open, setOpen] = createSignal(false);
    let head!: HTMLButtonElement;
    render(() => (
      <>
        <button type="button" ref={head} onClick={() => setOpen(true)}>
          Head
        </button>
        <Popover open={open()} onOpenChange={setOpen}>
          <PopoverContent
            anchor={head}
            initialFocus="content"
            finalFocus={() => head}
            aria-label="The head's panel"
          >
            Inside the panel
          </PopoverContent>
        </Popover>
      </>
    ));
    head.focus();
    await userEvent.keyboard("{Enter}");
    const el = await vi.waitFor(() => screen.getByRole("dialog", { name: "The head's panel" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(el));
    await userEvent.keyboard("{Escape}");
    await gone();
    expect(document.activeElement).toBe(head);
  });

  function headed(outside: JSX.Element) {
    const [open, setOpen] = createSignal(false);
    let head!: HTMLButtonElement;
    render(() => (
      <>
        <button type="button" ref={head} onClick={() => setOpen(true)}>
          Head
        </button>
        <Popover open={open()} onOpenChange={setOpen}>
          <PopoverContent
            anchor={head}
            initialFocus="content"
            finalFocus={() => head}
            aria-label="The head's panel"
          >
            Inside the panel
          </PopoverContent>
        </Popover>
        {outside}
      </>
    ));
    return () => head;
  }

  async function headOpened() {
    await userEvent.keyboard("{Enter}");
    const el = await vi.waitFor(() => screen.getByRole("dialog", { name: "The head's panel" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(el));
  }

  it("with finalFocus, leaves the focus on a control an outside press put it on", async () => {
    const head = headed(<input aria-label="Elsewhere" style={{ "margin-top": "300px" }} />);
    head().focus();
    await headOpened();
    await userEvent.click(screen.getByLabelText("Elsewhere"));
    await gone();
    expect(document.activeElement).toBe(screen.getByLabelText("Elsewhere"));
  });

  it("with finalFocus, gives the focus to its target after a press on a spot that takes none", async () => {
    const head = headed(<p style={{ "margin-top": "300px" }}>Plain text</p>);
    head().focus();
    await headOpened();
    await userEvent.click(screen.getByText("Plain text"));
    await gone();
    await vi.waitFor(() => expect(document.activeElement).toBe(head()));
  });

  it("leaves the focus where an outside press put it", async () => {
    render(() => (
      <>
        {basic()}
        <input aria-label="Elsewhere" />
      </>
    ));
    await opened();
    await userEvent.click(screen.getByLabelText("Elsewhere"));
    await gone();
    expect(document.activeElement).toBe(screen.getByLabelText("Elsewhere"));
  });

  it("gives the focus back to its trigger after a press on a spot that takes none", async () => {
    render(() => (
      <>
        {basic()}
        <p style={{ "margin-top": "300px" }}>Plain text</p>
      </>
    ));
    trigger().focus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(panel()).not.toBeNull());
    await userEvent.click(panel()!);
    expect(document.activeElement).toBe(panel());
    await userEvent.click(screen.getByText("Plain text"));
    await gone();
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger()));
  });

  it("takes Tab from its open trigger into a panel with no control, and rings it", async () => {
    render(() => (
      <>
        {basic()}
        <input aria-label="After" />
      </>
    ));
    trigger().focus();
    await userEvent.keyboard("{Enter}");
    const el = await vi.waitFor(() => {
      const found = panel();
      if (!found) throw new Error("no panel");
      return found;
    });
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(el);
    expect(el.matches(":focus-visible")).toBe(true);
    expect(getComputedStyle(el).boxShadow).toMatch(/0px 0px 0px 2px/);
  });

  it("draws no ring on a panel its caller focuses as it opens", async () => {
    const [open, setOpen] = createSignal(false);
    let head!: HTMLButtonElement;
    render(() => (
      <>
        <button type="button" ref={head} onClick={() => setOpen(true)}>
          Head
        </button>
        <Popover open={open()} onOpenChange={setOpen}>
          <PopoverContent anchor={head} initialFocus="content" aria-label="Focused panel">
            Inside the panel
          </PopoverContent>
        </Popover>
      </>
    ));
    head.focus();
    await userEvent.keyboard("{Enter}");
    const el = await vi.waitFor(() => screen.getByRole("dialog", { name: "Focused panel" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(el));
    expect(el.matches(":focus-visible")).toBe(true);
    expect(getComputedStyle(el).boxShadow).not.toMatch(/0px 0px 0px 2px/);
  });

  it("with focusRing off, takes Tab into a panel with no control and draws no ring, nor an outline in a contrast theme", async () => {
    render(() => (
      <>
        <Popover>
          <PopoverTrigger>Open the panel</PopoverTrigger>
          <PopoverContent focusRing={false}>Inside the panel</PopoverContent>
        </Popover>
        <input aria-label="After" />
      </>
    ));
    trigger().focus();
    await userEvent.keyboard("{Enter}");
    const el = await vi.waitFor(() => {
      const found = panel();
      if (!found) throw new Error("no panel");
      return found;
    });
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(el);
    expect(el.matches(":focus-visible")).toBe(true);
    expect(getComputedStyle(el).boxShadow).not.toMatch(/0px 0px 0px 2px/);
    expect(el.hasAttribute("focusring")).toBe(false);
    await emulateMedia({ forcedColors: "active" });
    try {
      expect(getComputedStyle(el).outlineStyle).toBe("none");
    } finally {
      await emulateMedia({ forcedColors: "none" });
    }
  });

  it("takes Tab from its open trigger to the panel's first control", async () => {
    render(() =>
      basic(
        <button type="button" class="block">
          First
        </button>,
      ),
    );
    trigger().focus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(panel()).not.toBeNull());
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "First" }));
  });

  it("draws a solid outline on a focused panel in a contrast theme", async () => {
    await emulateMedia({ forcedColors: "active" });
    try {
      const [open, setOpen] = createSignal(false);
      let head!: HTMLButtonElement;
      render(() => (
        <>
          <button type="button" ref={head} onClick={() => setOpen(true)}>
            Head
          </button>
          <Popover open={open()} onOpenChange={setOpen}>
            <PopoverContent anchor={head} initialFocus="content" aria-label="Focused panel">
              Inside the panel
            </PopoverContent>
          </Popover>
        </>
      ));
      head.focus();
      await userEvent.keyboard("{Enter}");
      const el = await vi.waitFor(() => screen.getByRole("dialog", { name: "Focused panel" }));
      await vi.waitFor(() => expect(document.activeElement).toBe(el));
      const style = getComputedStyle(el);
      expect(style.outlineStyle).toBe("solid");
      expect(Number.parseFloat(style.outlineWidth)).toBeGreaterThanOrEqual(2);
    } finally {
      await emulateMedia({ forcedColors: "none" });
    }
  });
});

describe("what the panel holds", () => {
  it("breaks a long word with no break in it inside the panel", async () => {
    const word = "https://example.com/" + "a".repeat(120);
    render(() => basic(word));
    const el = await opened();
    const text = document.createRange();
    text.selectNodeContents(el);
    const box = el.getBoundingClientRect();
    expect(text.getBoundingClientRect().right).toBeLessThanOrEqual(box.right);
    expect(el.textContent).toBe(word);
  });
});

describe("where the panel renders", () => {
  it("renders inside an open modal dialog, with no container passed, and takes a press there", async () => {
    withoutPopoverApi();
    const [open, setOpen] = createSignal(true);
    const pressed = vi.fn();
    const result = render(() => (
      <Modal open={open()} onClose={() => setOpen(false)} label="A modal">
        <Popover>
          <PopoverTrigger>Open the panel</PopoverTrigger>
          <PopoverContent>
            <button type="button" onClick={pressed}>
              Inside the panel
            </button>
          </PopoverContent>
        </Popover>
      </Modal>
    ));
    const dialog = result.container.querySelector("dialog")!;
    const el = await opened();
    expect(dialog.contains(el)).toBe(true);
    const inside = screen.getByRole("button", { name: "Inside the panel" });
    expect(hits(inside)).toBe(true);
    await userEvent.click(inside);
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape inside an open modal dialog and leaves the dialog open", async () => {
    const [open, setOpen] = createSignal(true);
    render(() => (
      <Modal open={open()} onClose={() => setOpen(false)} label="A modal">
        {basic()}
      </Modal>
    ));
    await opened();
    await userEvent.keyboard("{Escape}");
    await gone();
    await wait(100);
    expect(open()).toBe(true);
    expect(document.querySelector("dialog")?.open).toBe(true);
    expect(document.activeElement).toBe(trigger());
  });

  it("is not captured by a dialog that is open but not modal", async () => {
    withoutPopoverApi();
    render(() => <dialog open>{basic()}</dialog>);
    const el = await opened();
    expect(el.parentElement).toBe(document.body);
  });

  it("renders where container says", async () => {
    let target!: HTMLDivElement;
    render(() => (
      <>
        <div ref={target} data-testid="target" />
        <Popover>
          <PopoverTrigger>Open the panel</PopoverTrigger>
          <PopoverContent container={target}>Inside the panel</PopoverContent>
        </Popover>
      </>
    ));
    const el = await opened();
    expect(el.parentElement).toBe(target);
  });

  it("with container null, renders where it is written: takes its text style and belongs to its form", async () => {
    const submit = vi.fn((event: SubmitEvent) => event.preventDefault());
    let form!: HTMLFormElement;
    render(() => (
      <form ref={form} class="uppercase" onSubmit={submit}>
        <Popover>
          <PopoverTrigger>Open the panel</PopoverTrigger>
          <PopoverContent container={null}>
            <input aria-label="Inside the panel" />
          </PopoverContent>
        </Popover>
        <button type="submit">Save</button>
      </form>
    ));
    const el = await opened();
    expect(form.contains(el)).toBe(true);
    expect(getComputedStyle(el).textTransform).toBe("uppercase");
    screen.getByLabelText("Inside the panel").focus();
    await userEvent.keyboard("{Enter}");
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("takes no text style from where it is written, and its presses reach no ancestor", async () => {
    const ancestor = vi.fn();
    render(() => (
      <div
        class="w-40 overflow-hidden whitespace-nowrap uppercase"
        ref={(el) => el.addEventListener("pointerdown", ancestor)}
      >
        {basic("A sentence long enough to need more than one line inside the panel.")}
      </div>
    ));
    const el = await opened();
    const style = getComputedStyle(el);
    expect(style.whiteSpace).toBe("normal");
    expect(style.textTransform).toBe("none");
    expect(el.getBoundingClientRect().height).toBeGreaterThan(40);
    ancestor.mockClear();
    await userEvent.click(el);
    expect(ancestor).not.toHaveBeenCalled();
  });
});

describe("inside a Dialog", () => {
  function mount() {
    const [open, setOpen] = createSignal(true);
    const pressed = vi.fn();
    const outside = vi.fn();
    render(() => (
      <Dialog
        open={open()}
        onOpenChange={(next, details) => {
          if (details.reason === "outside-press") outside();
          setOpen(next);
        }}
      >
        <DialogContent>
          <DialogTitle>Sign up</DialogTitle>
          <Popover>
            <PopoverTrigger>Open the panel</PopoverTrigger>
            <PopoverContent>
              <button type="button" onClick={pressed}>
                Inside the panel
              </button>
            </PopoverContent>
          </Popover>
        </DialogContent>
      </Dialog>
    ));
    const dialog = () => screen.queryByRole("dialog", { name: "Sign up" });
    return { open, pressed, outside, dialog };
  }

  for (const api of ["with", "without"] as const) {
    it(`takes a press, keeps the dialog open and stays readable, ${api} the Popover API`, async () => {
      if (api === "without") withoutPopoverApi();
      const { open, pressed, outside, dialog } = mount();
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      await opened();
      await wait(50);
      const inside = screen.getByRole("button", { name: "Inside the panel" });
      expect(hits(inside)).toBe(true);
      await userEvent.click(inside);
      await userEvent.click(panel()!, { position: { x: 2, y: 2 } });
      await wait(50);
      expect(pressed).toHaveBeenCalledTimes(1);
      expect(outside).not.toHaveBeenCalled();
      expect(open()).toBe(true);
      expect(panel()).not.toBeNull();
      expect(dialog()!.contains(panel())).toBe(false);
      expect(inside.closest("[inert]")).toBeNull();
      for (let node: HTMLElement | null = inside; node; node = node.parentElement) {
        expect(node.getAttribute("aria-hidden")).not.toBe("true");
      }
    });

    it(`lets a press outside both panels reach the dialog, which closes, ${api} the Popover API`, async () => {
      if (api === "without") withoutPopoverApi();
      const { open, outside, dialog } = mount();
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      await opened();
      await userEvent.click(document.body, { position: { x: 2, y: 2 }, force: true });
      await vi.waitFor(() => expect(open()).toBe(false));
      expect(outside).toHaveBeenCalledTimes(1);
    });

    it(`closes on Escape and leaves the dialog open, ${api} the Popover API`, async () => {
      if (api === "without") withoutPopoverApi();
      const { open, dialog } = mount();
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      await opened();
      await userEvent.keyboard("{Escape}");
      await gone();
      expect(open()).toBe(true);
      expect(document.activeElement).toBe(trigger());
    });
  }
});

it("lets a press outside reach a Dialog with no popover open", async () => {
  const [open, setOpen] = createSignal(true);
  const outside = vi.fn();
  render(() => (
    <Dialog
      open={open()}
      onOpenChange={(next, details) => {
        if (details.reason === "outside-press") outside();
        setOpen(next);
      }}
    >
      <DialogContent>
        <DialogTitle>Sign up</DialogTitle>
        <Popover>
          <PopoverTrigger>Open the panel</PopoverTrigger>
          <PopoverContent>Inside the panel</PopoverContent>
        </Popover>
      </DialogContent>
    </Dialog>
  ));
  await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "Sign up" })).not.toBeNull());
  await wait(50);
  await userEvent.click(document.body, { position: { x: 2, y: 2 }, force: true });
  await vi.waitFor(() => expect(open()).toBe(false));
  expect(outside).toHaveBeenCalledTimes(1);
});

describe("leaving", () => {
  it("does not wait on a transition that starts inside it as it closes", async () => {
    render(() => (
      <Popover>
        <PopoverTrigger>Open the panel</PopoverTrigger>
        <PopoverContent class="group">
          <span
            class="block transition-opacity group-data-[ending-style]:opacity-0"
            style={{ "transition-duration": "1500ms" }}
          >
            Inside the panel
          </span>
        </PopoverContent>
      </Popover>
    ));
    const el = await opened();
    const closed = performance.now();
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(el.isConnected).toBe(false), { timeout: 3000, interval: 10 });
    expect(performance.now() - closed).toBeLessThan(600);
  });
});

describe("placement", () => {
  function placed(
    props: { side?: "top" | "bottom" | "left" | "right"; align?: "start" | "center" | "end" },
    at: JSX.CSSProperties = { left: "500px", top: "300px" },
  ) {
    render(() => (
      <div style={{ position: "absolute", ...at }}>
        <Popover>
          <PopoverTrigger class="w-24">Open the panel</PopoverTrigger>
          <PopoverContent side={props.side} align={props.align}>
            Inside the panel
          </PopoverContent>
        </Popover>
      </div>
    ));
  }

  const CORNERS = [
    ["bottom", "center", "50% 0%"],
    ["bottom", "start", "0% 0%"],
    ["bottom", "end", "100% 0%"],
    ["top", "center", "50% 100%"],
    ["top", "start", "0% 100%"],
    ["top", "end", "100% 100%"],
    ["left", "center", "100% 50%"],
    ["left", "start", "100% 0%"],
    ["left", "end", "100% 100%"],
    ["right", "center", "0% 50%"],
    ["right", "start", "0% 0%"],
    ["right", "end", "0% 100%"],
  ] as const;

  for (const [side, align, corner] of CORNERS) {
    it(`grows from the corner facing its trigger: ${side}, ${align}`, async () => {
      placed({ side, align });
      const el = await opened();
      expect([el.dataset.side, el.dataset.align]).toEqual([side, align]);
      const [x, y] = getComputedStyle(el).transformOrigin.split(" ").map(Number.parseFloat);
      const box = { width: el.offsetWidth, height: el.offsetHeight };
      const [cx, cy] = corner.split(" ").map((p) => Number.parseFloat(p) / 100);
      expect(x).toBeCloseTo(cx! * box.width, 0);
      expect(y).toBeCloseTo(cy! * box.height, 0);
    });
  }

  it("sits flush against its trigger by default, and sideOffset away when given", async () => {
    placed({});
    let el = await opened();
    expect(el.getBoundingClientRect().top).toBeCloseTo(trigger().getBoundingClientRect().bottom, 0);
    await userEvent.keyboard("{Escape}");
    await gone();
    render(() => (
      <div style={{ position: "absolute", left: "100px", top: "100px" }}>
        <Popover>
          <PopoverTrigger>Open the offset panel</PopoverTrigger>
          <PopoverContent sideOffset={6}>Offset</PopoverContent>
        </Popover>
      </div>
    ));
    el = await opened("Open the offset panel");
    expect(
      el.getBoundingClientRect().top -
        trigger("Open the offset panel").getBoundingClientRect().bottom,
    ).toBeCloseTo(6, 0);
  });

  it("lines up with its trigger's start where the panel fits", async () => {
    placed({ align: "start" }, { left: "200px", top: "100px" });
    const el = await opened();
    expect(el.dataset.align).toBe("start");
    expect(el.getBoundingClientRect().left).toBeCloseTo(trigger().getBoundingClientRect().left, 0);
  });

  it("lines up with its trigger's end where a start would run past the window's 8px edge", async () => {
    placed({ align: "start" }, { right: "40px", top: "100px" });
    const el = await opened();
    expect(el.dataset.align).toBe("end");
    expect(el.getBoundingClientRect().right).toBeCloseTo(
      trigger().getBoundingClientRect().right,
      0,
    );
  });

  it("keeps the start where the panel's end lands exactly on the window's 8px edge", async () => {
    await page.viewport(1280, 800);
    placed({ align: "start" }, { left: `${1280 - 8 - 240}px`, top: "100px" });
    const el = await opened();
    expect(el.offsetWidth).toBe(240);
    expect(el.dataset.align).toBe("start");
    expect(el.getBoundingClientRect().right).toBeCloseTo(1280 - 8, 0);
  });

  it("lines up with its trigger's start where an end would run past the window's start edge", async () => {
    placed({ align: "end" }, { left: "20px", top: "100px" });
    const el = await opened();
    expect(el.dataset.align).toBe("start");
  });

  it("works its alignment out again on each open, after its trigger has moved", async () => {
    const [left, setLeft] = createSignal(200);
    render(() => (
      <div style={{ position: "absolute", left: `${left()}px`, top: "100px" }}>
        <Popover>
          <PopoverTrigger class="w-24">Open the panel</PopoverTrigger>
          <PopoverContent align="start">Inside the panel</PopoverContent>
        </Popover>
      </div>
    ));
    let el = await opened();
    expect(el.dataset.align).toBe("start");
    await userEvent.keyboard("{Escape}");
    await gone();
    setLeft(1280 - 40 - 96);
    await vi.waitFor(() =>
      expect(trigger().getBoundingClientRect().right).toBeCloseTo(1280 - 40, 0),
    );
    el = await opened();
    expect(el.dataset.align).toBe("end");
  });

  it("works its alignment out again when a prop changes while it is open, once it has grown past the edge", async () => {
    const [wide, setWide] = createSignal(false);
    const [gap, setGap] = createSignal(0);
    render(() => (
      <div style={{ position: "absolute", left: `${1280 - 8 - 300}px`, top: "100px" }}>
        <Popover>
          <PopoverTrigger class="w-24">Open the panel</PopoverTrigger>
          <PopoverContent align="start" sideOffset={gap()} class="w-fit">
            <div style={{ width: wide() ? "400px" : "200px" }}>Inside the panel</div>
          </PopoverContent>
        </Popover>
      </div>
    ));
    const el = await opened();
    expect(el.dataset.align).toBe("start");
    setWide(true);
    await vi.waitFor(() => expect(el.offsetWidth).toBeGreaterThan(400));
    await frames();
    expect(el.dataset.align).toBe("start");
    setGap(1);
    await vi.waitFor(() => expect(el.dataset.align).toBe("end"));
    expect(el.getBoundingClientRect().right).toBeCloseTo(
      trigger().getBoundingClientRect().right,
      0,
    );
  });

  it("keeps the start where both ends would run past an edge and the start runs past less", async () => {
    await page.viewport(300, 800);
    placed({ align: "start" }, { left: "80px", top: "100px" });
    const el = await opened();
    expect(el.dataset.align).toBe("start");
  });

  it("keeps the end where both ends would run past an edge and the end runs past less", async () => {
    await page.viewport(300, 800);
    placed({ align: "end" }, { left: "120px", top: "100px" });
    const el = await opened();
    expect(el.dataset.align).toBe("end");
  });

  it("flips its alignment down the side it opens on, too", async () => {
    render(() => (
      <div style={{ position: "absolute", left: "100px", bottom: "40px" }}>
        <Popover>
          <PopoverTrigger>Open the panel</PopoverTrigger>
          <PopoverContent side="right" align="start" class="h-40">
            Inside the panel
          </PopoverContent>
        </Popover>
      </div>
    ));
    const el = await opened();
    expect(el.dataset.align).toBe("end");
    expect(el.getBoundingClientRect().bottom).toBeCloseTo(
      trigger().getBoundingClientRect().bottom,
      0,
    );
  });

  it("keeps the alignment it is given with flipAlign off, slid inside the window's edge", async () => {
    render(() => (
      <div style={{ position: "absolute", right: "20px", top: "100px" }}>
        <Popover>
          <PopoverTrigger class="w-24">Open the panel</PopoverTrigger>
          <PopoverContent align="start" flipAlign={false}>
            Inside the panel
          </PopoverContent>
        </Popover>
      </div>
    ));
    const el = await opened();
    expect(el.dataset.align).toBe("start");
    const box = el.getBoundingClientRect();
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    expect(box.left).toBeLessThan(trigger().getBoundingClientRect().left - 1);
    expect(el.hasAttribute("flipalign")).toBe(false);
  });

  it("sits against the anchor it is given, with no trigger", async () => {
    const [open, setOpen] = createSignal(false);
    let anchor!: HTMLSpanElement;
    render(() => (
      <>
        <span ref={anchor} style={{ position: "absolute", left: "400px", top: "200px" }}>
          Anchor
        </span>
        <button type="button" onClick={() => setOpen(true)}>
          Open the panel
        </button>
        <Popover open={open()} onOpenChange={setOpen}>
          <PopoverContent anchor={anchor} aria-label="Anchored">
            Inside the panel
          </PopoverContent>
        </Popover>
      </>
    ));
    await userEvent.click(trigger());
    const el = await vi.waitFor(() => screen.getByRole("dialog", { name: "Anchored" }));
    await vi.waitFor(() =>
      expect(el.getBoundingClientRect().top).toBeCloseTo(anchor.getBoundingClientRect().bottom, 0),
    );
  });
});

describe("closing from outside", () => {
  it("hands the press and its reason to onOpenChange, so a caller can keep it open", async () => {
    const [open, setOpen] = createSignal(false);
    let head!: HTMLButtonElement;
    render(() => (
      <>
        <button type="button" ref={head} onClick={() => setOpen((now) => !now)}>
          Head
        </button>
        <button type="button">Elsewhere</button>
        <Popover
          open={open()}
          onOpenChange={(next, details) => {
            if (
              !next &&
              details.reason === "outside-press" &&
              head.contains(details.event?.target as Node)
            )
              return;
            setOpen(next);
          }}
        >
          <PopoverContent anchor={head} aria-label="Head's panel">
            Inside the panel
          </PopoverContent>
        </Popover>
      </>
    ));
    await userEvent.click(head);
    await vi.waitFor(() => expect(panel()).not.toBeNull());
    await userEvent.click(head);
    await gone();
    expect(open()).toBe(false);
    await userEvent.click(head);
    await vi.waitFor(() => expect(panel()).not.toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Elsewhere" }));
    await gone();
    expect(open()).toBe(false);
  });
});

describe("a caller's own motion", () => {
  let sheet: HTMLStyleElement | undefined;
  afterEach(() => {
    sheet?.remove();
    sheet = undefined;
  });
  function style(css: string) {
    sheet = document.createElement("style");
    sheet.textContent = `@layer utilities { ${css} }`;
    document.head.append(sheet);
  }

  it("runs the caller's entry and corner in place of the house's, and leaves in one frame with no exit of its own", async () => {
    style(`
      @keyframes caller-in { from { opacity: 0.5; } }
      .caller-pop { transform-origin: 3px 5px; }
      .caller-pop[data-open] { animation: caller-in 150ms linear; }
    `);
    render(() => (
      <Popover>
        <PopoverTrigger>Open the panel</PopoverTrigger>
        <PopoverContent motion="caller-pop" align="start">
          Inside the panel
        </PopoverContent>
      </Popover>
    ));
    await userEvent.click(trigger());
    const el = await vi.waitFor(() => {
      const found = panel();
      if (!found) throw new Error("no panel");
      return found;
    });
    expect(getComputedStyle(el).animationName).toBe("caller-in");
    expect(getComputedStyle(el).transformOrigin).toBe("3px 5px");
    expect(el.hasAttribute("motion")).toBe(false);
    await Promise.all(el.getAnimations().map((a) => a.finished));

    await userEvent.keyboard("{Escape}");
    await new Promise(requestAnimationFrame);
    expect(el.isConnected).toBe(false);
  });

  it("stays drawn through the caller's own exit, with no house exit beside it", async () => {
    style(`
      .caller-drop { transition: opacity 300ms linear; }
      .caller-drop[data-ending-style] { opacity: 0; }
    `);
    render(() => (
      <Popover>
        <PopoverTrigger>Open the panel</PopoverTrigger>
        <PopoverContent motion="caller-drop">Inside the panel</PopoverContent>
      </Popover>
    ));
    const el = await opened();
    const closed = performance.now();
    await userEvent.keyboard("{Escape}");
    await new Promise(requestAnimationFrame);
    expect(el.isConnected).toBe(true);
    expect(getComputedStyle(el).animationName).toBe("none");
    await vi.waitFor(() => expect(el.isConnected).toBe(false), { timeout: 2000, interval: 10 });
    expect(performance.now() - closed).toBeGreaterThan(250);
  });
});

describe("the accent look", () => {
  it("floats on the app's own --elev-2, else the contract's --ui-elev-2, and takes its text size and wrapping from where it is written", async () => {
    const [own, setOwn] = createSignal(true);
    render(() => (
      <div
        style={{
          "font-size": "20px",
          "overflow-wrap": "anywhere",
          ...(own() ? { "--elev-2": "0 0 0 3px rgb(255, 0, 0)" } : {}),
        }}
      >
        <Popover>
          <PopoverTrigger>Open the panel</PopoverTrigger>
          <PopoverContent variant="accent" container={null}>
            Inside the panel
          </PopoverContent>
        </Popover>
      </div>
    ));
    const el = await opened();
    const style = getComputedStyle(el);
    expect(style.boxShadow).toMatch(/rgb\(255, 0, 0\) 0px 0px 0px 3px$/);
    expect(style.fontSize).toBe("20px");
    expect(style.overflowWrap).toBe("anywhere");
    expect(el.hasAttribute("variant")).toBe(false);
    setOwn(false);
    await frames();
    expect(getComputedStyle(el).boxShadow).toMatch(/rgba\(0, 0, 0, 0\.12\) 0px 8px 24px 0px$/);
  });

  it("keeps the house look by default: its own size, wrapping and shadow", async () => {
    render(() => (
      <div style={{ "font-size": "20px", "overflow-wrap": "anywhere" }}>
        <Popover>
          <PopoverTrigger>Open the panel</PopoverTrigger>
          <PopoverContent container={null}>Inside the panel</PopoverContent>
        </Popover>
      </div>
    ));
    const style = getComputedStyle(await opened());
    expect(style.fontSize).not.toBe("20px");
    expect(style.overflowWrap).toBe("break-word");
  });

  it("pads 12px with padding loose", async () => {
    render(() => (
      <Popover>
        <PopoverTrigger>Open the panel</PopoverTrigger>
        <PopoverContent padding="loose">Inside the panel</PopoverContent>
      </Popover>
    ));
    expect(getComputedStyle(await opened()).padding).toBe("12px");
  });
});

describe("modal", () => {
  it("keeps Tab inside the panel with modal trap-focus, and leaves the page free to scroll", async () => {
    render(() => (
      <>
        <Popover modal="trap-focus">
          <PopoverTrigger>Open the panel</PopoverTrigger>
          <PopoverContent initialFocus="content">
            <button type="button">First</button>
            <button type="button">Last</button>
          </PopoverContent>
        </Popover>
        <button type="button">After</button>
      </>
    ));
    await opened();
    const first = screen.getByRole("button", { name: "First" });
    const last = screen.getByRole("button", { name: "Last" });
    last.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(first);
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(last);
    expect(panel()).not.toBeNull();
    for (const el of [document.documentElement, document.body]) {
      expect(getComputedStyle(el).overflow).not.toBe("hidden");
    }
  });
});

describe("title and description", () => {
  it("is named by its PopoverTitle and described by its PopoverDescription", async () => {
    render(() => (
      <Popover>
        <PopoverTrigger>Open the panel</PopoverTrigger>
        <PopoverContent>
          <PopoverTitle render={(attrs) => <p {...attrs} />}>Set the time</PopoverTitle>
          <PopoverDescription>For the ceremony</PopoverDescription>
        </PopoverContent>
      </Popover>
    ));
    await opened();
    const dialog = screen.getByRole("dialog", { name: "Set the time" });
    const described = dialog.getAttribute("aria-describedby");
    expect(described && document.getElementById(described)?.textContent).toBe("For the ceremony");
    expect(screen.getByText("Set the time").tagName).toBe("P");
  });
});

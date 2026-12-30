import { render, screen } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle } from "../src/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../src/ui/dropdown-menu";
import { InfoPopover } from "../src/ui/info-popover";
import { Popover, PopoverContent, PopoverTrigger } from "../src/ui/popover";
import { Tooltip } from "../src/ui/tooltip";
import { emulateMedia, frames, wait } from "./test-support/motion";

import "./test-support/tailwind.css";

const shot = (name: string) => `__screenshots__/dialog.browser.test.tsx/${name}.png`;

function finishTimed() {
  for (const animation of document.getAnimations()) {
    if (animation.timeline instanceof DocumentTimeline) animation.finish();
  }
}

async function shown(name?: string) {
  const panel = await vi.waitFor(() => {
    const el = screen.getByRole("dialog", name === undefined ? undefined : { name });
    if (el.hasAttribute("data-starting-style")) throw new Error("its entry has not started");
    return el;
  });
  finishTimed();
  return panel;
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
  const panel = await shown();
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
    await shown();
    const title = screen.getByRole("heading", { name: "Switch profile" });
    await page.screenshot({
      path: "__screenshots__/dialog.browser.test.tsx/title-500.png",
      element: screen.getByRole("dialog"),
    });
    expect(getComputedStyle(title).fontWeight).toBe("500");
  });
});

describe("DialogContent's ref", () => {
  it("reaches every function in a nested list, with no untracked read", async () => {
    const warned = vi.spyOn(console, "warn");
    onTestFinished(() => warned.mockRestore());
    const first = vi.fn();
    const second = vi.fn();
    const [attrs] = createSignal({ ref: [[first], undefined, second] });
    render(() => (
      <Dialog defaultOpen>
        <DialogContent {...attrs()}>
          <DialogTitle>Share event</DialogTitle>
        </DialogContent>
      </Dialog>
    ));
    const panel = await shown();
    expect(first.mock.calls).toEqual([[panel]]);
    expect(second.mock.calls).toEqual([[panel]]);
    const untracked = warned.mock.calls.filter(([text]) =>
      String(text).includes("[STRICT_READ_UNTRACKED]"),
    );
    expect(untracked).toEqual([]);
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

describe("the scrim", () => {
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

const box = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

function hits(el: Element): boolean {
  const { x, y } = box(el);
  const hit = document.elementFromPoint(x, y);
  return hit !== null && (hit === el || el.contains(hit));
}

const inert = (el: Element) => el.closest("[inert]") !== null;

describe("panels opened from inside it", () => {
  it("draw above it in <body>, take a press, and leave it open", async () => {
    const [open, setOpen] = createSignal(true);
    const pressed = vi.fn();
    const chosen = vi.fn();
    render(() => (
      <Dialog open={open()} onOpenChange={setOpen}>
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
          <InfoPopover label="About the handle" body="Your handle is public." />
          <p>
            <Tooltip text="Recorded by a host">
              <span>Host-entered</span>
            </Tooltip>
          </p>
          <DropdownMenu>
            <DropdownMenuTrigger>More</DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={chosen}>Rename</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </DialogContent>
      </Dialog>
    ));
    const dialog = await shown("Sign up");

    await userEvent.click(screen.getByRole("button", { name: "Open the panel" }));
    const inside = await screen.findByRole("button", { name: "Inside the panel" });
    finishTimed();
    await frames();
    const popover = inside.closest<HTMLElement>('[data-slot="popover-content"]')!;
    expect(popover.parentElement).toBe(document.body);
    expect(dialog.contains(popover)).toBe(false);
    expect(inert(popover)).toBe(false);
    expect(hits(inside)).toBe(true);
    await userEvent.click(inside);
    expect(pressed).toHaveBeenCalledTimes(1);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(inside.isConnected).toBe(false), { timeout: 2000 });
    expect(open()).toBe(true);

    await userEvent.click(screen.getByRole("button", { name: "About the handle" }));
    const info = await screen.findByText("Your handle is public.");
    finishTimed();
    await frames();
    expect(dialog.contains(info)).toBe(false);
    expect(inert(info)).toBe(false);
    expect(hits(info)).toBe(true);
    await userEvent.click(info);
    expect(open()).toBe(true);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(info.isConnected).toBe(false), { timeout: 2000 });

    await userEvent.click(screen.getByRole("button", { name: "More" }));
    const row = await screen.findByRole("menuitem", { name: "Rename" });
    finishTimed();
    await frames();
    expect(dialog.contains(row)).toBe(false);
    expect(inert(row)).toBe(false);
    expect(hits(row)).toBe(true);
    await userEvent.click(row);
    expect(chosen).toHaveBeenCalledTimes(1);
    expect(open()).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    const again = await screen.findByRole("menuitem", { name: "Rename" });
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(again.isConnected).toBe(false), { timeout: 2000 });
    expect(open()).toBe(true);

    await userEvent.hover(screen.getByText("Host-entered"));
    const tip = await vi.waitFor(() => {
      const el = document.querySelector<HTMLElement>('[role="tooltip"]');
      if (!el) throw new Error("no tip");
      return el;
    });
    finishTimed();
    await frames();
    expect(dialog.contains(tip)).toBe(false);
    expect(inert(tip)).toBe(false);
    expect(hits(tip)).toBe(true);
    await page.screenshot({ path: shot("panels-inside") });
    expect(open()).toBe(true);
  });
});

describe("handing over to another dialog", () => {
  it("gives the next dialog focus when it opens as the first closes, and it is not inert", async () => {
    const [first, setFirst] = createSignal(false);
    const [second, setSecond] = createSignal(false);
    let opener: HTMLButtonElement | undefined;
    render(() => (
      <>
        <button ref={opener} type="button" onClick={() => setFirst(true)}>
          Generate
        </button>
        <Dialog open={first()} onOpenChange={setFirst}>
          <DialogContent>
            <DialogTitle>Generate a new set?</DialogTitle>
            <button
              type="button"
              onClick={() => {
                setFirst(false);
                setSecond(true);
              }}
            >
              Continue
            </button>
          </DialogContent>
        </Dialog>
        <Dialog open={second()} onOpenChange={setSecond}>
          <DialogContent finalFocus={() => opener ?? null}>
            <DialogTitle>Confirm it is you</DialogTitle>
            <button type="button">Use a passkey</button>
            <DialogClose>Cancel</DialogClose>
          </DialogContent>
        </Dialog>
      </>
    ));
    const generate = screen.getByRole("button", { name: "Generate" });
    await userEvent.click(generate);
    await screen.findByRole("dialog", { name: "Generate a new set?" });
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    const next = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await vi.waitFor(() => expect(next.contains(document.activeElement)).toBe(true));
    await vi.waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Generate a new set?" })).toBeNull(),
    );
    await wait(100);
    expect(next.contains(document.activeElement)).toBe(true);
    expect(inert(next)).toBe(false);
    finishTimed();
    const passkey = screen.getByRole("button", { name: "Use a passkey" });
    expect(hits(passkey)).toBe(true);
    await page.screenshot({ path: shot("hand-over") });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 2000 });
    expect(document.activeElement).toBe(generate);
  });
});

describe("a dialog opened from a menu", () => {
  it("gives focus back to the menu's trigger through finalFocus, after the menu has closed", async () => {
    const [open, setOpen] = createSignal(false);
    let menuTrigger: HTMLElement | undefined;
    render(() => (
      <>
        <DropdownMenu>
          <DropdownMenuTrigger ref={(el: HTMLElement) => (menuTrigger = el)}>
            Account
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => setOpen(true)}>Create a profile</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <button type="button">Neighbour</button>
        <Dialog open={open()} onOpenChange={setOpen}>
          <DialogContent finalFocus={() => menuTrigger ?? null}>
            <DialogTitle>New profile</DialogTitle>
            <DialogClose>Cancel</DialogClose>
          </DialogContent>
        </Dialog>
      </>
    ));
    await userEvent.click(screen.getByRole("button", { name: "Account" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Create a profile" }));
    await screen.findByRole("dialog", { name: "New profile" });
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull(), { timeout: 2000 });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(menuTrigger), { timeout: 2000 });
  });

  it("holds focus inside the dialog an accent menu's row opened, then gives it back to the trigger", async () => {
    const [open, setOpen] = createSignal(false);
    let menuTrigger: HTMLElement | undefined;
    let closed!: () => void;
    const menuClosed = new Promise<void>((resolve) => (closed = resolve));
    render(() => (
      <>
        <DropdownMenu onOpenChangeComplete={(opened) => !opened && closed()}>
          <DropdownMenuTrigger ref={(el: HTMLElement) => (menuTrigger = el)}>
            Account
          </DropdownMenuTrigger>
          <DropdownMenuContent variant="accent">
            <DropdownMenuItem onSelect={() => setOpen(true)}>Create a profile</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <button type="button">Neighbour</button>
        <Dialog open={open()} onOpenChange={setOpen}>
          <DialogContent finalFocus={() => menuTrigger ?? null}>
            <DialogTitle>New profile</DialogTitle>
            <DialogClose>Cancel</DialogClose>
          </DialogContent>
        </Dialog>
      </>
    ));
    await userEvent.click(screen.getByRole("button", { name: "Account" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Create a profile" }));
    await screen.findByRole("dialog", { name: "New profile" });
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull(), { timeout: 2000 });
    await menuClosed;
    expect(
      screen.getByRole("dialog", { name: "New profile" }).contains(document.activeElement),
    ).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(menuTrigger), { timeout: 2000 });
  });
});

describe("while it leaves", () => {
  it("lets no press through to the page after a press on the scrim closed it", async () => {
    const behind = vi.fn();
    const [open, setOpen] = createSignal(true);
    render(() => (
      <>
        <button
          type="button"
          style={{ position: "fixed", inset: "0", width: "100%", height: "100%" }}
          onClick={behind}
        >
          Behind
        </button>
        <Dialog open={open()} onOpenChange={setOpen}>
          <DialogContent>
            <DialogTitle>Share event</DialogTitle>
          </DialogContent>
        </Dialog>
      </>
    ));
    const panel = await shown();
    await userEvent.click(panel.previousElementSibling!, { position: { x: 10, y: 10 } });
    expect(open()).toBe(false);
    expect(panel.isConnected, "it left at once").toBe(true);
    const hit = document.elementFromPoint(10, 10);
    expect(hit?.textContent).not.toBe("Behind");
    await vi.waitFor(() => expect(panel.isConnected).toBe(false), { timeout: 2000 });
    expect(behind).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Behind" }), {
      position: { x: 10, y: 10 },
    });
    expect(behind).toHaveBeenCalledTimes(1);
  });

  it.each([
    "closed by its host",
    "closed as it enters",
    "closed under reduced motion",
    "reopened as it leaves and closed again",
  ] as const)("lets presses reach the page once it has gone, %s", async (path) => {
    if (path === "closed under reduced motion") await emulateMedia({ reducedMotion: "reduce" });
    const behind = vi.fn();
    const [open, setOpen] = createSignal(true);
    render(() => (
      <>
        <button
          type="button"
          style={{ position: "fixed", inset: "0", width: "100%", height: "100%" }}
          onClick={behind}
        >
          Behind
        </button>
        <Dialog open={open()} onOpenChange={setOpen}>
          <DialogContent>
            <DialogTitle>Share event</DialogTitle>
          </DialogContent>
        </Dialog>
      </>
    ));
    if (path === "closed as it enters") {
      const panel = await vi.waitFor(() => screen.getByRole("dialog"), { interval: 1 });
      if (!panel.hasAttribute("data-starting-style")) {
        throw new Error("its entry had already started");
      }
    } else {
      await shown();
    }
    if (path === "reopened as it leaves and closed again") {
      setOpen(false);
      await frames();
      setOpen(true);
      await shown();
    }
    setOpen(false);
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 2000 });
    await frames();
    expect(document.querySelector("[data-dialog-shield]")).toBeNull();
    expect(document.elementFromPoint(10, 10)?.textContent).toBe("Behind");
    await userEvent.click(screen.getByRole("button", { name: "Behind" }), {
      position: { x: 10, y: 10 },
    });
    expect(behind).toHaveBeenCalledTimes(1);
  });

  it("leaves on its own exit when a transition inside it starts as it closes", async () => {
    const slow = document.createElement("style");
    slow.textContent = "@layer utilities { [data-slow-fade] { transition: opacity 3s linear; } }";
    document.head.append(slow);
    onTestFinished(() => slow.remove());
    const [open, setOpen] = createSignal(true);
    const [faded, setFaded] = createSignal(false);
    render(() => (
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>Share event</DialogTitle>
          <p data-slow-fade="" style={{ opacity: faded() ? "0" : "1" }}>
            Pick where to send it.
          </p>
        </DialogContent>
      </Dialog>
    ));
    const panel = await shown();
    const closedAt = performance.now();
    setOpen(false);
    setFaded(true);
    await vi.waitFor(() => expect(panel.isConnected).toBe(false), { timeout: 2500 });
    expect(performance.now() - closedAt).toBeLessThan(1000);
  });
});

describe("refusing to be dismissed", () => {
  it("keeps it open on Escape and a press outside, and says so through onDismissAttempt", async () => {
    const attempts: string[] = [];
    const [open, setOpen] = createSignal(true);
    render(() => (
      <Dialog
        open={open()}
        onOpenChange={setOpen}
        dismissible={false}
        onDismissAttempt={(details) => attempts.push(details.reason)}
      >
        <DialogContent>
          <DialogTitle>Save your codes</DialogTitle>
          <DialogClose>Done</DialogClose>
        </DialogContent>
      </Dialog>
    ));
    const panel = await shown();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(panel.previousElementSibling!, { position: { x: 10, y: 10 } });
    await wait(100);
    expect(open()).toBe(true);
    expect(attempts).toEqual(["escape-key", "outside-press"]);
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(open()).toBe(false);
  });
});

describe("toasts", () => {
  it("stay announced while it is open, and its scrim paints over them", async () => {
    const toaster = document.createElement("div");
    toaster.className = "ui-toaster";
    toaster.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:9999";
    document.body.append(toaster);
    onTestFinished(() => toaster.remove());
    render(() => (
      <>
        <button type="button">Behind</button>
        <Dialog defaultOpen>
          <DialogContent>
            <DialogTitle>Share event</DialogTitle>
          </DialogContent>
        </Dialog>
      </>
    ));
    const panel = await shown();
    await frames();
    const added = document.createElement("div");
    added.setAttribute("role", "status");
    added.textContent = "Link copied";
    toaster.append(added);
    await frames();
    expect(inert(screen.getByRole("button", { name: "Behind", hidden: true }))).toBe(true);
    expect(inert(added)).toBe(false);
    expect(added.closest('[aria-hidden="true"]')).toBeNull();
    expect(document.elementFromPoint(box(added).x, box(added).y)).toBe(
      panel.previousElementSibling,
    );
    await page.screenshot({ path: shot("toast-under-scrim") });
  });
});

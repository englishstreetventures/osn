import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cdp, userEvent } from "vitest/browser";

import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "../src/ui/dialog";
import { Modal } from "../src/ui/modal";
import { Popover, PopoverContent, PopoverTrigger } from "../src/ui/popover";
import { Tooltip } from "../src/ui/tooltip";
import { emulateMedia, frames, movePointer, wait } from "./test-support/motion";

import "./test-support/tailwind.css";

const TEXT = "Recorded by a host from a phone call";

const COOL = 450;

interface AXNode {
  ignored: boolean;
  role?: { value: string };
  name?: { value: string };
  description?: { value: string };
}

interface Frame {
  frame: { id: string; url: string };
  childFrames?: Frame[];
}

async function accessibilityTree(): Promise<AXNode[]> {
  const session = cdp();
  const { frameTree } = (await session.send("Page.getFrameTree")) as { frameTree: Frame };
  const find = (node: Frame): Frame | undefined =>
    node.frame.url === location.href ? node : node.childFrames?.map(find).find(Boolean);
  const own = find(frameTree);
  if (!own) throw new Error(`no frame at ${location.href}`);
  const { nodes } = (await session.send("Accessibility.getFullAXTree", {
    frameId: own.frame.id,
  })) as { nodes: AXNode[] };
  return nodes;
}

function handedOver(nodes: AXNode[], explanation: string) {
  const texts = nodes.filter(
    (node) =>
      !node.ignored && node.role?.value === "StaticText" && node.name?.value === explanation,
  );
  const described = nodes.filter(
    (node) => !node.ignored && node.description?.value === explanation,
  );
  return {
    texts: texts.length,
    described: described.map((node) => `${node.role?.value}: ${node.name?.value}`),
  };
}

const panel = () => document.querySelector<HTMLElement>('[role="tooltip"]');

const badge = () => screen.getByRole("button", { name: /^Host-entered$/i });

async function opened(): Promise<HTMLElement> {
  return vi.waitFor(
    () => {
      const found = panel();
      if (!found) throw new Error("no panel");
      return found;
    },
    { timeout: 3000, interval: 5 },
  );
}

async function closed() {
  await vi.waitFor(() => expect(panel()).toBeNull(), { timeout: 2000, interval: 5 });
}

function mount() {
  return render(() => (
    <div style={{ padding: "80px 40px" }}>
      <button type="button">Before</button>
      <p class="uppercase">
        Guest{" "}
        <Tooltip text={TEXT}>
          <span>Host-entered</span>
        </Tooltip>
      </p>
      <button type="button">Away</button>
    </div>
  ));
}

async function tabToBadge() {
  screen.getByRole("button", { name: "Before" }).focus();
  await userEvent.tab();
  expect(document.activeElement).toBe(badge());
}

afterEach(async () => {
  if (panel()) {
    await userEvent.hover(document.body, { position: { x: 1, y: 1 } });
    (document.activeElement as HTMLElement | null)?.blur();
    await closed();
  }
  cleanup();
  await emulateMedia({ reducedMotion: "no-preference", forcedColors: "none" });
  await wait(COOL);
});

describe("Tooltip, from the keyboard", () => {
  it("is a tab stop named by its own words, and Tab moves on past the tip, which takes no focus", async () => {
    mount();
    await tabToBadge();
    const tip = await opened();
    expect(tip.hasAttribute("tabindex")).toBe(false);
    await userEvent.tab();
    const away = screen.getByRole("button", { name: "Away" });
    expect(document.activeElement).toBe(away);
    await userEvent.hover(screen.getByText("Host-entered"));
    const again = await opened();
    expect(document.activeElement).toBe(away);
    await userEvent.tab();
    expect(again.isConnected).toBe(true);
    expect(again.contains(document.activeElement)).toBe(false);
  });

  it("shows the tip at once and still on keyboard focus, above the trigger and in view", async () => {
    mount();
    await tabToBadge();
    const tip = await opened();
    await frames();
    expect(tip.textContent).toBe(TEXT);
    expect(tip.hasAttribute("data-instant")).toBe(true);
    expect(tip.getAnimations()).toHaveLength(0);
    const box = tip.getBoundingClientRect();
    expect(box.bottom).toBeLessThanOrEqual(badge().getBoundingClientRect().top);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(document.activeElement).toBe(badge());
  });

  it("describes its trigger once, as written inside an uppercase run, closed and open", async () => {
    mount();
    const closedTree = handedOver(await accessibilityTree(), TEXT);
    expect(closedTree).toEqual({ texts: 0, described: ["button: HOST-ENTERED"] });
    const upper = handedOver(await accessibilityTree(), TEXT.toUpperCase());
    expect(upper).toEqual({ texts: 0, described: [] });

    await tabToBadge();
    await opened();
    const openTree = handedOver(await accessibilityTree(), TEXT);
    expect(openTree).toEqual({ texts: 0, described: ["button: HOST-ENTERED"] });
  });

  it("closes on blur, and a mouse press that focuses the trigger opens nothing", async () => {
    mount();
    await tabToBadge();
    await opened();
    await userEvent.tab();
    await closed();
    await wait(COOL);

    const shown: Node[] = [];
    const watch = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes)
          if (
            node instanceof Element &&
            (node.matches('[role="tooltip"]') || node.querySelector('[role="tooltip"]'))
          )
            shown.push(node);
    });
    watch.observe(document.body, { childList: true, subtree: true });
    await userEvent.click(screen.getByText("Host-entered"));
    expect(document.activeElement).toBe(badge());
    await wait(150);
    watch.disconnect();
    expect(panel()).toBeNull();
    expect(shown, "a panel showed between the press and the release").toEqual([]);
  });

  it("closes on a press of the trigger, from the keyboard as well", async () => {
    mount();
    await tabToBadge();
    await opened();
    await userEvent.keyboard("{Enter}");
    await closed();
    expect(document.activeElement).toBe(badge());
  });
});

describe("Tooltip and Escape", () => {
  it("closes the tip and leaves the popover it sits in open; a second Escape closes the popover", async () => {
    render(() => (
      <div style={{ padding: "160px 40px" }}>
        <Popover>
          <PopoverTrigger>Open the panel</PopoverTrigger>
          <PopoverContent>
            <Tooltip text={TEXT}>
              <span>Host-entered</span>
            </Tooltip>
          </PopoverContent>
        </Popover>
        <button type="button">Away</button>
      </div>
    ));
    const trigger = screen.getByRole("button", { name: "Open the panel" });
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    const popover = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-slot="popover-content"]');
      if (!found) throw new Error("no popover");
      return found;
    });
    await userEvent.tab();
    expect(document.activeElement).toBe(badge());
    await opened();

    await userEvent.keyboard("{Escape}");
    await closed();
    await wait(100);
    expect(popover.isConnected).toBe(true);
    expect(document.activeElement).toBe(badge());

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(popover.isConnected).toBe(false), { timeout: 2000 });
  });

  it("closes the tip and leaves a Kobalte dialog it sits in open; a second Escape closes the dialog", async () => {
    render(() => (
      <Dialog>
        <DialogTrigger>Open dialog</DialogTrigger>
        <DialogContent>
          <DialogTitle>A dialog</DialogTitle>
          <button type="button">Before</button>
          <p>
            <Tooltip text={TEXT}>
              <span>Host-entered</span>
            </Tooltip>
          </p>
        </DialogContent>
      </Dialog>
    ));
    await userEvent.click(screen.getByRole("button", { name: "Open dialog" }));
    const dialog = await screen.findByRole("dialog");
    await tabToBadge();
    await opened();

    await userEvent.keyboard("{Escape}");
    await closed();
    await wait(100);
    expect(dialog.isConnected).toBe(true);
    expect(document.activeElement).toBe(badge());

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(dialog.isConnected).toBe(false), { timeout: 2000 });
  });

  it("stays open for a press on its panel inside a Kobalte dialog, and leaves the dialog open", async () => {
    render(() => (
      <Dialog>
        <DialogTrigger>Open dialog</DialogTrigger>
        <DialogContent>
          <DialogTitle>A dialog</DialogTitle>
          <p>
            <Tooltip text={TEXT}>
              <span>Host-entered</span>
            </Tooltip>
          </p>
        </DialogContent>
      </Dialog>
    ));
    await userEvent.click(screen.getByRole("button", { name: "Open dialog" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.hover(screen.getByText("Host-entered"));
    const tip = await opened();
    await movePointer({ selector: '[role="tooltip"]', steps: 10 });
    await userEvent.click(tip);
    await wait(400);
    expect(tip.isConnected).toBe(true);
    expect(dialog.isConnected).toBe(true);
  });

  it("lets Escape go on to where the focus is when the pointer opened the tip", async () => {
    render(() => (
      <div style={{ padding: "80px 40px" }}>
        <input type="search" aria-label="Find a guest" value="Ada" />
        <p>
          <Tooltip text={TEXT}>
            <span>Host-entered</span>
          </Tooltip>
        </p>
        <button type="button">Away</button>
      </div>
    ));
    const field = screen.getByRole("searchbox", { name: "Find a guest" }) as HTMLInputElement;
    field.focus();
    await userEvent.hover(screen.getByText("Host-entered"));
    await opened();
    const prevented: boolean[] = [];
    const heard = (event: KeyboardEvent) => prevented.push(event.defaultPrevented);
    window.addEventListener("keydown", heard);
    try {
      await userEvent.keyboard("{Escape}");
    } finally {
      window.removeEventListener("keydown", heard);
    }
    await closed();
    expect(prevented).toEqual([false]);
    expect(field.value).toBe("");
    expect(document.activeElement).toBe(field);
  });

  it("closes a tip the pointer opened inside a modal dialog and leaves the dialog open", async () => {
    const [open, setOpen] = createSignal(true);
    const result = render(() => (
      <Modal open={open()} onClose={() => setOpen(false)} label="A modal">
        <button type="button">Before</button>
        <p>
          <Tooltip text={TEXT}>
            <span>Host-entered</span>
          </Tooltip>
        </p>
      </Modal>
    ));
    const dialog = result.container.querySelector("dialog")!;
    await userEvent.hover(screen.getByText("Host-entered"));
    await opened();
    await userEvent.keyboard("{Escape}");
    await closed();
    await wait(100);
    expect(open()).toBe(true);
    expect(dialog.open).toBe(true);
  });

  it("closes a tip the pointer opened inside a popover and leaves the popover open", async () => {
    render(() => (
      <div style={{ padding: "160px 40px" }}>
        <Popover>
          <PopoverTrigger>Open the panel</PopoverTrigger>
          <PopoverContent>
            <Tooltip text={TEXT}>
              <span>Host-entered</span>
            </Tooltip>
          </PopoverContent>
        </Popover>
      </div>
    ));
    screen.getByRole("button", { name: "Open the panel" }).focus();
    await userEvent.keyboard("{Enter}");
    const popover = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-slot="popover-content"]');
      if (!found) throw new Error("no popover");
      return found;
    });
    await userEvent.hover(screen.getByText("Host-entered"));
    await opened();
    await userEvent.keyboard("{Escape}");
    await closed();
    await wait(100);
    expect(popover.isConnected).toBe(true);
  });

  it("renders inside an open modal dialog, and Escape closes the tip and leaves the dialog open", async () => {
    const [open, setOpen] = createSignal(true);
    const result = render(() => (
      <Modal open={open()} onClose={() => setOpen(false)} label="A modal">
        <button type="button">Before</button>
        <p>
          <Tooltip text={TEXT}>
            <span>Host-entered</span>
          </Tooltip>
        </p>
      </Modal>
    ));
    const dialog = result.container.querySelector("dialog")!;
    await tabToBadge();
    const tip = await opened();
    expect(dialog.contains(tip)).toBe(true);

    await userEvent.keyboard("{Escape}");
    await closed();
    await wait(100);
    expect(open()).toBe(true);
    expect(dialog.open).toBe(true);
  });
});

describe("Tooltip, under the pointer", () => {
  it("grows in after the wait for a reader who has not asked for less motion", async () => {
    mount();
    await userEvent.hover(screen.getByText("Host-entered"));
    const tip = await opened();
    expect(tip.hasAttribute("data-instant")).toBe(false);
    expect(tip.getAnimations()).toHaveLength(1);
  });

  it("does not animate for a reader who asked for reduced motion", async () => {
    await emulateMedia({ reducedMotion: "reduce" });
    mount();
    await userEvent.hover(screen.getByText("Host-entered"));
    expect((await opened()).getAnimations()).toHaveLength(0);
  });

  it("stays open for a press on its panel", async () => {
    mount();
    await userEvent.hover(screen.getByText("Host-entered"));
    const tip = await opened();
    await movePointer({ selector: '[role="tooltip"]', steps: 10 });
    await userEvent.click(tip);
    await wait(150);
    expect(tip.isConnected).toBe(true);
  });

  it("wraps a long explanation at its own width under a line that clips and does not wrap", async () => {
    const long =
      "Given by the household that brought them, not by the plus-one. A host may have changed the status since; the dietary requirements are the household's.";
    render(() => (
      <div style={{ padding: "160px 40px", width: "200px" }}>
        <span class="flex overflow-hidden whitespace-nowrap uppercase">
          <Tooltip text={long}>
            <span>Household-entered</span>
          </Tooltip>
        </span>
        <button type="button">Away</button>
      </div>
    ));
    await userEvent.hover(screen.getByText("Household-entered"));
    const tip = await opened();
    const style = getComputedStyle(tip);
    expect(style.whiteSpace).toBe("normal");
    expect(style.textTransform).toBe("none");
    expect(tip.offsetWidth).toBeLessThanOrEqual(Number.parseFloat(style.maxWidth));
    expect(tip.offsetHeight).toBeGreaterThan(2 * Number.parseFloat(style.lineHeight));
    expect(tip.scrollWidth).toBeLessThanOrEqual(tip.clientWidth);
  });

  it("leaves in one frame with a transition running inside it", async () => {
    mount();
    await userEvent.hover(screen.getByText("Host-entered"));
    const tip = await opened();
    await Promise.all(tip.getAnimations().map((a) => a.finished));
    const slow = document.createElement("style");
    slow.textContent = "@layer utilities { .slow-fade { transition: opacity 10s linear; } }";
    document.head.append(slow);
    try {
      const inner = document.createElement("span");
      inner.textContent = " more";
      inner.className = "slow-fade";
      tip.append(inner);
      void getComputedStyle(inner).opacity;
      inner.style.opacity = "0.5";
      expect(inner.getAnimations().length).toBeGreaterThan(0);

      await userEvent.hover(screen.getByRole("button", { name: "Away" }));
      await new Promise(requestAnimationFrame);
      expect(tip.isConnected).toBe(false);
    } finally {
      slow.remove();
    }
  });
});

describe("Tooltip's focus ring", () => {
  const ring = () => getComputedStyle(screen.getByText("Host-entered"));

  it("draws the house outline inside the badge's own box on keyboard focus", async () => {
    mount();
    await tabToBadge();
    const style = ring();
    expect(style.outlineStyle).toBe("solid");
    expect(style.outlineWidth).toBe("2px");
    expect(style.outlineOffset).toBe("-2px");
    const probe = document.createElement("span");
    probe.style.color = "var(--ui-focus)";
    document.body.append(probe);
    expect(style.outlineColor).toBe(getComputedStyle(probe).color);
    probe.remove();
  });

  it("draws the outline on the trigger when its child is bare text", async () => {
    render(() => (
      <p>
        <button type="button">Before</button> <Tooltip text={TEXT}>Host-entered</Tooltip>
      </p>
    ));
    screen.getByRole("button", { name: "Before" }).focus();
    await userEvent.tab();
    const trigger = document.activeElement as HTMLElement;
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger).not.toBe(screen.getByRole("button", { name: "Before" }));
    const style = getComputedStyle(trigger);
    expect(style.outlineStyle).toBe("solid");
    expect(style.outlineWidth).toBe("2px");
    expect(style.outlineOffset).toBe("-2px");
  });

  it("draws none on a mouse press", async () => {
    mount();
    await userEvent.click(screen.getByText("Host-entered"));
    expect(document.activeElement).toBe(badge());
    expect(ring().outlineStyle).toBe("none");
  });

  it("still draws an outline in a contrast theme", async () => {
    await emulateMedia({ forcedColors: "active" });
    mount();
    await tabToBadge();
    expect(ring().outlineStyle).toBe("solid");
    expect(ring().outlineWidth).toBe("2px");
  });
});

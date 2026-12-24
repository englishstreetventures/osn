import type { JSX } from "@solidjs/web";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import TaskHolders from "../../src/components/TaskHolders";
import type { HostSeat } from "../../src/lib/hosts-store";

const seat = (key: string, role: HostSeat["role"]): HostSeat => ({
  hostId: `whost_${key}`,
  osnProfileId: `usr_${key}`,
  handle: key,
  role,
});
const SEATS = [seat("ana", "owner"), seat("ben", "editor"), seat("cat", "viewer")];

const frame = () => new Promise<number>((done) => requestAnimationFrame(done));

function holders(left?: number) {
  const place: JSX.CSSProperties =
    left === undefined
      ? { padding: "16px", display: "flex", "justify-content": "flex-end" }
      : { position: "fixed", top: "100px", left: `${left}px`, display: "flex" };
  render(() => (
    <div style={place}>
      <TaskHolders
        title="Book the venue"
        open={true}
        holders={[]}
        canAssign={true}
        seats={SEATS}
        seatsFailed={false}
        viewerHostId="whost_ana"
        holds={() => false}
        busy={false}
        onOpen={() => {}}
        onToggle={() => {}}
      />
    </div>
  ));
  return screen.getByRole("button", { name: "Assign people to Book the venue" });
}

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({ forcedColors: "none" });
});

function spot() {
  const away = document.createElement("div");
  away.style.cssText = "position: fixed; left: 0; bottom: 0; width: 40px; height: 40px";
  document.body.append(away);
  return away;
}

function paint(property: "border-top-color" | "color", value: string) {
  const probe = document.createElement("span");
  probe.style.setProperty("border-top-style", "solid");
  probe.style.setProperty(property, value);
  document.body.append(probe);
  const painted = getComputedStyle(probe).getPropertyValue(property);
  probe.remove();
  return painted;
}

async function focusUntilGone(dialog: HTMLElement) {
  const focused: (Element | null)[] = [document.activeElement];
  while (dialog.isConnected && focused.length < 120) {
    await frame();
    focused.push(document.activeElement);
  }
  return focused;
}

describe("the assign popover's focus", () => {
  for (const [how, key] of [
    ["Enter", "{Enter}"],
    ["Space", " "],
    ["a click", null],
  ] as const) {
    it(`moves the focus into the panel on open and back to the trigger on Escape — opened by ${how}`, async () => {
      await page.viewport(1280, 800);
      const trigger = holders();
      if (key) {
        trigger.focus();
        await userEvent.keyboard(key);
      } else {
        await userEvent.click(trigger);
      }
      const dialog = await screen.findByRole("dialog", { name: "Assign people" });
      expect(dialog.hasAttribute("data-instant")).toBe(key !== null);
      await waitFor(() => expect(document.activeElement).toBe(dialog));
      expect(within(dialog).getAllByRole("option")).toHaveLength(3);

      await userEvent.keyboard("{Escape}");
      const focused = await focusUntilGone(dialog);
      expect(dialog.isConnected).toBe(false);
      expect(focused.includes(document.body)).toBe(false);
      expect(document.activeElement).toBe(trigger);
    });
  }
});

describe("the assign popover, pressed outside", () => {
  it("closes on a press on nothing that takes focus, and hands the focus back to its trigger", async () => {
    await page.viewport(1280, 800);
    const trigger = holders();
    const away = spot();
    await userEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Assign people" });
    await waitFor(() => expect(document.activeElement).toBe(dialog));

    await userEvent.click(away);
    const focused = await focusUntilGone(dialog);
    away.remove();
    expect(dialog.isConnected).toBe(false);
    expect(focused.includes(document.body)).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });
});

describe("the assign trigger while its popover is open", () => {
  it("turns its + gold, and back once the popover closes", async () => {
    await page.viewport(1280, 800);
    const trigger = holders(600);
    const away = spot();
    await userEvent.hover(away);
    away.remove();
    const plus = trigger.querySelector<HTMLElement>("[data-assign-plus]")!;
    const look = () => [getComputedStyle(plus).borderTopColor, getComputedStyle(plus).color];
    const rest = [
      paint("border-top-color", "var(--border-strong)"),
      paint("color", "var(--text-muted)"),
    ];
    const open = [paint("border-top-color", "var(--gold-mark)"), paint("color", "var(--gold-ink)")];
    expect(open).not.toEqual(rest);
    expect(look()).toEqual(rest);

    trigger.focus();
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Assign people" });
    await waitFor(() => expect(look()).toEqual(open));

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(dialog.isConnected).toBe(false));
    await waitFor(() => expect(look()).toEqual(rest));
  });
});

describe("the assign panel in a contrast theme", () => {
  it("draws a focus outline once the keyboard has opened it", async () => {
    await page.viewport(1280, 800);
    await commands.emulateMedia({ forcedColors: "active" });
    const trigger = holders();
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Assign people" });
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    const style = getComputedStyle(dialog);
    expect(style.outlineStyle).toBe("solid");
    expect(Number.parseFloat(style.outlineWidth)).toBeGreaterThanOrEqual(2);
  });
});

describe("which end of its trigger the assign popover hangs from", () => {
  async function opened(viewport: number, left: number) {
    await page.viewport(viewport, 800);
    await userEvent.click(holders(left));
    const dialog = await screen.findByRole("dialog", { name: "Assign people" });
    await waitFor(() => expect(within(dialog).getAllByRole("option")).toHaveLength(3));
    await Promise.all(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
    const [x] = getComputedStyle(dialog).transformOrigin.split(" ").map(Number.parseFloat);
    return { align: dialog.getAttribute("data-align"), x, width: dialog.offsetWidth };
  }

  it("hangs from the trigger's end where that end leaves it exactly 8px from the window's edge", async () => {
    await page.viewport(1280, 800);
    const size = holders(0).getBoundingClientRect().width;
    cleanup();
    const { align, x, width } = await opened(1280, 288 + 8 - size);
    expect(
      screen
        .getByRole("button", { name: "Assign people to Book the venue" })
        .getBoundingClientRect().right,
    ).toBe(296);
    expect(width).toBe(288);
    expect(align).toBe("end");
    expect(x).toBeCloseTo(width, 0);
  });

  it("hangs from the trigger's end where either end would leave it whole", async () => {
    const { align, x, width } = await opened(1280, 600);
    expect(align).toBe("end");
    expect(x).toBeCloseTo(width, 0);
  });

  it("sits in the page right after its trigger, where a screen reader reads it next", async () => {
    const trigger = holders(600);
    await userEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Assign people" });

    expect(trigger.closest("body > div")!.contains(dialog)).toBe(true);
    expect(trigger.compareDocumentPosition(dialog) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("hangs from the trigger's start in a narrow window, where that spills it less far off the page", async () => {
    const { align, x } = await opened(320, 32);
    expect(align).toBe("start");
    expect(x).toBe(0);
  });

  it("hangs from the trigger's end in a narrow window, where that spills it less far off the page", async () => {
    const { align, x, width } = await opened(320, 250);
    expect(align).toBe("end");
    expect(x).toBeCloseTo(width, 0);
  });
});

describe("the lit person on the assign popover", () => {
  async function lit() {
    await userEvent.click(holders());
    const dialog = await screen.findByRole("dialog", { name: "Assign people" });
    await userEvent.keyboard("{ArrowDown}");
    const options = within(dialog).getAllByRole("option");
    await waitFor(() =>
      expect(within(dialog).getByRole("listbox").getAttribute("aria-activedescendant")).toBe(
        options[0]!.id,
      ),
    );
    return options;
  }

  it("is lit at once under the keys, and fades only under the pointer", async () => {
    await page.viewport(1280, 800);
    const options = await lit();
    const fades = (el: Element) =>
      getComputedStyle(el)
        .transitionDuration.split(",")
        .some((t) => Number.parseFloat(t) > 0);
    expect(options.map(fades)).toEqual([false, false, false]);
    await userEvent.hover(options[2]!);
    await waitFor(() => expect(fades(options[2]!)).toBe(true));
  });

  it("is outlined in a contrast theme", async () => {
    await page.viewport(1280, 800);
    await commands.emulateMedia({ forcedColors: "active" });
    const options = await lit();
    expect(options.map((el) => getComputedStyle(el).outlineStyle)).toEqual([
      "solid",
      "none",
      "none",
    ]);
  });
});

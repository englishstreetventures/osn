import type { JSX } from "@solidjs/web";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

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

afterEach(() => {
  cleanup();
});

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
      const focused: (Element | null)[] = [document.activeElement];
      while (dialog.isConnected && focused.length < 120) {
        await frame();
        focused.push(document.activeElement);
      }
      expect(dialog.isConnected).toBe(false);
      expect(focused.includes(document.body)).toBe(false);
      expect(document.activeElement).toBe(trigger);
    });
  }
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

  it("hangs from the trigger's end where either end would leave it whole", async () => {
    const { align, x, width } = await opened(1280, 600);
    expect(align).toBe("end");
    expect(x).toBeCloseTo(width, 0);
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

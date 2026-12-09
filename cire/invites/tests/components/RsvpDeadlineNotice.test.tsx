import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";

import { RSVP_NOTICE_ID, type RsvpDeadlineState } from "../../src/components/rsvp-deadline";
import { RsvpDeadlineNotice } from "../../src/components/RsvpDeadlineNotice";
import type { RsvpDeadline } from "../../src/components/types";

const deadline: RsvpDeadline = {
  date: "2026-09-01",
  timezone: "Australia/Sydney",
  closesAt: "2026-09-01T13:59:59.999Z",
  closed: false,
};

afterEach(cleanup);

function notice(
  state: RsvpDeadlineState | null,
  over: { variant?: "notice" | "panel"; announce?: boolean; id?: string; class?: string } = {},
) {
  const { container } = render(() => (
    <RsvpDeadlineNotice
      deadline={deadline}
      state={state}
      variant={over.variant ?? "notice"}
      announce={over.announce}
      id={over.id}
      class={over.class}
    />
  ));
  return container.querySelector("p");
}

describe("RsvpDeadlineNotice", () => {
  it("draws nothing for a wedding with no deadline", () => {
    const { container } = render(() => (
      <RsvpDeadlineNotice deadline={null} state={null} variant="notice" />
    ));
    expect(container.querySelector("p")).toBeNull();
  });

  describe("treatments", () => {
    it("keeps the open state a plain line in the prose gold", () => {
      const classes = notice("open")!.className.split(/\s+/);
      expect(classes).toContain("text-gold-ink");
      expect(classes).not.toContain("border");
      expect(classes).not.toContain("text-gold");
    });

    it("boxes the closing-soon state in the same prose gold", () => {
      const classes = notice("closing-soon")!.className.split(/\s+/);
      expect(classes).toContain("border");
      expect(classes).toContain("border-gold/40");
      expect(classes).toContain("text-gold-ink");
      expect(classes).not.toContain("text-gold");
    });

    it("boxes the closed state in the hairline and lets the ink recede", () => {
      const classes = notice("closed")!.className.split(/\s+/);
      expect(classes).toContain("border");
      expect(classes).toContain("border-border");
      expect(classes).toContain("text-text-muted");
      expect(classes).not.toContain("text-gold-ink");
    });

    it("washes nothing behind the text, in any state", () => {
      for (const state of ["open", "closing-soon", "closed"] as const) {
        const classes = notice(state)!.className.split(/\s+/);
        expect(classes.filter((c) => c.startsWith("bg-"))).toEqual([]);
      }
    });
  });

  describe("copy", () => {
    it("states the deadline three different ways as the notice", () => {
      expect(notice("open")!.textContent).toBe("Kindly respond by Tuesday 1 September 2026.");
      expect(notice("closing-soon")!.textContent).toBe(
        "RSVPs close soon — kindly respond by Tuesday 1 September 2026.",
      );
      expect(notice("closed")!.textContent).toBe("RSVPs closed on Tuesday 1 September 2026.");
    });

    it("labels rather than repeats as the panel copy", () => {
      const panel = { variant: "panel" as const };
      expect(notice("open", panel)!.textContent).toBe("RSVP by Tuesday 1 September 2026");
      expect(notice("closing-soon", panel)!.textContent).toBe(
        "RSVP by Tuesday 1 September 2026 — closing soon",
      );
      expect(notice("closed", panel)!.textContent).toBe("RSVPs closed on Tuesday 1 September 2026");
    });
  });

  describe("the live region", () => {
    it("announces only when asked to", () => {
      expect(notice("open", { announce: true })!.getAttribute("role")).toBe("status");
      expect(notice("open")!.getAttribute("role")).toBeNull();
    });

    it("never hides the copy that does not announce", () => {
      expect(notice("open")!.getAttribute("aria-hidden")).toBeNull();
      expect(notice("open", { variant: "panel" })!.getAttribute("aria-hidden")).toBeNull();
    });

    it("carries the shared id when given one, so aria-describedby resolves", () => {
      expect(notice("closed", { id: RSVP_NOTICE_ID })!.id).toBe(RSVP_NOTICE_ID);
      expect(notice("closed")!.id).toBe("");
    });
  });
});

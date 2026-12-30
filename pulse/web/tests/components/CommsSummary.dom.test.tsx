import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, render } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchCommsSummary = vi.fn();
vi.mock("../../src/lib/rsvps", () => ({
  fetchCommsSummary: (...args: unknown[]) => fetchCommsSummary(...args),
}));

const { CommsSummary } = await import("../../src/components/CommsSummary");

const blast = (id: string, createdAt: string) => ({
  id,
  channel: "email",
  body: `Blast ${id}`,
  sentByProfileId: "usr_host",
  sentAt: null,
  createdAt,
});

describe("CommsSummary", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["Date", "Temporal"],
      now: isoToEpochMilliseconds("2026-11-14T12:00:00Z"),
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    fetchCommsSummary.mockReset();
  });

  it.each([
    ["2026-11-14T11:59:01Z", "email · just now"],
    ["2026-11-14T11:01:00Z", "email · 59m ago"],
    ["2026-11-14T09:59:00Z", "email · 2h ago"],
    ["2026-11-11T11:00:00Z", "email · 3d ago"],
    ["nope", "email"],
  ])("writes an announcement sent at %s as %s", async (createdAt, line) => {
    fetchCommsSummary.mockResolvedValue({ channels: ["email"], blasts: [blast("b1", createdAt)] });
    const { findByText } = render(() => <CommsSummary eventId="evt_1" />);
    const body = await findByText("Blast b1");
    expect(body.nextElementSibling?.textContent).toBe(line);
  });
});

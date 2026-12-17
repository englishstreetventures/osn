import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockFetch = vi.fn();
vi.mock("../../src/lib/rsvps", () => ({
  fetchRsvpsByStatus: (...args: unknown[]) => mockFetch(...args),
}));

import { RsvpModal } from "../../src/components/RsvpModal";
import type { Rsvp } from "../../src/lib/rsvps";

function rsvp(id: string, displayName: string, status: Rsvp["status"]): Rsvp {
  return {
    id,
    eventId: "evt_1",
    profileId: `usr_${id}`,
    status,
    invitedByProfileId: null,
    isCloseFriend: false,
    createdAt: "2030-06-01T10:00:00.000Z",
    profile: { id: `usr_${id}`, handle: id, displayName, avatarUrl: null },
  };
}

const baseEvent = {
  id: "evt_1",
  guestListVisibility: "public" as const,
  allowInterested: true,
  joinPolicy: "open" as const,
  createdByProfileId: "usr_alice",
};

describe("RsvpModal", () => {
  beforeEach(() => {
    mockFetch.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    mockFetch.mockReset();
  });

  it("shows the locked state for private guest lists when viewer isn't organiser", () => {
    render(() => (
      <RsvpModal
        open
        event={{ ...baseEvent, guestListVisibility: "private" }}
        currentProfileId="usr_dan"
        onClose={() => {}}
      />
    ));
    expect(screen.queryByText("This event's guest list is private.")).toBeTruthy();
    expect(screen.queryByText("Only the organiser can see who's attending.")).toBeTruthy();
  });

  it("does NOT show the locked state when viewer is the organiser", async () => {
    render(() => (
      <RsvpModal
        open
        event={{ ...baseEvent, guestListVisibility: "private" }}
        currentProfileId="usr_alice"
        onClose={() => {}}
      />
    ));
    expect(screen.queryByText("This event's guest list is private.")).toBeNull();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
  });

  it("shows only the loading line while another tab's people are read", async () => {
    const notGoing = Promise.withResolvers<Rsvp[]>();
    mockFetch.mockImplementation((_eventId: string, status: string) =>
      status === "going" ? Promise.resolve([rsvp("ana", "Ana Going", "going")]) : notGoing.promise,
    );
    render(() => (
      <RsvpModal open event={baseEvent} currentProfileId="usr_dan" onClose={() => {}} />
    ));
    await screen.findByText("Ana Going");
    expect(screen.getByRole("tablist", { name: "Guest list" })).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Not going" }));
    await waitFor(() => expect(screen.getByText("Loading…")).toBeTruthy());
    expect(screen.queryByText("Ana Going")).toBeNull();

    notGoing.resolve([rsvp("ben", "Ben Not Going", "not_going")]);
    expect(await screen.findByText("Ben Not Going")).toBeTruthy();
    expect(screen.queryByText("Ana Going")).toBeNull();
    expect(screen.queryByText("Loading…")).toBeNull();
  });
});

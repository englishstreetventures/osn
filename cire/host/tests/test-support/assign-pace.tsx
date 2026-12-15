import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { expect, type Mock } from "vitest";
import { userEvent } from "vitest/browser";

import ChecklistView from "../../src/components/ChecklistView";
import type { HostSeat } from "../../src/lib/hosts-store";
import { readTaskList, setCachedTasks } from "../../src/lib/tasks-store";

/**
 * How long the checklist's assign popover takes to open on the page as it
 * stands, over one open task, "Book venue", with `seats` as the wedding's
 * hosts. `authFetch` is the file's own mock; any request but `…/hosts` fails
 * the test.
 */
export async function assignOpeningMs(authFetch: Mock, seats: HostSeat[], viewerHostId: string) {
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/hosts")) {
      return new Response(
        JSON.stringify({ hosts: seats, total: seats.length, peopleLimit: null }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    }
    throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
  });
  setCachedTasks(
    "wed_1",
    readTaskList("wed_1", {
      tasks: [
        {
          id: "a",
          weddingId: "wed_1",
          title: "Book venue",
          notes: null,
          timeframeBucket: "day_of",
          dueAt: null,
          status: "open",
          sortOrder: 0,
          createdAt: 1,
          completedAt: null,
          assigneeHostIds: [],
        },
      ],
      viewerHostId,
    }),
  );
  render(() => (
    <div style={{ padding: "16px" }}>
      <ChecklistView weddingId="wed_1" canEdit={true} />
    </div>
  ));
  fireEvent.click(screen.getByRole("button", { name: "Assign people to Book venue" }));
  const dialog = await screen.findByRole("dialog", { name: "Assign people" });
  const opening = await waitFor(() => {
    const running = dialog.getAnimations();
    expect(running.length, "the panel ran nothing as it opened").toBeGreaterThan(0);
    return running;
  });
  const ms = Math.max(...opening.map((a) => Number(a.effect!.getComputedTiming().duration)));
  await Promise.all(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(dialog.isConnected).toBe(false));
  cleanup();
  return ms;
}

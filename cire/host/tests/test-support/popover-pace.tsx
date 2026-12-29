import { fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { expect, type Mock } from "vitest";

import ChecklistView from "../../src/components/ChecklistView";
import { readTaskList, setCachedTasks } from "../../src/lib/tasks-store";
import { taskRow, WEDDING } from "./checklist-server";

/**
 * How long the time popover in a task's details takes to open on the page as
 * it stands. `authFetch` is the file's own mock, and every read it is asked for
 * is refused: the popover needs none of them to open.
 */
export async function timeOpeningMs(authFetch: Mock): Promise<number> {
  authFetch.mockImplementation(async () => new Response("{}", { status: 500 }));
  setCachedTasks(WEDDING, readTaskList(WEDDING, { tasks: [taskRow()], viewerHostId: null }));
  render(() => (
    <div style={{ padding: "16px" }}>
      <ChecklistView weddingId={WEDDING} canEdit={true} />
    </div>
  ));
  fireEvent.click(await screen.findByRole("button", { name: "Book the venue" }));
  fireEvent.click(await screen.findByRole("button", { name: /^Set a time for/ }));
  const dialog = await screen.findByRole("dialog", { name: "Set task time" });
  const opening = await waitFor(() => {
    const running = dialog.getAnimations();
    expect(running.length, "the panel ran nothing as it opened").toBeGreaterThan(0);
    return running;
  });
  return Math.max(...opening.map((a) => Number(a.effect!.getComputedTiming().duration)));
}

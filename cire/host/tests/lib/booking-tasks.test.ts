import { describe, expect, it } from "vitest";

import { tasksToOffer } from "../../src/lib/booking-tasks";
import { taskRow } from "../test-support/vendor-budget-server";

const venues = taskRow({ id: "tsk_v", templateItem: "book-venues", sortOrder: 2 });
const key = taskRow({ id: "tsk_k", templateItem: "book-key-suppliers", sortOrder: 1 });
const rest = taskRow({ id: "tsk_o", templateItem: "book-other-suppliers", sortOrder: 0 });

const offered = (category: string, tasks = [venues, key, rest]) =>
  tasksToOffer(tasks, category).map((t) => t.id);

describe("tasksToOffer", () => {
  it("offers the venue task for a venue, and both supplier tasks for anyone else", () => {
    expect(offered("venue")).toEqual(["tsk_v"]);
    expect(offered("florals")).toEqual(["tsk_k", "tsk_o"]);
    expect(offered("other")).toEqual(["tsk_k", "tsk_o"]);
  });

  it("leaves out a done task, and one the couple typed, whatever it is called", () => {
    expect(
      offered("venue", [
        { ...venues, status: "done" },
        taskRow({ id: "typed", title: "Visit and book your venues", templateItem: null }),
        taskRow({ id: "old", title: "Visit and book your venues", templateItem: undefined }),
      ]),
    ).toEqual([]);
  });
});

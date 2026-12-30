import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import ChangePreview, { type ChangePlan } from "../../src/components/ChangePreview";

function plan(overrides: Partial<ChangePlan> = {}): ChangePlan {
  return {
    eventCreates: [],
    eventUpdates: [],
    eventRemoves: [],
    familyCreates: [],
    familyRemoves: [],
    guestCreates: [],
    guestUpdates: [],
    guestRemoves: [],
    eventLinkCreates: [],
    eventLinkRemoves: [],
    warnings: [],
    ...overrides,
  };
}

describe("ChangePreview", () => {
  afterEach(() => cleanup());

  it("renders the diff counts for each record type", () => {
    render(() => (
      <ChangePreview
        plan={plan({ guestCreates: [{}, {}], familyRemoves: [{}] })}
        warnings={[]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    ));
    expect(screen.getByText("guests")).toBeTruthy();
    expect(screen.getByText("households")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
  });

  it("counts household RENAMES in the households update cell", () => {
    render(() => (
      <ChangePreview
        plan={plan({ familyUpdates: [{}, {}, {}] })}
        warnings={[]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    ));
    expect(screen.getByText("3")).toBeTruthy();
  });

  it("surfaces confirm-gated impact warnings", () => {
    render(() => (
      <ChangePreview
        plan={plan()}
        warnings={["Deleting the Sharma household disables its already-shared claim code."]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    ));
    expect(screen.getByText(/disables its already-shared claim code/i)).toBeTruthy();
    expect(screen.getByText(/Before you apply/i)).toBeTruthy();
  });

  it("names a whole list being removed, apart from the counts", () => {
    render(() => (
      <ChangePreview
        plan={plan()}
        warnings={[]}
        clears={{ events: 3, households: 12 }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    ));
    expect(screen.getByText(/deletes every household \(12\)/i)).toBeTruthy();
    expect(screen.getByText(/deletes every event \(3\)/i)).toBeTruthy();
  });

  it("describes the confirm button with the loss, so it is read where focus lands", () => {
    render(() => (
      <ChangePreview
        plan={plan()}
        warnings={[]}
        clears={{ events: 0, households: 12 }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    ));
    const confirm = screen.getByRole("button", { name: /Apply changes/i });
    const describedBy = confirm.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toMatch(
      /deletes every household \(12\)/i,
    );
  });

  it.each([
    [1, "This deletes 1 household, with its guests, RSVPs and invite codes."],
    [2, "This deletes 2 households, with their guests, RSVPs and invite codes."],
  ])("says once what deleting %i of the households takes with it", (count, says) => {
    render(() => (
      <ChangePreview
        plan={plan({ familyRemoves: Array.from({ length: count }, () => ({})) })}
        warnings={[]}
        clears={null}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    ));
    expect(screen.getAllByText(says)).toHaveLength(1);
    const confirm = screen.getByRole("button", { name: /Apply changes/i });
    const describedBy = confirm.getAttribute("aria-describedby")!;
    expect(document.getElementById(describedBy)!.textContent).toContain(says);
  });

  it("says a list being emptied once, and the households beside an emptied schedule", () => {
    const removes = { familyRemoves: [{}, {}], eventRemoves: [{}] };
    const [clears, setClears] = createSignal({ events: 1, households: 2 });
    render(() => (
      <ChangePreview
        plan={plan(removes)}
        warnings={[]}
        clears={clears()}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    ));
    expect(screen.queryByText(/^This deletes 2 households/)).toBeNull();
    setClears({ events: 1, households: 0 });
    flush();
    expect(screen.getByText(/^This deletes 2 households/)).toBeTruthy();
    expect(screen.getByText(/deletes every event \(1\)/i)).toBeTruthy();
  });

  it("names only the list that is actually emptied", () => {
    render(() => (
      <ChangePreview
        plan={plan()}
        warnings={[]}
        clears={{ events: 0, households: 2 }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    ));
    expect(screen.getByText(/deletes every household \(2\)/i)).toBeTruthy();
    expect(screen.queryByText(/deletes every event/i)).toBeNull();
  });

  it("names only the schedule when only the schedule is emptied", () => {
    render(() => (
      <ChangePreview
        plan={plan()}
        warnings={[]}
        clears={{ events: 3, households: 0 }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    ));
    expect(screen.getByText(/deletes every event \(3\)/i)).toBeTruthy();
    expect(screen.queryByText(/deletes every household/i)).toBeNull();
  });

  it("says nothing extra when no list is emptied", () => {
    render(() => (
      <ChangePreview
        plan={plan()}
        warnings={[]}
        clears={null}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    ));
    expect(screen.queryByText(/deletes every/i)).toBeNull();
    expect(
      screen.getByRole("button", { name: /Apply changes/i }).getAttribute("aria-describedby"),
    ).toBeNull();
  });

  it("disables the actions while busy", () => {
    render(() => (
      <ChangePreview plan={plan()} warnings={[]} busy onConfirm={vi.fn()} onCancel={vi.fn()} />
    ));
    expect(screen.getByRole("button", { name: /Applying…/i })).toHaveProperty("disabled", true);
  });
});

describe("ChangePreview — checklist tasks linked to a removed event", () => {
  afterEach(() => cleanup());

  const linked = plan({
    eventRemoves: [{ id: "evt_rec", name: "Reception" }],
    linkedTasks: [
      {
        id: "tsk_cake",
        title: "Set up the cake table",
        eventId: "evt_rec",
        frozenRunAt: "2099-06-20T17:00:00+10:00",
        frozenTimezone: "Australia/Sydney",
      },
      {
        id: "tsk_toast",
        title: "Cue the toast",
        eventId: "evt_rec",
        frozenRunAt: null,
        frozenTimezone: null,
      },
    ],
  });

  it("names each task and its event, and keeps them unless the organiser ticks the box", () => {
    const onConfirm = vi.fn();
    render(() => (
      <ChangePreview plan={linked} warnings={[]} onConfirm={onConfirm} onCancel={vi.fn()} />
    ));
    expect(screen.getByText("Set up the cake table")).toBeTruthy();
    expect(screen.getByText("Cue the toast")).toBeTruthy();
    expect(screen.getAllByText(/Reception/).length).toBeGreaterThan(0);
    expect(
      screen.getByText("These 2 checklist tasks are linked to an event this change deletes:"),
    ).toBeTruthy();
    const box = screen.getByRole("checkbox", {
      name: "Also remove these 2 tasks from the checklist",
    }) as HTMLInputElement;
    expect(box.checked).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));
    expect(onConfirm).toHaveBeenLastCalledWith({ removeLinkedTasks: [] });

    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));
    expect(onConfirm).toHaveBeenLastCalledWith({ removeLinkedTasks: ["tsk_cake", "tsk_toast"] });
  });

  it("tells a screen reader on the apply button that linked tasks are involved", () => {
    render(() => (
      <ChangePreview plan={linked} warnings={[]} onConfirm={vi.fn()} onCancel={vi.fn()} />
    ));
    const apply = screen.getByRole("button", { name: "Apply changes" });
    const described = (apply.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
    expect(described).toContain("Set up the cake table");
  });

  it("names each task's own event, and speaks of one task as one", () => {
    const onConfirm = vi.fn();
    render(() => (
      <ChangePreview
        plan={plan({
          eventRemoves: [
            { id: "evt_rec", name: "Reception" },
            { id: "evt_brunch", name: "Brunch" },
          ],
          linkedTasks: [
            {
              id: "tsk_hamper",
              title: "Pack the hamper",
              eventId: "evt_brunch",
              frozenRunAt: null,
              frozenTimezone: null,
            },
          ],
        })}
        warnings={[]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />
    ));
    expect(
      screen.getByText("This checklist task is linked to an event this change deletes:"),
    ).toBeTruthy();
    expect(screen.getByText("Pack the hamper").parentElement?.textContent).toBe(
      "Pack the hamper · Brunch",
    );
    const box = screen.getByRole("checkbox", { name: "Also remove this task from the checklist" });
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));
    expect(onConfirm).toHaveBeenLastCalledWith({ removeLinkedTasks: ["tsk_hamper"] });
  });

  it("names an event the plan does not list as a removed one", () => {
    render(() => (
      <ChangePreview
        plan={plan({
          eventRemoves: [{ id: "evt_rec", name: "Reception" }, "evt_brunch"],
          linkedTasks: [
            {
              id: "tsk_hamper",
              title: "Pack the hamper",
              eventId: "evt_brunch",
              frozenRunAt: null,
              frozenTimezone: null,
            },
          ],
        })}
        warnings={[]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    ));
    expect(screen.getByText("Pack the hamper").parentElement?.textContent).toBe(
      "Pack the hamper · a deleted event",
    );
  });

  it("asks nothing when the change removes no linked task", () => {
    const onConfirm = vi.fn();
    render(() => (
      <ChangePreview
        plan={plan({ eventRemoves: [{ id: "evt_x", name: "Brunch" }] })}
        warnings={[]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />
    ));
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));
    expect(onConfirm).toHaveBeenLastCalledWith({ removeLinkedTasks: [] });
  });
});

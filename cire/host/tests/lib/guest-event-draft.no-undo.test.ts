import { flush } from "solid-js";
import { describe, expect, it } from "vitest";

import { createGuestEventDraft } from "../../src/lib/guest-event-draft";
import { CEREMONY } from "../test-support/event-server";

const seed = { events: [CEREMONY], guests: [], households: [], revision: "rev_1" };

describe("a draft kept with no undo", () => {
  it("holds no steps, and still goes back to what was stored", () => {
    const store = createGuestEventDraft(seed, { undo: false });
    const { key } = store.draft.events[0]!;
    store.updateEvent(key, { address: "12 Chapel Street" });
    flush();
    expect(store.dirty()).toBe(true);
    expect(store.canUndo()).toBe(false);
    store.undo();
    flush();
    expect(store.draft.events[0]!.address).toBe("12 Chapel Street");
    store.discard();
    flush();
    expect(store.draft.events[0]!.address).toBe("St Mary's");
    expect(store.dirty()).toBe(false);
  });

  it("drops an empty line of the run of show, whether or not it counts as a change", () => {
    const store = createGuestEventDraft(seed, { undo: false });
    const { key } = store.draft.events[0]!;
    store.updateEvent(key, { runOfShow: [{ key: "r1", time: "", label: "" }] });
    flush();
    store.discard();
    flush();
    expect(store.draft.events[0]!.runOfShow).toEqual([]);
  });

  it("keeps its steps everywhere else", () => {
    const store = createGuestEventDraft(seed);
    store.updateEvent(store.draft.events[0]!.key, { address: "12 Chapel Street" });
    flush();
    expect(store.canUndo()).toBe(true);
  });
});

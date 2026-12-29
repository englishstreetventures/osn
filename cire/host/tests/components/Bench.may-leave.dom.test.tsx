import { Portal } from "@solidjs/web";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Bench, createPick, PickRow, type PickState } from "../../src/components/Bench";
import { PanelShell } from "../test-support/panel-shell";

const WIDE = 1200;
const NARROW = 500;

const [width, setWidth] = createSignal(WIDE);

afterEach(() => {
  cleanup();
  setWidth(WIDE);
  flush();
});

function List(props: {
  options: Parameters<typeof createPick>[0];
  onReady: (pick: PickState) => void;
}) {
  const pick = createPick(props.options);
  props.onReady(pick);
  return (
    <>
      <Show when={pick.id()} keyed>
        {(id) => (
          <Portal mount={pick.details}>
            <input aria-label="Name" value={id} />
            <button type="button" data-pick-field="photo">
              Add photo
            </button>
            <div data-pick-field="address">
              <span>Address</span>
              <input aria-label="Address" />
            </div>
          </Portal>
        )}
      </Show>
      <Bench pick={pick} label="Details" title={pick.id() ?? ""}>
        <ul>
          <PickRow id="ceremony" pick={pick} name="Ceremony" />
          <PickRow id="reception" pick={pick} name="Reception" />
        </ul>
      </Bench>
    </>
  );
}

function bench(at: number, answer: boolean) {
  setWidth(at);
  flush();
  const mayLeave = vi.fn<(from: string) => boolean>(() => answer);
  const leaving = vi.fn<(id: string) => void>();
  let pick!: PickState;
  render(() => (
    <PanelShell width={width}>
      <List options={{ mayLeave, leaving }} onReady={(ready) => (pick = ready)} />
    </PanelShell>
  ));
  const act = (run: () => void) => {
    run();
    flush();
  };
  act(() => pick.show("ceremony"));
  expect(mayLeave).not.toHaveBeenCalled();
  return { pick, mayLeave, leaving, act };
}

const row = (name: string) => screen.getByRole("button", { name });
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const heading = () => document.querySelector("[data-pick-heading]");

describe.each([
  ["beside the list", WIDE],
  ["under its row", NARROW],
])("a page that asks before its open row closes, %s", (_where, at) => {
  it("changes nothing when it is refused: the row, its form, focus and the fold", () => {
    const { pick, mayLeave, leaving, act } = bench(at, false);
    const name = field("Name");
    fireEvent.input(name, { target: { value: "Half typed" } });
    name.focus();

    fireEvent.click(row("Reception"));
    fireEvent.click(row("Ceremony"));
    act(() => pick.close());
    act(() => pick.show("reception"));
    act(() => pick.show("reception", "address"));

    expect(mayLeave.mock.calls).toEqual(Array.from({ length: 5 }, () => ["ceremony"]));
    expect(pick.id()).toBe("ceremony");
    expect(field("Name")).toBe(name);
    expect(name.value).toBe("Half typed");
    expect(document.activeElement).toBe(name);
    expect(leaving).not.toHaveBeenCalled();
  });

  it("closes and switches on a yes, asked once each time", () => {
    const { pick, mayLeave, act } = bench(at, true);
    fireEvent.click(row("Reception"));
    expect(pick.id()).toBe("reception");
    expect(mayLeave.mock.calls).toEqual([["ceremony"]]);

    act(() => pick.show("ceremony"));
    expect(pick.id()).toBe("ceremony");
    act(() => pick.close());
    expect(pick.id()).toBeNull();
    expect(document.activeElement).toBe(row("Ceremony"));
    expect(mayLeave.mock.calls).toEqual([["ceremony"], ["reception"], ["ceremony"]]);
  });

  it("does not ask where nothing is left: the row already open, or none", () => {
    const { pick, mayLeave, act } = bench(at, false);
    act(() => pick.show("ceremony", "address"));
    expect(document.activeElement).toBe(field("Address"));
    act(() => pick.drop());
    act(() => pick.close());
    fireEvent.click(row("Reception"));
    expect(pick.id()).toBe("reception");
    expect(mayLeave).not.toHaveBeenCalled();
  });

  it("does not ask before a drop, or before the show that follows a save", () => {
    const { pick, mayLeave, act } = bench(at, false);
    act(() => pick.show("reception", undefined, { saved: true }));
    expect(pick.id()).toBe("reception");
    act(() => pick.show("ceremony", "photo", { saved: true }));
    expect(pick.id()).toBe("ceremony");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add photo" }));
    act(() => pick.drop());
    expect(pick.id()).toBeNull();
    expect(mayLeave).not.toHaveBeenCalled();
  });
});

describe("a show that names a field", () => {
  it("takes focus to the control marked, or to the one in the box marked", () => {
    const { pick, act } = bench(WIDE, true);
    act(() => pick.show("reception", "photo"));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add photo" }));
    act(() => pick.show("reception", "address"));
    expect(document.activeElement).toBe(field("Address"));
  });

  it("falls back to the heading, or to the row, where the form has no such field", () => {
    const wide = bench(WIDE, true);
    wide.act(() => wide.pick.show("reception", "dress code"));
    expect(heading()).not.toBeNull();
    expect(document.activeElement).toBe(heading());
    cleanup();
    const narrow = bench(NARROW, true);
    narrow.act(() => narrow.pick.show("reception", "dress code"));
    expect(document.activeElement).toBe(row("Reception"));
  });
});

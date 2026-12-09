import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/components/ImportPanel", () => ({
  default: (p: { weddingId: string; kind: string }) => (
    <div data-testid="import" data-kind={p.kind}>
      {p.weddingId}
    </div>
  ),
}));

import EditWorkspace from "../../src/components/EditWorkspace";
import { registerUnsavedGuard } from "../../src/lib/unsaved-guard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubConfirm(answer: boolean) {
  const spy = vi.fn().mockReturnValue(answer);
  vi.stubGlobal("confirm", spy);
  return spy;
}

function Editor() {
  return <div data-testid="editor">the web editor</div>;
}

function mount(kind: "events" | "guests" = "guests") {
  return render(() => <EditWorkspace weddingId="wed_a" kind={kind} editor={() => <Editor />} />);
}

const mode = (name: RegExp) => screen.getByRole("radio", { name });

describe("EditWorkspace", () => {
  it("offers both ways in, and starts on the editor", () => {
    mount();
    expect(mode(/web editor/i).getAttribute("aria-checked")).toBe("true");
    expect(mode(/spreadsheet import/i).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByTestId("editor")).toBeTruthy();
    expect(screen.queryByTestId("import")).toBeNull();
  });

  it("swaps the editor for the import, and back", async () => {
    mount();
    fireEvent.click(mode(/spreadsheet import/i));
    expect(await screen.findByTestId("import")).toBeTruthy();
    expect(screen.queryByTestId("editor")).toBeNull();

    fireEvent.click(mode(/web editor/i));
    expect(screen.getByTestId("editor")).toBeTruthy();
    expect(screen.queryByTestId("import")).toBeNull();
  });

  it("gives the import the module's own sheet", async () => {
    mount("events");
    fireEvent.click(mode(/spreadsheet import/i));
    expect((await screen.findByTestId("import")).getAttribute("data-kind")).toBe("events");
  });

  it("asks before dropping an unsaved editor draft", async () => {
    const confirm = stubConfirm(false);
    const unregister = registerUnsavedGuard(() => true);
    mount();

    fireEvent.click(mode(/spreadsheet import/i));
    expect(confirm).toHaveBeenCalledWith("You have unsaved changes. Leave without saving?");
    expect(screen.getByTestId("editor")).toBeTruthy();
    expect(mode(/web editor/i).getAttribute("aria-checked")).toBe("true");

    confirm.mockReturnValue(true);
    fireEvent.click(mode(/spreadsheet import/i));
    expect(await screen.findByTestId("import")).toBeTruthy();
    unregister();
  });

  it("switches silently when the draft is clean", async () => {
    const confirm = stubConfirm(true);
    const unregister = registerUnsavedGuard(() => false);
    mount();

    fireEvent.click(mode(/spreadsheet import/i));
    expect(confirm).not.toHaveBeenCalled();
    expect(await screen.findByTestId("import")).toBeTruthy();
    unregister();
  });

  it("never asks on the way BACK from import (there is no draft to lose)", () => {
    const confirm = stubConfirm(true);
    mount();
    fireEvent.click(mode(/spreadsheet import/i));
    const unregister = registerUnsavedGuard(() => true);
    fireEvent.click(mode(/web editor/i));
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByTestId("editor")).toBeTruthy();
    unregister();
  });

  it("explains each mode in text an AT can resolve, not a hover tooltip", () => {
    mount();
    for (const name of [/web editor/i, /spreadsheet import/i]) {
      const control = mode(name);
      expect(control.getAttribute("title")).toBeNull();
      const described = document.getElementById(control.getAttribute("aria-describedby")!);
      expect(described, `${name} has an unresolvable aria-describedby`).toBeTruthy();
      expect(described!.textContent).toBeTruthy();
    }
    const active = document.getElementById(mode(/web editor/i).getAttribute("aria-describedby")!)!;
    const inactive = document.getElementById(
      mode(/spreadsheet import/i).getAttribute("aria-describedby")!,
    )!;
    expect(active.hidden).toBe(false);
    expect(inactive.hidden).toBe(true);
  });

  it("re-clicking the current mode is a no-op", () => {
    const confirm = stubConfirm(false);
    const unregister = registerUnsavedGuard(() => true);
    mount();
    fireEvent.click(mode(/web editor/i));
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByTestId("editor")).toBeTruthy();
    unregister();
  });

  it("warms the import chunk on pointer or focus intent, without mounting or switching", () => {
    mount();
    const control = mode(/spreadsheet import/i);
    expect(() => {
      fireEvent.pointerEnter(control);
      fireEvent.focus(control);
    }).not.toThrow();
    expect(control.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByTestId("import")).toBeNull();
  });
});

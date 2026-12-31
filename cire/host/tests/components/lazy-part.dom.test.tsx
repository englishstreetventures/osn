import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { Errored, Loading } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import lazyPart from "../../src/components/lazy-part";

function loader<P>(part: (props: P) => unknown) {
  const state = { fails: true, calls: 0 };
  const load = async () => {
    state.calls += 1;
    if (state.fails) throw new TypeError("Failed to fetch dynamically imported module: /part.js");
    return { default: part as never };
  };
  return { state, load };
}

const button = (name: string) => screen.getByRole("button", { name });
const tryAgain = async () => {
  const again = button("Try again");
  again.focus();
  fireEvent.click(again);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Trying…" })).toBeNull());
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a view", () => {
  function mount(load: () => Promise<{ default: never }>) {
    const Part = lazyPart(load);
    render(() => (
      <main>
        <Errored fallback={(error) => <p>Caught: {(error() as Error).message}</p>}>
          <Loading fallback={<p>Waiting</p>}>
            <Part />
          </Loading>
        </Errored>
      </main>
    ));
    return Part;
  }

  it("says each failure afresh, so a second one is read out too", async () => {
    const { load } = loader(() => <p>Drawn</p>);
    mount(load);
    const words = await screen.findByText("This page didn't load.");
    expect(words.closest("[role=alert]")).not.toBeNull();
    await tryAgain();
    const second = await screen.findByText("This page still didn't load. Check your connection.");
    await tryAgain();
    await waitFor(() => expect(second.isConnected).toBe(false));
    expect(
      screen
        .getByText("This page still didn't load. Check your connection.")
        .closest("[role=alert]"),
    ).not.toBeNull();
    expect(document.activeElement).toBe(button("Try again"));
  });

  it("offers no reload while the browser is offline, which would lose the page", async () => {
    const { load } = loader(() => <p>Drawn</p>);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    mount(load);
    await screen.findByText("This page didn't load.");
    await tryAgain();
    await screen.findByText("This page still didn't load. Check your connection.");
    expect(screen.queryByRole("button", { name: "Reload the page" })).toBeNull();
    online.mockReturnValue(true);
    await tryAgain();
    await screen.findByRole("button", { name: "Reload the page" });
  });

  it("leaves an error the loaded view throws to whoever caught it before", async () => {
    const { state, load } = loader(() => {
      throw new Error("the view broke");
    });
    state.fails = false;
    mount(load);
    await screen.findByText("Caught: the view broke");
    expect(screen.queryByText(/didn't load/)).toBeNull();
  });

  it("leaves it so when the view came from a retry", async () => {
    const { state, load } = loader(() => {
      throw new Error("the view broke");
    });
    mount(load);
    await screen.findByText("This page didn't load.");
    state.fails = false;
    await tryAgain();
    await screen.findByText("Caught: the view broke");
    expect(screen.queryByText(/didn't load/)).toBeNull();
  });

  it("keeps a failed early load quiet, and loads when the view is opened", async () => {
    const { state, load } = loader(() => <p>Drawn</p>);
    const unhandled = vi.fn((event: PromiseRejectionEvent) => event.preventDefault());
    window.addEventListener("unhandledrejection", unhandled);
    try {
      const Part = lazyPart(load);
      Part.warm();
      await expect(Part.preload()).rejects.toThrow("Failed to fetch");
      state.fails = false;
      render(() => (
        <Loading>
          <Part />
        </Loading>
      ));
      await screen.findByText("Drawn");
      expect(state.calls).toBe(3);
      expect(screen.queryByText(/didn't load/)).toBeNull();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("unhandledrejection", unhandled);
    }
  });
});

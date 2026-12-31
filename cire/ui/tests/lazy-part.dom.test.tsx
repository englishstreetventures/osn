import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { type Component, createSignal, Errored, flush, Loading } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import lazyPart, { lazyDialog } from "../src/lazy-part";
import { chunkLoader } from "./test-support/chunk-loader";
import { deferred } from "./test-support/deferred";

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
  function mount(
    load: () => Promise<{ default: Component }>,
    words?: Parameters<typeof lazyPart>[1],
  ) {
    const Part = lazyPart(load, words);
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
    const { load } = chunkLoader(() => <p>Drawn</p>);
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

  it("offers a reload only while the browser is online, since one offline loses the page", async () => {
    const { load } = chunkLoader(() => <p>Drawn</p>);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const reload = () => screen.queryByRole("button", { name: "reload the page" });
    const go = (isOnline: boolean) => {
      online.mockReturnValue(isOnline);
      window.dispatchEvent(new Event(isOnline ? "online" : "offline"));
      flush();
    };
    mount(load);
    await screen.findByText("This page didn't load.");
    await tryAgain();
    await screen.findByText("This page still didn't load. Check your connection.");
    expect(reload()).toBeNull();
    go(true);
    expect(reload()).not.toBeNull();
    reload()!.focus();
    go(false);
    expect(reload()).toBeNull();
    expect(document.activeElement).toBe(button("Try again"));
    go(true);
    expect(reload()).not.toBeNull();
  });

  it("says what a reload loses for a part beside a form, once it offers one", async () => {
    const { load } = chunkLoader(() => <p>Drawn</p>);
    mount(load, { what: "The floor plan", besideForm: true });
    await screen.findByText("The floor plan didn't load.");
    expect(screen.queryByText(/Reloading/)).toBeNull();
    await tryAgain();
    const words = await screen.findByText(
      "The floor plan still didn't load. Check your connection. Reloading loses anything not saved.",
    );
    expect(words.closest("[role=alert]")).not.toBeNull();
  });

  it("gives the support address for the way to support, through each failure", async () => {
    const { load } = chunkLoader(() => <p>Drawn</p>);
    mount(load, { what: "Help", supportEmail: "help@cire.test" });
    await screen.findByText("Help didn't load.");
    const address = () => screen.getByRole("link", { name: "help@cire.test" });
    expect(address().getAttribute("href")).toBe("mailto:help@cire.test");
    await tryAgain();
    await screen.findByText("Help still didn't load. Check your connection.");
    expect(address()).toBeTruthy();
  });

  it("gives no address for any other part", async () => {
    const { load } = chunkLoader(() => <p>Drawn</p>);
    mount(load);
    await screen.findByText("This page didn't load.");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("gives focus to the heading of the title row beside the notice", async () => {
    const { state, load } = chunkLoader(() => <p>Drawn</p>);
    const Part = lazyPart(load);
    render(() => (
      <main>
        <section>
          <header>
            <h2 tabindex="-1">Ask for help</h2>
          </header>
          <Loading>
            <Part />
          </Loading>
        </section>
      </main>
    ));
    await screen.findByText("This page didn't load.");
    state.fails = false;
    await tryAgain();
    await screen.findByText("Drawn");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Ask for help" }));
  });

  it("gives focus to the page when a retry draws the view and no panel is around it", async () => {
    const { state, load } = chunkLoader(() => <p>Drawn</p>);
    mount(load);
    await screen.findByText("This page didn't load.");
    state.fails = false;
    await tryAgain();
    await screen.findByText("Drawn");
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("leaves an error the loaded view throws to whoever caught it before", async () => {
    const { state, load } = chunkLoader(() => {
      throw new Error("the view broke");
    });
    state.fails = false;
    mount(load);
    await screen.findByText("Caught: the view broke");
    expect(screen.queryByText(/didn't load/)).toBeNull();
  });

  it("leaves it so when the view came from a retry", async () => {
    const { state, load } = chunkLoader(() => {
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
    const { state, load } = chunkLoader(() => <p>Drawn</p>);
    const Part = lazyPart(load);
    // WARNING: nothing below holds warm's catch. Without it Vitest fails the run on an unhandled rejection.
    Part.warm();
    await expect(Part.preload()).rejects.toThrow("Failed to fetch");
    state.fails = false;
    render(() => (
      <Loading>
        <Part />
      </Loading>
    ));
    await screen.findByText("Drawn");
    expect(screen.queryByText(/didn't load/)).toBeNull();
  });
});

describe("a dialog", () => {
  function mount(
    load: () => Promise<{ default: Component<{ open: boolean }> }>,
    supportEmail?: string,
  ) {
    const Menu = lazyDialog<{ open: boolean; onOpenChange: (open: boolean) => void }>(load, {
      what: "The menu",
      isOpen: (props) => props.open,
      close: (props) => props.onOpenChange(false),
      supportEmail,
    });
    const [open, setOpen] = createSignal(false);
    const onOpenChange = vi.fn((next: boolean) => void setOpen(next));
    render(() => <Menu open={open()} onOpenChange={onOpenChange} />);
    const press = (next: boolean) => {
      setOpen(next);
      flush();
    };
    return { press, onOpenChange };
  }
  const failed = () => screen.findByRole("dialog", { name: "The menu didn't load" });

  it("counts one failure when it is asked for again while its code is on the way", async () => {
    const { state, load } = chunkLoader(() => <p>Drawn</p>);
    const { promise, resolve } = deferred<void>();
    state.held = promise;
    const { press } = mount(load);
    press(true);
    press(false);
    press(true);
    resolve();
    await failed();
    await waitFor(() => expect(button("Try again")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Reload the page" })).toBeNull();
  });

  it.each([
    ["the support address where it is told one", "help@cire.test", ["mailto:help@cire.test"]],
    ["no address for any other dialog", undefined, []],
  ])("gives %s", async (_what, supportEmail, links) => {
    const { load } = chunkLoader(() => <p>Drawn</p>);
    const { press } = mount(load, supportEmail);
    press(true);
    await failed();
    expect(screen.queryAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(links);
  });

  it("does not tell the page to close what the page has closed", async () => {
    const { load } = chunkLoader(() => <p>Drawn</p>);
    const { press, onOpenChange } = mount(load);
    press(true);
    await failed();
    press(false);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.queryByText("The menu didn't load")).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled();
    press(true);
    await failed();
    fireEvent.click(button("Close"));
    await waitFor(() => expect(onOpenChange.mock.calls).toEqual([[false]]));
  });
});

import { Modal } from "@shared/ui/ui/modal";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, Show } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import { lazyDialog } from "../../src/components/lazy-part";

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
const tryAgain = () => userEvent.click(button("Try again"));

afterEach(() => {
  cleanup();
});

describe("a dialog mounted by the press that opens it", () => {
  it("opens after a retry, and gives focus back to the button that opened it", async () => {
    const { state, load } = loader((props: { onClose: () => void }) => {
      const [open, setOpen] = createSignal(true);
      return (
        <Modal
          open={open()}
          onClose={() => setOpen(false)}
          afterClose={() => props.onClose()}
          label="Frame the image"
        >
          <button type="button">Save</button>
        </Modal>
      );
    });
    const Crop = lazyDialog<{ onClose: () => void }>(load, {
      what: "The crop tool",
      isOpen: () => true,
      close: (props) => props.onClose(),
    });
    render(() => {
      const [cropping, setCropping] = createSignal(false);
      return (
        <>
          <button type="button" onClick={() => setCropping(true)}>
            Crop photo
          </button>
          <Show when={cropping()}>
            <Crop onClose={() => setCropping(false)} />
          </Show>
        </>
      );
    });
    const opener = button("Crop photo");
    await userEvent.click(opener);
    await screen.findByRole("dialog", { name: "The crop tool didn't load" });
    expect(document.activeElement).toBe(button("Try again"));

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(opener);

    await userEvent.click(opener);
    await screen.findByRole("dialog", { name: "The crop tool didn't load" });
    state.fails = false;
    await tryAgain();
    const tool = await screen.findByRole("dialog", { name: "Frame the image" });
    expect(screen.getAllByRole("dialog")).toEqual([tool]);
    await waitFor(() => expect(document.activeElement).toBe(button("Save")));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
});

import { Field } from "@shared/ui/ui/field";
import { Modal } from "@shared/ui/ui/modal";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, Show } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import Combobox, { type ComboboxOption } from "../src/combobox";

import "./test-support/tailwind.css";

const FRUIT: readonly ComboboxOption[] = [
  { value: "apple", label: "Apple", detail: "AAA" },
  { value: "apricot", label: "Apricot", detail: "BBB" },
  { value: "banana", label: "Banana" },
  { value: "cherry", label: "Cherry" },
];

const search = (typed: string) =>
  FRUIT.filter((fruit) => fruit.label.toLowerCase().includes(typed.trim().toLowerCase()));

const nameOf = (value: string) => FRUIT.find((fruit) => fruit.value === value)!.label;

const meant = (typed: string) => (typed.trim() === "malus" ? "apple" : null);

const picked = vi.fn();
const sent = vi.fn();
const unmatched = vi.fn();

function Form(props: { start?: string | null; disabled?: boolean }) {
  const [value, setValue] = createSignal(props.start ?? null);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        sent(value());
      }}
    >
      <Field label="Fruit" errors={["Wrong."]}>
        {(field) => (
          <Combobox
            {...field}
            name="fruit"
            placeholder="Type a fruit"
            value={value()}
            onChange={(next) => {
              picked(next);
              setValue(next);
            }}
            search={search}
            labelOf={nameOf}
            meantBy={meant}
            onUnmatched={unmatched}
            empty="No fruit matches that."
            disabled={props.disabled}
          />
        )}
      </Field>
      <button type="submit" class="mt-72">
        Send
      </button>
    </form>
  );
}

const emulateMedia = (options: { forcedColors: "active" | "none" }) =>
  (commands as unknown as { emulateMedia: (o: typeof options) => Promise<void> }).emulateMedia(
    options,
  );

beforeEach(async () => {
  await page.viewport(600, 700);
});

afterEach(() => {
  cleanup();
  picked.mockReset();
  sent.mockReset();
  unmatched.mockReset();
});

const input = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Fruit" });
const highlighted = () =>
  document.getElementById(input().getAttribute("aria-activedescendant") ?? "")?.textContent;
const rows = () => screen.queryAllByRole("option").map((row) => row.textContent);
const opened = () => screen.findByRole("listbox");
const spoken = () => document.querySelector("form [aria-live=polite]")!.textContent;
const shut = () => waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());

describe("a combobox", () => {
  it("narrows as they type, and takes the row the arrow is on with Enter, sending no form", async () => {
    render(() => <Form />);
    await userEvent.type(input(), "ap");
    await waitFor(() => expect(rows()).toEqual(["AppleAAA", "ApricotBBB"]));
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(input().value).toBe("Apricot");
    expect(picked.mock.calls).toEqual([["apricot"]]);
    await shut();
    expect(sent).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    expect(sent).toHaveBeenCalledWith("apricot");
  });

  it("offers every row when it opens on a choice", async () => {
    render(() => <Form start="banana" />);
    await userEvent.click(input());
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("Banana");
    expect(getSelection()!.toString()).toBe("Banana");
  });

  it("clears the choice when the text is cleared", async () => {
    render(() => <Form start="banana" />);
    await userEvent.clear(input());
    expect(picked).toHaveBeenLastCalledWith(null);
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(sent).toHaveBeenCalledWith(null);
    expect(input().value).toBe("");
  });

  it("keeps a cleared choice cleared when Enter is pressed", async () => {
    render(() => <Form start="banana" />);
    await userEvent.click(input());
    await userEvent.clear(input());
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(input().getAttribute("aria-activedescendant")).toBeNull();
    await userEvent.keyboard("{Enter}{Enter}");
    expect(input().value).toBe("");
    expect(picked.mock.calls).toEqual([[null]]);
  });

  it.each([
    ["an empty field that was pressed", ""],
    ["text typed and taken away again", "ap"],
  ])("chooses nothing with Enter on %s", async (_what, first) => {
    render(() => <Form />);
    await userEvent.click(input());
    if (first !== "") {
      await userEvent.type(input(), first);
      await screen.findByRole("option", { name: "Apple" });
      await userEvent.clear(input());
    }
    await waitFor(() => expect(rows()).toHaveLength(4));
    await userEvent.keyboard("{Enter}{Enter}");
    expect(input().value).toBe("");
    expect(picked).not.toHaveBeenCalled();
  });

  it("takes spaces alone for a cleared field", async () => {
    render(() => <Form start="banana" />);
    await userEvent.fill(input(), "  ");
    await waitFor(() => expect(rows()).toHaveLength(4));
    await userEvent.keyboard("{Enter}");
    expect(picked.mock.calls).toEqual([[null]]);
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(sent).toHaveBeenLastCalledWith(null);
    expect(input().value).toBe("");
  });

  it("takes the row an arrow moved to with nothing typed", async () => {
    render(() => <Form />);
    await userEvent.click(input());
    await opened();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(picked.mock.calls).toEqual([["apricot"]]);
  });

  it("says the choice aloud, and again when the same row is chosen again", async () => {
    render(() => <Form />);
    await userEvent.type(input(), "che");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(spoken()).toBe("Cherry chosen"));
    await shut();
    await userEvent.keyboard("{ArrowDown}");
    await opened();
    await waitFor(() => expect(spoken()).toBe(""));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(spoken()).toBe("Cherry chosen"));
  });

  it("says when nothing matches", async () => {
    render(() => <Form />);
    await userEvent.type(input(), "zz");
    expect(await screen.findByText("No fruit matches that.")).toBeTruthy();
    expect(rows()).toEqual([]);
  });

  it.each([
    ["one row left", "ban", "banana", "Banana"],
    ["another name for it", "malus", "apple", "Apple"],
  ])("takes text left in the field that means %s", async (_what, typed, value, label) => {
    render(() => <Form start="cherry" />);
    await userEvent.fill(input(), typed);
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(input().value).toBe(label));
    expect(sent).toHaveBeenLastCalledWith(value);
  });

  it("takes such text when the form is sent with focus still in the field", async () => {
    render(() => <Form start="cherry" />);
    await userEvent.fill(input(), "malus");
    input().form!.requestSubmit();
    expect(sent).toHaveBeenLastCalledWith("apple");
    expect(unmatched).toHaveBeenLastCalledWith(null);
  });

  it.each([
    ["could mean several rows", "ap", 2],
    ["matches none", "zz", 0],
  ])("keeps text that %s when the field is left, and reports it", async (_what, typed, count) => {
    render(() => <Form start="cherry" />);
    await userEvent.fill(input(), typed);
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await shut();
    expect(input().value).toBe(typed);
    expect(unmatched).toHaveBeenLastCalledWith(typed);
    expect(picked).not.toHaveBeenCalled();
    await userEvent.click(input());
    await waitFor(() => expect(rows()).toHaveLength(count));
    await userEvent.fill(input(), "apr");
    await userEvent.keyboard("{Enter}");
    expect(input().value).toBe("Apricot");
    expect(unmatched).toHaveBeenLastCalledWith(null);
  });

  it.each([
    ["Escape puts the choice back", "{Escape}", "Cherry"],
    ["the text is the choice's own name", "", "Cherry"],
  ])("reports nothing once %s", async (_what, keys, label) => {
    render(() => <Form start="cherry" />);
    await userEvent.fill(input(), keys === "" ? "cherry" : "zz");
    if (keys !== "") await userEvent.keyboard(keys);
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(input().value).toBe(label));
    expect(unmatched).toHaveBeenLastCalledWith(null);
    expect(picked).not.toHaveBeenCalled();
  });

  describe.each([
    ["could mean several rows", "ap"],
    ["matches none", "zz"],
  ])("with text left in it that %s", (_what, typed) => {
    const leave = async () => {
      await userEvent.fill(input(), typed);
      await userEvent.click(screen.getByRole("button", { name: "Send" }));
      await shut();
      expect(input().value).toBe(typed);
    };

    it.each([
      ["cherry", "Cherry"],
      [null, ""],
    ])("puts the choice back on Escape, list open, from %s", async (start, label) => {
      render(() => <Form start={start} />);
      await leave();
      await userEvent.click(input());
      await opened();
      await userEvent.keyboard("{Escape}");
      await shut();
      expect(input().value).toBe(label);
      expect(unmatched).toHaveBeenLastCalledWith(null);
      expect(picked).not.toHaveBeenCalled();
    });

    it.each([
      ["cherry", "Cherry"],
      [null, ""],
    ])("puts the choice back on Escape, list closed, from %s", async (start, label) => {
      const closed = vi.fn();
      render(() => (
        <Modal open onClose={closed} aria-label="Fruit bowl">
          <Form start={start} />
        </Modal>
      ));
      await leave();
      input().focus();
      expect(screen.queryByRole("listbox")).toBeNull();
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(input().value).toBe(label));
      expect(unmatched).toHaveBeenLastCalledWith(null);
      expect(picked).not.toHaveBeenCalled();
      expect(closed).not.toHaveBeenCalled();
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(document.activeElement).toBe(input());
      await userEvent.click(input());
      await waitFor(() => expect(rows()).toHaveLength(4));
      await waitFor(() => expect(highlighted()).toBe(label === "" ? undefined : label));
    });
  });

  it("takes the first match with Enter on coming back to text left in it, as at first", async () => {
    render(() => <Form start="cherry" />);
    await userEvent.fill(input(), "ap");
    await waitFor(() => expect(highlighted()).toBe("AppleAAA"));
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await shut();
    await userEvent.click(input());
    await opened();
    await waitFor(() => expect(highlighted()).toBe("AppleAAA"));
    await userEvent.keyboard("{Enter}");
    expect(input().value).toBe("Apple");
    expect(picked.mock.calls).toEqual([["apple"]]);
  });

  it("reports nothing left once it goes", async () => {
    const [shown, setShown] = createSignal(true);
    render(() => (
      <Show when={shown()}>
        <Form />
      </Show>
    ));
    await userEvent.fill(input(), "zz");
    expect(unmatched).toHaveBeenLastCalledWith("zz");
    setShown(false);
    await waitFor(() => expect(unmatched).toHaveBeenLastCalledWith(null));
  });

  it("closes only its list on Escape, inside a dialog", async () => {
    const closed = vi.fn();
    render(() => (
      <Modal open onClose={closed} aria-label="Fruit bowl">
        <Form />
      </Modal>
    ));
    await userEvent.type(input(), "ap");
    await screen.findByRole("listbox");
    await userEvent.keyboard("{Escape}");
    await shut();
    expect(closed).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input());
  });

  it("draws its list as wide as the field, under it", async () => {
    render(() => <Form />);
    await userEvent.type(input(), "a");
    const list = (await screen.findByRole("listbox")).parentElement!;
    await Promise.all(list.getAnimations().map((one) => one.finished));
    const field = input().getBoundingClientRect();
    const panel = list.getBoundingClientRect();
    expect(Math.abs(panel.width - field.width)).toBeLessThanOrEqual(1);
    expect(panel.top).toBeGreaterThanOrEqual(field.bottom);
  });

  it("draws a row a thumb can hit in a narrow window, and a shorter one at a desk", async () => {
    render(() => <Form />);
    await userEvent.type(input(), "a");
    const heights = () =>
      screen.getAllByRole("option").map((row) => (row as HTMLElement).offsetHeight);
    await screen.findByRole("listbox");
    expect(Math.min(...heights())).toBeGreaterThanOrEqual(44);
    await page.viewport(1280, 700);
    await waitFor(() => expect(Math.max(...heights())).toBeLessThan(44));
  });

  it("outlines the highlighted row in a contrast theme", async () => {
    onTestFinished(() => emulateMedia({ forcedColors: "none" }));
    await emulateMedia({ forcedColors: "active" });
    render(() => <Form />);
    await userEvent.type(input(), "ap");
    await screen.findByRole("listbox");
    const outlined = () =>
      screen
        .getAllByRole("option")
        .filter((row) => getComputedStyle(row).outlineStyle !== "none")
        .map((row) => row.id);
    await waitFor(() =>
      expect(outlined()).toEqual([input().getAttribute("aria-activedescendant")]),
    );
    await userEvent.keyboard("{ArrowDown}");
    await waitFor(() =>
      expect(outlined()).toEqual([input().getAttribute("aria-activedescendant")]),
    );
  });

  it("is described and marked wrong by its field, and shuts when disabled", async () => {
    render(() => <Form disabled />);
    const described = input().getAttribute("aria-describedby")!.split(" ");
    expect(described.map((id) => document.getElementById(id)?.textContent)).toContain("Wrong.");
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(input().disabled).toBe(true);
    expect(input().name).toBe("fruit");
  });
});

import { Field } from "@shared/ui/ui/field";
import { Modal } from "@shared/ui/ui/modal";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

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

beforeEach(async () => {
  await page.viewport(600, 700);
});

afterEach(() => {
  cleanup();
  picked.mockReset();
  sent.mockReset();
});

const input = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Fruit" });
const rows = () => screen.queryAllByRole("option").map((row) => row.textContent);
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

  it("says the choice aloud", async () => {
    render(() => <Form />);
    await userEvent.type(input(), "che");
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(document.querySelector("form [aria-live=polite]")!.textContent).toBe("Cherry chosen"),
    );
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

  it("puts the choice back when text left in the field could mean several", async () => {
    render(() => <Form start="cherry" />);
    await userEvent.fill(input(), "ap");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(input().value).toBe("Cherry"));
    expect(picked).not.toHaveBeenCalled();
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

  it("is described and marked wrong by its field, and shuts when disabled", async () => {
    render(() => <Form disabled />);
    const described = input().getAttribute("aria-describedby")!.split(" ");
    expect(described.map((id) => document.getElementById(id)?.textContent)).toContain("Wrong.");
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(input().disabled).toBe(true);
    expect(input().name).toBe("fruit");
  });
});

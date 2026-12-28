import { Field } from "@shared/ui/ui/field";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import Combobox, { type ComboboxOption } from "../src/combobox";

import "./test-support/tailwind.css";

const FRUIT: readonly ComboboxOption[] = [
  { value: "apple", label: "Apple" },
  { value: "apricot", label: "Apricot" },
  { value: "cherry", label: "Cherry" },
];

const nameOf = (value: string) => FRUIT.find((fruit) => fruit.value === value)!.label;

const picked = vi.fn();
const unmatched = vi.fn();

function Form(props: { rows: readonly ComboboxOption[] }) {
  const [value, setValue] = createSignal<string | null>(null);
  const startingWith = (typed: string) =>
    props.rows.filter((fruit) => fruit.label.toLowerCase().startsWith(typed.toLowerCase()));
  return (
    <>
      <Field label="Fruit">
        {(field) => (
          <Combobox
            {...field}
            chosenOnly
            value={value()}
            onChange={(next) => {
              picked(next);
              setValue(next);
            }}
            search={startingWith}
            labelOf={nameOf}
            meantBy={(typed) =>
              startingWith(typed).find((fruit) => fruit.label.toLowerCase() === typed)?.value ??
              null
            }
            onUnmatched={unmatched}
            empty="No fruit matches that."
          />
        )}
      </Field>
      <button type="button" class="mt-72">
        Elsewhere
      </button>
    </>
  );
}

const input = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Fruit" });
const shut = () => waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
const leave = async () => {
  await userEvent.click(screen.getByRole("button", { name: "Elsewhere" }));
  await shut();
};

describe("a combobox that takes only what is chosen", () => {
  beforeEach(() => page.viewport(600, 700));

  afterEach(() => {
    cleanup();
    picked.mockReset();
    unmatched.mockReset();
  });

  it("takes nothing when it is left over one row, and tells the text", async () => {
    render(() => <Form rows={FRUIT} />);
    await userEvent.type(input(), "che");
    expect(await screen.findAllByRole("option")).toHaveLength(1);
    await leave();
    expect(input().value).toBe("che");
    expect(picked).not.toHaveBeenCalled();
    expect(unmatched).toHaveBeenLastCalledWith("che");
  });

  it("settles text that was left once its rows arrive, by what it means", async () => {
    const [rows, setRows] = createSignal<readonly ComboboxOption[]>([]);
    render(() => <Form rows={rows()} />);
    await userEvent.type(input(), "cherry");
    await leave();
    expect(unmatched).toHaveBeenLastCalledWith("cherry");
    setRows(FRUIT);
    await waitFor(() => expect(input().value).toBe("Cherry"));
    expect(picked.mock.calls).toEqual([["cherry"]]);
    expect(unmatched).toHaveBeenLastCalledWith(null);
  });

  it("takes no whole name while the list is open, only once the field is left", async () => {
    const [rows, setRows] = createSignal<readonly ComboboxOption[]>([]);
    render(() => <Form rows={rows()} />);
    await userEvent.type(input(), "cherry");
    setRows(FRUIT);
    expect(await screen.findAllByRole("option")).toHaveLength(1);
    expect(picked).not.toHaveBeenCalled();
    expect(unmatched).toHaveBeenLastCalledWith("cherry");
    await leave();
    expect(picked.mock.calls).toEqual([["cherry"]]);
    expect(unmatched).toHaveBeenLastCalledWith(null);
  });

  it("leaves text that means none of the rows that arrive", async () => {
    const [rows, setRows] = createSignal<readonly ComboboxOption[]>([]);
    render(() => <Form rows={rows()} />);
    await userEvent.type(input(), "cher");
    await leave();
    setRows(FRUIT);
    await userEvent.click(input());
    expect(await screen.findAllByRole("option")).toHaveLength(1);
    expect(input().value).toBe("cher");
    expect(picked).not.toHaveBeenCalled();
    expect(unmatched).toHaveBeenLastCalledWith("cher");
  });
});

import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { CONTROL_HEIGHT } from "../../src/ui/control";
import { Field } from "../../src/ui/field";
import { Input } from "../../src/ui/input";
import { ProfileHandleInput } from "../../src/ui/profile-handle-input";

afterEach(cleanup);

describe("ProfileHandleInput", () => {
  it("the @ sits in the input's parent, the box, which carries the field corner", () => {
    render(() => <ProfileHandleInput aria-label="Handle" />);
    const input = screen.getByRole("textbox", { name: "Handle" });
    const box = input.parentElement!;
    expect([
      box.contains(screen.getByText("@")),
      box.classList.contains("base:rounded-ui-field"),
      input.classList.contains("base:rounded-ui-field"),
    ]).toEqual([true, true, false]);
  });

  it("the @ is hidden from assistive tech and not in the value", () => {
    const typed: string[] = [];
    render(() => (
      <ProfileHandleInput aria-label="Handle" onInput={(e) => typed.push(e.currentTarget.value)} />
    ));
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(screen.getByText("@").getAttribute("aria-hidden")).toBe("true");
    expect(input.value).toBe("");
    fireEvent.input(input, { target: { value: "alice" } });
    expect([typed, input.value]).toEqual([["alice"], "alice"]);
  });

  it("names the control by its label alone — the @ isn't part of it", () => {
    render(() => (
      <label>
        OSN handle <ProfileHandleInput />
      </label>
    ));
    expect(screen.getByRole("textbox", { name: "OSN handle" }).tagName).toBe("INPUT");
  });

  it("wires Field the same as a plain Input", () => {
    render(() => (
      <>
        <Field label="OSN handle" hint="Letters and numbers" errors={["Taken."]}>
          {(field) => <ProfileHandleInput {...field} />}
        </Field>
        <Field label="Plain" hint="Letters and numbers" errors={["Taken."]}>
          {(field) => <Input {...field} />}
        </Field>
      </>
    ));
    const wiring = (el: HTMLElement) => {
      const described = (el.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .map((id) => document.getElementById(id)?.textContent);
      return [el.tagName, el.id.length > 0, described, el.getAttribute("aria-invalid")];
    };
    const handle = screen.getByRole("textbox", { name: "OSN handle" });
    const plain = screen.getByRole("textbox", { name: "Plain" });
    expect(wiring(handle)).toEqual(wiring(plain));
    expect(handle.getAttribute("aria-invalid")).toBe("true");
  });

  it("class and size reach the box, not the input", () => {
    render(() => <ProfileHandleInput class="w-40" size="touch" aria-label="Handle" />);
    const input = screen.getByRole("textbox");
    const box = input.parentElement!;
    const height = CONTROL_HEIGHT.touch.split(" ");
    expect([
      box.classList.contains("w-40"),
      height.every((c) => box.classList.contains(c)),
      input.classList.contains("w-40"),
      height.some((c) => input.classList.contains(c)),
    ]).toEqual([true, true, false, false]);
  });

  it("combobox attributes, id, name and handlers reach the input", () => {
    const keys: string[] = [];
    const [active, setActive] = createSignal("o1");
    render(() => (
      <ProfileHandleInput
        id="own"
        name="handle"
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the input is the combobox: ARIA 1.2 puts the role on it
        role="combobox"
        aria-label="Handle"
        aria-expanded="true"
        aria-controls="l"
        aria-autocomplete="list"
        aria-activedescendant={active()}
        onKeyDown={(e) => keys.push(e.key)}
      />
    ));
    const combobox = screen.getByRole("combobox", { name: "Handle" });
    expect([
      combobox.tagName,
      combobox.id,
      combobox.getAttribute("name"),
      combobox.getAttribute("aria-expanded"),
      combobox.getAttribute("aria-controls"),
      combobox.getAttribute("aria-autocomplete"),
      combobox.getAttribute("aria-activedescendant"),
    ]).toEqual(["INPUT", "own", "handle", "true", "l", "list", "o1"]);
    expect(combobox.parentElement!.getAttribute("role")).toBeNull();
    setActive("o2");
    flush();
    expect(combobox.getAttribute("aria-activedescendant")).toBe("o2");
    fireEvent.keyDown(combobox, { key: "ArrowDown" });
    expect(keys).toEqual(["ArrowDown"]);
  });

  it("a caller's ref receives the input", () => {
    let got: HTMLInputElement | undefined;
    render(() => (
      <ProfileHandleInput aria-label="Handle" ref={(el: HTMLInputElement) => (got = el)} />
    ));
    expect(got).toBe(screen.getByRole("textbox"));
  });

  it("placeholder defaults to one space, the caller's wins", () => {
    render(() => (
      <>
        <ProfileHandleInput aria-label="none" />
        <ProfileHandleInput aria-label="own" placeholder="alice" />
        <ProfileHandleInput aria-label="empty" placeholder="" />
      </>
    ));
    const placeholder = (name: string) =>
      screen.getByRole("textbox", { name }).getAttribute("placeholder");
    expect([placeholder("none"), placeholder("own"), placeholder("empty")]).toEqual([
      " ",
      "alice",
      " ",
    ]);
  });

  it("pressing the @ focuses the input and fires the caller's onFocus once; not when disabled", () => {
    const focused: string[] = [];
    render(() => (
      <>
        <ProfileHandleInput aria-label="open" onFocus={() => focused.push("open")} />
        <ProfileHandleInput aria-label="shut" disabled onFocus={() => focused.push("shut")} />
      </>
    ));
    const [open, shut] = screen.getAllByRole("textbox");
    const [openAt, shutAt] = screen.getAllByText("@");
    expect(fireEvent.mouseDown(openAt!)).toBe(false);
    expect(document.activeElement).toBe(open);
    expect(fireEvent.mouseDown(shutAt!)).toBe(true);
    expect(document.activeElement).not.toBe(shut);
    expect(focused).toEqual(["open"]);
  });

  it("leaves a press on the input itself, and any but the main button, to the browser", () => {
    render(() => <ProfileHandleInput aria-label="Handle" />);
    const input = screen.getByRole("textbox");
    expect(fireEvent.mouseDown(input)).toBe(true);
    expect(fireEvent.mouseDown(screen.getByText("@"), { button: 2 })).toBe(true);
    expect(document.activeElement).not.toBe(input);
  });
});

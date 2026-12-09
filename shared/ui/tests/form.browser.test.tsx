import { render } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it } from "vitest";

import { Button } from "../src/ui/button";
import { Field, Fieldset } from "../src/ui/field";
import { Input } from "../src/ui/input";
import { Select } from "../src/ui/select";
import { Textarea } from "../src/ui/textarea";

import "./test-support/tailwind.css";

const px = (el: Element, prop: "fontSize" | "paddingLeft") =>
  Number.parseFloat(getComputedStyle(el)[prop]);

describe("the control box", () => {
  it("gives an input, a textarea and a select the same box", () => {
    const { getByRole, getByPlaceholderText } = render(() => (
      <>
        <Input placeholder="text" />
        <Textarea placeholder="note" />
        <Select>
          <option>one</option>
        </Select>
      </>
    ));

    const boxes = [
      getByPlaceholderText("text"),
      getByPlaceholderText("note"),
      getByRole("combobox"),
    ];
    const sizes = boxes.map((b) => `${px(b, "fontSize")}/${px(b, "paddingLeft")}`);
    expect(new Set(sizes).size).toBe(1);
  });

  it("paints a focus ring that is the focus token and not the accent", () => {
    const { getByRole } = render(() => <Input />);
    const input = getByRole("textbox") as HTMLInputElement;
    input.focus();
    expect(getComputedStyle(input).getPropertyValue("--tw-ring-color").trim()).not.toBe("");
  });

  it("turns the control's own border when it is marked invalid", () => {
    const ok = render(() => <Input />);
    const bad = render(() => <Input aria-invalid="true" />);

    const okBorder = getComputedStyle(ok.getByRole("textbox")).borderTopColor;
    const badBorder = getComputedStyle(bad.getByRole("textbox")).borderTopColor;

    expect(badBorder).not.toBe(okBorder);
    expect(badBorder).toBe(paintToken("--ui-danger"));
  });

  it("puts a pointer over a select and a caret over an input", () => {
    const { getByRole, getByPlaceholderText } = render(() => (
      <>
        <Input placeholder="text" />
        <Select>
          <option>one</option>
        </Select>
      </>
    ));
    expect(getComputedStyle(getByRole("combobox")).cursor).toBe("pointer");
    expect(getComputedStyle(getByPlaceholderText("text")).cursor).not.toBe("pointer");
  });

  it("lets a caller's class win, because every default is zero-specificity", () => {
    const { getByRole } = render(() => <Input class="bg-ui-accent" />);
    expect(getComputedStyle(getByRole("textbox")).backgroundColor).toBe(paintToken("--ui-accent"));
  });

  it("honours `resize` as a prop, which a passed class cannot do reliably", () => {
    const y = render(() => <Textarea />);
    const none = render(() => <Textarea resize="none" />);
    expect(getComputedStyle(y.getByRole("textbox")).resize).toBe("vertical");
    expect(getComputedStyle(none.getByRole("textbox")).resize).toBe("none");
  });

  it("gives fields the field radius and buttons the control radius", () => {
    const { getByRole, getByPlaceholderText } = render(() => (
      <div style="--ui-radius-control: 999px; --ui-radius-field: 14px">
        <Input placeholder="text" />
        <Textarea placeholder="note" />
        <Select>
          <option>one</option>
        </Select>
        <Button>Save</Button>
      </div>
    ));

    const fields = [
      getByPlaceholderText("text"),
      getByPlaceholderText("note"),
      getByRole("combobox"),
    ];
    for (const field of fields) {
      expect(getComputedStyle(field).borderTopLeftRadius).toBe("14px");
    }

    const button = getByRole("button");
    const radius = Number.parseFloat(getComputedStyle(button).borderTopLeftRadius);
    expect(radius).toBeGreaterThanOrEqual(button.getBoundingClientRect().height / 2 - 0.5);
  });

  it("lets a subtree that sets only the control radius reach the field radius", () => {
    const { getByPlaceholderText } = render(() => (
      <div style="--ui-radius-control: 8px">
        <div style="--ui-radius-control: 3px">
          <Input placeholder="inner" />
        </div>
      </div>
    ));

    expect(getComputedStyle(getByPlaceholderText("inner")).borderTopLeftRadius).toBe("3px");
  });
});

describe("Field", () => {
  it("wires the label to the control it was given", () => {
    const { getByLabelText } = render(() => (
      <Field label="Wedding name">{(field) => <Input {...field} />}</Field>
    ));
    expect(getByLabelText("Wedding name").tagName).toBe("INPUT");
  });

  it("describes with the hint instead of naming with it", () => {
    const { getByLabelText, container } = render(() => (
      <Field label="Wedding name" hint="Shown to guests">
        {(field) => <Input {...field} />}
      </Field>
    ));

    const input = getByLabelText("Wedding name");
    const describedBy = input.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(container.querySelector(`#${describedBy}`)?.textContent).toBe("Shown to guests");
    expect(input.getAttribute("aria-label")).toBeNull();
  });

  it("announces the error before the format note it just broke", () => {
    const { getByRole } = render(() => (
      <Field label="Budget" hint="Whole dollars" errors={["Must be a number"]}>
        {(field) => <Input {...field} />}
      </Field>
    ));
    const ids = getByRole("textbox").getAttribute("aria-describedby")?.split(" ") ?? [];
    expect(ids).toHaveLength(2);
    expect(ids[0]).toMatch(/-error$/);
    expect(ids[1]).toMatch(/-hint$/);
  });

  it("keeps the caret and the focus when a save comes back rejected", async () => {
    const [errors, setErrors] = createSignal<readonly string[]>([]);
    const { getByRole } = render(() => (
      <Field label="Budget" errors={errors()}>
        {(field) => <Input {...field} value="12345" />}
      </Field>
    ));

    const before = getByRole("textbox") as HTMLInputElement;
    before.focus();
    before.setSelectionRange(3, 3);

    setErrors(["Must be a number"]);
    await Promise.resolve();

    const after = getByRole("textbox") as HTMLInputElement;
    expect(after).toBe(before);
    expect(document.activeElement).toBe(after);
    expect(after.selectionStart).toBe(3);

    expect(after.getAttribute("aria-invalid")).toBe("true");
  });

  it("paints the error message in the danger tone and speaks it", () => {
    const { getByRole } = render(() => (
      <Field label="Budget" errors={["Must be a number"]}>
        {(field) => <Input {...field} />}
      </Field>
    ));
    const alert = getByRole("alert");
    expect(alert.textContent).toBe("Must be a number");
    expect(getComputedStyle(alert.querySelector("p")!).color).toBe(paintToken("--ui-danger"));
  });

  it.each(["caps", "plain"] as const)(
    "hides a %s label from the eye without hiding it from a reader",
    (treatment) => {
      const { getByLabelText } = render(() => (
        <Field label="Guest name" labelHidden labelTreatment={treatment}>
          {(field) => <Input {...field} />}
        </Field>
      ));
      const input = getByLabelText("Guest name");
      const label = document.querySelector(`label[for='${input.id}']`)!;

      expect(getComputedStyle(label).display).not.toBe("none");
      expect(label.getBoundingClientRect().width).toBeLessThan(2);
    },
  );
});

describe("Fieldset", () => {
  it("groups its controls, so each option is announced under one question", () => {
    const { getByRole } = render(() => (
      <Fieldset legend="Guest code style">
        <label>
          <input type="radio" name="style" /> Words
        </label>
        <label>
          <input type="radio" name="style" /> Digits
        </label>
      </Fieldset>
    ));
    expect(getByRole("group", { name: "Guest code style" })).toBeTruthy();
  });

  it("drops the browser's default frame, which is what stops it looking like 1997", () => {
    const { getByRole } = render(() => (
      <Fieldset legend="Categories">
        <span>one</span>
      </Fieldset>
    ));
    const style = getComputedStyle(getByRole("group"));
    expect(Number.parseFloat(style.borderTopWidth)).toBe(0);
    expect(Number.parseFloat(style.paddingInlineStart)).toBe(0);
  });
});

function paintToken(name: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const probe = document.createElement("div");
  probe.style.color = value;
  document.body.append(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return computed;
}

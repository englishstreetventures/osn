import { Button } from "@shared/ui/ui/button";
import { Input } from "@shared/ui/ui/input";
import { render } from "@solidjs/testing-library";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { commands, userEvent } from "vitest/browser";

import "../../src/App.css";

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function paint(value: string): string {
  const probe = document.createElement("div");
  probe.style.color = value;
  document.body.append(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return computed;
}

beforeAll(() => {
  document.documentElement.classList.remove("dark");

  const stop = document.createElement("style");
  stop.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(stop);
});

afterEach(() => {
  document.documentElement.classList.remove("dark");
});

describe("the contract reaches the pixel", () => {
  it("paints the default button with the app's own `--primary`", () => {
    const { getByRole } = render(() => <Button>Save</Button>);
    expect(getComputedStyle(getByRole("button")).backgroundColor).toBe(paint(token("--primary")));
  });

  it("paints its label with the app's own `--primary-foreground`", () => {
    const { getByRole } = render(() => <Button>Save</Button>);
    expect(getComputedStyle(getByRole("button")).color).toBe(paint(token("--primary-foreground")));
  });

  it("follows `.dark`, because the mapping is aliases rather than literals", () => {
    const { getByRole } = render(() => <Button>Save</Button>);
    const button = getByRole("button");
    const light = getComputedStyle(button).backgroundColor;

    document.documentElement.classList.add("dark");
    const dark = getComputedStyle(button).backgroundColor;

    expect(dark).not.toBe(light);
    expect(dark).toBe(paint(token("--primary")));
  });

  it("gives the destructive button legible ink in dark mode", () => {
    document.documentElement.classList.add("dark");
    const { getByRole } = render(() => <Button variant="destructive">Delete</Button>);
    const style = getComputedStyle(getByRole("button"));

    expect(style.color).toBe(paint(token("--destructive-foreground")));
    expect(style.color).not.toBe("rgb(255, 255, 255)");
  });

  it("keeps component defaults at zero specificity, so a call site still wins", () => {
    const { getByRole } = render(() => <Button class="bg-ui-danger">Save</Button>);
    expect(getComputedStyle(getByRole("button")).backgroundColor).toBe(paint(token("--ui-danger")));
  });

  it("gives a control the app's own radius, which here is a pill", () => {
    const { getByRole } = render(() => <Button>Save</Button>);
    const radius = Number.parseFloat(getComputedStyle(getByRole("button")).borderTopLeftRadius);

    const height = getByRole("button").getBoundingClientRect().height;
    expect(radius).toBeGreaterThanOrEqual(height / 2 - 0.5);
  });

  it("gives a text field the field radius, 8px, while its buttons stay pills", () => {
    const { getByRole } = render(() => <Input aria-label="Name" />);
    expect(getComputedStyle(getByRole("textbox")).borderTopLeftRadius).toBe("8px");
  });

  it("sizes a control from the contract's scale, not Tailwind's", () => {
    const { getByRole } = render(() => <Button>Save</Button>);
    const fontSize = getComputedStyle(getByRole("button")).fontSize;
    expect(fontSize).toBe(
      getComputedStyle(document.documentElement).getPropertyValue("--ui-text-base").trim(),
    );
    expect(fontSize).toBe("14px");
  });
});

describe("focus in normal colours", () => {
  it("keeps Button's ring and draws no outline, under the app's base focus rule", async () => {
    const { getByRole } = render(() => (
      <div>
        <button type="button">Before</button>
        <Button>Save</Button>
      </div>
    ));
    getByRole("button", { name: "Before" }).focus();
    await userEvent.keyboard("{Tab}");
    const button = getByRole("button", { name: "Save" });
    expect(button.matches(":focus-visible")).toBe(true);
    const style = getComputedStyle(button);
    expect(style.outlineStyle).toBe("none");
    expect(style.boxShadow).not.toBe("none");
  });
});

describe("focus in a contrast theme", () => {
  afterEach(async () => {
    await commands.emulateMedia({ forcedColors: "none" });
  });

  it("outlines a button reached from the keyboard, where the theme drops its ring", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    const { getByRole } = render(() => (
      <div>
        <button type="button">Before</button>
        <Button>Save</Button>
      </div>
    ));
    getByRole("button", { name: "Before" }).focus();
    await userEvent.keyboard("{Tab}");
    const button = getByRole("button", { name: "Save" });
    expect(document.activeElement).toBe(button);
    expect(button.matches(":focus-visible")).toBe(true);
    const style = getComputedStyle(button);
    expect([style.outlineStyle, style.outlineWidth]).toEqual(["solid", "2px"]);
    expect(style.outlineColor).not.toBe("rgba(0, 0, 0, 0)");
  });
});

import { render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { Modal } from "../src/ui/modal";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../src/ui/tabs";
import { emulateMedia } from "./test-support/motion";

import "./test-support/tailwind.css";

type Status = "going" | "maybe" | "not_going" | "invited";

function mount(
  props: {
    panels?: boolean;
    disabled?: Status;
    follows?: boolean;
  } = {},
) {
  const [tab, setTab] = createSignal<Status>("going");
  const chosen = vi.fn((value: string) => {
    if (props.follows !== false) setTab(value as Status);
  });
  const tabs: [Status, string][] = [
    ["going", "Going"],
    ["maybe", "Maybe"],
    ["not_going", "Not going"],
    ["invited", "Invited"],
  ];
  render(() => (
    <Modal open onClose={() => {}} label="Guest list">
      <Tabs value={tab()} onValueChange={chosen}>
        <TabsList aria-label="Replies">
          {tabs.map(([value, label]) => (
            <TabsTrigger value={value} size="sm" disabled={props.disabled === value}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {props.panels &&
          tabs.map(([value, label]) => <TabsContent value={value}>{label} people</TabsContent>)}
      </Tabs>
    </Modal>
  ));
  return { tab, setTab, chosen };
}

const tabNamed = (name: string) => screen.getByRole("tab", { name });

function selected() {
  return screen
    .getAllByRole("tab")
    .filter((el) => el.getAttribute("aria-selected") === "true")
    .map((el) => el.textContent);
}

describe("Tabs inside a Modal", () => {
  it("names its list for a screen reader", () => {
    mount();

    const list = screen.getByRole("tablist", { name: "Replies" });
    expect(list.closest("dialog")).not.toBeNull();
  });

  it("tells its caller which tab a press chose, and shows it chosen", async () => {
    const { chosen, tab } = mount();

    await userEvent.click(tabNamed("Not going"));

    expect(chosen).toHaveBeenCalledTimes(1);
    expect(chosen.mock.calls[0]?.[0]).toBe("not_going");
    expect(tab()).toBe("not_going");
    await vi.waitFor(() => expect(selected()).toEqual(["Not going"]));
  });

  it("shows the caller's tab, and keeps it when the caller turns a press down", async () => {
    const { setTab, chosen } = mount({ follows: false });

    setTab("invited");
    flush();
    await vi.waitFor(() => expect(selected()).toEqual(["Invited"]));

    await userEvent.click(tabNamed("Maybe"));

    expect(chosen).toHaveBeenCalledWith("maybe");
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    expect(selected()).toEqual(["Invited"]);
  });

  it("points no tab at a panel that is not on the page", () => {
    mount();

    for (const tab of screen.getAllByRole("tab")) {
      expect(tab.hasAttribute("aria-controls")).toBe(false);
    }
  });

  it("points each tab at its own panel when the panels are there", async () => {
    mount({ panels: true });

    const tab = tabNamed("Going");
    const panel = await vi.waitFor(() => screen.getByRole("tabpanel"));
    expect(tab.getAttribute("aria-controls")).toBe(panel.id);
    expect(panel.getAttribute("aria-labelledby")).toBe(tab.id);
    expect(panel.textContent).toBe("Going people");
  });

  it("moves to and chooses the next tab with the arrow keys, Home and End", async () => {
    const { chosen } = mount();
    tabNamed("Going").focus();

    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(tabNamed("Maybe"));
    expect(chosen).toHaveBeenLastCalledWith("maybe");

    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(tabNamed("Invited"));
    expect(chosen).toHaveBeenLastCalledWith("invited");

    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(tabNamed("Going"));
    expect(chosen).toHaveBeenLastCalledWith("going");

    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(tabNamed("Invited"));

    await userEvent.keyboard("{Home}");
    expect(document.activeElement).toBe(tabNamed("Going"));
    await vi.waitFor(() => expect(selected()).toEqual(["Going"]));
  });

  it("never chooses a disabled tab, by press or by arrow key", async () => {
    const { chosen } = mount({ disabled: "maybe" });

    await userEvent.click(tabNamed("Maybe"), { force: true });
    expect(chosen).not.toHaveBeenCalled();

    tabNamed("Going").focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(tabNamed("Maybe"));
    expect(chosen).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(selected()).toEqual(["Going"]));
  });

  it("dims a disabled tab, and a pointer over it fills nothing", async () => {
    await emulateMedia({ reducedMotion: "reduce" });
    onTestFinished(() => emulateMedia({ reducedMotion: "no-preference" }));
    mount({ disabled: "maybe" });

    const tab = tabNamed("Maybe");
    await userEvent.hover(tab);
    const style = getComputedStyle(tab);
    expect(style.opacity).toBe("0.5");
    expect(style.cursor).toBe("not-allowed");
    expect(style.backgroundColor).toBe("rgba(0, 0, 0, 0)");
  });

  it("fades only its colours, so a focus ring arrives at once", () => {
    mount();

    expect(getComputedStyle(tabNamed("Going")).transitionProperty).toBe("color, background-color");
  });

  it("opens on the tab its caller starts it on, and follows a press itself", async () => {
    render(() => (
      <Tabs defaultValue="maybe">
        <TabsList aria-label="Replies">
          <TabsTrigger value="going">Going</TabsTrigger>
          <TabsTrigger value="maybe">Maybe</TabsTrigger>
        </TabsList>
      </Tabs>
    ));

    expect(selected()).toEqual(["Maybe"]);
    await userEvent.click(tabNamed("Going"));
    await vi.waitFor(() => expect(selected()).toEqual(["Going"]));
  });

  it("draws the chosen tab on the accent and the others without it", async () => {
    mount();

    const on = tabNamed("Going");
    const off = tabNamed("Maybe");
    const accent = getComputedStyle(document.documentElement)
      .getPropertyValue("--ui-accent")
      .trim();
    const probe = document.createElement("span");
    probe.style.color = accent;
    document.body.append(probe);
    const accentRgb = getComputedStyle(probe).color;
    probe.remove();

    expect(on.hasAttribute("data-selected")).toBe(true);
    expect(getComputedStyle(on).backgroundColor).toBe(accentRgb);
    expect(off.hasAttribute("data-selected")).toBe(false);
    expect(getComputedStyle(off).backgroundColor).not.toBe(accentRgb);
  });

  describe("in a contrast theme", () => {
    afterEach(() => emulateMedia({ forcedColors: "none" }));

    it("still marks the chosen tab, with an underline the others lack", async () => {
      await emulateMedia({ forcedColors: "active" });
      mount();

      expect(matchMedia("(forced-colors: active)").matches).toBe(true);
      expect(getComputedStyle(tabNamed("Going")).textDecorationLine).toBe("underline");
      expect(getComputedStyle(tabNamed("Maybe")).textDecorationLine).toBe("none");
    });
  });

  it("rings a panel that takes focus from the keyboard, as it does the tabs", async () => {
    mount({ panels: true });

    const panel = await vi.waitFor(() => screen.getByRole("tabpanel"));
    tabNamed("Going").focus();
    await userEvent.keyboard("{Tab}");

    expect(document.activeElement).toBe(panel);
    expect(getComputedStyle(panel).outlineStyle).toBe("auto");
  });
});

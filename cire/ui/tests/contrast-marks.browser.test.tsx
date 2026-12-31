import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, For } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import Button, { type ButtonVariant } from "../src/button";
import SegmentedTabs from "../src/segmented-tabs";

import "./test-support/tailwind.css";
import { distance, shot } from "./test-support/mark-shape";

type Preference = { forcedColors?: "active" | "none" };
const emulateMedia = (options: Preference) =>
  (commands as unknown as { emulateMedia: (o: Preference) => Promise<void> }).emulateMedia(options);

afterEach(async () => {
  await emulateMedia({ forcedColors: "none" });
  cleanup();
});

const VARIANTS = [
  "choice",
  "toggle",
  "glass",
  "primary",
] as const satisfies readonly ButtonVariant[];
const RIMS = [4, 3, 2, 1, 0, -1] as const;

async function rim(el: HTMLElement): Promise<string> {
  const root = screen.getByTestId("ground");
  const seen = await shot(root);
  const from = root.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  const x = Math.floor(box.left + box.width / 2 - from.left);
  const ground = seen.at(1, 1);
  return RIMS.map((out) =>
    distance(seen.at(x, Math.round(box.top - from.top) - out), ground) > 60 ? "#" : ".",
  ).join("");
}

const look = (el: Element) => {
  const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(el);
  return `${outlineWidth} ${outlineStyle} ${outlineOffset}`;
};

function Ground(props: { children: JSX.Element }) {
  return (
    <div data-testid="ground" class="bg-ui-ground flex flex-col items-start gap-4 p-6">
      {props.children}
    </div>
  );
}

function Pair(props: { variant: ButtonVariant; state: "aria-pressed" | "aria-checked" }) {
  const [chosen, setChosen] = createSignal("On");
  return (
    <Ground>
      <For each={["On", "Off"]}>
        {(name) => (
          <Button
            variant={props.variant}
            role={props.state === "aria-checked" ? "radio" : undefined}
            onClick={() => setChosen(name)}
            {...{ [props.state]: chosen() === name ? "true" : "false" }}
          >
            {name}
          </Button>
        )}
      </For>
    </Ground>
  );
}

const named = (name: string) => screen.getByText(name).closest<HTMLElement>("button")!;

async function focus(el: HTMLElement) {
  await userEvent.keyboard("{Shift}");
  el.focus();
  expect(el.matches(":focus-visible")).toBe(true);
}

describe("a chosen Button in a contrast theme", () => {
  for (const variant of VARIANTS) {
    for (const state of ["aria-pressed", "aria-checked"] as const) {
      it(`has an edge twice as thick as the others', ${variant} by ${state}`, async () => {
        await emulateMedia({ forcedColors: "active" });
        render(() => <Pair variant={variant} state={state} />);
        expect(await rim(named("On"))).toBe("...##.");
        expect(await rim(named("Off"))).toBe("....#.");
      });
    }

    it(`keeps that edge inside the focus ring, ${variant}`, async () => {
      await emulateMedia({ forcedColors: "active" });
      render(() => <Pair variant={variant} state="aria-pressed" />);
      await focus(named("On"));
      expect(await rim(named("On"))).toBe("##.##.");
      await focus(named("Off"));
      expect(await rim(named("Off"))).toBe("##..#.");
    });
  }

  it("moves nothing as the choice moves", async () => {
    await page.viewport(390, 800);
    await emulateMedia({ forcedColors: "active" });
    render(() => <Pair variant="choice" state="aria-pressed" />);
    const boxes = () =>
      ["On", "Off"].map((name) => JSON.stringify(named(name).getBoundingClientRect()));
    const before = boxes();
    await userEvent.click(named("Off"));
    expect(named("Off").getAttribute("aria-pressed")).toBe("true");
    expect(boxes()).toEqual(before);
    expect(await rim(named("On"))).toBe("....#.");
    await focus(named("On"));
    expect(await rim(named("Off"))).toBe("...##.");
  });

  it("has no outline of its own in the app's colours, and the one focus ring", async () => {
    for (const variant of VARIANTS) {
      render(() => <Pair variant={variant} state="aria-pressed" />);
      expect(getComputedStyle(named("On")).outlineStyle).toBe("none");
      await focus(named("On"));
      expect(look(named("On"))).toBe("2px solid 2px");
      cleanup();
    }
  });
});

describe("a strip's chosen tab in a contrast theme", () => {
  const strip = (scroll: boolean) => (
    <Ground>
      <SegmentedTabs
        items={["Hero", "Story"].map((label) => ({ value: label, label }))}
        value="Hero"
        onChange={() => {}}
        label="Sections"
        semantics="tabs"
        scroll={scroll}
        class="flex"
      />
    </Ground>
  );

  for (const scroll of [false, true]) {
    it(`shows focus apart from the choice${scroll ? ", in a strip that scrolls" : ""}`, async () => {
      await emulateMedia({ forcedColors: "active" });
      render(() => strip(scroll));
      const rest = await rim(named("Hero"));
      await focus(named("Hero"));
      expect(look(named("Hero"))).toBe("5px double -1px");
      const chosen = await rim(named("Hero"));
      expect(chosen).not.toBe(rest);
      await focus(named("Story"));
      expect(look(named("Story"))).toBe("2px solid 2px");
      expect(await rim(named("Story"))).not.toBe(chosen);
    });
  }
});

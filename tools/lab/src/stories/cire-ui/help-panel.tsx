import type { JSX } from "@solidjs/web";
import { flush, For, onSettled } from "solid-js";

import type { ControlSpec, Story, StoryArgs } from "../../lab/types.ts";
import { Eyebrow, Gallery } from "../design-system/chrome.tsx";
import { type CireTheme, cireStyle } from "./cire-mapping.ts";

const THEME_OPTIONS = ["both", "dark", "light"] as const;

interface PanelArgs extends StoryArgs {
  cireTheme: (typeof THEME_OPTIONS)[number];
}

const CONTROLS = {
  cireTheme: { kind: "select", options: THEME_OPTIONS },
} as const satisfies Record<string, ControlSpec>;

const MOTION: JSX.CSSProperties = {
  "--motion-scale": "1",
  "--dur-fast": "90ms",
  "--dur-base": "150ms",
  "--ease-in-out": "cubic-bezier(0.65, 0, 0.35, 1)",
  "--ease-out": "cubic-bezier(0.23, 1, 0.32, 1)",
};

/** Stands in for the support address a portal passes. */
export const SUPPORT = "support@example.test";

/** What a stub does to a panel once it is drawn: types in it, or presses its button. */
export type Drive = (panel: HTMLElement) => void;

/** Types `words` into the first box `selector` finds. */
export function typeInto(panel: HTMLElement, selector: string, words: string): void {
  const box = panel.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  if (!box) return;
  box.value = words;
  box.dispatchEvent(new InputEvent("input", { bubbles: true }));
  flush();
}

/** Presses the first button in the panel that shows the word `label`. */
export function press(panel: HTMLElement, label: string): void {
  for (const button of panel.querySelectorAll("button")) {
    if (button.innerText.trim() !== label) continue;
    button.click();
    flush();
    return;
  }
}

function Panel(props: { theme: CireTheme; drive?: Drive | undefined; children: JSX.Element }) {
  let panel: HTMLDivElement | undefined;
  onSettled(() => {
    const { drive } = props;
    if (!drive) return;
    const start = window.setTimeout(() => {
      if (panel) drive(panel);
    });
    return () => window.clearTimeout(start);
  });
  return (
    <div
      ref={(el) => {
        panel = el;
      }}
      class="rounded-ui-lg border-ui-hairline bg-ui-ground text-ui-ink flex min-w-0 flex-1 basis-72 flex-col gap-5 border p-5 leading-normal"
      style={{ ...cireStyle(props.theme), ...MOTION }}
    >
      <Eyebrow>cire · {props.theme}</Eyebrow>
      {props.children}
    </div>
  );
}

/** One state of a Help part, drawn on both of cire's grounds. */
export function helpStory(options: {
  title: string;
  intro: JSX.Element;
  drive?: Drive | undefined;
  draw: () => JSX.Element;
}): Story<PanelArgs> {
  return {
    args: { cireTheme: "both" },
    controls: CONTROLS,
    render: (args) => (
      <Gallery title={`cire/ui ${options.title}`} intro={options.intro}>
        <div class="flex flex-wrap items-start gap-6">
          <For each={args.cireTheme === "both" ? (["dark", "light"] as const) : [args.cireTheme]}>
            {(theme) => (
              <Panel theme={theme} drive={options.drive}>
                {options.draw()}
              </Panel>
            )}
          </For>
        </div>
      </Gallery>
    ),
  };
}

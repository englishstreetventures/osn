import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { commands, page } from "vitest/browser";

import Button, { type ButtonVariant, buttonClass } from "../src/button";

import "./test-support/tailwind.css";

const input = commands as unknown as {
  emulateMedia: (o: { reducedMotion?: "reduce" | "no-preference" }) => Promise<void>;
  pressPointer: (o: { selector: string }) => Promise<void>;
  releasePointer: () => Promise<void>;
  holdKey: (key: string) => Promise<void>;
  releaseKey: (key: string) => Promise<void>;
};

const VARIANTS = Object.keys({
  primary: 1,
  cta: 1,
  outline: 1,
  quiet: 1,
  bar: 1,
  quietDanger: 1,
  choice: 1,
  toggle: 1,
  glass: 1,
  tile: 1,
  dashed: 1,
  field: 1,
  danger: 1,
  chip: 1,
  round: 1,
  link: 1,
  subtle: 1,
  touchLink: 1,
  bare: 1,
  bareDanger: 1,
} satisfies Record<ButtonVariant, 1>) as ButtonVariant[];

const PRESSED = "0.97";
const TARGET = '[data-testid="target"]';

const shot = (name: string) => `__screenshots__/press.browser.test.tsx/${name}.png`;

let stopTrackingListeners: (() => void) | undefined;

afterEach(async () => {
  stopTrackingListeners?.();
  stopTrackingListeners = undefined;
  await input.releasePointer();
  await input.releaseKey("Space");
  await input.releaseKey("Enter");
  await input.emulateMedia({ reducedMotion: "no-preference" });
  cleanup();
});

function renderInFrame(children: () => JSX.Element) {
  render(() => (
    <div data-testid="frame" class="bg-ui-ground inline-flex gap-3 p-4">
      {children()}
    </div>
  ));
  return { frame: screen.getByTestId("frame"), target: screen.getByTestId("target") };
}

function scaleTransition(element: Element): CSSTransition | undefined {
  return element
    .getAnimations()
    .find(
      (animation): animation is CSSTransition =>
        animation instanceof CSSTransition && animation.transitionProperty === "scale",
    );
}

async function settled(element: Element) {
  const running = scaleTransition(element);
  if (running) await running.finished;
  await new Promise((resolve) => requestAnimationFrame(resolve));
}

const scaleOf = (element: Element) => getComputedStyle(element).scale;

function tokenMs(from: Element, token: string): number {
  const probe = document.createElement("div");
  probe.style.transitionDuration = `var(${token})`;
  from.append(probe);
  const value = Number.parseFloat(getComputedStyle(probe).transitionDuration) * 1000;
  probe.remove();
  return value;
}

function tokenEasing(from: Element, token: string): string {
  const probe = document.createElement("div");
  probe.style.transitionTimingFunction = `var(${token})`;
  from.append(probe);
  const value = getComputedStyle(probe).transitionTimingFunction;
  probe.remove();
  return value;
}

function expectFastOut(target: Element, frame: Element) {
  const running = scaleTransition(target);
  expect(running, "a transition on scale").toBeDefined();
  const timing = running!.effect!.getTiming();
  expect(timing.duration).toBe(tokenMs(frame, "--dur-fast"));
  expect(timing.easing).toBe(tokenEasing(frame, "--ease-out"));
}

describe("Button pressed by a pointer", () => {
  it("scales to 0.97 on --dur-fast and --ease-out while held, and eases back when let go", async () => {
    const { frame, target } = renderInFrame(() => <Button data-testid="target">Save</Button>);
    expect(scaleOf(target)).toBe("none");

    await input.pressPointer({ selector: TARGET });
    expect(target.matches(":active")).toBe(true);
    expectFastOut(target, frame);
    await settled(target);
    expect(scaleOf(target)).toBe(PRESSED);
    await page.screenshot({ path: shot("pointer-held"), element: frame });

    await input.releasePointer();
    expect(target.matches(":active")).toBe(false);
    expectFastOut(target, frame);
    await settled(target);
    expect(scaleOf(target)).toBe("none");
  });

  it.each(VARIANTS)("presses at variant %s", async (variant) => {
    const { frame, target } = renderInFrame(() => (
      <Button data-testid="target" variant={variant} aria-label="Save">
        {variant === "round" ? <span aria-hidden="true">×</span> : "Save"}
      </Button>
    ));
    await input.pressPointer({ selector: TARGET });
    await settled(target);
    expect(scaleOf(target)).toBe(PRESSED);
    await page.screenshot({ path: shot(`variant-${variant}`), element: frame });
  });

  it("presses a link wearing buttonClass", async () => {
    const { target } = renderInFrame(() => (
      <a
        data-testid="target"
        href="#settings"
        class={buttonClass({ variant: "outline", size: "sm" })}
        onClick={(event) => event.preventDefault()}
      >
        Settings
      </a>
    ));
    await input.pressPointer({ selector: TARGET });
    expect(target.matches(":active")).toBe(true);
    await settled(target);
    expect(scaleOf(target)).toBe(PRESSED);
  });

  it("lets a caller's plain scale class win over the press", async () => {
    const { target } = renderInFrame(() => (
      <Button data-testid="target" class="scale-100">
        Save
      </Button>
    ));
    await input.pressPointer({ selector: TARGET });
    expect(target.matches(":active")).toBe(true);
    await settled(target);
    expect(scaleOf(target)).toBe("1");
  });

  it.each([
    ["translate-x-1", "translate"],
    ["[transform:translateX(4px)]", "transform"],
  ] as const)("keeps a caller's %s while it presses", async (cls, property) => {
    const { target } = renderInFrame(() => (
      <Button data-testid="target" class={cls}>
        Save
      </Button>
    ));
    const before = getComputedStyle(target)[property];
    expect(before, `the caller's ${property}`).not.toBe("none");
    await input.pressPointer({ selector: TARGET });
    await settled(target);
    expect(scaleOf(target)).toBe(PRESSED);
    expect(getComputedStyle(target)[property]).toBe(before);
  });

  it.each([
    ["choice", { "aria-pressed": "true" }],
    ["choice", { role: "radio", "aria-checked": "true" }],
    ["glass", { "aria-pressed": "true" }],
    ["glass", { role: "radio", "aria-checked": "true" }],
  ] as const)(
    "presses a chosen %s on the fast clock, not the choosing one (%o)",
    async (variant, mark) => {
      render(() => (
        <div
          data-testid="frame"
          class="bg-ui-ground inline-flex p-4"
          style={{ "--dur-fast": "70ms", "--dur-base": "170ms" }}
        >
          <Button data-testid="target" variant={variant} {...mark}>
            Phone
          </Button>
        </div>
      ));
      const frame = screen.getByTestId("frame");
      const target = screen.getByTestId("target");

      await input.pressPointer({ selector: TARGET });
      expectFastOut(target, frame);
      await settled(target);
      expect(scaleOf(target)).toBe(PRESSED);
      await input.releasePointer();
      expectFastOut(target, frame);
    },
  );
});

type Tracked = { target: EventTarget; type: string; listener: unknown; capture: boolean };

function trackListeners(names: Map<EventTarget, string>) {
  const live: Tracked[] = [];
  const captureOf = (options?: boolean | EventListenerOptions) =>
    typeof options === "boolean" ? options : Boolean(options?.capture);
  const indexOf = (target: EventTarget, type: string, listener: unknown, capture: boolean) =>
    live.findIndex(
      (l) =>
        l.target === target && l.type === type && l.listener === listener && l.capture === capture,
    );
  const restores = [...names.keys()].map((target) => {
    const own = {
      add: Object.getOwnPropertyDescriptor(target, "addEventListener"),
      remove: Object.getOwnPropertyDescriptor(target, "removeEventListener"),
    };
    const add = target.addEventListener;
    const remove = target.removeEventListener;
    target.addEventListener = (type, listener, options) => {
      const capture = captureOf(options);
      if (
        (type === "keyup" || type === "blur") &&
        listener &&
        indexOf(target, type, listener, capture) === -1
      ) {
        live.push({ target, type, listener, capture });
      }
      add.call(target, type, listener, options);
    };
    target.removeEventListener = (type, listener, options) => {
      const at = indexOf(target, type, listener, captureOf(options));
      if (at !== -1) live.splice(at, 1);
      remove.call(target, type, listener, options);
    };
    return () => {
      for (const [key, descriptor] of [
        ["addEventListener", own.add],
        ["removeEventListener", own.remove],
      ] as const) {
        if (descriptor) Object.defineProperty(target, key, descriptor);
        else delete (target as Partial<EventTarget>)[key];
      }
    };
  });
  stopTrackingListeners = () => {
    for (const restore of restores) restore();
  };
  return () => live.map((l) => `${names.get(l.target)} ${l.type}${l.capture ? " capture" : ""}`);
}

describe("Button pressed from the keyboard", () => {
  it("leaves no listener behind after a held Enter repeats, or when it leaves the page mid-hold", async () => {
    const [shown, setShown] = createSignal(true);
    const downs: boolean[] = [];
    const { target } = renderInFrame(() => (
      <Show when={shown()}>
        <Button data-testid="target" onKeyDown={(event) => downs.push(event.repeat)}>
          Save
        </Button>
      </Show>
    ));
    const listening = trackListeners(
      new Map<EventTarget, string>([
        [document, "document"],
        [window, "window"],
        [target, "button"],
      ]),
    );
    const held = ["document keyup capture", "button blur", "window blur"];
    target.focus();

    await input.holdKey("Enter");
    await input.holdKey("Enter");
    expect(downs).toEqual([false, true]);
    expect(target.hasAttribute("data-enter-press")).toBe(true);
    expect(listening()).toEqual(held);
    await input.releaseKey("Enter");
    expect(target.hasAttribute("data-enter-press")).toBe(false);
    expect(listening()).toEqual([]);

    await input.holdKey("Enter");
    expect(listening()).toEqual(held);
    setShown(false);
    flush();
    expect(target.isConnected).toBe(false);
    expect(listening()).toEqual([]);
    await input.releaseKey("Enter");
    expect(listening()).toEqual([]);
  });

  it("scales while Space is held, and lets go with it", async () => {
    const { frame, target } = renderInFrame(() => <Button data-testid="target">Save</Button>);
    target.focus();
    await input.holdKey("Space");
    expect(target.matches(":active")).toBe(true);
    await settled(target);
    expect(scaleOf(target)).toBe(PRESSED);
    await page.screenshot({ path: shot("space-held"), element: frame });

    await input.releaseKey("Space");
    await settled(target);
    expect(scaleOf(target)).toBe("none");
  });

  it("scales while Enter is held, on the same clock, and lets go with it", async () => {
    let clicks = 0;
    const { frame, target } = renderInFrame(() => (
      <Button data-testid="target" onClick={() => clicks++}>
        Save
      </Button>
    ));
    target.focus();
    await input.holdKey("Enter");
    expect(clicks, "Enter activates on the way down").toBe(1);
    expectFastOut(target, frame);
    await settled(target);
    expect(scaleOf(target)).toBe(PRESSED);
    await page.screenshot({ path: shot("enter-held"), element: frame });

    await input.holdKey("Shift");
    await input.releaseKey("Shift");
    await settled(target);
    expect(scaleOf(target)).toBe(PRESSED);

    await input.releaseKey("Enter");
    expectFastOut(target, frame);
    await settled(target);
    expect(scaleOf(target)).toBe("none");
    expect(target.hasAttribute("data-enter-press")).toBe(false);
  });

  it("lets go of Enter when its click moves focus to another control", async () => {
    let next: HTMLButtonElement | undefined;
    const { target } = renderInFrame(() => (
      <>
        <Button data-testid="target" onClick={() => next?.focus()}>
          Open
        </Button>
        <button
          type="button"
          ref={(el) => {
            next = el;
          }}
        >
          Next
        </button>
      </>
    ));
    target.focus();
    await input.holdKey("Enter");
    expect(document.activeElement).toBe(next);
    await settled(target);
    expect(scaleOf(target)).toBe("none");

    await input.releaseKey("Enter");
    await settled(target);
    expect(scaleOf(target)).toBe("none");
    expect(target.hasAttribute("data-enter-press")).toBe(false);
  });

  it("is not left pressed when its click disables it until the work is done", async () => {
    const [saving, setSaving] = createSignal(false);
    const { target } = renderInFrame(() => (
      <Button data-testid="target" disabled={saving()} onClick={() => setSaving(true)}>
        Save
      </Button>
    ));
    target.focus();
    await input.holdKey("Enter");
    expect(saving()).toBe(true);
    await input.releaseKey("Enter");

    setSaving(false);
    await settled(target);
    expect(target.hasAttribute("data-enter-press")).toBe(false);
    expect(scaleOf(target)).toBe("none");
  });

  it("lets go of Enter when the window loses focus while it is held", async () => {
    const { target } = renderInFrame(() => <Button data-testid="target">Save</Button>);
    target.focus();
    await input.holdKey("Enter");
    await settled(target);
    expect(scaleOf(target)).toBe(PRESSED);

    window.dispatchEvent(new FocusEvent("blur"));
    flush();
    await settled(target);
    expect(scaleOf(target)).toBe("none");
    expect(target.hasAttribute("data-enter-press")).toBe(false);
  });

  it("lets go of Enter even when something it sits in stops the keyup on its way up", async () => {
    const { frame, target } = renderInFrame(() => <Button data-testid="target">Save</Button>);
    frame.addEventListener("keyup", (event) => event.stopPropagation());
    target.focus();
    await input.holdKey("Enter");
    await settled(target);
    expect(scaleOf(target)).toBe(PRESSED);

    await input.releaseKey("Enter");
    await settled(target);
    expect(scaleOf(target)).toBe("none");
    expect(target.hasAttribute("data-enter-press")).toBe(false);
  });

  it("does not press on an Enter a caller's key handler takes over", async () => {
    let clicks = 0;
    const { target } = renderInFrame(() => (
      <Button
        data-testid="target"
        onClick={() => clicks++}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
      >
        Open menu
      </Button>
    ));
    target.focus();
    await input.holdKey("Enter");
    await settled(target);
    expect(clicks).toBe(0);
    expect(scaleTransition(target)).toBeUndefined();
    expect(scaleOf(target)).toBe("none");
  });

  it("still hands every key to a caller's handler, in either form", async () => {
    const seen: string[] = [];
    render(() => (
      <>
        <Button data-testid="plain" onKeyDown={(event) => seen.push(`plain ${event.key}`)}>
          Plain
        </Button>
        <Button
          data-testid="bound"
          onKeyDown={[
            (data: string, event: KeyboardEvent) => seen.push(`${data} ${event.key}`),
            "bound",
          ]}
        >
          Bound
        </Button>
      </>
    ));
    screen.getByTestId("plain").focus();
    await input.holdKey("Enter");
    await input.releaseKey("Enter");
    screen.getByTestId("bound").focus();
    await input.holdKey("a");
    await input.releaseKey("a");
    expect(seen).toEqual(["plain Enter", "bound a"]);
  });
});

const UNAVAILABLE = [
  ["disabled", "pointer", { disabled: true, style: { "pointer-events": "auto" } }],
  ["aria-disabled", "pointer", { "aria-disabled": "true" }],
  ["aria-disabled", "Space", { "aria-disabled": "true" }],
  ["aria-disabled", "Enter", { "aria-disabled": "true" }],
  ["aria-busy", "pointer", { "aria-busy": "true" }],
  ["aria-busy", "Space", { "aria-busy": "true" }],
  ["aria-busy", "Enter", { "aria-busy": "true" }],
] as const;

async function holdDown(target: HTMLElement, by: "pointer" | "Space" | "Enter") {
  if (by === "pointer") await input.pressPointer({ selector: TARGET });
  else {
    target.focus();
    await input.holdKey(by);
  }
}

const reached = (target: Element) =>
  target.matches(":active") || target.hasAttribute("data-enter-press");

describe("Button that does not press", () => {
  it.each(UNAVAILABLE)("does not scale while %s, pressed by %s", async (state, by, props) => {
    const { frame, target } = renderInFrame(() => (
      <Button data-testid="target" {...props}>
        Save
      </Button>
    ));
    await holdDown(target, by);
    expect(reached(target)).toBe(true);
    await settled(target);
    expect(scaleTransition(target)).toBeUndefined();
    expect(scaleOf(target)).toBe("none");
    await page.screenshot({ path: shot(`unavailable-${state}-${by}`), element: frame });
  });

  it.each(["pointer", "Enter"] as const)(
    "does not scale under reduced motion, pressed by %s",
    async (by) => {
      await input.emulateMedia({ reducedMotion: "reduce" });
      expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
      const { target } = renderInFrame(() => <Button data-testid="target">Save</Button>);
      await holdDown(target, by);
      expect(reached(target)).toBe(true);
      await settled(target);
      expect(scaleTransition(target)).toBeUndefined();
      expect(scaleOf(target)).toBe("none");
    },
  );
});

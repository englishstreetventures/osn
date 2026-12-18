import type { ControlFill } from "@shared/ui/ui/control";
import { Input } from "@shared/ui/ui/input";
import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands, userEvent } from "vitest/browser";

import { UsernameInput } from "../src/username-input";

import "./test-support/tailwind.css";

type MediaPreference = { reducedMotion?: "reduce" | "no-preference" };
const emulateMedia = (options: MediaPreference) =>
  (commands as unknown as { emulateMedia: (o: MediaPreference) => Promise<void> }).emulateMedia(
    options,
  );

afterEach(async () => {
  await emulateMedia({ reducedMotion: "no-preference" });
  cleanup();
});

const RAMPS = ["dark", "light"] as const;
type Ramp = (typeof RAMPS)[number];
const FILLS: ControlFill[] = ["ground", "ink"];
const CASES = RAMPS.flatMap((ramp) => FILLS.map((fill) => [ramp, fill] as const));

function Ramp(props: { ramp: Ramp; children: JSX.Element; style?: JSX.CSSProperties }) {
  return (
    <div
      data-ramp={props.ramp === "light" ? "light" : undefined}
      class="bg-ui-ground p-4"
      style={props.style}
    >
      {props.children}
    </div>
  );
}

function parts(name = "Handle") {
  const input = screen.getByRole("textbox", { name }) as HTMLInputElement;
  const box = input.parentElement!;
  const at = box.querySelector<HTMLElement>('[aria-hidden="true"]')!;
  return { input, box, at };
}

function settle() {
  for (const animation of document.getAnimations()) animation.finish();
}

const color = (el: Element) => getComputedStyle(el).color;
const placeholderColor = (el: Element) => getComputedStyle(el, "::placeholder").color;

function resolved(inside: Element, property: "color" | "borderTopColor", value: string): string {
  const probe = document.createElement("span");
  probe.style.setProperty(property === "color" ? "color" : "border-top-color", value);
  inside.append(probe);
  const out = getComputedStyle(probe)[property];
  probe.remove();
  return out;
}

function ms(value: string): number {
  const v = value.trim().split(",")[0]!.trim();
  return v.endsWith("ms") ? Number.parseFloat(v) : Number.parseFloat(v) * 1000;
}

function rootEasing(token: string): string {
  const probe = document.createElement("div");
  probe.style.transitionTimingFunction = `var(${token})`;
  document.body.append(probe);
  const value = getComputedStyle(probe).transitionTimingFunction;
  probe.remove();
  return value;
}

function watchTransitions() {
  const ran: { target: Element; property: string; duration: number; easing: string }[] = [];
  const listen = (event: TransitionEvent) => {
    const style = getComputedStyle(event.target as Element);
    ran.push({
      target: event.target as Element,
      property: event.propertyName,
      duration: ms(style.transitionDuration),
      easing: style.transitionTimingFunction,
    });
  };
  document.addEventListener("transitionrun", listen, true);
  return { ran, stop: () => document.removeEventListener("transitionrun", listen, true) };
}

const frames = (n = 2) =>
  new Promise<void>((resolve) => {
    const step = (left: number) =>
      requestAnimationFrame(() => (left <= 1 ? resolve() : step(left - 1)));
    step(n);
  });

describe("the @ colour", () => {
  it.each(CASES)(
    "is the placeholder's beside a muted alice while empty, and the text's once typed, %s on %s",
    async (ramp, fill) => {
      render(() => (
        <Ramp ramp={ramp}>
          <UsernameInput fill={fill} placeholder="alice" aria-label="Handle" />
          <Input fill={fill} placeholder="alice" aria-label="Plain" />
        </Ramp>
      ));
      const { input, at } = parts();
      const plain = screen.getByRole("textbox", { name: "Plain" });
      expect(color(at)).toBe(placeholderColor(input));
      expect(placeholderColor(input)).toBe(placeholderColor(plain));
      expect(color(at)).not.toBe(color(input));

      await userEvent.type(input, "f");
      settle();
      expect(input.value).toBe("f");
      expect(color(at)).toBe(color(input));
      expect(color(input)).toBe(color(plain));
    },
  );

  it.each(RAMPS)("takes cire's own secondary and text inks, %s", async (ramp) => {
    render(() => (
      <Ramp ramp={ramp}>
        <UsernameInput placeholder="alice" aria-label="Handle" />
      </Ramp>
    ));
    const { input, at, box } = parts();
    expect(color(at)).toBe(resolved(box, "color", "var(--ui-ink-secondary)"));
    await userEvent.type(input, "f");
    settle();
    expect(color(at)).toBe(resolved(box, "color", "var(--ui-ink)"));
  });

  it.each(FILLS)(
    "is the text's on the first frame when the value is there before mount, on %s",
    async (fill) => {
      const watch = watchTransitions();
      render(() => (
        <Ramp ramp="dark">
          <UsernameInput fill={fill} value="alice" aria-label="Handle" />
        </Ramp>
      ));
      const { input, at } = parts();
      expect(color(at)).toBe(color(input));
      await frames(2);
      watch.stop();
      expect(watch.ran.filter((r) => r.target === at)).toEqual([]);
    },
  );

  it("fades on cire's fast duration and its ease-out, and not under reduced motion", async () => {
    render(() => (
      <Ramp ramp="dark">
        <UsernameInput aria-label="Handle" />
      </Ramp>
    ));
    const { input, at } = parts();
    const watch = watchTransitions();
    await userEvent.type(input, "f");
    await frames(2);
    watch.stop();
    const root = getComputedStyle(document.documentElement);
    expect(
      watch.ran.filter((r) => r.target === at).map((r) => [r.property, r.duration, r.easing]),
    ).toEqual([["color", ms(root.getPropertyValue("--dur-fast")), rootEasing("--ui-ease-out")]]);

    await emulateMedia({ reducedMotion: "reduce" });
    await userEvent.clear(input);
    expect(getComputedStyle(at).transitionProperty).toBe("none");
  });
});

describe("the box", () => {
  it("rings on keyboard focus as a plain Input does, and on a click exactly when a plain Input does", async () => {
    render(() => (
      <Ramp ramp="dark">
        <Input aria-label="Before" />
        <UsernameInput aria-label="Handle" />
        <Input aria-label="Plain" />
      </Ramp>
    ));
    const { box, input } = parts();
    const plain = screen.getByRole("textbox", { name: "Plain" });
    expect(getComputedStyle(box).boxShadow).toBe("none");

    await userEvent.click(input);
    await userEvent.tab();
    expect(document.activeElement).toBe(plain);
    const plainRing = getComputedStyle(plain).boxShadow;
    expect(plainRing).not.toBe("none");

    await userEvent.click(screen.getByRole("textbox", { name: "Before" }));
    await userEvent.tab();
    expect(document.activeElement).toBe(input);
    expect(getComputedStyle(box).boxShadow).toBe(plainRing);

    await userEvent.click(plain);
    const plainRinged = getComputedStyle(plain).boxShadow !== "none";
    await userEvent.click(input);
    expect(getComputedStyle(box).boxShadow !== "none").toBe(plainRinged);
  });

  it.each(CASES)("draws cire's danger edge when the input is invalid, %s on %s", (ramp, fill) => {
    render(() => (
      <Ramp ramp={ramp}>
        <UsernameInput fill={fill} aria-invalid="true" aria-label="Handle" />
      </Ramp>
    ));
    settle();
    const { box } = parts();
    expect(getComputedStyle(box).borderTopColor).toBe(
      resolved(box, "borderTopColor", "var(--ui-danger)"),
    );
  });

  it("takes a plain form Input's 34px and sides at size form, and the input fills its height", () => {
    render(() => (
      <Ramp ramp="dark">
        <UsernameInput size="form" aria-label="Handle" />
        <Input size="form" aria-label="Plain" />
      </Ramp>
    ));
    const { box, input } = parts();
    const plain = screen.getByRole("textbox", { name: "Plain" });
    expect([
      box.getBoundingClientRect().height,
      getComputedStyle(box).paddingLeft,
      getComputedStyle(box).fontSize,
      input.getBoundingClientRect().height,
    ]).toEqual([
      plain.getBoundingClientRect().height,
      getComputedStyle(plain).paddingLeft,
      getComputedStyle(plain).fontSize,
      box.clientHeight,
    ]);
    expect(box.getBoundingClientRect().height).toBe(34);
  });

  it("takes a plain ink Input's edge, well and type size at fill ink", () => {
    render(() => (
      <Ramp ramp="dark">
        <UsernameInput fill="ink" aria-label="Handle" />
        <Input fill="ink" aria-label="Plain" />
        <UsernameInput aria-label="Ground" />
      </Ramp>
    ));
    const { box } = parts();
    const plain = screen.getByRole("textbox", { name: "Plain" });
    const read = (el: Element) => {
      const style = getComputedStyle(el);
      return [style.borderTopColor, style.backgroundColor, style.fontSize];
    };
    expect(read(box)).toEqual(read(plain));
    expect(read(box)).not.toEqual(
      read(screen.getByRole("textbox", { name: "Ground" }).parentElement!),
    );
  });

  it("takes a plain claim Input's sides, tracking and type size at face claim", () => {
    render(() => (
      <Ramp ramp="dark">
        <UsernameInput face="claim" aria-label="Handle" />
        <Input face="claim" aria-label="Plain" />
      </Ramp>
    ));
    const { box } = parts();
    const plain = screen.getByRole("textbox", { name: "Plain" });
    const read = (el: Element) => {
      const style = getComputedStyle(el);
      return [style.paddingLeft, style.letterSpacing, style.fontSize];
    };
    expect(read(box)).toEqual(read(plain));
  });

  it("takes cire's 14px field corner", () => {
    render(() => (
      <Ramp ramp="dark">
        <UsernameInput size="form" aria-label="Handle" />
      </Ramp>
    ));
    expect(getComputedStyle(parts().box).borderTopLeftRadius).toBe("14px");
  });

  it("sets the @ right against the input, centred with it", () => {
    render(() => (
      <Ramp ramp="dark">
        <UsernameInput size="form" value="flora212" aria-label="Handle" />
      </Ramp>
    ));
    const { at, input } = parts();
    const a = at.getBoundingClientRect();
    const i = input.getBoundingClientRect();
    const centre = (r: DOMRect) => r.top + r.height / 2;
    expect([a.right, Math.abs(centre(a) - centre(i)) <= 0.5]).toEqual([i.left, true]);
  });

  it("keeps the @ its width in a narrow field, and scrolls the text inside", async () => {
    render(() => (
      <Ramp ramp="dark" style={{ width: "200px", padding: "0" }}>
        <UsernameInput size="form" aria-label="Handle" />
      </Ramp>
    ));
    const { at, input, box } = parts();
    const before = at.getBoundingClientRect().width;
    await userEvent.type(input, "a".repeat(40));
    expect(input.value).toHaveLength(40);
    expect(at.getBoundingClientRect().width).toBe(before);
    expect(box.getBoundingClientRect().width).toBe(200);
    expect(input.scrollWidth).toBeGreaterThan(input.clientWidth);
  });

  it("dims the box, not the input inside it, when disabled", () => {
    render(() => (
      <Ramp ramp="dark">
        <UsernameInput disabled aria-label="Handle" />
      </Ramp>
    ));
    const { box, input } = parts();
    expect([
      getComputedStyle(box).opacity,
      getComputedStyle(input).opacity,
      getComputedStyle(box).cursor,
    ]).toEqual(["0.5", "1", "not-allowed"]);
  });
});

describe("a press on the box", () => {
  it("on the @ focuses the input with the caret at the start, firing onFocus once; on the far side, at the end", async () => {
    let focused = 0;
    render(() => (
      <Ramp ramp="dark">
        <UsernameInput value="alice" onFocus={() => focused++} aria-label="Handle" />
      </Ramp>
    ));
    const { at, box, input } = parts();
    await userEvent.click(at);
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd, focused]).toEqual([0, 0, 1]);

    input.blur();
    const r = box.getBoundingClientRect();
    await userEvent.click(box, { position: { x: r.width - 3, y: r.height / 2 } });
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd, focused]).toEqual([5, 5, 2]);
  });

  it("on the @ while the input has focus keeps that focus, so the suggestions stay open", async () => {
    render(() => (
      <Ramp ramp="dark">
        <UsernameInput value="alice" aria-label="Handle" />
      </Ramp>
    ));
    const { at, input } = parts();
    await userEvent.click(input);
    let blurs = 0;
    input.addEventListener("blur", () => blurs++);
    await userEvent.click(at);
    expect([document.activeElement === input, blurs]).toEqual([true, 0]);
  });

  it("does not focus a disabled input", async () => {
    render(() => (
      <Ramp ramp="dark">
        <UsernameInput disabled aria-label="Handle" />
      </Ramp>
    ));
    const { at, input } = parts();
    await userEvent.click(at, { force: true });
    expect(document.activeElement).not.toBe(input);
  });
});

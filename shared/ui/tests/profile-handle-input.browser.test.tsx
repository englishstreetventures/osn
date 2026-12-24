import { render, screen } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import type { ControlFill, ControlSize } from "../src/ui/control";
import { Input } from "../src/ui/input";
import { ProfileHandleInput, type ProfileHandleInputProps } from "../src/ui/profile-handle-input";
import { cancelButton } from "./test-support/cancel-button";
import { emulateMedia, frames, rootEasing, rootMs, watchTransitions } from "./test-support/motion";

import "./test-support/tailwind.css";

const FOCUS = "rgb(47, 75, 216)";
const ACCENT = "rgb(176, 112, 24)";
const DANGER = "rgb(179, 36, 31)";

const FILLS: ControlFill[] = ["ground", "ink"];

function Handle(props: ProfileHandleInputProps & { initial?: string }) {
  const [value, setValue] = createSignal(props.initial ?? "");
  return (
    <ProfileHandleInput
      {...props}
      value={value()}
      onInput={(e) => setValue(e.currentTarget.value)}
    />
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

describe("the @ colour", () => {
  it.each(FILLS)(
    "is the placeholder's while empty and the text's once typed, on %s",
    async (fill) => {
      render(() => (
        <>
          <Handle fill={fill} aria-label="Handle" />
          <Input fill={fill} placeholder="alice" aria-label="Plain" />
        </>
      ));
      const { input, at } = parts();
      const plain = screen.getByRole("textbox", { name: "Plain" });
      expect(color(at)).toBe(placeholderColor(plain));
      expect(color(at)).not.toBe(color(input));

      await userEvent.type(input, "f");
      settle();
      expect(input.value).toBe("f");
      expect(color(at)).toBe(color(input));
      expect(color(input)).toBe(color(plain));
    },
  );

  it.each(FILLS)(
    "is the text's on the first frame when the value is there before mount, on %s",
    async (fill) => {
      const watch = watchTransitions();
      render(() => <Handle fill={fill} initial="alice" aria-label="Handle" />);
      const { input, at } = parts();
      expect(color(at)).toBe(color(input));
      await frames(2);
      watch.stop();
      expect(watch.ran.filter((r) => r.target === at)).toEqual([]);
    },
  );

  it.each(FILLS)(
    "stays muted beside a caller's placeholder, drawn as Input draws one, on %s",
    (fill) => {
      render(() => (
        <>
          <Handle fill={fill} placeholder="alice" aria-label="Handle" />
          <Input fill={fill} placeholder="alice" aria-label="Plain" />
        </>
      ));
      const { input, at } = parts();
      const plain = screen.getByRole("textbox", { name: "Plain" });
      expect(placeholderColor(input)).toBe(placeholderColor(plain));
      expect(color(at)).toBe(placeholderColor(plain));
    },
  );

  it("fades on the fast duration and the ease-out curve, and not under reduced motion", async () => {
    render(() => <Handle aria-label="Handle" />);
    const { input, at } = parts();
    const watch = watchTransitions();
    await userEvent.type(input, "f");
    await frames(2);
    watch.stop();
    const runs = watch.ran.filter((r) => r.target === at);
    expect(runs.map((r) => [r.property, r.duration, r.easing])).toEqual([
      ["color", rootMs("--ui-dur-fast"), rootEasing("--ui-ease-out")],
    ]);

    await emulateMedia({ reducedMotion: "reduce" });
    await userEvent.clear(input);
    expect(getComputedStyle(at).transitionProperty).toBe("none");
  });
});

describe("the box", () => {
  it("rings on keyboard focus as a plain Input does, and on a click exactly when a plain Input does", async () => {
    render(() => (
      <>
        <Input aria-label="Before" />
        <Handle aria-label="Handle" />
        <Input aria-label="Plain" />
      </>
    ));
    const { box } = parts();
    const plain = screen.getByRole("textbox", { name: "Plain" });
    expect(getComputedStyle(box).boxShadow).toBe("none");

    await userEvent.click(screen.getByRole("textbox", { name: "Handle" }));
    await userEvent.tab();
    expect(document.activeElement).toBe(plain);
    const plainRing = getComputedStyle(plain).boxShadow;
    expect(plainRing).toContain(FOCUS);

    await userEvent.click(screen.getByRole("textbox", { name: "Before" }));
    await userEvent.tab();
    expect(document.activeElement).toBe(parts().input);
    expect(getComputedStyle(box).boxShadow).toBe(plainRing);

    await userEvent.click(plain);
    const plainRinged = getComputedStyle(plain).boxShadow.includes(FOCUS);
    await userEvent.click(parts().input);
    expect(getComputedStyle(box).boxShadow.includes(FOCUS)).toBe(plainRinged);
  });

  it("on the ink fill, outlines on keyboard focus and turns its edge to the accent", async () => {
    render(() => (
      <div style={{ "--ui-accent": ACCENT }}>
        <Input aria-label="Before" />
        <Handle fill="ink" aria-label="Handle" />
      </div>
    ));
    const { box, input } = parts();
    await userEvent.click(screen.getByRole("textbox", { name: "Before" }));
    await userEvent.tab();
    expect(document.activeElement).toBe(input);
    settle();
    const s = getComputedStyle(box);
    expect([s.outlineStyle, s.outlineWidth, s.outlineOffset, s.outlineColor]).toEqual([
      "solid",
      "2px",
      "2px",
      FOCUS,
    ]);
    expect(s.borderTopColor).toBe(ACCENT);
    expect(s.transitionProperty).not.toMatch(/outline|all/);
  });

  it.each(FILLS)("draws the danger edge when the input is invalid, on %s", (fill) => {
    render(() => <Handle fill={fill} aria-invalid="true" aria-label="Handle" />);
    settle();
    expect(getComputedStyle(parts().box).borderTopColor).toBe(DANGER);
  });

  it("keeps the danger edge on an invalid ink field while it has focus", async () => {
    render(() => (
      <div style={{ "--ui-accent": ACCENT }}>
        <Input aria-label="Before" />
        <Handle fill="ink" aria-invalid="true" aria-label="Handle" />
      </div>
    ));
    await userEvent.click(screen.getByRole("textbox", { name: "Before" }));
    await userEvent.tab();
    expect(document.activeElement).toBe(parts().input);
    settle();
    expect(getComputedStyle(parts().box).borderTopColor).toBe(DANGER);
  });

  it("outlines the ground box on keyboard focus in a forced-colours theme, which drops the ring", async () => {
    await emulateMedia({ forcedColors: "active" });
    render(() => (
      <>
        <Input aria-label="Before" />
        <Handle aria-label="Handle" />
      </>
    ));
    await userEvent.click(screen.getByRole("textbox", { name: "Before" }));
    await userEvent.tab();
    expect(document.activeElement).toBe(parts().input);
    const s = getComputedStyle(parts().box);
    expect([s.outlineStyle, s.outlineWidth, s.outlineOffset]).toEqual(["solid", "2px", "2px"]);
  });

  it("puts the house outline on the input itself where the browser cannot read :has()", () => {
    render(() => <Handle aria-label="Handle" />);
    const inner = [...parts().input.classList].filter((c) => c.includes("not_selector(:has(*))"));
    const found: string[] = [];
    const walk = (rules: CSSRuleList, inside: boolean) => {
      for (const rule of rules) {
        const fallback =
          rule instanceof CSSSupportsRule &&
          rule.conditionText.replace(/\s+/g, "").includes("notselector(:has(*))");
        if (rule instanceof CSSStyleRule && inside) found.push(rule.selectorText);
        if (rule instanceof CSSGroupingRule || rule instanceof CSSStyleRule)
          walk(rule.cssRules, inside || fallback);
      }
    };
    for (const sheet of document.styleSheets) walk(sheet.cssRules, false);
    expect(inner).toHaveLength(3);
    for (const c of inner)
      expect([
        c,
        found.filter((sel) => sel.includes(CSS.escape(c)) && sel.endsWith(":focus-visible")).length,
      ]).toEqual([c, 1]);
  });

  it("dims the box, not the input inside it, when disabled", () => {
    render(() => <Handle disabled aria-label="Handle" />);
    const { box, input } = parts();
    expect([
      getComputedStyle(box).opacity,
      getComputedStyle(input).opacity,
      getComputedStyle(box).cursor,
    ]).toEqual(["0.5", "1", "not-allowed"]);
  });

  it("sets the @ right against the input, centred with it, at each size", () => {
    const sizes: ControlSize[] = ["sm", "md", "form", "form-compact", "touch"];
    render(() => (
      <>
        {sizes.map((size) => (
          <Handle size={size} initial="flora212" aria-label={`handle ${size}`} />
        ))}
      </>
    ));
    for (const size of sizes) {
      const { at, input } = parts(`handle ${size}`);
      const a = at.getBoundingClientRect();
      const i = input.getBoundingClientRect();
      const centre = (r: DOMRect) => r.top + r.height / 2;
      expect([size, a.right, Math.abs(centre(a) - centre(i)) <= 0.5]).toEqual([size, i.left, true]);
    }
  });

  it("takes a plain Input's height and sides at each size, and the input fills it", () => {
    const sizes: ControlSize[] = ["sm", "md", "form", "form-compact", "touch"];
    render(() => (
      <>
        {sizes.map((size) => (
          <>
            <Handle size={size} aria-label={`handle ${size}`} />
            <Input size={size} aria-label={`plain ${size}`} />
          </>
        ))}
      </>
    ));
    for (const size of sizes) {
      const { box, input } = parts(`handle ${size}`);
      const plain = screen.getByRole("textbox", { name: `plain ${size}` });
      const b = getComputedStyle(box);
      const p = getComputedStyle(plain);
      expect([
        size,
        box.getBoundingClientRect().height,
        b.paddingLeft,
        b.fontSize,
        input.getBoundingClientRect().height,
      ]).toEqual([
        size,
        plain.getBoundingClientRect().height,
        p.paddingLeft,
        p.fontSize,
        box.clientHeight,
      ]);
    }
  });

  it("takes its corner from the field token: a rounded rectangle by default, a pill where the surface maps one", () => {
    render(() => (
      <>
        <Handle aria-label="Handle" />
        <div style={{ "--ui-radius-field": "9999px" }}>
          <Handle aria-label="Pill" />
        </div>
      </>
    ));
    const probe = document.createElement("div");
    probe.className = "rounded-ui-field";
    document.body.append(probe);
    const rounded = getComputedStyle(probe).borderTopLeftRadius;
    probe.remove();
    expect([
      getComputedStyle(parts().box).borderTopLeftRadius,
      getComputedStyle(parts("Pill").box).borderTopLeftRadius,
    ]).toEqual([rounded, "9999px"]);
    expect(rounded).not.toBe("9999px");
  });

  it("keeps the @ its width in a narrow field, and scrolls the text inside", async () => {
    render(() => (
      <div style={{ width: "200px" }}>
        <Handle aria-label="Handle" />
      </div>
    ));
    const { at, input, box } = parts();
    const before = at.getBoundingClientRect().width;
    await userEvent.type(input, "a".repeat(40));
    expect(input.value).toHaveLength(40);
    expect(at.getBoundingClientRect().width).toBe(before);
    expect(box.getBoundingClientRect().width).toBe(200);
    expect(input.scrollWidth).toBeGreaterThan(input.clientWidth);
  });

  it.each(FILLS)(
    "with the claim face on %s, gives the box a plain Input's edge, fill, sides and type size, and the input its tracking and typing hints",
    (fill) => {
      render(() => (
        <>
          <Handle fill={fill} face="claim" aria-label="Handle" />
          <Input fill={fill} face="claim" aria-label="Plain" />
        </>
      ));
      settle();
      const { box, input } = parts();
      const plain = screen.getByRole("textbox", { name: "Plain" });
      const b = getComputedStyle(box);
      const p = getComputedStyle(plain);
      expect([
        b.borderTopColor,
        b.backgroundColor,
        b.paddingLeft,
        b.fontSize,
        getComputedStyle(input).letterSpacing,
      ]).toEqual([p.borderTopColor, p.backgroundColor, p.paddingLeft, p.fontSize, p.letterSpacing]);
      expect([input.spellcheck, input.getAttribute("autocorrect"), input.autocapitalize]).toEqual([
        plain.spellcheck,
        plain.getAttribute("autocorrect"),
        plain.autocapitalize,
      ]);
    },
  );

  it("at fill ink, takes a plain ink Input's edge, well and type floor below 640px, unlike a ground box", async () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    await page.viewport(390, 844);
    try {
      render(() => (
        <>
          <Handle fill="ink" aria-label="Handle" />
          <Input fill="ink" aria-label="Plain" />
          <Handle aria-label="Ground" />
        </>
      ));
      settle();
      const read = (el: Element) => {
        const style = getComputedStyle(el);
        return [style.borderTopColor, style.backgroundColor, style.fontSize];
      };
      const plain = screen.getByRole("textbox", { name: "Plain" });
      expect(read(parts().box)).toEqual(read(plain));
      const ground = read(parts("Ground").box);
      expect(read(parts().box).map((value, i) => value === ground[i])).toEqual([
        false,
        false,
        false,
      ]);
    } finally {
      await page.viewport(width, height);
    }
  });

  it("sets the claim face's sides on the box and its capitals on the input", () => {
    render(() => <Handle face="claim" aria-label="Handle" />);
    const { box, input } = parts();
    expect([getComputedStyle(box).paddingLeft, getComputedStyle(input).textTransform]).toEqual([
      "16px",
      "uppercase",
    ]);
  });
});

describe("a press on the box", () => {
  it("on the @ focuses the input with the caret at the start, and on the far side with it at the end", async () => {
    render(() => <Handle initial="alice" aria-label="Handle" />);
    const { at, box, input } = parts();
    await userEvent.click(at);
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 0]);

    input.blur();
    const r = box.getBoundingClientRect();
    await userEvent.click(box, { position: { x: r.width - 3, y: r.height / 2 } });
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([5, 5]);
  });

  it("from blurred, fires the caller's onFocus once for a press on the @ and once for one on the far side", async () => {
    let focused = 0;
    render(() => <Handle initial="alice" onFocus={() => focused++} aria-label="Handle" />);
    const { at, box, input } = parts();
    await userEvent.click(at);
    expect([document.activeElement === input, focused]).toEqual([true, 1]);

    input.blur();
    const r = box.getBoundingClientRect();
    await userEvent.click(box, { position: { x: r.width - 3, y: r.height / 2 } });
    expect([document.activeElement === input, focused]).toEqual([true, 2]);
  });

  it("on the @ of a field whose type has no caret, such as email, focuses the input and throws nothing", async () => {
    const thrown: unknown[] = [];
    const onError = (e: ErrorEvent) => {
      thrown.push(e.error);
      e.preventDefault();
    };
    window.addEventListener("error", onError);
    render(() => <Handle type="email" initial="a@b.co" aria-label="Handle" />);
    const { at, input } = parts();
    await userEvent.click(at);
    window.removeEventListener("error", onError);
    expect([document.activeElement === input, thrown]).toEqual([true, []]);
  });

  it("does not focus a disabled input on a forced click", async () => {
    let focused = 0;
    render(() => <Handle disabled onFocus={() => focused++} aria-label="Handle" />);
    const { at, input } = parts();
    await userEvent.click(at, { force: true });
    expect([document.activeElement === input, focused]).toEqual([false, 0]);
  });

  it("on the @ while the input has focus keeps that focus, so the field never blurs", async () => {
    render(() => <Handle initial="alice" aria-label="Handle" />);
    const { at, input } = parts();
    await userEvent.click(input);
    let blurs = 0;
    input.addEventListener("blur", () => blurs++);
    await userEvent.click(at);
    expect([document.activeElement === input, blurs]).toEqual([true, 0]);
  });
});

describe("a search field's clear button", () => {
  it.each(FILLS)("draws as a plain search Input's, on %s", async (fill) => {
    render(() => (
      <>
        <Handle fill={fill} type="search" initial="flora" aria-label="Handle" />
        <Input fill={fill} type="search" value="flora" aria-label="Plain" />
      </>
    ));
    const input = screen.getByRole("searchbox", { name: "Handle" });
    const plain = screen.getByRole("searchbox", { name: "Plain" });
    input.focus();
    const handle = await cancelButton(input);
    plain.focus();
    const own = await cancelButton(plain);
    expect(handle.style.appearance).toBe("none");
    expect([handle.style, handle.width, handle.height]).toEqual([own.style, own.width, own.height]);
  });
});

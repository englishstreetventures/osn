import type { JSX } from "@solidjs/web";
import { render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import type { ControlFill, ControlSize } from "../src/ui/control";
import { Input } from "../src/ui/input";
import { Select } from "../src/ui/select";
import { Textarea } from "../src/ui/textarea";
import { cancelButton, cancelButtonPicture } from "./test-support/cancel-button";
import { emulateMedia, movePointer, rootEasing, rootMs } from "./test-support/motion";
import type { Picture } from "./test-support/painted";

import "./test-support/tailwind.css";

afterEach(async () => {
  await page.viewport(1280, 800);
});

const FOCUS = "rgb(47, 75, 216)";
const ACCENT = "rgb(176, 112, 24)";

const TALL = { "font-size": "20px", "line-height": "2" } as const;

const height = (el: Element) => el.getBoundingClientRect().height;

function composite(color: string, ground: string): [number, number, number] {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!];
}

function paint(layers: readonly string[]): [number, number, number] {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!];
}

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe("heights", () => {
  const cases: [ControlSize, number][] = [
    ["sm", 28],
    ["md", 36],
    ["form", 34],
    ["form-compact", 34],
  ];

  it("gives Input and Select the same fixed height at each size, whatever the font", () => {
    render(() => (
      <div style={TALL}>
        {cases.map(([size]) => (
          <>
            <Input size={size} aria-label={`input ${size}`} />
            <Select size={size} aria-label={`select ${size}`}>
              <option>Catering</option>
            </Select>
          </>
        ))}
      </div>
    ));
    for (const [size, px] of cases) {
      const input = height(screen.getByRole("textbox", { name: `input ${size}` }));
      const select = height(screen.getByRole("combobox", { name: `select ${size}` }));
      expect([size, input, select]).toEqual([size, px, px]);
    }
  });

  it("makes a touch field 46px with 16px type on a phone and 44px from 640px, in either fill", async () => {
    await page.viewport(390, 800);
    render(() => (
      <div style={TALL}>
        <Input size="touch" aria-label="Your name" />
        <Select size="touch" aria-label="Meal">
          <option>Vegetarian</option>
        </Select>
      </div>
    ));
    const input = screen.getByRole("textbox");
    const select = screen.getByRole("combobox");
    expect([height(input), height(select), getComputedStyle(input).fontSize]).toEqual([
      46,
      46,
      "16px",
    ]);
    await page.viewport(1280, 800);
    expect([height(input), height(select), getComputedStyle(input).fontSize]).toEqual([
      44,
      44,
      "14.4px",
    ]);
  });

  it("gives form md's sides and type and form-compact sm's", () => {
    render(() => (
      <>
        <Input size="form" aria-label="form" />
        <Input size="md" aria-label="md" />
        <Input size="form-compact" aria-label="form-compact" />
        <Input size="sm" aria-label="sm" />
      </>
    ));
    const box = (name: string) => {
      const s = getComputedStyle(screen.getByRole("textbox", { name }));
      return [s.paddingLeft, s.fontSize];
    };
    expect(box("form")).toEqual(box("md"));
    expect(box("form-compact")).toEqual(box("sm"));
    expect(box("form")).not.toEqual(box("form-compact"));
  });

  it("gives a textarea no fixed height, and top and bottom padding at a fixed-height size", () => {
    render(() => <Textarea size="touch" fill="ink" rows={4} aria-label="Note" />);
    const area = screen.getByRole("textbox");
    expect(height(area)).toBeGreaterThan(60);
    expect(Number.parseFloat(getComputedStyle(area).paddingTop)).toBeGreaterThan(0);
  });
});

describe("the ink fill", () => {
  it("sets 16px type on a phone and the base step from 640px, at normal tracking", async () => {
    await page.viewport(390, 800);
    render(() => (
      <div style={{ "letter-spacing": "0.16em" }}>
        <Input fill="ink" size="touch" aria-label="Your name" />
      </div>
    ));
    const field = screen.getByRole("textbox");
    expect(getComputedStyle(field).fontSize).toBe("16px");
    expect(["normal", "0px"]).toContain(getComputedStyle(field).letterSpacing);
    await page.viewport(1280, 800);
    expect(getComputedStyle(field).fontSize).toBe("14.4px");
  });

  it("draws an edge that reads at 3:1 on a light, a dark and a coloured ground", () => {
    const grounds = [
      { ground: "oklch(94.5% 0.014 85)", ink: "oklch(28% 0.018 70)" },
      { ground: "oklch(19.5% 0.045 305)", ink: "oklch(95.5% 0.014 85)" },
      { ground: "oklch(93.5% 0.021 25)", ink: "oklch(30% 0.052 350)" },
    ];
    render(() => (
      <>
        {grounds.map((g, i) => (
          <div style={{ "--ui-ink": g.ink, background: g.ground }}>
            <Input fill="ink" aria-label={`field ${i}`} />
          </div>
        ))}
      </>
    ));
    grounds.forEach((g, i) => {
      const edge = getComputedStyle(
        screen.getByRole("textbox", { name: `field ${i}` }),
      ).borderTopColor;
      const painted = composite(edge, g.ground);
      const ground = composite(g.ground, g.ground);
      expect([g.ground, contrast(painted, ground) >= 3]).toEqual([g.ground, true]);
    });
  });

  it("sets the placeholder at 4.5:1 inside the well, on a light, a dark and a coloured ground", () => {
    const grounds = [
      {
        ground: "oklch(94.5% 0.014 85)",
        ink: "oklch(28% 0.018 70)",
        muted: "oklch(50.61% 0.0166 75.1)",
      },
      {
        ground: "oklch(19.5% 0.045 305)",
        ink: "oklch(95.5% 0.014 85)",
        muted: "oklch(69.66% 0.0245 37.4)",
      },
      {
        ground: "oklch(93.5% 0.021 25)",
        ink: "oklch(30% 0.052 350)",
        muted: "oklch(51.59% 0.0415 1.9)",
      },
      {
        ground: "oklch(19.96% 0.0331 147.34)",
        ink: "oklch(94.62% 0.0111 89.72)",
        muted: "oklch(69.24% 0.0186 109.31)",
      },
    ];
    render(() => (
      <>
        {grounds.map((g, i) => (
          <div style={{ "--ui-ink": g.ink, "--ui-ink-secondary": g.muted, background: g.ground }}>
            <Input fill="ink" placeholder="Allergies, a high chair" aria-label={`field ${i}`} />
          </div>
        ))}
      </>
    ));
    grounds.forEach((g, i) => {
      const field = screen.getByRole("textbox", { name: `field ${i}` });
      const well = paint([g.ground, getComputedStyle(field).backgroundColor]);
      const words = paint([
        g.ground,
        getComputedStyle(field).backgroundColor,
        getComputedStyle(field, "::placeholder").color,
      ]);
      expect([g.ground, contrast(words, well) >= 4.5]).toEqual([g.ground, true]);
    });
  });

  it("focuses an ink select the same way: an outline, no ring", async () => {
    render(() => (
      <Select fill="ink" aria-label="Meal">
        <option>Vegetarian</option>
      </Select>
    ));
    await userEvent.tab();
    const s = getComputedStyle(screen.getByRole("combobox"));
    expect([s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow]).toEqual([
      "solid",
      "2px",
      FOCUS,
      "none",
    ]);
  });

  it("focuses with the 2px outline 2px off and an accent edge, and fades no outline", async () => {
    render(() => (
      <div style={{ "--ui-accent": ACCENT }}>
        <Input fill="ink" aria-label="Your name" />
      </div>
    ));
    const field = screen.getByRole("textbox");
    expect(getComputedStyle(field).transitionProperty).not.toMatch(/outline|all/);
    await userEvent.tab();
    const s = getComputedStyle(field);
    expect([s.outlineStyle, s.outlineWidth, s.outlineOffset, s.outlineColor]).toEqual([
      "solid",
      "2px",
      "2px",
      FOCUS,
    ]);
    expect(s.boxShadow).toBe("none");
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(getComputedStyle(field).borderTopColor).toBe(ACCENT);
  });
});

describe("Select's chevron", () => {
  it("sits 12px in on a wide box and 10px on a narrow one, clear of a long value", () => {
    const sizes = [
      ["md", 12, 34],
      ["form", 12, 34],
      ["touch", 12, 34],
      ["sm", 10, 28],
      ["form-compact", 10, 28],
    ] as const;
    render(() => (
      <>
        {sizes.map(([size]) => (
          <Select size={size} aria-label={size} class="w-48">
            <option>A very long value that runs on towards the chevron</option>
          </Select>
        ))}
      </>
    ));
    for (const [name, inset, pad] of sizes) {
      const select = screen.getByRole("combobox", { name });
      const s = getComputedStyle(select);
      const chevron = select.nextElementSibling!.getBoundingClientRect();
      const box = select.getBoundingClientRect();
      expect([
        name,
        s.appearance,
        s.paddingTop,
        s.paddingBottom,
        Number.parseFloat(s.paddingRight),
        box.right - chevron.right,
        chevron.width,
        box.right - pad <= chevron.left,
      ]).toEqual([name, "none", "0px", "0px", pad, inset, 10, true]);
    }
  });

  it("shows its whole value when sized to its content in a squeezed row", () => {
    render(() => (
      <label style={{ display: "flex", width: "220px", gap: "8px" }}>
        <span style={{ flex: "1 1 auto", "min-width": "0" }}>A role for this co-host</span>
        <Select size="form-compact" aria-label="Role" class="w-auto">
          <option>Can edit everything</option>
        </Select>
      </label>
    ));
    const select = screen.getByRole("combobox") as HTMLSelectElement;
    const s = getComputedStyle(select);
    const content =
      select.clientWidth - Number.parseFloat(s.paddingLeft) - Number.parseFloat(s.paddingRight);
    const probe = document.createElement("span");
    probe.style.font = s.font;
    probe.textContent = "Can edit everything";
    document.body.append(probe);
    const needed = probe.getBoundingClientRect().width;
    probe.remove();
    expect(content).toBeGreaterThanOrEqual(needed - 1);
  });

  it("shrinks with a box the caller caps and lets shrink, chevron and all", () => {
    render(() => (
      <div style={{ display: "flex", width: "220px", gap: "8px" }}>
        <Select size="sm" aria-label="Sort guests" class="max-w-28 min-w-0">
          <option>Household Z–A, with a long tail</option>
        </Select>
        <span>Key</span>
      </div>
    ));
    const select = screen.getByRole("combobox");
    const box = select.parentElement!.getBoundingClientRect();
    const right = select.getBoundingClientRect().right;
    const chevron = select.nextElementSibling!.getBoundingClientRect().right;
    expect([box.width, right <= box.right, chevron <= box.right]).toEqual([112, true, true]);
  });

  it("puts hidden and style on the box, so nothing of a hidden select is drawn", () => {
    render(() => (
      <>
        <Select aria-label="Hidden" hidden>
          <option>Gone</option>
        </Select>
        <Select aria-label="Styled" style={{ width: "120px" }}>
          <option>Narrow</option>
        </Select>
      </>
    ));
    const hidden = screen.getByRole("combobox", { hidden: true, name: "Hidden" });
    expect(hidden.parentElement!.getBoundingClientRect().height).toBe(0);
    expect(screen.getByRole("combobox", { name: "Styled" }).getBoundingClientRect().width).toBe(
      120,
    );
  });

  it("lets the call site's class size the box the select fills, and dims the chevron when disabled", () => {
    render(() => (
      <Select size="form" aria-label="Role" class="w-40" disabled>
        <option>Co-host</option>
      </Select>
    ));
    const select = screen.getByRole("combobox");
    expect(select.getBoundingClientRect().width).toBe(160);
    expect(getComputedStyle(select.nextElementSibling!).opacity).toBe("0.5");
  });
});

describe("on a site whose root is 17px", () => {
  it("grows a touch field and the claim code with the root, never under 44px", () => {
    document.documentElement.style.fontSize = "17px";
    render(() => (
      <>
        <Input fill="ink" size="touch" aria-label="Your name" />
        <Input fill="ink" size="touch" face="claim" aria-label="Invitation code" />
      </>
    ));
    expect(height(screen.getByRole("textbox", { name: "Your name" }))).toBe(46.75);
    expect(
      getComputedStyle(screen.getByRole("textbox", { name: "Invitation code" })).fontSize,
    ).toBe("17px");
  });
});

describe("faces", () => {
  it("sets the invitation code centred, in capitals, at 16px on every width", () => {
    render(() => (
      <Input fill="ink" size="touch" face="claim" aria-label="Invitation code" value="patel-joy" />
    ));
    const s = getComputedStyle(screen.getByRole("textbox"));
    expect([s.textAlign, s.textTransform, s.fontSize]).toEqual(["center", "uppercase", "16px"]);
    expect(Number.parseFloat(s.letterSpacing)).toBeGreaterThan(0);
    expect(s.paddingLeft).toBe("16px");
  });

  it("turns off spelling help for an invitation's code and asks a phone for capitals, and leaves a code face's markup alone", () => {
    render(() => (
      <>
        <Input face="claim" aria-label="Invitation code" />
        <Input face="code" aria-label="Profile ID" />
        <Input face="claim" aria-label="Overridden" spellcheck />
      </>
    ));
    const claim = screen.getByRole("textbox", { name: "Invitation code" }) as HTMLInputElement;
    const code = screen.getByRole("textbox", { name: "Profile ID" }) as HTMLInputElement;
    expect([claim.spellcheck, claim.getAttribute("autocorrect"), claim.autocapitalize]).toEqual([
      false,
      "off",
      "characters",
    ]);
    expect(code.hasAttribute("spellcheck")).toBe(false);
    expect(
      (screen.getByRole("textbox", { name: "Overridden" }) as HTMLInputElement).spellcheck,
    ).toBe(true);
  });

  it("sets an amount centred and nothing else", () => {
    render(() => <Input fill="ink" size="touch" face="amount" aria-label="Amount" value="150" />);
    const s = getComputedStyle(screen.getByRole("textbox"));
    expect([s.textAlign, s.textTransform]).toEqual(["center", "none"]);
  });
});

const CIRE_RAMPS = [
  {
    theme: "dark",
    ground: "oklch(16.9% 0.025 142)",
    secondary: "oklch(94.4% 0.014 85 / 0.68)",
  },
  { theme: "light", ground: "oklch(90.2% 0.02 85)", secondary: "oklch(41% 0.03 140)" },
];

describe("the select's chevron", () => {
  it("reads at 3:1 on the ground fill in both of cire's ramps", () => {
    render(() => (
      <>
        {CIRE_RAMPS.map((r) => (
          <div
            style={{
              "--ui-ground": r.ground,
              "--ui-ink-secondary": r.secondary,
              background: r.ground,
            }}
          >
            <Select size="form" aria-label={r.theme}>
              <option>Catering</option>
            </Select>
          </div>
        ))}
      </>
    ));
    for (const r of CIRE_RAMPS) {
      const select = screen.getByRole("combobox", { name: r.theme });
      const chevron = select.parentElement!.querySelector("svg")!;
      const fill = paint([r.ground, getComputedStyle(select).backgroundColor]);
      const stroke = paint([
        r.ground,
        getComputedStyle(select).backgroundColor,
        getComputedStyle(chevron).color,
      ]);
      expect([r.theme, contrast(stroke, fill) >= 3]).toEqual([r.theme, true]);
    }
  });

  it("takes the select's own system colour in a forced-colours theme, on both of cire's ramps", async () => {
    await emulateMedia({ forcedColors: "active" });
    render(() => (
      <>
        {CIRE_RAMPS.map((r) => (
          <div
            style={{
              "--ui-ground": r.ground,
              "--ui-ink-secondary": r.secondary,
              background: r.ground,
            }}
          >
            <Select size="form" aria-label={r.theme}>
              <option>Catering</option>
            </Select>
            <Select size="form" aria-label={`${r.theme}, disabled`} disabled>
              <option>Catering</option>
            </Select>
          </div>
        ))}
      </>
    ));
    expect(matchMedia("(forced-colors: active)").matches).toBe(true);
    for (const { theme } of CIRE_RAMPS) {
      const enabled = screen.getByRole("combobox", { name: theme });
      const disabled = screen.getByRole("combobox", { name: `${theme}, disabled` });
      for (const select of [enabled, disabled]) {
        const chevron = select.nextElementSibling!;
        const name = select.getAttribute("aria-label");
        expect([name, getComputedStyle(chevron).color]).toEqual([
          name,
          getComputedStyle(select).color,
        ]);
      }
      const fill = paint([getComputedStyle(enabled).backgroundColor]);
      const stroke = paint([
        getComputedStyle(enabled).backgroundColor,
        getComputedStyle(enabled.nextElementSibling!).color,
      ]);
      expect([theme, contrast(stroke, fill) >= 3]).toEqual([theme, true]);
    }
  });
});

describe("a search field's clear button", () => {
  beforeEach(async () => {
    await movePointer({ selector: page.elementLocator(document.body).selector, x: 0, y: 0 });
  });

  const NATIVE = { width: 10, height: 10 };

  const RAMPS: { name: string; style: JSX.CSSProperties; ground: string }[] = [
    { name: "light", style: { background: "#ffffff" }, ground: "#ffffff" },
    {
      name: "dark",
      style: {
        "--ui-ground": "#18181c",
        "--ui-ink": "#f2f2f5",
        "--ui-ink-secondary": "#b4b4c0",
        "--ui-hairline-strong": "#8a8a96",
        background: "#18181c",
        color: "#f2f2f5",
      },
      ground: "#18181c",
    },
  ];

  const FILLS: ControlFill[] = ["ground", "ink"];

  function rgb(color: string): [number, number, number] {
    return paint([color]);
  }

  function systemText(): string {
    const probe = document.createElement("span");
    probe.style.setProperty("forced-color-adjust", "none");
    probe.style.color = "CanvasText";
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }

  function inkAt(shot: Picture, x: number, y: number, well: number[], mark: number[]): number {
    const i = (y * shot.width + x) * 4;
    const px = [shot.data[i]!, shot.data[i + 1]!, shot.data[i + 2]!];
    const span = Math.hypot(...mark.map((c, k) => c - well[k]!));
    return Math.hypot(...px.map((c, k) => c - well[k]!)) / span;
  }

  it("is, natively, the box this test pins", async () => {
    render(() => (
      <>
        <Input type="search" aria-label="Styled" />
        <input type="search" aria-label="Native" value="flora" />
      </>
    ));
    const native = screen.getByRole("searchbox", { name: "Native" });
    native.style.fontSize = getComputedStyle(
      screen.getByRole("searchbox", { name: "Styled" }),
    ).fontSize;
    native.focus();
    const button = await cancelButton(native);
    expect([button.style.appearance, button.width, button.height]).toEqual([
      "auto",
      NATIVE.width,
      NATIVE.height,
    ]);
  });

  for (const ramp of RAMPS) {
    it.each(FILLS)(
      `draws the "×" in the placeholder colour, at 3:1 on the well and no smaller than the native box, on %s, ${ramp.name}`,
      async (fill) => {
        render(() => (
          <div style={ramp.style}>
            <Input fill={fill} type="search" aria-label="Search" value="flora" />
            <Input fill={fill} placeholder="name or handle" aria-label="Plain" />
          </div>
        ));
        const field = screen.getByRole("searchbox");
        const plain = screen.getByRole("textbox", { name: "Plain" });
        field.focus();
        const button = await cancelButton(field);
        const rest = getComputedStyle(plain, "::placeholder").color;
        const well = paint([ramp.ground, getComputedStyle(field).backgroundColor]);
        const mark = paint([ramp.ground, getComputedStyle(field).backgroundColor, rest]);
        const size = Math.round(Number.parseFloat(getComputedStyle(field).fontSize));
        expect([
          button.style.appearance,
          button.style["background-color"],
          button.style.opacity,
          button.style["mask-image"] === "none",
        ]).toEqual(["none", rest, "1", false]);
        expect(contrast(mark, well)).toBeGreaterThanOrEqual(3);
        expect(button.width).toBeGreaterThanOrEqual(NATIVE.width);
        expect(button.height).toBeGreaterThanOrEqual(NATIVE.height);
        expect([button.width, button.height]).toEqual([size, size]);
      },
    );
  }

  for (const ramp of RAMPS) {
    it.each(FILLS)(
      `paints an "×" in its box, its centre and four arms in the rest colour and its corners bare, on %s, ${ramp.name}`,
      async (fill) => {
        render(() => (
          <div style={ramp.style}>
            <Input fill={fill} type="search" aria-label="Search" value="flora" />
            <Input fill={fill} placeholder="name or handle" aria-label="Plain" />
          </div>
        ));
        const field = screen.getByRole("searchbox");
        const plain = screen.getByRole("textbox", { name: "Plain" });
        field.focus();
        const shot = await cancelButtonPicture(field);
        const rest = getComputedStyle(plain, "::placeholder").color;
        const well = paint([ramp.ground, getComputedStyle(field).backgroundColor]);
        const mark = paint([ramp.ground, getComputedStyle(field).backgroundColor, rest]);
        const [w, h] = [shot.width, shot.height];
        const block = (x: number, y: number) =>
          Math.max(
            ...[0, 1].flatMap((dx) => [0, 1].map((dy) => inkAt(shot, x + dx, y + dy, well, mark))),
          );
        const arm = Math.floor(w * 0.22);
        const stroked = [
          [Math.floor(w / 2) - 1, Math.floor(h / 2) - 1],
          [arm, arm],
          [w - 2 - arm, arm],
          [arm, h - 2 - arm],
          [w - 2 - arm, h - 2 - arm],
        ].map(([x, y]) => block(x!, y!));
        const bare = [
          [0, 0],
          [w - 2, 0],
          [0, h - 2],
          [w - 2, h - 2],
        ].map(([x, y]) => block(x!, y!));
        expect(Math.min(...stroked)).toBeGreaterThanOrEqual(0.9);
        expect(Math.max(...bare)).toBeLessThanOrEqual(0.15);
      },
    );
  }

  it.each(FILLS)(
    "keeps the rest colour while the pointer is on the field, and turns to the text colour on the button, on %s",
    async (fill) => {
      await emulateMedia({ reducedMotion: "reduce" });
      render(() => (
        <>
          <Input fill={fill} type="search" aria-label="Search" value="flora" />
          <Input fill={fill} placeholder="name or handle" aria-label="Plain" />
        </>
      ));
      const field = screen.getByRole("searchbox");
      const plain = screen.getByRole("textbox", { name: "Plain" });
      field.focus();
      await movePointer({ selector: page.elementLocator(field).selector, x: 0.1 });
      const off = await cancelButton(field);
      const on = await cancelButton(field, { hover: true });
      expect(rgb(off.style["background-color"]!)).toEqual(
        rgb(getComputedStyle(plain, "::placeholder").color),
      );
      expect(rgb(on.style["background-color"]!)).toEqual(rgb(getComputedStyle(field).color));
    },
  );

  it("fades on the fast duration and the ease-out curve, and not under reduced motion", async () => {
    render(() => <Input type="search" aria-label="Search" value="flora" />);
    const field = screen.getByRole("searchbox");
    field.focus();
    const button = await cancelButton(field);
    expect([
      button.style["transition-property"],
      button.style["transition-duration"],
      button.style["transition-timing-function"],
    ]).toEqual([
      "background-color",
      `${rootMs("--ui-dur-fast") / 1000}s`,
      rootEasing("--ui-ease-out"),
    ]);
    await emulateMedia({ reducedMotion: "reduce" });
    expect((await cancelButton(field)).style["transition-property"]).toBe("none");
  });

  it("shows nothing on a disabled or a read-only field", async () => {
    render(() => (
      <>
        <Input type="search" aria-label="Disabled" value="flora" disabled />
        <Input type="search" aria-label="Read only" value="flora" readonly />
      </>
    ));
    const disabled = screen.getByRole("searchbox", { name: "Disabled" });
    const readOnly = screen.getByRole("searchbox", { name: "Read only" });
    await movePointer({ selector: page.elementLocator(disabled).selector });
    const off = await cancelButton(disabled);
    readOnly.focus();
    const shut = await cancelButton(readOnly);
    expect([
      (disabled as HTMLInputElement).disabled,
      (readOnly as HTMLInputElement).readOnly,
    ]).toEqual([true, true]);
    expect([off.style.opacity, off.style["pointer-events"]]).toEqual(["0", "none"]);
    expect([shut.style.opacity, shut.style["pointer-events"]]).toEqual(["0", "none"]);
  });

  it.each(FILLS)(
    "stays visible, in the system text colour, in a forced-colours theme, on %s",
    async (fill) => {
      await emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
      render(() => <Input fill={fill} type="search" aria-label="Search" value="flora" />);
      const field = screen.getByRole("searchbox");
      field.focus();
      const button = await cancelButton(field);
      const well = rgb(getComputedStyle(field).backgroundColor);
      const hovered = await cancelButton(field, { hover: true });
      expect(button.style["forced-color-adjust"]).toBe("none");
      expect(rgb(button.style["background-color"]!)).toEqual(rgb(systemText()));
      expect(rgb(hovered.style["background-color"]!)).toEqual(rgb(systemText()));
      expect(contrast(rgb(button.style["background-color"]!), well)).toBeGreaterThanOrEqual(3);
    },
  );
});

describe("the ground fill in a contrast theme", () => {
  const fields = [
    ["Input", () => <Input aria-label="Target" />],
    [
      "Select",
      () => (
        <Select aria-label="Target">
          <option>Catering</option>
        </Select>
      ),
    ],
    ["Textarea", () => <Textarea aria-label="Target" />],
  ] satisfies [string, () => JSX.Element][];

  it.each(fields)("outlines keyboard focus on %s", async (_, field) => {
    await emulateMedia({ forcedColors: "active" });
    render(() => (
      <div>
        <button type="button">Before</button>
        {field()}
      </div>
    ));
    const target = screen.getByLabelText("Target");
    screen.getByRole("button", { name: "Before" }).focus();
    await userEvent.keyboard("{Tab}");
    expect(matchMedia("(forced-colors: active)").matches).toBe(true);
    expect(document.activeElement).toBe(target);
    const style = getComputedStyle(target);
    expect([style.outlineStyle, style.outlineWidth]).toEqual(["solid", "2px"]);
    expect(style.outlineColor).not.toBe("rgba(0, 0, 0, 0)");
  });
});

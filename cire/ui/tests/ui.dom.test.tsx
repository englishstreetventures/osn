import { CONTROL_HEIGHT } from "@shared/ui/ui/control";
import { Field } from "@shared/ui/ui/field";
import "@testing-library/jest-dom/vitest";
import type { JSX } from "@solidjs/web";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import Button, {
  type ButtonVariant,
  buttonClass,
  type ProseLinkTone,
  proseLinkClass,
} from "../src/button";
import Card, {
  CardCta,
  type CardFill,
  type CardPadding,
  type CardTone,
  cardBoxClass,
  cardClass,
} from "../src/card";
import { PULSE } from "../src/lib/pulse";
import Loading from "../src/loading";
import { UsernameInput } from "../src/username-input";

afterEach(cleanup);

describe("Button", () => {
  it("does not submit the form it is standing in, unless told to", () => {
    const { getByRole } = render(() => <Button>Export</Button>);
    expect(getByRole("button")).toHaveProperty("type", "button");
  });

  it("still takes a type when the caller means it", () => {
    const { getByRole } = render(() => <Button type="submit">Save</Button>);
    expect(getByRole("button")).toHaveProperty("type", "submit");
  });

  it("gives each variant a different look", () => {
    const { getByText } = render(() => (
      <>
        <Button variant="primary">Commit</Button>
        <Button variant="outline">Second</Button>
        <Button variant="quiet">Quiet</Button>
        <Button variant="danger">Delete</Button>
      </>
    ));
    const classes = ["Commit", "Second", "Quiet", "Delete"].map(
      (label) => getByText(label).className,
    );
    expect(new Set(classes).size).toBe(4);
  });

  it("gives each size a different look", () => {
    const { getByText } = render(() => (
      <>
        <Button size="sm">Small</Button>
        <Button size="md">Medium</Button>
        <Button size="icon" aria-label="Remove">
          ✕
        </Button>
      </>
    ));
    const classes = ["Small", "Medium", "✕"].map((label) => getByText(label).className);
    expect(new Set(classes).size).toBe(3);
  });

  it("keeps the caller's own classes", () => {
    const { getByRole } = render(() => <Button class="self-start">Add</Button>);
    expect(getByRole("button").className).toContain("self-start");
  });

  it("passes everything else through", () => {
    const { getByRole } = render(() => (
      <Button disabled aria-label="Remove guest">
        ✕
      </Button>
    ));
    expect(getByRole("button")).toBeDisabled();
    expect(getByRole("button")).toHaveAttribute("aria-label", "Remove guest");
  });

  it("puts neither its variant nor its size on the element", () => {
    const { getByRole } = render(() => (
      <Button variant="primary" size="sm">
        Save
      </Button>
    ));
    expect(getByRole("button").hasAttribute("variant")).toBe(false);
    expect(getByRole("button").hasAttribute("size")).toBe(false);
  });
});

describe("Button — the borderless variants", () => {
  it("draws no box, which is the whole distinction from the bordered four", () => {
    const boxed = (["link", "subtle", "bare", "bareDanger"] as const).filter((variant) => {
      const { getByRole, unmount } = render(() => <Button variant={variant}>Go</Button>);
      const cls = getByRole("button").className;
      unmount();
      return !cls.includes("border-transparent") || !cls.includes("bg-transparent");
    });
    expect(boxed).toEqual([]);
  });

  it("underlines a link but never a glyph", () => {
    const link = render(() => <Button variant="subtle">Cancel</Button>);
    expect(link.getByRole("button").className).toContain("hover:underline");
    link.unmount();

    const glyph = render(() => <Button variant="bare">{"\u25B2"}</Button>);
    expect(glyph.getByRole("button").className).not.toContain("underline");
  });

  it("keeps a destructive glyph muted at rest and red only on hover", () => {
    const { getByRole } = render(() => <Button variant="bareDanger">{"\u00D7"}</Button>);
    const cls = getByRole("button").className;
    expect(cls).toContain("text-ui-ink-secondary");
    expect(cls).toContain("hover:text-ui-danger");
    expect(cls).not.toMatch(/base:text-ui-danger\b/);
  });
});

function corners(cls: string): string[] {
  return cls.split(/\s+/).filter((c) => c.includes("rounded-"));
}

describe("Button — corners and case", () => {
  it("every action variant takes the control role, and chip the pill step", () => {
    const actions: readonly { variant: ButtonVariant; corner: string }[] = [
      { variant: "primary", corner: "base:rounded-ui-control" },
      { variant: "cta", corner: "base:rounded-ui-control" },
      { variant: "outline", corner: "base:rounded-ui-control" },
      { variant: "quiet", corner: "base:rounded-ui-control" },
      { variant: "bar", corner: "base:rounded-ui-control" },
      { variant: "quietDanger", corner: "base:rounded-ui-control" },
      { variant: "danger", corner: "base:rounded-ui-control" },
      { variant: "choice", corner: "base:rounded-ui-control" },
      { variant: "dashed", corner: "base:rounded-ui-control" },
      { variant: "chip", corner: "base:rounded-ui-pill" },
    ];
    const wrong = actions
      .map(({ variant, corner }) => ({ variant, corner, found: corners(buttonClass({ variant })) }))
      .filter(({ corner, found }) => found.length !== 1 || found[0] !== corner);
    expect(wrong).toEqual([]);
  });

  it("tile, field and swatch take the field corner", () => {
    const cases = [
      { id: "tile", cls: buttonClass({ variant: "tile" }) },
      { id: "field", cls: buttonClass({ variant: "field" }) },
      { id: "choice/swatch", cls: buttonClass({ variant: "choice", size: "swatch" }) },
    ];
    const wrong = cases
      .map(({ id, cls }) => ({ id, found: corners(cls) }))
      .filter(({ found }) => found.length !== 1 || found[0] !== "base:rounded-ui-field");
    expect(wrong).toEqual([]);
  });

  it("labels are sentence case", () => {
    const shouting = (["primary", "tile"] as const).flatMap((variant) =>
      (["sm", "md", "lg", "icon"] as const)
        .filter((size) => {
          const cls = buttonClass({ variant, size });
          return cls.includes("uppercase") || cls.includes("tracking-ui-wider");
        })
        .map((size) => `${variant}/${size}`),
    );
    expect(shouting).toEqual([]);

    const unset = (["primary", "tile"] as const).flatMap((variant) =>
      (["sm", "md", "lg"] as const)
        .filter((size) => {
          const cls = buttonClass({ variant, size });
          return !cls.includes("base:font-medium") || !cls.includes("base:tracking-ui-normal");
        })
        .map((size) => `${variant}/${size}`),
    );
    expect(unset).toEqual([]);

    const link = render(() => <Button variant="link">View listing</Button>);
    expect(link.getByRole("button").className).not.toContain("uppercase");
  });

  it("a caller's corner still wins", () => {
    const { getByRole } = render(() => (
      <Button variant="chip" class="rounded-none">
        x
      </Button>
    ));
    const plain = corners(getByRole("button").className).filter(
      (c) => c !== "rounded-none" && !c.startsWith("base:"),
    );
    expect(plain).toEqual([]);
  });
});

describe("Button — round", () => {
  const SIZES = ["sm", "md", "lg", "icon", "swatch"] as const;

  it("is a circle at every size: the pill step, even where a swatch takes the field corner", () => {
    const wrong = SIZES.filter((size) => {
      const found = corners(buttonClass({ variant: "round", size }));
      return found.length !== 1 || found[0] !== "base:rounded-ui-pill";
    });
    expect(wrong).toEqual([]);
  });

  it("takes one square size per step: 28, 32 and 44px", () => {
    const sizes = (size: (typeof SIZES)[number]) =>
      buttonClass({ variant: "round", size })
        .split(/\s+/)
        .filter((c) => /^base:(size|h|w|min-h|min-w|p|px|py)-/.test(c));
    expect(sizes("sm")).toEqual(["base:size-7", "base:p-0"]);
    expect(sizes("md")).toEqual(["base:h-8", "base:w-8", "base:p-0"]);
    expect(sizes("icon")).toEqual(["base:h-8", "base:w-8", "base:p-0"]);
    expect(sizes("swatch")).toEqual(["base:h-8", "base:w-8", "base:p-0"]);
    expect(sizes("lg")).toEqual(["base:size-11", "base:p-0"]);
  });

  it("sets the glyph on the base step, and the close × on the large one", () => {
    const type = (size: (typeof SIZES)[number]) =>
      buttonClass({ variant: "round", size })
        .split(/\s+/)
        .filter((c) => /^base:text-ui-(xs|sm|base|md|lg|xl)$/.test(c));
    expect(type("sm")).toEqual(["base:text-ui-base"]);
    expect(type("md")).toEqual(["base:text-ui-base"]);
    expect(type("lg")).toEqual(["base:text-ui-lg"]);
  });

  it("is an opaque disc with no edge, whose glyph alone answers the pointer", () => {
    const cls = buttonClass({ variant: "round" }).split(/\s+/);
    expect(cls).toEqual(
      expect.arrayContaining([
        "base:border-transparent",
        "base:bg-ui-surface",
        "base:text-ui-ink-secondary",
        "base:hover:text-ui-ink",
      ]),
    );
    expect(cls.filter((c) => c.includes("hover:bg-"))).toEqual([]);
  });

  it("refuses a round or icon-size button with no name", () => {
    const named = render(() => (
      <Button variant="round" aria-label="Close">
        <span aria-hidden="true">×</span>
      </Button>
    ));
    expect(named.getByRole("button", { name: "Close" })).toBeTruthy();
    named.unmount();
    const labelled = () => (
      <Button variant="round" aria-labelledby="sheet-close">
        ×
      </Button>
    );
    expect(labelled).toBeTypeOf("function");
    // @ts-expect-error — a round button must be named
    const unnamed = () => <Button variant="round">×</Button>;
    expect(unnamed).toBeTypeOf("function");
    // @ts-expect-error — so must any button at the icon size
    const unnamedIcon = () => <Button size="icon">+</Button>;
    expect(unnamedIcon).toBeTypeOf("function");
  });
});

describe("Button — the variants that carry state or fill", () => {
  it("keeps a destructive worded action muted at rest, like its glyph twin", () => {
    const quiet = render(() => <Button variant="quietDanger">Deactivate</Button>);
    const cls = quiet.getByRole("button").className;
    expect(cls).toContain("text-ui-ink-secondary");
    expect(cls).toContain("hover:text-ui-danger");
    expect(cls).not.toMatch(/base:text-ui-danger\b/);
    quiet.unmount();

    const commit = render(() => <Button variant="danger">Delete</Button>);
    expect(commit.getByRole("button").className).toMatch(/base:text-ui-danger\b/);
  });

  it("marks the chosen option whichever ARIA property the group uses", () => {
    const { getByRole } = render(() => <Button variant="choice">Phone</Button>);
    const cls = getByRole("button").className;
    expect(cls).toContain("aria-pressed:border-ui-accent");
    expect(cls).toContain("aria-checked:border-ui-accent");
  });

  it("leaves the focus ring to the shared base rather than drawing its own", () => {
    const { getByRole } = render(() => <Button variant="choice">Phone</Button>);
    const cls = getByRole("button").className;
    expect(cls).toContain("focus-visible:outline-ui-focus");
    expect(cls).not.toContain("focus-visible:ring");
  });
});

const CHOOSERS: ReadonlySet<ButtonVariant> = new Set(["choice", "glass"]);

const EVERY_VARIANT = Object.keys({
  primary: true,
  cta: true,
  outline: true,
  quiet: true,
  bar: true,
  quietDanger: true,
  choice: true,
  glass: true,
  tile: true,
  dashed: true,
  field: true,
  danger: true,
  chip: true,
  link: true,
  subtle: true,
  touchLink: true,
  bare: true,
  bareDanger: true,
  round: true,
} satisfies Record<ButtonVariant, true>) as ButtonVariant[];

describe("Button — outline", () => {
  it("is a gold edge and a gold word whose edge goes full gold under the pointer, with no wash", () => {
    const cls = buttonClass({ variant: "outline" }).split(/\s+/);
    expect(cls).toEqual(
      expect.arrayContaining([
        "base:border-ui-accent/40",
        "base:text-ui-accent-ink",
        "base:hover:border-ui-accent",
      ]),
    );
    expect(cls.filter((c) => /hover:bg-/.test(c))).toEqual([]);
  });
});

describe("Button — bar", () => {
  const cls = () => buttonClass({ variant: "bar", size: "icon" }).split(/\s+/);
  const GATE = "not-aria-expanded:hover:base:";

  it("rests as `quiet` does: a hairline on the portals' ground, the secondary ink", () => {
    expect(cls()).toEqual(
      expect.arrayContaining([
        "base:border-ui-hairline",
        "base:bg-[color:var(--pill-ground,transparent)]",
        "base:text-ui-ink-secondary",
      ]),
    );
  });

  it("lifts the ground to the surface at 60%, in the body ink and a gold edge, only while closed", () => {
    expect(cls().filter((c) => c.includes("hover:"))).toEqual([
      `${GATE}border-ui-accent`,
      `${GATE}bg-ui-surface/60`,
      `${GATE}text-ui-ink`,
    ]);
  });

  it("stands on the raised surface in the body ink while what it opens is open", () => {
    expect(cls().filter((c) => c.includes("aria-expanded:") && !c.startsWith("not-"))).toEqual([
      "base:aria-expanded:bg-ui-surface-raised",
      "base:aria-expanded:text-ui-ink",
    ]);
  });
});

describe("Button — motion", () => {
  it("fades only what a hover or a press changes, so the focus ring shows at once", () => {
    const wrong = EVERY_VARIANT.filter((variant) => !CHOOSERS.has(variant)).filter((variant) => {
      const cls = buttonClass({ variant }).split(/\s+/);
      return (
        cls.includes("base:transition-colors") ||
        !cls.includes(
          "base:transition-[color,background-color,border-color,text-decoration-color,scale]",
        )
      );
    });
    expect(wrong).toEqual([]);
  });

  it("takes its hover duration from the app's motion token", () => {
    const wrong = EVERY_VARIANT.filter((variant) => !CHOOSERS.has(variant)).filter((variant) => {
      const durations = buttonClass({ variant })
        .split(/\s+/)
        .filter((c) => c.includes("duration-"));
      return durations.length !== 1 || durations[0] !== "base:duration-(--dur-fast,100ms)";
    });
    expect(wrong).toEqual([]);
  });
});

describe("proseLinkClass", () => {
  const TONES = ["accent", "muted", "danger"] as const satisfies readonly ProseLinkTone[];
  const classes = (tone?: ProseLinkTone) => proseLinkClass(tone ? { tone } : {}).split(/\s+/);

  it("is underlined at rest at a 2px offset, in every tone", () => {
    for (const tone of TONES) {
      expect(classes(tone)).toEqual(
        expect.arrayContaining(["base:underline", "base:underline-offset-2"]),
      );
      expect(classes(tone).some((c) => c.includes("hover:underline"))).toBe(false);
    }
  });

  it("brings no type size and no weight of its own", () => {
    const wrong = TONES.filter((tone) =>
      classes(tone).some((c) => /text-ui-(xs|sm|base|md|lg|xl)|font-/.test(c)),
    );
    expect(wrong).toEqual([]);
  });

  it("takes one corner, the control role, which only its focus ring shows", () => {
    for (const tone of TONES) {
      expect(corners(proseLinkClass({ tone }))).toEqual(["base:rounded-ui-control"]);
    }
  });

  it("fades only its colours, on the app's motion token, never the ring", () => {
    for (const tone of TONES) {
      const cls = classes(tone);
      expect(cls).toEqual(
        expect.arrayContaining([
          "base:transition-[color,text-decoration-color]",
          "base:duration-(--dur-fast,100ms)",
          "base:ease-out",
        ]),
      );
      expect(cls.filter((c) => c.includes("transition"))).toHaveLength(1);
    }
  });

  it("draws its own focus ring from the contract's focus token", () => {
    for (const tone of TONES) {
      expect(classes(tone)).toEqual(
        expect.arrayContaining([
          "base:focus-visible:outline-2",
          "base:focus-visible:outline-offset-2",
          "base:focus-visible:outline-ui-focus",
        ]),
      );
    }
  });

  it("paints accent in readable gold, and muted in the secondary ink that brightens on hover", () => {
    expect(classes("accent")).toContain("base:text-ui-accent-ink");
    expect(classes("accent").some((c) => c.includes("hover:text-"))).toBe(false);
    expect(classes("muted")).toEqual(
      expect.arrayContaining(["base:text-ui-ink-secondary", "base:hover:text-ui-ink"]),
    );
    expect(classes("muted")).not.toContain("base:text-ui-accent-ink");
  });

  it("is the accent tone when no tone is named", () => {
    expect(proseLinkClass()).toBe(proseLinkClass({ tone: "accent" }));
  });
});

describe("Button — choice, halfway and locked", () => {
  const classes = (variant: ButtonVariant) => buttonClass({ variant }).split(/\s+/);
  const GATE = "not-aria-pressed:not-aria-checked:not-aria-disabled:hover:base:";

  it("keeps a locked choice at full strength, and fades every other locked variant", () => {
    expect(classes("choice").filter((c) => c.includes("aria-disabled:opacity"))).toEqual([]);
    const unfaded = EVERY_VARIANT.filter((v) => v !== "choice").filter(
      (variant) => !classes(variant).includes("base:aria-disabled:opacity-40"),
    );
    expect(unfaded).toEqual([]);
    expect(classes("choice")).toContain("base:disabled:opacity-40");
    const silent = EVERY_VARIANT.filter(
      (variant) => !classes(variant).includes("base:aria-disabled:cursor-not-allowed"),
    );
    expect(silent).toEqual([]);
  });

  it("rests on the hairline in the secondary ink, as `quiet` does", () => {
    expect(classes("choice")).toEqual(
      expect.arrayContaining(["base:border-ui-hairline", "base:text-ui-ink-secondary"]),
    );
  });

  it("rings the chosen option at 2px, wider than the hover's 1px", () => {
    expect(classes("choice").filter((c) => /^base:aria-(pressed|checked):ring-\d/.test(c))).toEqual(
      ["base:aria-pressed:ring-2", "base:aria-checked:ring-2"],
    );
  });

  it("answers the pointer only when neither chosen nor locked, at zero specificity", () => {
    const hover = classes("choice").filter((c) => c.includes("hover:"));
    expect(hover).toEqual([
      `${GATE}border-[color:color-mix(in_oklab,var(--ui-hairline),var(--ui-accent))]`,
      `${GATE}text-[color:color-mix(in_oklab,var(--ui-ink-secondary),var(--ui-accent-ink))]`,
      `${GATE}ring-1`,
      `${GATE}ring-ui-accent/30`,
    ]);
  });
});

const EVERY_PADDING = Object.keys({
  sm: true,
  md: true,
  lg: true,
  xl: true,
} satisfies Record<CardPadding, true>) as CardPadding[];

const EVERY_FILL = Object.keys({
  wash: true,
  well: true,
  opaque: true,
  none: true,
} satisfies Record<CardFill, true>) as CardFill[];

const EVERY_TONE = Object.keys({
  default: true,
  accent: true,
  danger: true,
} satisfies Record<CardTone, true>) as CardTone[];

function everyCard(): string[] {
  const cards: string[] = [];
  for (const padding of EVERY_PADDING) {
    for (const fill of EVERY_FILL) {
      for (const tone of EVERY_TONE) cards.push(cardClass({ padding, fill, tone }));
    }
    for (const tone of ["default", "accent"] as const) {
      cards.push(cardClass({ padding, tone, interactive: true }));
    }
  }
  return cards;
}

function paddings(cls: string): string[] {
  return cls.split(/\s+/).filter((c) => /^base:p[xytrbl]?-/.test(c));
}

function borderColours(cls: string): string[] {
  return cls.split(/\s+/).filter((c) => c.startsWith("base:border-ui-"));
}

describe("Card", () => {
  it("a card takes the large corner", () => {
    const wrong = everyCard().filter((cls) => {
      const found = corners(cls);
      return found.length !== 1 || found[0] !== "base:rounded-ui-lg";
    });
    expect(wrong).toEqual([]);
  });

  it("a card with no options is the card every existing call site draws", () => {
    expect(cardClass()).toBe(
      "base:flex base:flex-col base:gap-3 base:rounded-ui-lg base:border base:p-5 " +
        "base:border-ui-hairline base:bg-ui-surface/30",
    );
    expect(cardClass({ padding: "md", fill: "wash", tone: "default" })).toBe(cardClass());
  });

  it("each padding step is its own, and every card has exactly one", () => {
    expect(new Set(EVERY_PADDING.map((padding) => cardClass({ padding }))).size).toBe(4);
    expect(EVERY_PADDING.filter((padding) => cardClass({ padding }) === cardClass())).toEqual([
      "md",
    ]);
    expect(everyCard().filter((cls) => paddings(cls).length !== 1)).toEqual([]);
  });

  it("each fill is its own", () => {
    expect(new Set(EVERY_FILL.map((fill) => cardClass({ fill }))).size).toBe(4);
    expect(EVERY_FILL.filter((fill) => cardClass({ fill }) === cardClass())).toEqual(["wash"]);
  });

  it("a card with no fill is the ordinary card without its ground", () => {
    expect(cardClass({ fill: "none" }).split(" ")).toEqual(
      cardClass()
        .split(" ")
        .filter((c) => !c.includes("bg-")),
    );
  });

  it("each tone is its own, and every card has exactly one border colour", () => {
    expect(new Set(EVERY_TONE.map((tone) => cardClass({ tone }))).size).toBe(3);
    expect(everyCard().filter((cls) => borderColours(cls).length !== 1)).toEqual([]);
  });

  it("refuses a hover on a card whose fill or tone has none", () => {
    expect(cardClass({ fill: "wash", tone: "accent", interactive: true })).toContain("hover:");
    // @ts-expect-error — no hover for the well fill
    cardClass({ fill: "well", interactive: true });
    // @ts-expect-error — no hover for the opaque fill
    cardClass({ fill: "opaque", interactive: true });
    // @ts-expect-error — no hover for a card with no fill
    cardClass({ fill: "none", interactive: true });
    // @ts-expect-error — a danger card is never the control
    cardClass({ tone: "danger", interactive: true });
    const washed = (clickable: boolean) => cardClass({ fill: "wash", interactive: clickable });
    expect(washed(true)).toContain("hover:");
    expect(washed(false)).not.toContain("hover:");
    const opaque = (clickable: boolean) =>
      // @ts-expect-error — no hover for the opaque fill, however the flag is written
      cardClass({ fill: "opaque", interactive: clickable });
    expect(opaque).toBeTypeOf("function");
  });

  it("keeps the hover off `Card`, which is a `<div>`", () => {
    const { container } = render(() => (
      // @ts-expect-error — `Card` takes no `interactive`
      <Card interactive>x</Card>
    ));
    expect((container.firstElementChild as HTMLElement).className).toBe(cardClass());
  });
});

describe("cardBoxClass", () => {
  function everyBox(): { fill: CardFill; tone: CardTone; cls: string }[] {
    return EVERY_FILL.flatMap((fill) =>
      EVERY_TONE.map((tone) => ({ fill, tone, cls: cardBoxClass({ fill, tone }) })),
    );
  }

  it("is a card's box: the large corner, one border colour and the card's own fill", () => {
    const wrong = everyBox().filter(({ fill, tone, cls }) => {
      const ground = (c: string) => c.split(/\s+/).filter((x) => x.includes("bg-"));
      return (
        corners(cls).join() !== "base:rounded-ui-lg" ||
        !cls.split(/\s+/).includes("base:border") ||
        borderColours(cls).join() !== borderColours(cardClass({ tone })).join() ||
        ground(cls).join() !== ground(cardClass({ fill })).join()
      );
    });
    expect(wrong).toEqual([]);
  });

  it("brings no padding and no layout of its own", () => {
    const leaks = everyBox().filter(
      ({ cls }) => paddings(cls).length > 0 || /(^|:)(flex|gap-)/.test(cls.replace(/\s+/g, " ")),
    );
    expect(leaks).toEqual([]);
  });

  it("takes the small corner when nested, and changes nothing else", () => {
    const wrong = everyBox().filter(({ fill, tone, cls }) => {
      const nested = cardBoxClass({ fill, tone, nested: true });
      return (
        corners(nested).join() !== "base:rounded-ui-sm" ||
        nested.replace("base:rounded-ui-sm", "base:rounded-ui-lg") !== cls
      );
    });
    expect(wrong).toEqual([]);
  });

  it("with no options is the ordinary card's box", () => {
    expect(cardBoxClass()).toBe(cardBoxClass({ fill: "wash", tone: "default" }));
  });
});

describe("Card — the component", () => {
  it("draws the same card `cardClass` does, for every option it takes", () => {
    const wrong: string[] = [];
    const check = (name: string, card: () => JSX.Element, expected: string) => {
      const { container, unmount } = render(card);
      if ((container.firstElementChild as HTMLElement).className !== expected) wrong.push(name);
      unmount();
    };
    for (const padding of EVERY_PADDING) {
      check(`padding ${padding}`, () => <Card padding={padding}>x</Card>, cardClass({ padding }));
    }
    for (const fill of EVERY_FILL) {
      check(`fill ${fill}`, () => <Card fill={fill}>x</Card>, cardClass({ fill }));
    }
    for (const tone of EVERY_TONE) {
      check(`tone ${tone}`, () => <Card tone={tone}>x</Card>, cardClass({ tone }));
    }
    expect(wrong).toEqual([]);
  });

  it("keeps the caller's own classes after its own", () => {
    const { container } = render(() => (
      <Card padding="lg" class="gap-6">
        x
      </Card>
    ));
    expect((container.firstElementChild as HTMLElement).className).toBe(
      `${cardClass({ padding: "lg" })} gap-6`,
    );
  });
});

function timings(root: Element): string[][] {
  return [root, ...root.querySelectorAll("*")].map((el) =>
    [...el.classList].filter((c) => c.includes("transition") || c.includes("duration-")),
  );
}

describe("Card — motion", () => {
  it("an interactive card fades only what its hover changes, on the app's token", () => {
    for (const tone of ["default", "accent"] as const) {
      const cls = cardClass({ tone, interactive: true }).split(/\s+/);
      expect(cls.filter((c) => c.includes("transition") || c.includes("duration-"))).toEqual([
        "base:transition-[color,background-color,border-color,text-decoration-color]",
        "base:duration-(--dur-fast,100ms)",
      ]);
    }
  });

  it("the card's call to action takes its durations from the app's tokens", () => {
    const { container } = render(() => <CardCta>Open guests</CardCta>);
    const timed = timings(container.firstElementChild as Element).filter((t) => t.length > 0);
    expect(timed).toEqual([
      [
        "base:transition-[color,background-color,border-color,text-decoration-color]",
        "base:duration-(--dur-fast,100ms)",
      ],
      ["base:transition-transform", "base:duration-(--dur-base,200ms)"],
    ]);
  });
});

describe("UsernameInput", () => {
  it("names the control by the label alone — the @ isn't part of it", () => {
    const { getByRole } = render(() => (
      <label>
        OSN handle <UsernameInput />
      </label>
    ));
    expect(getByRole("textbox")).toHaveAccessibleName("OSN handle");
  });

  it("wires up Field the same as a plain Input", () => {
    const { getByRole } = render(() => (
      <Field label="OSN handle" errors={["No account with that handle."]}>
        {(field) => <UsernameInput {...field} />}
      </Field>
    ));
    const input = getByRole("textbox");
    expect(input).toHaveAccessibleName("OSN handle");
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("puts the caller's class on the box that holds the @ and the input", () => {
    const { getByRole, getByText } = render(() => <UsernameInput class="w-40" />);
    const input = getByRole("textbox");
    const box = input.parentElement!;
    expect([
      box.classList.contains("w-40"),
      box.classList.contains("base:rounded-ui-field"),
      box.contains(getByText("@")),
      input.classList.contains("w-40"),
    ]).toEqual([true, true, true, false]);
  });

  it("the @ is hidden from assistive tech and not in the value", () => {
    const typed: string[] = [];
    const { getByRole, getByText } = render(() => (
      <UsernameInput onInput={(e) => typed.push(e.currentTarget.value)} />
    ));
    const input = getByRole("textbox") as HTMLInputElement;
    expect(getByText("@")).toHaveAttribute("aria-hidden", "true");
    fireEvent.input(input, { target: { value: "alice" } });
    expect([input.value, typed]).toEqual(["alice", ["alice"]]);
  });

  it("combobox attributes and handlers reach the input", () => {
    const keys: string[] = [];
    const [active, setActive] = createSignal("o1");
    const { getByRole } = render(() => (
      <UsernameInput
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the input is the combobox: ARIA 1.2 puts the role on it
        role="combobox"
        aria-expanded="true"
        aria-controls="l"
        aria-autocomplete="list"
        aria-activedescendant={active()}
        onKeyDown={(e) => keys.push(e.key)}
      />
    ));
    const combobox = getByRole("combobox");
    expect(combobox.tagName).toBe("INPUT");
    expect([
      combobox.getAttribute("aria-expanded"),
      combobox.getAttribute("aria-controls"),
      combobox.getAttribute("aria-autocomplete"),
      combobox.getAttribute("aria-activedescendant"),
    ]).toEqual(["true", "l", "list", "o1"]);
    setActive("o2");
    flush();
    expect(combobox.getAttribute("aria-activedescendant")).toBe("o2");
    fireEvent.keyDown(combobox, { key: "ArrowDown" });
    expect(keys).toEqual(["ArrowDown"]);
  });

  it("a caller's ref receives the input", () => {
    let got: HTMLInputElement | undefined;
    const { getByRole } = render(() => (
      <UsernameInput ref={(el: HTMLInputElement) => (got = el)} />
    ));
    expect(got).toBe(getByRole("textbox"));
  });

  it("pressing the @ focuses the input and fires the caller's onFocus once; not when disabled", () => {
    const focused: string[] = [];
    const { getAllByRole, getAllByText } = render(() => (
      <>
        <UsernameInput aria-label="open" onFocus={() => focused.push("open")} />
        <UsernameInput aria-label="shut" disabled onFocus={() => focused.push("shut")} />
      </>
    ));
    const [open, shut] = getAllByRole("textbox");
    const [openAt, shutAt] = getAllByText("@");
    expect(fireEvent.mouseDown(openAt!)).toBe(false);
    expect(document.activeElement).toBe(open);
    fireEvent.mouseDown(shutAt!);
    expect(document.activeElement).not.toBe(shut);
    expect(focused).toEqual(["open"]);
  });

  it("leaves a press on the input itself, and any but the main button, to the browser", () => {
    const { getByRole, getByText } = render(() => <UsernameInput />);
    const input = getByRole("textbox");
    expect(fireEvent.mouseDown(input)).toBe(true);
    expect(fireEvent.mouseDown(getByText("@"), { button: 2 })).toBe(true);
    expect(document.activeElement).not.toBe(input);
  });

  it("placeholder defaults to one space, the caller's wins", () => {
    const { getByRole } = render(() => (
      <>
        <UsernameInput aria-label="none" />
        <UsernameInput aria-label="own" placeholder="alice" />
        <UsernameInput aria-label="empty" placeholder="" />
      </>
    ));
    const placeholder = (name: string) =>
      getByRole("textbox", { name }).getAttribute("placeholder");
    expect([placeholder("none"), placeholder("own"), placeholder("empty")]).toEqual([
      " ",
      "alice",
      " ",
    ]);
  });

  it("size reaches the box, not the input", () => {
    const { getByRole } = render(() => <UsernameInput size="form" />);
    const input = getByRole("textbox");
    const height = CONTROL_HEIGHT.form;
    expect([
      input.parentElement!.classList.contains(height),
      input.classList.contains(height),
    ]).toEqual([true, false]);
  });

  it("the face's markup lands on the input", () => {
    const { getByRole } = render(() => <UsernameInput face="claim" />);
    expect(getByRole("textbox")).toHaveAttribute("autocapitalize", "characters");
  });
});

describe("Loading", () => {
  it("announces itself without interrupting", () => {
    render(() => <Loading label="Loading enquiries…" />);
    const el = screen.getByRole("status");
    expect(el).toHaveTextContent("Loading enquiries…");
  });

  it("pulses on the same pulse as Skeleton, and no other", () => {
    render(() => <Loading label="Loading enquiries…" />);
    const cls = screen.getByRole("status").className.split(/\s+/);
    expect(cls.filter((c) => c.includes("animate"))).toEqual([PULSE]);
  });
});

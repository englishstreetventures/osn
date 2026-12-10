import { DIETARY_PRESETS, type DietaryPreset } from "@cire/dietary";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import DietaryPresets from "../src/dietary-presets";

function Harness(props: { initial?: readonly DietaryPreset[] }) {
  const [value, setValue] = createSignal<readonly DietaryPreset[]>(props.initial ?? []);
  return (
    <>
      <DietaryPresets value={value()} onChange={setValue} label="Dietary requirements for Ada" />
      <output data-testid="value">{value().join(",")}</output>
    </>
  );
}

const valueOf = () => screen.getByTestId("value").textContent;

afterEach(cleanup);

describe("DietaryPresets", () => {
  it("names the group for whoever the requirements belong to", () => {
    render(() => <Harness />);
    expect(screen.getByRole("group", { name: "Dietary requirements for Ada" })).toBeTruthy();
  });

  it("hands back canonical order however it was clicked", () => {
    render(() => <Harness />);
    fireEvent.click(screen.getByRole("checkbox", { name: /^nuts$/i }));
    fireEvent.click(screen.getByRole("checkbox", { name: /vegetarian/i }));
    expect(valueOf()).toBe("vegetarian,nuts");
  });

  it("reflects the value it is given, so a saved reply re-lights", () => {
    render(() => <Harness initial={["gluten", "other"]} />);
    expect((screen.getByRole("checkbox", { name: /gluten/i }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByRole("checkbox", { name: /^other$/i }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByRole("checkbox", { name: /vegan/i }) as HTMLInputElement).checked).toBe(
      false,
    );
  });

  it("disables every checkbox when the form is locked", () => {
    render(() => (
      <DietaryPresets value={[]} onChange={() => {}} disabled label="Dietary requirements" />
    ));
    for (const box of screen.getAllByRole("checkbox")) {
      expect((box as HTMLInputElement).disabled).toBe(true);
    }
  });

  it("groups the bands, so an allergy does not read as a preference", () => {
    render(() => <Harness />);
    expect(screen.getByText("Diet")).toBeTruthy();
    expect(screen.getByText("Allergies")).toBeTruthy();
  });

  it("asks nothing of matchMedia at all", () => {
    const original = window.matchMedia;
    // @ts-expect-error — deleting a DOM global is the situation being reproduced.
    delete window.matchMedia;
    try {
      expect(() => render(() => <Harness />)).not.toThrow();
      expect(screen.getAllByRole("checkbox")).toHaveLength(DIETARY_PRESETS.length);
    } finally {
      window.matchMedia = original;
    }
  });
});

function OpenHarness(props: { initial: readonly string[] }) {
  const [value, setValue] = createSignal<readonly string[]>(props.initial);
  return (
    <>
      <DietaryPresets value={value()} onChange={setValue} label="Dietary requirements for Ada" />
      <output data-testid="value">{value().join(",")}</output>
    </>
  );
}

describe("a key this build does not know", () => {
  it("survives an untick", () => {
    render(() => <OpenHarness initial={["vegan", "a_future_key"]} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /vegan/i }));
    expect(valueOf()).toBe("a_future_key");
  });

  it("hands back every such key, in the order they arrived", () => {
    render(() => <OpenHarness initial={["vegan", "future_b", "future_a"]} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /^nuts$/i }));
    expect(valueOf()).toBe("vegan,nuts,future_b,future_a");
  });

  it("is handed back once, however often it arrived", () => {
    render(() => <OpenHarness initial={["a_future_key", "a_future_key"]} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /^egg$/i }));
    expect(valueOf()).toBe("egg,a_future_key");
  });

  it("renders a checked pill labelled from the key", () => {
    render(() => <OpenHarness initial={["a_future_key"]} />);
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes).toHaveLength(DIETARY_PRESETS.length + 1);
    const pill = screen.getByRole("checkbox", { name: "A future key" }) as HTMLInputElement;
    expect(pill.checked).toBe(true);
    expect(boxes.filter((box) => box.checked)).toEqual([pill]);
  });

  it("renders the pill after every known one, which is the order the value is handed back in", () => {
    render(() => <OpenHarness initial={["a_future_key", "vegan"]} />);
    const names = (screen.getAllByRole("checkbox") as HTMLInputElement[]).map(
      (box) => box.closest("label")?.textContent,
    );
    expect(names.at(-1)).toContain("A future key");
    expect(names.at(-2)).toContain("Other");
  });

  it("renders one pill for a key that arrived twice", () => {
    render(() => <OpenHarness initial={["a_future_key", "a_future_key"]} />);
    expect(screen.getAllByRole("checkbox", { name: "A future key" })).toHaveLength(1);
  });

  it("lets the guest untick it, which drops it from the answer", () => {
    render(() => <OpenHarness initial={["vegan", "a_future_key"]} />);
    const pill = screen.getByRole("checkbox", { name: "A future key" }) as HTMLInputElement;
    fireEvent.click(pill);
    expect(valueOf()).toBe("vegan");
    expect(screen.getByRole("checkbox", { name: "A future key" })).toBe(pill);
    expect(pill.checked).toBe(false);
  });

  it("lets the guest tick it again while the picker is open", () => {
    render(() => <OpenHarness initial={["vegan", "a_future_key"]} />);
    const pill = screen.getByRole("checkbox", { name: "A future key" });
    fireEvent.click(pill);
    fireEvent.click(pill);
    expect(valueOf()).toBe("vegan,a_future_key");
    expect((pill as HTMLInputElement).checked).toBe(true);
  });

  it("forgets an unticked key once the picker unmounts", () => {
    const [value, setValue] = createSignal<readonly string[]>(["a_future_key"]);
    const [open, setOpen] = createSignal(true);
    render(() => (
      <Show when={open()}>
        <DietaryPresets value={value()} onChange={setValue} />
      </Show>
    ));
    fireEvent.click(screen.getByRole("checkbox", { name: "A future key" }));
    setOpen(false);
    flush();
    setOpen(true);
    flush();
    expect(screen.queryByRole("checkbox", { name: "A future key" })).toBeNull();
  });

  it("disables the pill with the rest when the form is locked", () => {
    render(() => <DietaryPresets value={["a_future_key"]} onChange={() => {}} disabled />);
    expect(
      (screen.getByRole("checkbox", { name: "A future key" }) as HTMLInputElement).disabled,
    ).toBe(true);
  });

  it("renders no pill for an empty or blank key, which has no words to show", () => {
    render(() => <OpenHarness initial={["", "   "]} />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(DIETARY_PRESETS.length);
  });
});

describe("the layout the caller asks for", () => {
  function parts(wrap?: boolean | "md") {
    render(() => (
      <DietaryPresets value={["vegan", "a_future_key"]} onChange={() => {}} wrap={wrap} />
    ));
    const track = screen.getByRole("group").firstElementChild as HTMLElement;
    const children = [...track.children] as HTMLElement[];
    const unknownRow = children.at(-1) as HTMLElement;
    const bands = children.slice(0, -1);
    const rows = [...bands.map((band) => band.lastElementChild as HTMLElement), unknownRow];
    const classes = (el: HTMLElement) => el.className.split(/\s+/);
    return {
      track: classes(track),
      bands: bands.map(classes),
      rows: rows.map(classes),
      all: [track, ...bands, ...rows].flatMap(classes),
    };
  }

  it("scrolls sideways at every width by default", () => {
    const { track, rows, all } = parts();
    expect(track).toEqual(expect.arrayContaining(["overflow-x-auto", "snap-x"]));
    for (const row of rows) expect(row).not.toContain("flex-wrap");
    expect(all.filter((c) => c.startsWith("md:"))).toEqual([]);
  });

  it("wraps at every width with `wrap`", () => {
    const { track, bands, rows, all } = parts(true);
    expect(track).toContain("flex-col");
    expect(track).not.toContain("overflow-x-auto");
    for (const band of bands)
      expect(band).toEqual(expect.arrayContaining(["flex-col", "items-start"]));
    for (const row of rows) expect(row).toContain("flex-wrap");
    expect(all.filter((c) => c.startsWith("md:"))).toEqual([]);
  });

  it('scrolls below `md:` and wraps from it with `wrap="md"`', () => {
    const { track, bands, rows } = parts("md");
    expect(track).toEqual(expect.arrayContaining(["overflow-x-auto", "snap-x"]));
    expect(track).not.toContain("flex-col");
    expect(track).toEqual(
      expect.arrayContaining([
        "md:flex-col",
        "md:overflow-x-visible",
        "md:snap-none",
        "md:m-0",
        "md:p-0",
      ]),
    );
    for (const band of bands) {
      expect(band).toEqual(expect.arrayContaining(["md:flex-col", "md:items-start"]));
    }
    for (const row of rows) {
      expect(row).toContain("md:flex-wrap");
      expect(row).not.toContain("flex-wrap");
    }
  });
});

describe("the pill's containing block", () => {
  it("positions each pill, so its hidden checkbox resolves inside it", () => {
    const { container } = render(() => <DietaryPresets value={[]} onChange={() => {}} />);
    const labels = [...container.querySelectorAll("label")];
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect(label.className.split(/\s+/)).toContain("relative");
  });
});

describe("the pill's motion", () => {
  it("fades its colours and ring on the app's two clocks, never the outline", () => {
    const { container } = render(() => <DietaryPresets value={[]} onChange={() => {}} />);
    const labels = [...container.querySelectorAll("label")];
    expect(labels.length).toBeGreaterThan(0);
    const wrong = labels.filter((label) => {
      const timing = label.className
        .split(/\s+/)
        .filter((c) => c.includes("transition") || c.includes("duration-") || /(^|:)ease-/.test(c));
      return (
        timing.join(" ") !==
        "transition-[color,background-color,border-color,box-shadow] duration-(--dur-fast,100ms) ease-[var(--ease-out,var(--ui-ease-out))] " +
          "has-[:checked]:duration-(--dur-base,150ms) has-[:checked]:ease-[var(--ease-in-out,var(--ui-ease-in-out))]"
      );
    });
    expect(wrong).toEqual([]);
  });
});

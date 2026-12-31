import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import privacyNav from "../../src/components/PrivacyNav.astro?raw";
import hero from "../../src/components/sections/Hero.astro?raw";
import journey from "../../src/components/sections/Journey.astro?raw";

const contrast = (forcedColors: "active" | "none") =>
  (
    commands as unknown as {
      emulateMedia: (o: { forcedColors: "active" | "none" }) => Promise<void>;
    }
  ).emulateMedia({ forcedColors });

beforeEach(() => contrast("active"));

afterEach(async () => {
  document.body.replaceChildren();
  await contrast("none");
});

function draw(source: string, markup: string): void {
  const css = /<style[^>]*>([\s\S]*?)<\/style>/.exec(source)?.[1];
  if (!css) throw new Error("the component has no stylesheet");
  const style = document.createElement("style");
  style.textContent = css;
  document.body.innerHTML = markup;
  document.body.append(style);
}

interface Choice {
  id: string;
  word: string;
}

function choicesOf(source: string, list: string): readonly Choice[] {
  const rows = new RegExp(`const ${list}\\b[^=]*= \\[([\\s\\S]*?)\\n\\]`).exec(source)?.[1];
  const prefix = /id=\{`(\w+-)\$\{/.exec(source)?.[1];
  if (!rows || !prefix) throw new Error(`the component has no ${list}`);
  return [...rows.matchAll(/\bid: '([^']+)',\s*label: '([^']+)'/g)].map(([, id, word]) => ({
    id: `${prefix}${id}`,
    word: word!,
  }));
}

const radios = (choices: readonly Choice[], kind: string, wrap: string) =>
  `<fieldset style="position: relative; padding: 24px">
    ${choices.map(({ id }, i) => `<input type="radio" name="choice" id="${id}" ${i === 0 ? "checked" : ""}>`).join("")}
    <div class="${wrap}">${choices.map(({ id, word }) => `<label for="${id}" class="${kind}">${word}</label>`).join("")}</div>
  </fieldset>`;

const label = (id: string) => document.querySelector<HTMLElement>(`[for="${id}"]`)!;

async function linesAtFoot(el: HTMLElement): Promise<number> {
  const root = el.closest<HTMLElement>("fieldset, nav")!;
  const shot: unknown = await page.screenshot({ element: root, save: false, base64: true });
  const image = new Image();
  image.src = `data:image/png;base64,${typeof shot === "string" ? shot : (shot as { base64: string }).base64}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height + 8;
  const pen = canvas.getContext("2d")!;
  pen.fillStyle = "white";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(image, 0, 0);
  const from = root.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  const { data } = pen.getImageData(
    Math.floor(box.left + box.width / 2 - from.left),
    Math.round(box.bottom - from.top) - 4,
    1,
    8,
  );
  return Array.from({ length: 8 }, (_, y) => data[y * 4]!).filter((red) => red < 128).length;
}

const outline = (el: Element) => {
  const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(el);
  return outlineStyle === "none" ? "none" : `${outlineWidth} ${outlineStyle} ${outlineOffset}`;
};

const sizes = (els: readonly Element[]) =>
  els.map((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    const word = document.createRange();
    word.selectNodeContents(el);
    return [x, y, width, height, word.getBoundingClientRect().y].map(
      (at) => Math.round(at * 100) / 100,
    );
  });

describe("the hero's chips in a contrast theme", () => {
  const chips = choicesOf(hero, "STATES");
  const outlines = () => chips.map(({ id }) => outline(label(id)));
  const only = (at: number, look: string) => chips.map((_, i) => (i === at ? look : "none"));

  it("are the four the hero has", () => {
    expect(chips.map(({ word }) => word)).toEqual(["Sealed", "Opened", "RSVP", "On the day"]);
  });

  it("outline the screen shown, whichever it is, and move nothing", async () => {
    draw(hero, radios(chips, "chip", "chips"));
    const before = sizes(chips.map(({ id }) => label(id)));
    for (const [at, { id }] of chips.entries()) {
      await userEvent.click(label(id));
      expect(outlines()).toEqual(only(at, "1px solid 0px"));
      expect(sizes(chips.map((chip) => label(chip.id)))).toEqual(before);
    }
  });

  it("keep that outline inside the focus ring, whichever has focus", async () => {
    draw(hero, radios(chips, "chip", "chips"));
    await userEvent.tab();
    for (const at of chips.keys()) {
      expect(outlines()).toEqual(only(at, "5px double -1px"));
      await userEvent.keyboard("{ArrowRight}");
    }
  });

  it("have no outline in the site's own colours, and the one focus ring", async () => {
    await contrast("none");
    draw(hero, radios(chips, "chip", "chips"));
    expect(outlines()).toEqual(chips.map(() => "none"));
    await userEvent.tab();
    for (const at of chips.keys()) {
      expect(outlines()).toEqual(only(at, "2px solid 4px"));
      await userEvent.keyboard("{ArrowRight}");
    }
  });
});

describe("the journey's tabs in a contrast theme", () => {
  const tabs = choicesOf(journey, "STEPS");
  const labels = () => tabs.map(({ id }) => label(id));

  beforeEach(() => page.viewport(1280, 800));

  it("are the five the journey has", () => {
    expect(tabs.map(({ word }) => word)).toEqual([
      "Invite",
      "RSVP",
      "Seating",
      "On the day",
      "Gifts",
    ]);
  });

  it("underline the step shown alone, whichever it is, over the row's hairline", async () => {
    draw(journey, radios(tabs, "tab", "tabs"));
    const before = sizes(labels());
    for (const [at, { id }] of tabs.entries()) {
      await userEvent.click(label(id));
      const lines: number[] = [];
      for (const el of labels()) lines.push(await linesAtFoot(el));
      expect(lines).toEqual(tabs.map((_, i) => (i === at ? 2 : 1)));
      expect(sizes(labels())).toEqual(before);
    }
  });

  it("take the room they take in the site's own colours", async () => {
    draw(journey, radios(tabs, "tab", "tabs"));
    const there = sizes(labels());
    await contrast("none");
    expect(sizes(labels())).toEqual(there);
  });
});

describe("the privacy pages' links in a contrast theme", () => {
  const nav = `<main class="legal"><nav class="privacy-nav" aria-label="Privacy notices"><ul>
    <li><a href="#a" aria-current="page">Overview</a></li><li><a href="#b">Hosts</a></li></ul></nav></main>`;
  const links = () => [...document.querySelectorAll<HTMLElement>("nav a")];

  it("underline the page being read alone, over the row's hairline", async () => {
    draw(privacyNav, nav);
    const [here, other] = links();
    expect(await linesAtFoot(here!)).toBe(2);
    expect(await linesAtFoot(other!)).toBe(1);
    const there = sizes(links());
    await contrast("none");
    expect(sizes(links())).toEqual(there);
  });
});

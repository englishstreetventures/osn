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

const radios = (name: string, ids: readonly string[], kind: string, wrap: string) =>
  `<fieldset style="position: relative; padding: 24px">
    ${ids.map((id, i) => `<input type="radio" name="${name}" id="${id}" ${i === 0 ? "checked" : ""}>`).join("")}
    <div class="${wrap}">${ids.map((id) => `<label for="${id}" class="${kind}">${id}</label>`).join("")}</div>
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
  const ids = ["hs-sealed", "hs-opened"] as const;

  it("outline the screen shown, and keep that inside the focus ring", async () => {
    draw(hero, radios("hero", ids, "chip", "chips"));
    expect(ids.map((id) => outline(label(id)))).toEqual(["1px solid 0px", "none"]);
    await userEvent.tab();
    expect(ids.map((id) => outline(label(id)))).toEqual(["5px double -1px", "none"]);
    await userEvent.keyboard("{ArrowRight}");
    expect(ids.map((id) => outline(label(id)))).toEqual(["none", "5px double -1px"]);
  });

  it("have no outline in the site's own colours, and the one focus ring", async () => {
    await contrast("none");
    draw(hero, radios("hero", ids, "chip", "chips"));
    expect(outline(label("hs-sealed"))).toBe("none");
    await userEvent.tab();
    expect(outline(label("hs-sealed"))).toBe("2px solid 4px");
  });
});

describe("the journey's tabs in a contrast theme", () => {
  const ids = ["js-invite", "js-rsvp"] as const;

  it("underline the step shown alone, over the row's hairline", async () => {
    draw(journey, radios("journey", ids, "tab", "tabs"));
    expect(await linesAtFoot(label("js-invite"))).toBe(2);
    expect(await linesAtFoot(label("js-rsvp"))).toBe(1);
    const before = sizes(ids.map(label));
    await userEvent.click(label("js-rsvp"));
    expect(await linesAtFoot(label("js-invite"))).toBe(1);
    expect(await linesAtFoot(label("js-rsvp"))).toBe(2);
    expect(sizes(ids.map(label))).toEqual(before);
  });

  it("take the room they take in the site's own colours", async () => {
    draw(journey, radios("journey", ids, "tab", "tabs"));
    const there = sizes(ids.map(label));
    await contrast("none");
    expect(sizes(ids.map(label))).toEqual(there);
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

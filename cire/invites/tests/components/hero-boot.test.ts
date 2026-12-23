import { afterEach, expect, it } from "vitest";

import { HERO_PHOTO_BOOT_SCRIPT } from "../../src/components/hero-boot";

afterEach(() => {
  document.body.innerHTML = "";
});

function boot(html: string): HTMLElement {
  document.body.innerHTML = html;
  new Function(HERO_PHOTO_BOOT_SCRIPT)();
  return document.querySelector<HTMLElement>("[data-edge-hero]")!;
}

const HERO =
  '<section data-edge-hero data-hero-backdrop="pending" style="--hero-photo:0;color:red"><div><img id="photo"></div></section><section><img id="story"></section>';

it("shows the hero photo once it loads, and says so to the envelope", () => {
  const hero = boot(HERO);
  expect(hero.style.getPropertyValue("--hero-photo")).toBe("0");

  document.querySelector("#photo")!.dispatchEvent(new Event("load"));

  expect(hero.style.getPropertyValue("--hero-photo")).toBe("1");
  expect(hero.style.color).toBe("red");
  expect(hero.dataset.heroBackdrop).toBe("loaded");
});

it("leaves the hero hidden when another picture loads, or its own photo fails", () => {
  const hero = boot(HERO);

  document.querySelector("#story")!.dispatchEvent(new Event("load"));
  document.querySelector("#photo")!.dispatchEvent(new Event("error"));

  expect(hero.style.getPropertyValue("--hero-photo")).toBe("0");
  expect(hero.dataset.heroBackdrop).toBe("pending");
});

import type { JSX } from "@solidjs/web";
import { cleanup, render, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import "../../src/App.css";
import { page } from "vitest/browser";

import { OrgAvatar, ProfileAvatar } from "../../src/components/Avatars";
import picture from "../test-support/app-logo.svg?no-inline";

const SHOTS = "__screenshots__/Avatars.browser.test.tsx";

const LOADS = new URL(picture, location.origin).href;
const MISSING = new URL("/tests/test-support/no-such-avatar.png", location.origin).href;
const DATA_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

type Kind = { name: string; initials: string; draw: (url: string) => JSX.Element };

const KINDS: Kind[] = [
  {
    name: "OrgAvatar",
    initials: "AC",
    draw: (url) => (
      <OrgAvatar org={{ name: "Acme", handle: "acme", avatarUrl: url }} class="size-16" />
    ),
  },
  {
    name: "ProfileAvatar",
    initials: "AD",
    draw: (url) => (
      <ProfileAvatar
        profile={{ handle: "ada", displayName: "Ada Lovelace", avatarUrl: url }}
        class="size-16"
      />
    ),
  },
];

function renderAvatar(kind: Kind, url: string): HTMLElement {
  const { container } = render(() => <div class="p-4">{kind.draw(url)}</div>);
  return container.querySelector<HTMLElement>("div > span")!;
}

function seenAtCentre(avatar: HTMLElement): Element | null {
  const box = avatar.getBoundingClientRect();
  return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
}

beforeEach(async () => {
  await page.viewport(390, 844);
});

afterEach(() => {
  cleanup();
});

describe.each(KINDS)("$name", (kind) => {
  it("draws the initials, and drops the img, when the picture does not load", async () => {
    const avatar = renderAvatar(kind, MISSING);
    expect(avatar.querySelector("img")?.getAttribute("src")).toBe(MISSING);

    await waitFor(() => expect(avatar.querySelector("img")).toBeNull());
    expect(avatar.textContent).toBe(kind.initials);
    expect(seenAtCentre(avatar)?.textContent).toBe(kind.initials);
    await page.screenshot({ path: `${SHOTS}/${kind.name}-missing.png` });
  });

  it("never puts a data: or javascript: address in an img, and draws the initials", async () => {
    for (const url of [DATA_PNG, "javascript:alert(1)"]) {
      const avatar = renderAvatar(kind, url);
      expect(avatar.querySelector("img")).toBeNull();
      expect(avatar.textContent).toBe(kind.initials);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      expect(avatar.querySelector("img")).toBeNull();
      cleanup();
    }
    const avatar = renderAvatar(kind, DATA_PNG);
    expect(seenAtCentre(avatar)?.textContent).toBe(kind.initials);
    await page.screenshot({ path: `${SHOTS}/${kind.name}-refused.png` });
  });

  it("draws a picture that loads, with no initials behind or beside it", async () => {
    const avatar = renderAvatar(kind, LOADS);
    const img = avatar.querySelector("img")!;
    expect(img.getAttribute("src")).toBe(LOADS);

    await waitFor(() => expect(img.complete && img.naturalWidth > 0).toBe(true));
    expect(avatar.querySelector("img")).toBe(img);
    expect(avatar.textContent).toBe("");
    expect(seenAtCentre(avatar)).toBe(img);
    await page.screenshot({ path: `${SHOTS}/${kind.name}-loaded.png` });
  });
});

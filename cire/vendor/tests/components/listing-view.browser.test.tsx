import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION, dashboardFetch } = await import("../test-support/dashboard");
  const { listingFetch } = await import("../test-support/listing-api");
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      activeProfileId: () => SESSION.osnProfileId,
      authFetch: (input: RequestInfo | URL, init?: RequestInit) =>
        /\/listing(\/|$)/.test(new URL(String(input)).pathname)
          ? listingFetch(input, init)
          : dashboardFetch(input),
      logout: async () => {},
      sessionError: () => null,
      refresh: async () => SESSION,
    }),
  };
});
vi.mock("../../src/lib/vendor-store", async (importOriginal) => {
  const { drawnPhoto } = await import("../test-support/drawn-photos");
  return {
    ...(await importOriginal<typeof import("../../src/lib/vendor-store")>()),
    photoUrl: (id: string) => drawnPhoto(Number(/\d+/.exec(id)?.[0] ?? 0)),
  };
});

import VendorApp from "../../src/components/VendorApp";
import { useFallbackFonts } from "../test-support/fonts";
import { api, photo, resetApi, stored } from "../test-support/listing-api";

beforeEach(resetApi);
afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  history.replaceState(null, "", "/");
});

async function open(width: number, height: number, text = 16) {
  useFallbackFonts();
  document.documentElement.style.fontSize = `${text}px`;
  await page.viewport(width, height);
  api.listing = stored({ photos: [0, 1, 2].map((at) => photo(String(at))) });
  history.replaceState(null, "", "/#/orgs/org_rosewood");
  render(() => (
    <div class="@container/frame">
      <VendorApp />
    </div>
  ));
  await screen.findByText("Save listing", {}, { timeout: 5_000 });
  await waitFor(() => expect(document.querySelector("[aria-busy]")).toBeNull());
  await document.fonts.ready;
}

const box = (el: Element) => el.getBoundingClientRect();
const button = (name: string) => screen.getByRole("button", { name });
const barFoot = () => box(document.querySelector("header")!).bottom;

describe("the question before a listing is deleted", () => {
  const ask = async () => {
    await userEvent.click(button("Delete listing"));
    return screen.getByRole("heading", { name: "Delete this listing?" });
  };

  it.each([
    [390, 844],
    [834, 1194],
    [1440, 900],
  ])("opens with all of it in view, at %i by %i", async (width, height) => {
    await open(width, height);
    const title = await ask();
    expect(document.activeElement).toBe(title);
    const card = title.closest("section")!;
    expect(box(card).top).toBeGreaterThanOrEqual(barFoot());
    expect(box(card).bottom).toBeLessThanOrEqual(window.innerHeight);
    for (const name of ["Keep listing", "Delete listing"]) {
      const { top, bottom } = box(button(name));
      expect(top).toBeGreaterThanOrEqual(barFoot());
      expect(bottom).toBeLessThanOrEqual(window.innerHeight);
    }
  });

  it("opens at its heading in a window it is taller than", async () => {
    await open(390, 300);
    const title = await ask();
    expect(document.activeElement).toBe(title);
    expect(box(title.closest("section")!).height).toBeGreaterThan(300);
    expect(box(title).top).toBeGreaterThanOrEqual(barFoot());
    expect(box(title).bottom).toBeLessThanOrEqual(window.innerHeight);
  });
});

describe("what the Photos card says of saving", () => {
  const mark = () => {
    const drawn = screen.getAllByText("Applies immediately").filter((el) => el.checkVisibility());
    expect(drawn).toHaveLength(1);
    return box(drawn[0]!);
  };
  const middle = (at: DOMRect) => at.top + at.height / 2;

  it.each([
    [390, 16],
    [390, 32],
    [320, 32],
    [1440, 16],
  ])("stands over the picker, inside a %ipx page with %ipx text", async (width, text) => {
    await open(width, 900, text);
    expect(mark().right).toBeLessThanOrEqual(width);
    expect(mark().bottom).toBeLessThanOrEqual(box(screen.getByLabelText("Add photos")).top);
  });

  it.each([390, 834, 1440])("stands level with its heading at %ipx", async (width) => {
    await open(width, 900);
    const title = middle(box(screen.getByRole("heading", { name: "Photos" })));
    expect(Math.abs(middle(mark()) - title)).toBeLessThanOrEqual(1);
  });
});

it.each([
  [320, 16],
  [390, 16],
  [390, 32],
  [834, 16],
])("holds a photo's row at %ipx with %ipx text", async (width, text) => {
  await open(width, 900, text);
  const row = document.querySelector("[data-photo]")!;
  row.scrollIntoView({ block: "center" });
  const parts = [
    row.querySelector('button[aria-label^="Reorder"]')!,
    row.querySelector("img")!,
    screen.getByText("Photo 1"),
    screen.getByText("Cover"),
    row.querySelector('button[aria-label^="Remove"]')!,
  ].map(box);
  for (const part of parts) {
    expect(part.left).toBeGreaterThanOrEqual(box(row).left);
    expect(part.right).toBeLessThanOrEqual(box(row).right);
  }
  const alone = row.querySelector<HTMLElement>('button[aria-label^="Remove"]')!;
  const at = box(alone);
  expect(
    alone.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)),
  ).toBe(true);
  const over = parts.flatMap((a, place) =>
    parts
      .slice(place + 1)
      .filter(
        (b) => a.left < b.right && b.left < a.right && a.top < b.bottom - 1 && b.top < a.bottom - 1,
      ),
  );
  expect(over).toEqual([]);
});

it("draws the page's one focus ring on the headings that take the focus", async () => {
  await open(834, 900);
  button("Delete listing").focus();
  await userEvent.keyboard("{Enter}");
  const title = screen.getByRole("heading", { name: "Delete this listing?" });
  const name = screen.getByRole("heading", { name: "Rosewood Barn" });
  const ring = (el: Element) => {
    const { outlineStyle, outlineWidth, outlineOffset, outlineColor } = getComputedStyle(el);
    return [outlineStyle, outlineWidth, outlineOffset, outlineColor];
  };
  const drawn = [ring(title)];
  name.focus();
  drawn.push(ring(name));
  title.focus();
  await userEvent.tab();
  const keep = button("Keep listing");
  expect(document.activeElement).toBe(keep);
  expect(ring(keep).slice(0, 3)).toEqual(["solid", "2px", "2px"]);
  expect(drawn).toEqual([ring(keep), ring(keep)]);
});

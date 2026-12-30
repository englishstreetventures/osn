import { contrastRatio } from "@cire/theme";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import type { CropperImage, CropperSelection } from "cropperjs";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { haptic } = vi.hoisted(() => ({ haptic: vi.fn() }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic }));

import ImageCropModal from "../../src/components/ImageCropModal";
import type { CropSlot, ImageCrop } from "../../src/lib/image-crop";
import { setBrowserText } from "../test-support/browser-text";

const ARTIFACTS = "../../.vitest/attachments/image-crop";

const STEP = 4;
const EDGE = 1;
const DRIFT = 0.001;
const WHEEL_REST_MS = 80;

const fixtureCache = new Map<string, Promise<string>>();
const solidCache = new Map<string, string>();
let mediaDirty = false;

async function setMedia(options: Parameters<typeof commands.emulateMedia>[0]) {
  mediaDirty = true;
  await commands.emulateMedia(options);
}

afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  if (mediaDirty) {
    await commands.emulateMedia({ colorScheme: "light", forcedColors: "none" });
    mediaDirty = false;
  }
  vi.restoreAllMocks();
  for (const el of document.querySelectorAll("[data-held-image]")) el.remove();
});

afterAll(async () => {
  for (const pending of fixtureCache.values()) URL.revokeObjectURL(await pending);
  fixtureCache.clear();
});

function fixtureUrl(width = 800, height = 400): Promise<string> {
  const key = `${width}x${height}`;
  const cached = fixtureCache.get(key);
  if (cached) return cached;
  const created = (async () => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#c9a27e";
    ctx.fillRect(0, 0, width / 2, height);
    ctx.fillStyle = "#3d5a73";
    ctx.fillRect(width / 2, 0, width / 2, height);
    ctx.strokeStyle = "#ffffff";
    ctx.beginPath();
    for (let x = 100; x < width; x += 100) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = 100; y < height; y += 100) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no blob"))), "image/png"),
    );
    return URL.createObjectURL(blob);
  })();
  fixtureCache.set(key, created);
  return created;
}

function solidDataUrl(colour: string): string {
  const cached = solidCache.get(colour);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [1600, 900];
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, 1600, 900);
  const url = canvas.toDataURL();
  solidCache.set(colour, url);
  return url;
}

function open(
  imageUrl: string,
  initialCrop: ImageCrop | null = null,
  save: (crop: ImageCrop) => Promise<void> = async () => {},
  slot: CropSlot = "hero",
) {
  const onSave = vi.fn(save);
  const onClose = vi.fn();
  render(() => (
    <ImageCropModal
      imageUrl={imageUrl}
      slot={slot}
      initialCrop={initialCrop}
      onSave={onSave}
      onReset={async () => {}}
      onClose={onClose}
    />
  ));
  const dialog = document.querySelector("dialog");
  if (!dialog) throw new Error("the modal rendered no dialog");
  return { dialog, onSave, onClose };
}

function entryAnimations(dialog: HTMLDialogElement): Animation[] {
  void dialog.offsetHeight;
  return dialog.getAnimations({ subtree: true });
}

function settle(dialog: HTMLDialogElement) {
  for (const animation of entryAnimations(dialog)) animation.finish();
}

function holdAtStart(dialog: HTMLDialogElement): () => void {
  const running = entryAnimations(dialog);
  expect(running.length).toBeGreaterThan(0);
  for (const animation of running) {
    animation.pause();
    animation.currentTime = 0;
  }
  return () => {
    expect(drawnScale(dialog)).toBeLessThan(0.99);
    for (const animation of running) animation.finish();
    expect(drawnScale(dialog)).toBeCloseTo(1, 3);
  };
}

const drawnScale = (dialog: HTMLDialogElement) =>
  dialog.getBoundingClientRect().width / dialog.offsetWidth;

const image = () => document.querySelector("cropper-image") as CropperImage;
const selection = () => document.querySelector("cropper-selection") as CropperSelection;
const imageRect = () => image().getBoundingClientRect();
const boxRect = () => selection().getBoundingClientRect();

async function boxOpened() {
  await waitFor(() => {
    expect(selection().width).toBeGreaterThan(0);
    expect(image().style.transform).not.toBe("");
  });
}

const centre = (r: DOMRect) => ({
  x: Math.round(r.left + r.width / 2),
  y: Math.round(r.top + r.height / 2),
});

async function mouse(
  type: "mouseMoved" | "mousePressed" | "mouseReleased",
  at: { x: number; y: number },
) {
  await cdp().send("Input.dispatchMouseEvent", {
    type,
    x: at.x,
    y: at.y,
    button: "left",
    buttons: type === "mouseReleased" ? 0 : 1,
    clickCount: type === "mouseMoved" ? 0 : 1,
  });
}

async function drag(from: { x: number; y: number }, dx: number, dy: number) {
  await mouse("mouseMoved", from);
  await mouse("mousePressed", from);
  const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / STEP);
  for (let i = 1; i <= steps; i++) {
    const along = i / steps;
    await mouse("mouseMoved", {
      x: Math.round(from.x + dx * along),
      y: Math.round(from.y + dy * along),
    });
  }
  await mouse("mouseReleased", { x: from.x + dx, y: from.y + dy });
}

const dragRight = (from: { x: number; y: number }, dx: number) => drag(from, dx, 0);

async function wheel(at: { x: number; y: number }, deltaY: number) {
  await cdp().send("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x: at.x,
    y: at.y,
    deltaX: 0,
    deltaY,
  });
}

async function zoom(deltaY: number, dx: number) {
  const before = imageRect();
  const at = centre(before);
  await wheel({ x: at.x + dx, y: at.y }, deltaY);
  await waitFor(() => expect(Math.abs(imageRect().width - before.width)).toBeGreaterThan(10));
  return { before, after: imageRect() };
}

interface AXNode {
  ignored: boolean;
  role?: { value: string };
  name?: { value: string };
  description?: { value: string };
}

interface DOMNode {
  nodeId: number;
  localName: string;
  documentURL?: string;
  children?: DOMNode[];
  contentDocument?: DOMNode;
  shadowRoots?: DOMNode[];
}

async function hiddenFromAssistiveTechnology(selector: string): Promise<boolean> {
  const session = cdp();
  const { root } = (await session.send("DOM.getDocument", { depth: -1, pierce: true })) as {
    root: DOMNode;
  };
  const ownDocument = (node: DOMNode): DOMNode | undefined =>
    node.documentURL === location.href
      ? node
      : [...(node.children ?? []), ...(node.contentDocument ? [node.contentDocument] : [])]
          .map(ownDocument)
          .find(Boolean);
  const doc = ownDocument(root);
  if (!doc) throw new Error(`no document at ${location.href}`);
  const { nodeId } = (await session.send("DOM.querySelector", {
    nodeId: doc.nodeId,
    selector,
  })) as { nodeId: number };
  if (!nodeId) throw new Error(`nothing matches ${selector}`);
  const { nodes } = (await session.send("Accessibility.getPartialAXTree", {
    nodeId,
    fetchRelatives: false,
  })) as { nodes: AXNode[] };
  return nodes.every((node) => node.ignored);
}

interface Frame {
  frame: { id: string; url: string };
  childFrames?: Frame[];
}

async function accessibilityTree(): Promise<AXNode[]> {
  const session = cdp();
  const { frameTree } = (await session.send("Page.getFrameTree")) as { frameTree: Frame };
  const find = (node: Frame): Frame | undefined =>
    node.frame.url === location.href ? node : node.childFrames?.map(find).find(Boolean);
  const own = find(frameTree);
  if (!own) throw new Error(`no frame at ${location.href}`);
  const { nodes } = (await session.send("Accessibility.getFullAXTree", {
    frameId: own.frame.id,
  })) as { nodes: AXNode[] };
  return nodes;
}

const midX = (r: DOMRect) => (r.left + r.right) / 2;
const midY = (r: DOMRect) => (r.top + r.bottom) / 2;

function outOfPlace(): number {
  const frame = document.querySelector("cropper-canvas")!.parentElement!.getBoundingClientRect();
  const img = imageRect();
  return Math.max(
    frame.left - img.left,
    img.right - frame.right,
    frame.top - img.top,
    img.bottom - frame.bottom,
    Math.abs(midX(img) - midX(frame)),
    Math.abs(midY(img) - midY(frame)),
    Math.min(frame.width - img.width, frame.height - img.height),
  );
}

type Part = Pick<ImageCrop, "x" | "y" | "w" | "h">;

function partUnderBox(): Part {
  const img = imageRect();
  const box = boxRect();
  return {
    x: (box.left - img.left) / img.width,
    y: (box.top - img.top) / img.height,
    w: box.width / img.width,
    h: box.height / img.height,
  };
}

function partOnImage(): Part {
  const { x, y, w, h } = partUnderBox();
  const [left, top] = [Math.max(0, x), Math.max(0, y)];
  return { x: left, y: top, w: Math.min(1, x + w) - left, h: Math.min(1, y + h) - top };
}

async function zoomOutAt(at: { x: number; y: number }, notches: number) {
  for (let i = 0; i < notches; i++) {
    await new Promise((resolve) => setTimeout(resolve, WHEEL_REST_MS));
    const { width } = imageRect();
    await wheel(at, 100);
    await waitFor(() => expect(imageRect().width).toBeLessThan(width - 5));
  }
}

const drift = (a: Part, b: Part) =>
  Math.max(...(["x", "y", "w", "h"] as const).map((side) => Math.abs(a[side] - b[side])));

async function savedCrop(onSave: ReturnType<typeof open>["onSave"]): Promise<ImageCrop> {
  screen.getByRole("button", { name: "Save crop" }).click();
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  return onSave.mock.calls[0]![0];
}

function expectStoppedAtRightEdge(box: DOMRect, img: DOMRect) {
  expect(box.right).toBeLessThanOrEqual(img.right + EDGE);
  expect(box.right).toBeGreaterThanOrEqual(img.right - STEP - EDGE);
}

describe("ImageCropModal in Chromium", () => {
  const hero =
    "The invite keeps the middle of this frame in view. Other screens can show more around it or trim its edges. A shared link's preview can show the whole photo.";
  const capped = "The invite shows this frame, never stretched, and may trim its top or bottom.";
  const exact = "The invite shows this frame, never stretched.";
  it.each([
    { slot: "hero", frame: hero, width: 390, text: 24 },
    { slot: "hero-mobile", frame: hero, width: 320, text: 32 },
    { slot: "story", frame: capped, width: 390, text: 24 },
    { slot: "footer", frame: exact, width: 320, text: 32 },
    { slot: "event", frame: capped, width: 320, text: 16 },
  ] as const)(
    "says what the invite does with the $slot frame, with Save and Cancel in reach at $width px with $text px text",
    async ({ slot, frame, width, text }) => {
      await page.viewport(width, 700);
      await setBrowserText(text);
      try {
        const { dialog } = open(await fixtureUrl(), null, undefined, slot);
        settle(dialog);
        await boxOpened();

        const words = screen.getByText(/^Drag the box/);
        expect(words.textContent?.replace(/\s+/g, " ").trim()).toBe(
          `Drag the box to move it, drag a corner to resize it, and pick a shape below. Scroll or pinch to zoom. ${frame} Anyone who opens the image itself still sees all of it, so upload an edited copy if something must not be seen.`,
        );
        expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth);
        expect(words.getBoundingClientRect().right).toBeLessThanOrEqual(
          dialog.getBoundingClientRect().right,
        );
        expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
        await page.screenshot({ path: `${ARTIFACTS}/words-${slot}-${width}-${text}.png` });

        for (const name of ["Cancel", "Save crop"]) {
          const button = screen.getByRole("button", { name });
          button.scrollIntoView({ block: "nearest" });
          const at = centre(button.getBoundingClientRect());
          expect(button.contains(document.elementFromPoint(at.x, at.y))).toBe(true);
        }
      } finally {
        await setBrowserText(16);
      }
    },
  );

  it.each(
    [
      [390, 844],
      [320, 700],
      [844, 390],
      [1280, 900],
    ].flatMap(([width, height]) =>
      (
        [
          ["wide", 1600, 900],
          ["square", 1200, 1200],
          ["tall", 900, 1600],
        ] as const
      ).map(([shape, natW, natH]) => ({ width: width!, height: height!, shape, natW, natH })),
    ),
  )(
    "opens a $shape image whole and centred at $width px when it loads as the dialog scales open",
    async ({ width, height, shape, natW, natH }) => {
      await page.viewport(width, height);
      const { dialog } = open(await fixtureUrl(natW, natH));
      const finish = holdAtStart(dialog);
      await boxOpened();
      finish();
      await page.screenshot({ path: `${ARTIFACTS}/opened-${width}-${shape}.png` });
      expect(outOfPlace()).toBeLessThanOrEqual(EDGE);
    },
  );

  it("reads no layout while the box is dragged, refused moves included", async () => {
    await page.viewport(1280, 900);
    const { dialog } = open(await fixtureUrl());
    settle(dialog);
    await boxOpened();
    const startLeft = boxRect().left;
    const from = centre(boxRect());

    const rects = vi.spyOn(Element.prototype, "getBoundingClientRect");
    const styles = vi.spyOn(window, "getComputedStyle");
    await dragRight(from, 60);
    const rectReads = rects.mock.calls.length;
    const styleReads = styles.mock.calls.length;
    rects.mockRestore();
    styles.mockRestore();

    expect(boxRect().left).toBeGreaterThan(startLeft + 24);
    expectStoppedAtRightEdge(boxRect(), imageRect());
    expect(rectReads).toBe(0);
    expect(styleReads).toBe(0);
  });

  it("refuses a drag past the image's edge after a zoom in, at the new edge", async () => {
    await page.viewport(1280, 900);
    const { dialog } = open(await fixtureUrl());
    settle(dialog);
    await boxOpened();

    const { before, after } = await zoom(-100, -200);
    expect(after.right).toBeGreaterThan(before.right + 20);
    expect(Math.abs(midX(after) - midX(before))).toBeGreaterThan(10);

    await dragRight(centre(boxRect()), 200);
    const box = boxRect();
    expect(box.right).toBeGreaterThan(before.right + STEP + EDGE);
    expectStoppedAtRightEdge(box, after);
    await page.screenshot({ path: `${ARTIFACTS}/zoomed-in-refused.png` });
  });

  it("refuses a drag past the image's edge after a zoom out, at the new edge", async () => {
    await page.viewport(1280, 900);
    const { dialog } = open(await fixtureUrl());
    settle(dialog);
    await boxOpened();

    const canvas = document.querySelector("cropper-canvas")!.getBoundingClientRect();
    const img = imageRect();
    const sel = selection();
    sel.$change(
      img.left - canvas.left + (img.width - 200) / 2,
      img.top - canvas.top + (img.height - 112) / 2,
      200,
      112,
    );
    await waitFor(() => expect(boxRect().width).toBeCloseTo(200, 0));

    const { before, after } = await zoom(100, -200);
    expect(after.right).toBeLessThan(before.right - 20);
    expect(Math.abs(midX(after) - midX(before))).toBeGreaterThan(10);

    await dragRight(centre(boxRect()), 300);
    expectStoppedAtRightEdge(boxRect(), after);
    await page.screenshot({ path: `${ARTIFACTS}/zoomed-out-refused.png` });
  });

  it("fits a newly chosen shape inside the image after a zoom", async () => {
    await page.viewport(1280, 900);
    const { dialog } = open(await fixtureUrl());
    settle(dialog);
    await boxOpened();
    const { after } = await zoom(-100, -200);

    screen.getByRole("button", { name: "1:1" }).click();
    await waitFor(() =>
      expect(Math.abs(boxRect().width - boxRect().height)).toBeLessThanOrEqual(1),
    );
    const shapes = ["Original", "16:9", "3:2", "4:3", "1:1", "4:5", "9:16", "Free"].map((name) =>
      screen.getByRole("button", { name }),
    );
    expect(shapes.map((b) => b.getAttribute("aria-pressed"))).toEqual(
      shapes.map((b) => (b.textContent === "1:1" ? "true" : "false")),
    );
    const box = boxRect();
    expect(Math.abs(box.height - after.height)).toBeLessThanOrEqual(EDGE);
    expect(box.top).toBeGreaterThanOrEqual(after.top - EDGE);
    expect(box.bottom).toBeLessThanOrEqual(after.bottom + EDGE);
    expect(box.left).toBeGreaterThanOrEqual(after.left - EDGE);
    expect(box.right).toBeLessThanOrEqual(after.right + EDGE);
  });

  it("opens the box over the image while the entry animation is still scaling the dialog", async () => {
    await page.viewport(1280, 900);
    const { dialog } = open(await fixtureUrl());
    const running = entryAnimations(dialog);
    expect(running.length).toBeGreaterThan(0);
    for (const animation of running) {
      animation.pause();
      animation.currentTime = 0;
    }
    await boxOpened();
    expect(drawnScale(dialog)).toBeLessThan(0.99);
    for (const animation of running) animation.finish();
    expect(drawnScale(dialog)).toBeCloseTo(1, 3);

    const img = imageRect();
    const box = boxRect();
    expect(Math.abs(box.top - img.top)).toBeLessThanOrEqual(EDGE);
    expect(Math.abs(box.bottom - img.bottom)).toBeLessThanOrEqual(EDGE);

    await dragRight(centre(box), 120);
    expectStoppedAtRightEdge(boxRect(), img);
    await page.screenshot({ path: `${ARTIFACTS}/opened-mid-animation.png` });
  });

  it("reopens a saved crop where it was saved while the entry animation is still scaling the dialog", async () => {
    await page.viewport(1280, 900);
    const saved: ImageCrop = { x: 0.2, y: 0.2, w: 0.6, h: 0.6, natW: 1600, natH: 800 };
    const { dialog, onSave } = open(await fixtureUrl(1600, 800), saved);
    const finish = holdAtStart(dialog);
    await boxOpened();
    finish();

    expect(drift(await savedCrop(onSave), saved)).toBeLessThanOrEqual(DRIFT);
  });

  it("opens an image the browser already holds whole and centred, with the box over it", async () => {
    await page.viewport(1280, 900);
    const url = await fixtureUrl(3200, 1600);
    const held = new Image();
    held.dataset.heldImage = "";
    held.hidden = true;
    held.src = url;
    document.body.append(held);
    await held.decode();

    const { dialog } = open(url);
    expect(image().$image.complete).toBe(true);
    const finish = holdAtStart(dialog);
    await boxOpened();
    finish();
    expect(outOfPlace()).toBeLessThanOrEqual(0.3);

    const img = imageRect();
    const box = boxRect();
    expect(Math.abs(box.top - img.top)).toBeLessThanOrEqual(EDGE);
    expect(Math.abs(box.bottom - img.bottom)).toBeLessThanOrEqual(EDGE);

    await dragRight(centre(box), 20);
    expect(boxRect().left).toBeGreaterThan(box.left + 12);
    await page.screenshot({ path: `${ARTIFACTS}/held-image.png` });
  });

  it("zooms the image without tilting it when two fingers twist as they spread", async () => {
    await page.viewport(1280, 900);
    const { dialog } = open(await fixtureUrl());
    settle(dialog);
    await boxOpened();
    const before = image().$getTransform();
    const at = centre(imageRect());

    const fingers = (spread: number, turn: number) => {
      const dx = Math.cos(turn) * spread;
      const dy = Math.sin(turn) * spread;
      return [
        { id: 1, x: at.x - dx, y: at.y - dy },
        { id: 2, x: at.x + dx, y: at.y + dy },
      ];
    };
    const touch = (
      type: "touchStart" | "touchMove" | "touchEnd",
      touchPoints: { id: number; x: number; y: number }[],
    ) => cdp().send("Input.dispatchTouchEvent", { type, touchPoints });
    await touch("touchStart", fingers(60, 0));
    for (let i = 1; i <= 10; i++) {
      await touch("touchMove", fingers(60 + 2 * i, ((20 * Math.PI) / 180) * (i / 10)));
    }
    await touch("touchEnd", []);

    const [a, b, c, d] = image().$getTransform();
    expect(a).toBeGreaterThan(before[0]! * 1.05);
    expect(d).toBeCloseTo(a!, 6);
    expect(b).toBe(0);
    expect(c).toBe(0);
    const img = imageRect();
    expect(img.width / img.height).toBeCloseTo(2, 2);
  });

  it("tells assistive technology nothing about the overlay drawn over the image", async () => {
    await page.viewport(1280, 900);
    const { dialog } = open(await fixtureUrl());
    settle(dialog);
    await boxOpened();

    const exposed = (await accessibilityTree()).filter((node) => !node.ignored);
    expect(exposed.map((node) => node.role?.value)).not.toContain("grid");
    const shown: string[] = [];
    for (const overlay of ["cropper-shade", "cropper-grid", "cropper-crosshair"]) {
      if (!(await hiddenFromAssistiveTechnology(overlay))) shown.push(overlay);
    }
    expect(shown).toEqual([]);
  });

  it.each(["fresh", "saved", "zoomed and panned"] as const)(
    "shows the whole image and keeps the box over the same part when a phone turns and turns back: %s crop",
    async (kind) => {
      await page.viewport(390, 844);
      const saved: ImageCrop = { x: 0.3, y: 0.15, w: 0.45, h: 0.45, natW: 1600, natH: 900 };
      const { dialog, onSave } = open(await fixtureUrl(1600, 900), kind === "fresh" ? null : saved);
      settle(dialog);
      await boxOpened();
      if (kind === "zoomed and panned") {
        await zoom(-300, -60);
        image().$move(-12, 9);
        await dragRight(centre(boxRect()), 20);
      }
      const chosen = partUnderBox();
      const file = kind.replaceAll(" ", "-");

      for (const [turn, width, height] of [
        ["sideways", 844, 390],
        ["upright", 390, 844],
      ] as const) {
        await page.viewport(width, height);
        await waitFor(() => expect(outOfPlace()).toBeLessThanOrEqual(EDGE));
        await page.screenshot({ path: `${ARTIFACTS}/turned-${turn}-${file}.png` });
        expect(drift(partUnderBox(), chosen)).toBeLessThanOrEqual(DRIFT);
      }
      expect(drift(await savedCrop(onSave), chosen)).toBeLessThanOrEqual(DRIFT);
    },
  );

  it("lets a drag finish before it fits the image to a frame that changed height", async () => {
    await page.viewport(1280, 900);
    const saved: ImageCrop = { x: 0.2, y: 0.2, w: 0.3, h: 0.3, natW: 1600, natH: 900 };
    const { dialog } = open(await fixtureUrl(1600, 900), saved);
    settle(dialog);
    await boxOpened();
    const { after } = await zoom(-100, -100);
    const startX = selection().x;
    const from = centre(boxRect());

    await mouse("mouseMoved", from);
    await mouse("mousePressed", from);
    await mouse("mouseMoved", { x: from.x + 40, y: from.y });
    await waitFor(() => expect(selection().x).toBeCloseTo(startX + 40, 1));

    const stage = document.querySelector("cropper-canvas")!;
    const tall = stage.clientHeight;
    await page.viewport(1280, 700);
    await waitFor(() => expect(stage.clientHeight).toBeLessThan(tall - 50));
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    expect(imageRect().width).toBeCloseTo(after.width, 0);

    await mouse("mouseMoved", { x: from.x + 60, y: from.y });
    await waitFor(() => expect(selection().x).toBeCloseTo(startX + 60, 1));
    const chosen = partUnderBox();
    await mouse("mouseReleased", { x: from.x + 60, y: from.y });

    await waitFor(() => expect(outOfPlace()).toBeLessThanOrEqual(EDGE));
    expect(drift(partUnderBox(), chosen)).toBeLessThanOrEqual(DRIFT);
  });

  it.each([
    { edges: "left and top", x: 0, y: 0, cursor: 0.9 },
    { edges: "right and bottom", x: 0.5, y: 0.5, cursor: 0.1 },
  ])(
    "saves only the part on the image of a box a zoom left past its $edges edges",
    async ({ edges, x, y, cursor }) => {
      await page.viewport(1280, 900);
      const saved: ImageCrop = { x, y, w: 0.5, h: 0.5, natW: 1600, natH: 900 };
      const { dialog, onSave } = open(await fixtureUrl(1600, 900), saved);
      settle(dialog);
      await boxOpened();
      const img = imageRect();
      await zoomOutAt(
        {
          x: Math.round(img.left + cursor * img.width),
          y: Math.round(img.top + cursor * img.height),
        },
        2,
      );
      const [part, box] = [partOnImage(), partUnderBox()];
      expect(box.w - part.w).toBeGreaterThan(0.05);
      expect(box.h - part.h).toBeGreaterThan(0.05);
      await page.screenshot({
        path: `${ARTIFACTS}/past-${edges.replaceAll(" ", "-")}.png`,
      });

      const crop = await savedCrop(onSave);
      expect(drift(crop, part)).toBeLessThanOrEqual(DRIFT);
      expect(Math.max(crop.x + crop.w, crop.y + crop.h)).toBeLessThanOrEqual(1);
    },
  );

  async function openWithBoxOffImage() {
    const saved: ImageCrop = { x: 0, y: 0, w: 0.1, h: 0.1, natW: 1600, natH: 900 };
    const opened = open(await fixtureUrl(1600, 900), saved);
    settle(opened.dialog);
    await boxOpened();
    const img = imageRect();
    await zoomOutAt({ x: Math.round(img.right - 6), y: Math.round(img.bottom - 6) }, 3);
    const part = partOnImage();
    expect(Math.max(part.w, part.h)).toBeLessThan(0);
    return opened;
  }

  it("saves nothing for a box wholly off the image, says so, and saves once it is dragged back", async () => {
    await page.viewport(1280, 900);
    const { onSave } = await openWithBoxOffImage();

    screen.getByRole("button", { name: "Save crop" }).click();
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /^Error: Move the box onto the image, then save\.$/,
    );
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    expect(onSave).not.toHaveBeenCalled();
    expect(Math.max(partOnImage().w, partOnImage().h)).toBeLessThan(0);
    await page.screenshot({ path: `${ARTIFACTS}/box-off-image.png` });

    const [img, box] = [imageRect(), boxRect()];
    await drag(
      centre(box),
      Math.round(img.left - box.left + 40),
      Math.round(img.top - box.top + 30),
    );
    const part = partUnderBox();
    expect(Math.min(part.x, part.y)).toBeGreaterThan(0.05);
    expect(drift(await savedCrop(onSave), part)).toBeLessThanOrEqual(DRIFT);
  });

  it("says a box wholly off the image is off it when the box takes the focus", async () => {
    await page.viewport(1280, 900);
    const { dialog } = await openWithBoxOffImage();
    const heard = spokenBy(dialog);
    await tabToBox();
    await pause(SPOKEN_MS);
    expect(heard).toEqual(["Off the image."]);
  });

  it("gives a box wholly off the image a fresh start in the chosen shape when the phone turns", async () => {
    await page.viewport(390, 844);
    const { onSave } = await openWithBoxOffImage();

    await page.viewport(844, 390);
    await waitFor(() => expect(outOfPlace()).toBeLessThanOrEqual(EDGE));
    const whole = { x: 0, y: 0, w: 1, h: 1 };
    expect(drift(partUnderBox(), whole)).toBeLessThanOrEqual(DRIFT);
    expect(drift(await savedCrop(onSave), whole)).toBeLessThanOrEqual(DRIFT);
  });

  it("stops watching the frame's size when it closes", async () => {
    await page.viewport(1280, 900);
    const observe = vi.spyOn(ResizeObserver.prototype, "observe");
    const disconnect = vi.spyOn(ResizeObserver.prototype, "disconnect");
    const { dialog } = open(await fixtureUrl());
    settle(dialog);
    await boxOpened();
    const stage = document.querySelector("cropper-canvas");
    const watching = observe.mock.contexts.filter((_, i) => observe.mock.calls[i]![0] === stage);
    expect(watching).toHaveLength(1);
    expect(disconnect.mock.contexts).not.toContain(watching[0]);
    cleanup();
    expect(disconnect.mock.contexts).toContain(watching[0]);
  });

  it("plays the exit on Escape, buzzes once, and tells its parent once it has gone", async () => {
    await page.viewport(1280, 900);
    const { dialog, onClose } = open(await fixtureUrl());
    settle(dialog);
    await boxOpened();
    haptic.mockClear();

    await userEvent.keyboard("{Escape}");
    await new Promise(requestAnimationFrame);
    expect(dialog.open).toBe(true);
    expect(dialog.hasAttribute("data-closing")).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(dialog.open).toBe(false);
    expect(haptic.mock.calls).toEqual([["dismiss"]]);
  });

  it("closes once on Save crop, buzzes commit once, and tells its parent once", async () => {
    await page.viewport(1280, 900);
    const { dialog, onSave, onClose } = open(await fixtureUrl());
    settle(dialog);
    await boxOpened();
    haptic.mockClear();

    screen.getByRole("button", { name: "Save crop" }).click();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(false);
    expect(haptic.mock.calls).toEqual([["commit"]]);
  });

  it("closes once on Reset to full image, buzzes commit once, and tells its parent once", async () => {
    await page.viewport(1280, 900);
    const { dialog, onClose } = open(await fixtureUrl());
    settle(dialog);
    await boxOpened();
    haptic.mockClear();

    screen.getByRole("button", { name: "Reset to full image" }).click();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(dialog.open).toBe(false);
    expect(haptic.mock.calls).toEqual([["commit"]]);
  });

  it("closes once on Cancel, buzzes dismiss once, and tells its parent once", async () => {
    await page.viewport(1280, 900);
    const { dialog, onSave, onClose } = open(await fixtureUrl());
    settle(dialog);
    await boxOpened();
    haptic.mockClear();

    screen.getByRole("button", { name: "Cancel" }).click();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSave).not.toHaveBeenCalled();
    expect(dialog.open).toBe(false);
    expect(haptic.mock.calls).toEqual([["dismiss"]]);
  });

  it("keeps the dialog open on Escape while a save runs, then closes as a save does", async () => {
    await page.viewport(1280, 900);
    let finish = () => {};
    const pending = new Promise<void>((resolve) => (finish = resolve));
    const { dialog, onSave, onClose } = open(await fixtureUrl(), null, () => pending);
    settle(dialog);
    await boxOpened();
    haptic.mockClear();

    screen.getByRole("button", { name: "Save crop" }).click();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await userEvent.keyboard("{Escape}");
    await new Promise(requestAnimationFrame);
    expect(dialog.matches(":modal")).toBe(true);
    expect(dialog.hasAttribute("data-closing")).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    expect(haptic).not.toHaveBeenCalled();

    finish();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(dialog.open).toBe(false);
    expect(haptic.mock.calls).toEqual([["commit"]]);
  });
});

const SPOKEN_MS = 700;

const VIRTUAL_KEYS: Readonly<Record<string, number>> = { ArrowRight: 39, ArrowDown: 40 };

async function hold(key: string, repeats: number, whileHeld: () => Promise<void> = async () => {}) {
  const event = { key, code: key, windowsVirtualKeyCode: VIRTUAL_KEYS[key]! };
  const send = (type: "rawKeyDown" | "keyUp", autoRepeat = false) =>
    cdp().send("Input.dispatchKeyEvent", { type, ...event, autoRepeat });
  await send("rawKeyDown");
  for (let i = 0; i < repeats; i++) await send("rawKeyDown", true);
  await whileHeld();
  await send("keyUp");
}

async function press(keys: string, times = 1) {
  if (times <= 1) {
    await userEvent.keyboard(keys);
    return;
  }
  const shifted = /^\{Shift>\}(.+)\{\/Shift\}$/.exec(keys);
  const sequence = shifted ? `{Shift>}${shifted[1]!.repeat(times)}{/Shift}` : keys.repeat(times);
  await userEvent.keyboard(sequence);
}

async function tabToBox() {
  for (let i = 0; i < 20 && document.activeElement !== selection(); i++) await userEvent.tab();
  expect(document.activeElement).toBe(selection());
  expect(selection().matches(":focus-visible")).toBe(true);
}

async function openAtBox(initialCrop: ImageCrop | null, url?: string) {
  await page.viewport(1280, 900);
  const opened = open(url ?? (await fixtureUrl(1600, 900)), initialCrop);
  settle(opened.dialog);
  await boxOpened();
  await tabToBox();
  await twoFrames();
  return opened;
}

const twoFrames = () =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const middle: ImageCrop = { x: 0.3, y: 0.3, w: 0.3, h: 0.3, natW: 1600, natH: 900 };

function boxNow() {
  const { x, y, width, height } = selection();
  return { x, y, width, height };
}

function expectOnImage() {
  const { x, y, w, h } = partUnderBox();
  expect(Math.min(x, y)).toBeGreaterThanOrEqual(-DRIFT);
  expect(Math.max(x + w, y + h)).toBeLessThanOrEqual(1 + DRIFT);
}

function spokenBy(dialog: HTMLDialogElement) {
  const status = dialog.querySelector("output")!;
  const heard: string[] = [];
  const watch = new MutationObserver(() => {
    if (status.textContent) heard.push(status.textContent);
  });
  watch.observe(status, { childList: true, characterData: true, subtree: true });
  return heard;
}

const ringed = () => getComputedStyle(selection(), "::after").outlineStyle === "solid";

const boxOutline = () => {
  const { outlineStyle, outlineWidth, outlineColor, outlineOffset } = getComputedStyle(selection());
  return { outlineStyle, outlineWidth, outlineColor, outlineOffset };
};

async function pictureOf(element: Element, path: string) {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  const [x0, y0] = [Math.floor(left), Math.floor(top)];
  const shot = await page.screenshot({ element, base64: true, path });
  const picture = new Image();
  picture.src = `data:image/png;base64,${shot.base64}`;
  await picture.decode();
  const [width, height] = [Math.ceil(right) - x0, Math.ceil(bottom) - y0];
  expect([picture.width, picture.height]).toEqual([
    width * devicePixelRatio,
    height * devicePixelRatio,
  ]);
  const read = document.createElement("canvas");
  [read.width, read.height] = [picture.width, picture.height];
  const pixels = read.getContext("2d")!;
  pixels.drawImage(picture, 0, 0);
  return (x: number, y: number) => {
    const [column, row] = [(x - x0) * devicePixelRatio, (y - y0) * devicePixelRatio];
    const [r, g, b] = pixels.getImageData(Math.floor(column), Math.floor(row), 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  };
}

const spokenNow = (dialog: HTMLDialogElement) => dialog.querySelector("output")!.textContent;

describe("the crop box after a mouse press", () => {
  async function openByMouse(first: "as it opened" | "after a press on a shape") {
    await page.viewport(1280, 300);
    const opened = open(await fixtureUrl(1600, 900), middle);
    settle(opened.dialog);
    await boxOpened();
    if (first !== "as it opened") {
      await userEvent.click(screen.getByRole("button", { name: "1:1" }));
    }
    opened.dialog.scrollTop += boxRect().top + 18 - opened.dialog.getBoundingClientRect().bottom;
    await twoFrames();
    expect(boxRect().bottom).toBeGreaterThan(opened.dialog.getBoundingClientRect().bottom + 5);
    return opened;
  }

  it.each(["as it opened", "after a press on a shape"] as const)(
    "answers the arrows after a click, with the ring only once a key is pressed: %s",
    async (first) => {
      const { dialog } = await openByMouse(first);
      const heard = spokenBy(dialog);
      const [from, top] = [boxNow(), dialog.scrollTop];
      const at = { x: centre(boxRect()).x, y: Math.round(boxRect().top + 12) };
      const atRest = boxOutline();
      await mouse("mousePressed", at);
      await mouse("mouseReleased", at);
      await twoFrames();
      expect(document.activeElement).toBe(selection());
      expect(ringed()).toBe(false);
      expect(boxOutline()).toEqual(atRest);
      expect(boxNow()).toEqual(from);
      expect(dialog.scrollTop).toBe(top);
      expect(document.scrollingElement!.scrollTop).toBe(0);
      await pause(SPOKEN_MS);
      expect(heard).toEqual([]);

      await press("{ArrowRight}");
      expect(boxNow().x).toBeCloseTo(from.x + 5, 3);
      expect(ringed()).toBe(true);
      await waitFor(() => expect(heard).toHaveLength(1));
    },
  );

  it("clicks without the ring after the keyboard has been on the box and left it", async () => {
    await openAtBox(middle);
    expect(ringed()).toBe(true);
    await userEvent.tab();
    expect(document.activeElement).not.toBe(selection());
    const at = centre(boxRect());
    await mouse("mousePressed", at);
    await mouse("mouseReleased", at);
    expect(document.activeElement).toBe(selection());
    expect(ringed()).toBe(false);
  });

  it("drags the box as far as the mouse goes, and the next arrow moves it on", async () => {
    await page.viewport(1280, 900);
    const { dialog } = open(await fixtureUrl(1600, 900), middle);
    settle(dialog);
    await boxOpened();
    const from = boxNow();
    await drag(centre(boxRect()), 60, 40);
    expect(boxNow().x).toBeCloseTo(from.x + 60, 3);
    expect(boxNow().y).toBeCloseTo(from.y + 40, 3);
    expect(document.activeElement).toBe(selection());
    expect(ringed()).toBe(false);
    await press("{ArrowDown}");
    expect(boxNow().y).toBeCloseTo(from.y + 45, 3);
    await page.screenshot({ path: `${ARTIFACTS}/clicked-then-arrow.png` });
  });

  it("moves by both when an arrow is pressed during a drag, and still stops at the edge", async () => {
    await openAtBox(middle);
    const from = boxNow();
    const at = centre(boxRect());
    await mouse("mouseMoved", at);
    await mouse("mousePressed", at);
    await mouse("mouseMoved", { x: at.x + 20, y: at.y });
    await press("{ArrowRight}");
    await mouse("mouseMoved", { x: at.x + 40, y: at.y });
    await mouse("mouseReleased", { x: at.x + 40, y: at.y });
    expect(boxNow().x).toBeCloseTo(from.x + 45, 3);
    await dragRight(centre(boxRect()), 400);
    expectStoppedAtRightEdge(boxRect(), imageRect());
  });
});

describe("the crop box from the keyboard", () => {
  it("says where the box is when it takes the focus", async () => {
    await page.viewport(1280, 900);
    const { dialog } = open(await fixtureUrl(1600, 900), middle);
    settle(dialog);
    await boxOpened();
    const heard = spokenBy(dialog);
    await tabToBox();
    await pause(SPOKEN_MS);
    expect(heard).toEqual(["30% from the left, 30% from the top, 30% wide, 30% tall."]);
  });

  it("speaks once for a run of presses", async () => {
    const { dialog } = await openAtBox(middle);
    await pause(SPOKEN_MS);
    const heard = spokenBy(dialog);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    for (let i = 0; i < 5; i++) {
      await press("{ArrowRight}");
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(heard).toEqual([]);
    await vi.advanceTimersByTimeAsync(SPOKEN_MS);
    expect(heard).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2 * SPOKEN_MS);
    expect(heard).toHaveLength(1);
  });

  it("says nothing once the focus has left the box, and leaves no old place behind", async () => {
    const { dialog } = await openAtBox(middle);
    await pause(SPOKEN_MS);
    expect(spokenNow(dialog)).not.toBe("");
    await userEvent.tab();
    await twoFrames();
    expect(spokenNow(dialog)).toBe("");

    await userEvent.tab({ shift: true });
    await pause(SPOKEN_MS);
    const heard = spokenBy(dialog);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await press("{ArrowRight}");
    await userEvent.tab();
    await vi.advanceTimersByTimeAsync(SPOKEN_MS);
    expect(heard).toEqual([]);
  });

  const changes = {
    "a drag": () => dragRight(centre(boxRect()), 40),
    "a handle": () =>
      dragRight({ x: Math.round(boxRect().right), y: centre(boxRect()).y + 20 }, 40),
    "the wheel": () => zoom(-100, 0),
    "a new stage size": async () => {
      const { width } = imageRect();
      await page.viewport(1280, 600);
      await expect.poll(() => imageRect().width).toBeLessThan(width - 50);
    },
  };

  describe.each(["a drag", "a handle", "the wheel", "a new stage size"] as const)(
    "when %s changes the crop",
    (by) => {
      it("empties the status", async () => {
        const { dialog } = await openAtBox(middle);
        await pause(SPOKEN_MS);
        const heard = spokenBy(dialog);
        expect(spokenNow(dialog)).toMatch(/^30% from the left/);
        await changes[by]();
        expect(document.activeElement).toBe(selection());
        await waitFor(() => expect(spokenNow(dialog)).toBe(""));
        await pause(SPOKEN_MS);
        expect(heard).toEqual([]);
      });

      it("says nothing of the key pressed just before", async () => {
        const { dialog } = await openAtBox(middle);
        await pause(SPOKEN_MS);
        const heard = spokenBy(dialog);
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        await press("{ArrowRight}");
        await changes[by]();
        expect(document.activeElement).toBe(selection());
        await vi.advanceTimersByTimeAsync(SPOKEN_MS);
        expect(heard).toEqual([]);
      });
    },
  );

  it("goes on from the same part of the image when the stage changes size between two presses", async () => {
    const { onSave } = await openAtBox(middle);
    await press("{ArrowRight}");
    const first = partUnderBox();
    const { width } = imageRect();
    await page.viewport(1280, 600);
    await waitFor(() => expect(imageRect().width).toBeLessThan(width - 50));
    expect(drift(partUnderBox(), first)).toBeLessThanOrEqual(DRIFT);
    await press("{ArrowRight}");
    const chosen = { ...first, x: first.x + 5 / imageRect().width };
    expect(drift(await savedCrop(onSave), chosen)).toBeLessThanOrEqual(DRIFT);
  });

  it("pans a zoomed image to keep the side it resizes on the stage", async () => {
    await openAtBox(middle);
    await press("+", 8);
    await hold("ArrowRight", 60);
    const before = partUnderBox();
    const wide = boxNow().width;
    await press("{Shift>}{ArrowRight}{/Shift}", 8);
    const stage = document.querySelector("cropper-canvas")!.getBoundingClientRect();
    expect(boxNow().width).toBeCloseTo(wide + 40, 3);
    expect(boxRect().right).toBeLessThanOrEqual(stage.right + 0.1);
    expect(partUnderBox().x).toBeCloseTo(before.x, 3);
    expect(partUnderBox().y).toBeCloseTo(before.y, 3);
  });

  it("takes the focus between the shapes and Reset, and gives it up on Tab", async () => {
    await openAtBox(middle);
    await userEvent.tab();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Reset to full image" }),
    );
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(selection());
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Free" }));
  });

  it("moves with the arrows, and saves the box where it was moved", async () => {
    const { onSave } = await openAtBox(middle);
    const from = boxNow();
    await press("{ArrowRight}", 6);
    await press("{ArrowDown}", 4);
    await press("{ArrowLeft}", 2);
    await press("{ArrowUp}", 1);
    const to = boxNow();
    expect(to.x - from.x).toBeCloseTo(20, 3);
    expect(to.y - from.y).toBeCloseTo(15, 3);
    expect([to.width, to.height]).toEqual([from.width, from.height]);

    const chosen = partUnderBox();
    expect(chosen.x).toBeGreaterThan(middle.x + 0.02);
    expect(chosen.y).toBeGreaterThan(middle.y + 0.02);
    expect(drift(await savedCrop(onSave), chosen)).toBeLessThanOrEqual(DRIFT);
  });

  it("resizes with Shift and an arrow, keeps the chosen shape, and saves it", async () => {
    const { onSave } = await openAtBox(middle);
    const from = boxNow();
    await press("{Shift>}{ArrowRight}{/Shift}", 5);
    const wider = boxNow();
    expect(wider.width - from.width).toBeCloseTo(25, 3);
    expect(wider.width / wider.height).toBeCloseTo(16 / 9, 4);
    expect([wider.x, wider.y]).toEqual([from.x, from.y]);
    await press("{Shift>}{ArrowUp}{/Shift}", 8);
    const shorter = boxNow();
    expect(shorter.height - wider.height).toBeCloseTo(-40, 3);
    expect(shorter.width / shorter.height).toBeCloseTo(16 / 9, 4);
    const chosen = partUnderBox();
    expect(drift(await savedCrop(onSave), chosen)).toBeLessThanOrEqual(DRIFT);
  });

  it("resizes one side alone in the Free shape", async () => {
    await openAtBox(middle);
    screen.getByRole("button", { name: "Free" }).click();
    await twoFrames();
    const from = boxNow();
    await press("{Shift>}{ArrowDown}{/Shift}", 3);
    await press("{Shift>}{ArrowLeft}{/Shift}", 2);
    const to = boxNow();
    expect(to.height - from.height).toBeCloseTo(15, 3);
    expect(to.width - from.width).toBeCloseTo(-10, 3);
  });

  it("zooms the image under the box with plus and minus, and saves what is left under it", async () => {
    const { onSave } = await openAtBox(middle);
    const [box, whole] = [boxNow(), imageRect()];
    await press("+", 3);
    await press("=", 1);
    expect(imageRect().width / whole.width).toBeCloseTo(1.1 ** 4, 2);
    expect(boxNow()).toEqual(box);
    expectOnImage();
    const near = partUnderBox();
    expect(near.w).toBeCloseTo(0.3 / 1.1 ** 4, 2);

    await press("-", 1);
    await press("_", 1);
    expect(imageRect().width / whole.width).toBeCloseTo(1.1 ** 2, 2);
    const chosen = partUnderBox();
    expect(drift(await savedCrop(onSave), chosen)).toBeLessThanOrEqual(DRIFT);
  });

  it("shows the whole image centred again when minus is pressed past it", async () => {
    await openAtBox(middle);
    await press("+", 4);
    await press("-", 8);
    expect(outOfPlace()).toBeLessThanOrEqual(EDGE);
    expectOnImage();
  });

  it.each([
    { key: "ArrowRight", edge: "right" },
    { key: "ArrowDown", edge: "bottom" },
  ] as const)("stops a held $key on the $edge edge, and says so once", async ({ key, edge }) => {
    const { dialog } = await openAtBox(middle);
    await pause(SPOKEN_MS);
    const heard = spokenBy(dialog);
    await hold(key, 120, () => pause(SPOKEN_MS));
    expect(heard).toEqual([]);
    expect(Math.abs(boxRect()[edge] - imageRect()[edge])).toBeLessThanOrEqual(0.1);
    expectOnImage();

    await waitFor(() => expect(heard).toHaveLength(1));
    const { x, y } = partUnderBox();
    expect(heard[0]).toBe(
      `${Math.round(x * 100)}% from the left, ${Math.round(y * 100)}% from the top, 30% wide, 30% tall.`,
    );
    await pause(SPOKEN_MS);
    expect(heard).toHaveLength(1);
  });

  it("stops at the left and top edges, and says where it is again at each press there", async () => {
    const { dialog, onSave } = await openAtBox({ ...middle, x: 0.01, y: 0.01 });
    await press("{ArrowLeft}", 3);
    await press("{ArrowUp}", 3);
    await pause(SPOKEN_MS);
    const heard = spokenBy(dialog);
    await press("{ArrowLeft}");
    await pause(SPOKEN_MS);
    await press("{ArrowUp}");
    await pause(SPOKEN_MS);
    const there = "0% from the left, 0% from the top, 30% wide, 30% tall.";
    expect(heard).toEqual([there, there]);
    const crop = await savedCrop(onSave);
    expect(Math.max(crop.x, crop.y)).toBeLessThanOrEqual(DRIFT);
  });

  it("grows no further than the image and shrinks no further than a box that can be seen", async () => {
    await openAtBox(middle);
    await press("{Shift>}{ArrowRight}{/Shift}", 110);
    expectOnImage();
    const { x, y, w, h } = partUnderBox();
    expect(Math.max(x + w, y + h)).toBeCloseTo(1, 2);
    await press("{Shift>}{ArrowLeft}{/Shift}", 120);
    const small = boxNow();
    expect(small.height).toBeCloseTo(24, 3);
    expect(small.width / small.height).toBeCloseTo(16 / 9, 4);
  });

  it("keeps a moved box in sight over a zoomed image, all the way to its edge", async () => {
    await openAtBox(middle);
    await press("+", 8);
    await hold("ArrowRight", 260);
    await twoFrames();
    const stage = document.querySelector("cropper-canvas")!.getBoundingClientRect();
    const box = boxRect();
    expect(box.right).toBeLessThanOrEqual(stage.right + EDGE);
    expect(box.left).toBeGreaterThanOrEqual(stage.left - EDGE);
    expect(partUnderBox().x + partUnderBox().w).toBeCloseTo(1, 3);
    expectOnImage();
  });

  it("brings a box a zoom left past the edges back onto the image, and no further out", async () => {
    await openAtBox({ ...middle, x: 0, y: 0 });
    const img = imageRect();
    await zoomOutAt({ x: Math.round(img.right - 10), y: Math.round(img.bottom - 10) }, 2);
    const past = partUnderBox();
    expect(past.x).toBeLessThan(-0.05);
    await press("{ArrowLeft}", 2);
    expect(drift(partUnderBox(), past)).toBeLessThanOrEqual(DRIFT);
    await press("{ArrowRight}", 40);
    await press("{ArrowDown}", 40);
    expectOnImage();
  });

  it("brings a box off the stage and wider than the image into sight without changing the crop", async () => {
    await openAtBox(middle);
    await userEvent.tab();
    const { clientHeight: height } = document.querySelector("cropper-canvas")!;
    const put = (left: number, width: number) => {
      const scale = width / 1600;
      image().$setTransform(scale, 0, 0, scale, left + (width - 1600) / 2, (height - 900) / 2);
    };
    const { y, height: tall } = selection();
    put(-300, 1600);
    selection().$change(-60, y, 190, tall, Number.NaN);
    put(-40, 140);
    const before = partUnderBox();
    expect(before.x + before.w).toBeGreaterThan(1.1);
    await userEvent.tab({ shift: true });
    await twoFrames();
    expect(document.activeElement).toBe(selection());
    expect(selection().x).toBeCloseTo(0, 3);
    expect(drift(partUnderBox(), before)).toBeLessThanOrEqual(DRIFT);
  });

  it("leaves the box alone when the focus is on a shape or a button", async () => {
    await openAtBox(middle);
    const [box, img] = [boxNow(), imageRect()];
    for (const name of ["Free", "Cancel"]) {
      screen.getByRole("button", { name }).focus();
      await press("{ArrowRight}{ArrowDown}{Shift>}{ArrowLeft}{/Shift}+-{Delete}");
      expect(boxNow()).toEqual(box);
      expect(imageRect()).toEqual(img);
    }
    expect(selection().hidden).toBe(false);
  });

  it("leaves the browser its own keys: with Control, Alt or Command the box stays put", async () => {
    await openAtBox(middle);
    const [box, img] = [boxNow(), imageRect()];
    const refused: string[] = [];
    const watch = (e: KeyboardEvent) => {
      if (e.defaultPrevented) refused.push(e.key);
      e.preventDefault();
    };
    window.addEventListener("keydown", watch);
    for (const modifier of ["Control", "Alt", "Meta"]) {
      await press(`{${modifier}>}{ArrowLeft}+-{/${modifier}}`);
    }
    window.removeEventListener("keydown", watch);
    expect(refused).toEqual([]);
    expect(boxNow()).toEqual(box);
    expect(imageRect()).toEqual(img);
  });

  it("scrolls neither the dialog nor the page behind it, at the edge too", async () => {
    const behind = document.createElement("div");
    behind.style.height = "4000px";
    document.body.append(behind);
    try {
      const { dialog } = await openAtBox({ ...middle, y: 0.65 });
      await page.viewport(1280, 380);
      await waitFor(() => expect(outOfPlace()).toBeLessThanOrEqual(EDGE));
      expect(dialog.scrollHeight).toBeGreaterThan(dialog.clientHeight + 40);
      dialog.scrollTop = 20;
      await twoFrames();
      const top = dialog.scrollTop;
      await hold("ArrowDown", 20, () => pause(300));
      expect(partUnderBox().y).toBeCloseTo(0.7, 2);
      expect(dialog.scrollTop).toBe(top);
      expect(document.scrollingElement!.scrollTop).toBe(0);
    } finally {
      behind.remove();
    }
  });

  it("keeps the photo in sight around the box in a contrast theme", async () => {
    await setMedia({ forcedColors: "active" });
    await openAtBox(middle);
    const shade = getComputedStyle(document.querySelector("cropper-shade")!);
    expect(shade.outlineColor).toMatch(/^rgba\(0, 0, 0, 0\.\d+\)$/);
    await page.screenshot({ path: `${ARTIFACTS}/contrast-theme.png` });
  });

  it("closes the dialog on Escape from the box", async () => {
    const { onClose } = await openAtBox(middle);
    await press("{Escape}");
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("gives assistive technology a role that passes the keys on, a name, and the keys", async () => {
    await openAtBox(middle);
    const node = (await accessibilityTree()).find((n) => n.name?.value === "Crop box")!;
    expect(node.role?.value).toBe("application");
    expect(node.ignored).toBe(false);
    const words =
      "On the box, arrow keys move, Shift with an arrow resizes, and plus and minus zoom.";
    expect(node.description?.value).toBe(words);
    expect((await accessibilityTree()).map((n) => n.role?.value)).toContain("status");
    expect(screen.getByText(words).checkVisibility()).toBe(true);
  });

  it.each(
    (["light", "dark"] as const).flatMap((theme) =>
      (["#ffffff", "#000000", "#8a7350"] as const).flatMap((photo) =>
        (["none", "active"] as const).map((forced) => ({ theme, photo, forced })),
      ),
    ),
  )(
    "rings the box over a $photo photo in the $theme theme, contrast theme $forced",
    async ({ theme, photo, forced }) => {
      await setMedia({ colorScheme: theme, forcedColors: forced });
      const { dialog } = await openAtBox(null, solidDataUrl(photo));

      const file = `focus-${theme}-${photo.slice(1)}-${forced}`;
      const colourAt = await pictureOf(dialog, `${ARTIFACTS}/${file}.png`);
      const box = boxRect();
      const left = Math.round(box.left * devicePixelRatio) / devicePixelRatio;
      const at = (inset: number) => colourAt(left + inset + 0.5, box.top + box.height * 0.2);
      const [outer, ring, ringToo, inner] = [at(0), at(1), at(2), at(3)];
      expect(ring).toBe(ringToo);
      expect(contrastRatio(ring, outer)!).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(ring, inner)!).toBeGreaterThanOrEqual(4.5);
    },
  );
});

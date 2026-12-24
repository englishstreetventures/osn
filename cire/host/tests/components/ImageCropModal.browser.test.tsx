import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import type { CropperImage, CropperSelection } from "cropperjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { haptic } = vi.hoisted(() => ({ haptic: vi.fn() }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic }));

import ImageCropModal from "../../src/components/ImageCropModal";
import type { ImageCrop } from "../../src/lib/image-crop";
import { setBrowserText } from "../test-support/browser-text";

const ARTIFACTS = "../../.vitest/attachments/image-crop";

const STEP = 4;
const EDGE = 1;

const urls: string[] = [];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  for (const el of document.querySelectorAll("[data-held-image]")) el.remove();
});

async function fixtureUrl(width = 800, height = 400): Promise<string> {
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
  const url = URL.createObjectURL(blob);
  urls.push(url);
  return url;
}

function open(
  imageUrl: string,
  initialCrop: ImageCrop | null = null,
  save: (crop: ImageCrop) => Promise<void> = async () => {},
) {
  const onSave = vi.fn(save);
  const onClose = vi.fn();
  render(() => (
    <ImageCropModal
      imageUrl={imageUrl}
      slot="hero"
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

async function dragRight(from: { x: number; y: number }, dx: number) {
  await mouse("mouseMoved", from);
  await mouse("mousePressed", from);
  for (let moved = STEP; moved <= dx; moved += STEP) {
    await mouse("mouseMoved", { x: from.x + moved, y: from.y });
  }
  await mouse("mouseReleased", { x: from.x + dx, y: from.y });
}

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

function expectStoppedAtRightEdge(box: DOMRect, img: DOMRect) {
  expect(box.right).toBeLessThanOrEqual(img.right + EDGE);
  expect(box.right).toBeGreaterThanOrEqual(img.right - STEP - EDGE);
}

describe("ImageCropModal in Chromium", () => {
  it("says the crop frames the invite and the whole image can still be opened", async () => {
    await page.viewport(1280, 900);
    const { dialog } = open(await fixtureUrl());
    settle(dialog);

    expect(
      screen
        .getByText(/^Drag to pan/)
        .textContent?.replace(/\s+/g, " ")
        .trim(),
    ).toBe(
      "Drag to pan, drag a corner to zoom, and pick a shape below. The invite shows this frame, never stretched. Anyone who opens the image itself still sees all of it, so upload an edited copy if something must not be seen.",
    );
  });

  it.each([
    [390, 24],
    [320, 32],
  ])("keeps those words inside the dialog at %ipx wide with %ipx text", async (width, text) => {
    await page.viewport(width, 800);
    await setBrowserText(text);
    try {
      const { dialog } = open(await fixtureUrl());
      settle(dialog);
      await boxOpened();

      const words = screen.getByText(/^Drag to pan/);
      expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth);
      expect(words.getBoundingClientRect().right).toBeLessThanOrEqual(
        dialog.getBoundingClientRect().right,
      );
      expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
      await page.screenshot({ path: `${ARTIFACTS}/words-${width}-${text}.png` });
    } finally {
      await setBrowserText(16);
    }
  });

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
      await page.screenshot({ path: `${ARTIFACTS}/opened-${width}-${shape}.png` });

      const stage = document.querySelector("cropper-canvas")!.parentElement!;
      const frame = stage.getBoundingClientRect();
      const img = imageRect();
      expect(img.left).toBeGreaterThanOrEqual(frame.left - EDGE);
      expect(img.right).toBeLessThanOrEqual(frame.right + EDGE);
      expect(img.top).toBeGreaterThanOrEqual(frame.top - EDGE);
      expect(img.bottom).toBeLessThanOrEqual(frame.bottom + EDGE);
      expect(Math.abs(midX(img) - midX(frame))).toBeLessThanOrEqual(EDGE);
      expect(Math.abs(img.top + img.bottom - frame.top - frame.bottom) / 2).toBeLessThanOrEqual(
        EDGE,
      );
      expect(Math.max(img.width / frame.width, img.height / frame.height)).toBeCloseTo(1, 2);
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
    const saved: ImageCrop = { x: 0.2, y: 0.2, w: 0.6, h: 0.6, natW: 800, natH: 400 };
    const { dialog, onSave } = open(await fixtureUrl(), saved);
    const running = entryAnimations(dialog);
    expect(running.length).toBeGreaterThan(0);
    for (const animation of running) {
      animation.pause();
      animation.currentTime = 0;
    }
    await boxOpened();
    expect(drawnScale(dialog)).toBeLessThan(0.99);
    for (const animation of running) animation.finish();

    screen.getByRole("button", { name: "Save crop" }).click();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const crop = onSave.mock.calls[0]![0];
    const drift = Math.max(
      Math.abs(crop.x - saved.x),
      Math.abs(crop.y - saved.y),
      Math.abs(crop.w - saved.w),
      Math.abs(crop.h - saved.h),
    );
    expect(drift).toBeLessThanOrEqual(0.003);
  });

  it("opens the box over an image the browser already holds, after cropperjs has placed it", async () => {
    await page.viewport(1280, 900);
    const url = await fixtureUrl();
    const held = new Image();
    held.dataset.heldImage = "";
    held.hidden = true;
    held.src = url;
    document.body.append(held);
    await held.decode();

    const { dialog } = open(url);
    expect(image().$image.complete).toBe(true);
    settle(dialog);
    await boxOpened();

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

  it("removes every window resize listener it adds when it closes", async () => {
    await page.viewport(1280, 900);
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    const { dialog } = open(await fixtureUrl());
    settle(dialog);
    await boxOpened();
    cleanup();

    const handlers = (spy: typeof added) =>
      spy.mock.calls.filter(([type]) => type === "resize").map(([, handler]) => handler);
    const left = handlers(added).filter((h) => !handlers(removed).includes(h));
    expect(left).toEqual([]);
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

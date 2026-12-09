import { cleanup, screen } from "@solidjs/testing-library";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import { __resetTasksCache } from "../../src/lib/tasks-store";
import { renderOrganiserPage } from "../test-support/organiser-page";

const SHOTS = "../../../../e2e-artifacts/cire-host/checklist-starter-line";

const VIEWPORTS = [
  { name: "1280", width: 1280, height: 800 },
  { name: "390", width: 390, height: 844 },
] as const;

const FRAMES_AFTER = 20;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const nextFrame = () => new Promise<number>((done) => requestAnimationFrame(done));

const frameEl = () => document.getElementById("subpanel-checklist")!;

const starterCard = () =>
  screen.queryByRole("heading", { name: "Start from a suggested checklist" })?.closest("section") ??
  null;

function firstCard(): HTMLElement {
  const column = frameEl().querySelector(".flow-root > div")!;
  const card = [...column.children].find(
    (el): el is HTMLElement =>
      el instanceof HTMLElement &&
      el.tagName !== "DIALOG" &&
      Number.parseFloat(getComputedStyle(el).borderTopWidth) > 0,
  );
  if (!card) throw new Error("no bordered card in the checklist column");
  return card;
}

const CLEAR = new Set(["transparent", "rgba(0, 0, 0, 0)"]);

function paints(el: Element): boolean {
  if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
  const style = getComputedStyle(el);
  const edge = (side: "Top" | "Bottom") =>
    Number.parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0 &&
    style.getPropertyValue(`border-${side.toLowerCase()}-style`) !== "none" &&
    !CLEAR.has(style.getPropertyValue(`border-${side.toLowerCase()}-color`));
  return (
    edge("Top") ||
    edge("Bottom") ||
    !CLEAR.has(style.backgroundColor) ||
    (style.boxShadow !== "none" && style.boxShadow !== "")
  );
}

function linesInPanel(): string[] {
  const lines: string[] = [];
  for (const el of frameEl().querySelectorAll("*")) {
    for (const rect of el.getClientRects()) {
      if (rect.height > 3 || rect.width < 8 || !paints(el)) continue;
      lines.push(
        `<${el.tagName.toLowerCase()}> ${Math.round(rect.width)}×${rect.height} at y=${rect.top}`,
      );
    }
  }
  return lines;
}

interface Frame {
  card: boolean;
  lines: string[];
  dialogMounted: boolean;
  dialogBoxes: number;
}

function sampleFrames() {
  const frames: Frame[] = [];
  let running = true;
  const read = () => {
    if (!running) return;
    frames.push({
      card: starterCard() !== null,
      lines: linesInPanel(),
      dialogMounted: frameEl().querySelector("dialog") !== null,
      dialogBoxes: frameEl().querySelector("dialog")?.getClientRects().length ?? 0,
    });
    requestAnimationFrame(read);
  };
  requestAnimationFrame(read);
  return {
    frames,
    stop: () => {
      running = false;
    },
  };
}

interface Shot {
  data: ImageData;
  scale: number;
}

async function shoot(name: string): Promise<Shot> {
  const { base64 } = await page.screenshot({ path: `${SHOTS}/${name}.png`, base64: true });
  const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  return {
    data: context.getImageData(0, 0, bitmap.width, bitmap.height),
    scale: bitmap.width / window.innerWidth,
  };
}

function cornerOf(card: HTMLElement): number {
  const style = getComputedStyle(card);
  return (
    Math.max(
      Number.parseFloat(style.borderTopLeftRadius),
      Number.parseFloat(style.borderTopRightRadius),
    ) + 1
  );
}

const EVEN = 4;

function spreadAlong(shot: Shot, rect: DOMRect, corner: number, y: number): number {
  const { data, scale } = shot;
  const from = Math.ceil((rect.left + corner) * scale);
  const to = Math.floor((rect.right - corner) * scale);
  const min = [255, 255, 255];
  const max = [0, 0, 0];
  for (let x = from; x < to; x++) {
    const at = (y * data.width + x) * 4;
    for (let c = 0; c < 3; c++) {
      const v = data.data[at + c]!;
      min[c] = Math.min(min[c]!, v);
      max[c] = Math.max(max[c]!, v);
    }
  }
  return Math.max(...max.map((v, c) => v - min[c]!));
}

function topEdgeSpreads(shot: Shot, card: HTMLElement): number[] {
  const rect = card.getBoundingClientRect();
  const corner = cornerOf(card);
  const top = Math.floor(rect.top * shot.scale);
  return [top, top + 1].map((y) => spreadAlong(shot, rect, corner, y));
}

afterEach(() => {
  cleanup();
  __resetTasksCache();
});

for (const viewport of VIEWPORTS) {
  it(`draws no line across the top of the panel while the checklist loads or as the starter card arrives, at ${viewport.name}`, async () => {
    await page.viewport(viewport.width, viewport.height);
    let answer!: (response: Response) => void;
    const tasks = new Promise<Response>((done) => (answer = done));
    authFetch.mockImplementation(async (input: unknown) => {
      const path = String(input).split("?")[0]!;
      if (path.endsWith("/tasks")) return tasks;
      if (path.endsWith("/changes/head")) return json({ revision: "rev_1" });
      return json({});
    });

    renderOrganiserPage({ module: "checklist", sub: "" });
    const sampler = sampleFrames();
    await screen.findByRole("button", { name: "Add task" });
    await document.fonts.ready;
    for (let i = 0; i < 3; i++) await nextFrame();

    const loading = await shoot(`loading-${viewport.name}`);
    const loadingEdge = topEdgeSpreads(loading, firstCard());

    answer(json({ tasks: [], viewerHostId: null }));
    await vi.waitFor(() => expect(starterCard()).not.toBeNull());
    const arrived = await shoot(`card-${viewport.name}`);
    const cardEdge = topEdgeSpreads(arrived, starterCard()!);

    const after = sampler.frames.length;
    while (sampler.frames.length < after + FRAMES_AFTER) await nextFrame();
    sampler.stop();

    const loadingFrames = sampler.frames.filter((f) => !f.card);
    const cardFrames = sampler.frames.filter((f) => f.card);
    expect(loadingFrames.length).toBeGreaterThan(0);
    expect(cardFrames.length).toBeGreaterThanOrEqual(FRAMES_AFTER);

    expect(sampler.frames.every((f) => f.dialogMounted)).toBe(true);
    expect(sampler.frames.flatMap((f) => f.lines)).toEqual([]);
    expect(sampler.frames.map((f) => f.dialogBoxes).filter((n) => n > 0)).toEqual([]);

    expect(Math.max(...loadingEdge)).toBeLessThanOrEqual(EVEN);
    expect(Math.max(...cardEdge)).toBeLessThanOrEqual(EVEN);
  });
}

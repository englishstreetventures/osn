import { pickBreak } from "@cire/envelope";
import {
  ENVELOPE_ATTR,
  ENVELOPE_KEY_ATTR,
  ENVELOPE_REPLAY_ATTR,
  ENVELOPE_WATCHDOG_MS,
  writeSeen,
} from "@cire/envelope/boot";
import { prepareCard } from "@cire/envelope/hero";
import { createEffect, createRoot } from "solid-js";

import { EDGE_HERO_ATTR } from "./edge-boot";

type ConsentReader = Pick<
  typeof import("../lib/consent/store"),
  "consentRecord" | "hydrateConsent"
>;

const CONSENT_FALLBACK_MS = 8000;

const findHero = (doc: Document) => () => doc.querySelector<HTMLElement>(`[${EDGE_HERO_ATTR}]`);

function focusPageStart(doc: Document): void {
  const hero = findHero(doc)();
  if (!hero) return;
  if (!hero.hasAttribute("tabindex")) hero.setAttribute("tabindex", "-1");
  hero.focus({ preventScroll: true });
}

function breakStyle(win: Window) {
  return pickBreak(new URLSearchParams(win.location.search), (array) => {
    win.crypto.getRandomValues(array as Uint32Array<ArrayBuffer>);
    return array;
  });
}

let playing = false;
let replayWatchdog: number | undefined;

async function play(doc: Document): Promise<void> {
  const win = doc.defaultView;
  const root = doc.documentElement;
  const key = root.getAttribute(ENVELOPE_KEY_ATTR);
  if (!win || !key || playing) return;
  playing = true;
  const sealed = () => root.getAttribute(ENVELOPE_ATTR) === "sealed";
  let dispose: (() => void) | null = null;
  let disarm: (() => void) | null = null;
  let blobUrl: string | null = null;
  const watch = new MutationObserver(() => {
    if (!sealed()) dispose?.();
  });
  try {
    const hero = findHero(doc)();
    if (!hero) throw new Error("envelope: no hero");
    const [loaded, consent, prepared] = await Promise.allSettled([
      import("@cire/envelope/scene"),
      import("../lib/consent/store"),
      prepareCard(hero),
    ]);
    if (prepared.status === "fulfilled") blobUrl = prepared.value;
    if (loaded.status === "rejected") throw loaded.reason;
    if (consent.status === "rejected") throw consent.reason;
    if (prepared.status === "rejected") throw prepared.reason;
    if (!sealed()) return;
    const scene = loaded.value.createEnvelopeScene({
      hero: findHero(doc),
      host: doc.body,
      breakStyle: breakStyle(win),
      blobUrl,
    });
    dispose = scene.dispose;
    watch.observe(root, { attributes: true, attributeFilter: [ENVELOPE_ATTR] });
    await scene.ready;
    watch.disconnect();
    if (!sealed()) {
      scene.dispose();
      return;
    }
    scene.reveal();
    root.setAttribute(ENVELOPE_ATTR, "ready");
    disarm = armAfterConsent(win, doc, consent.value, scene.arm);
    await scene.landed;
    root.setAttribute(ENVELOPE_ATTR, "open");
    focusPageStart(doc);
    writeSeen(key, "1");
    await scene.leave();
  } catch {
    dispose?.();
    const covered = sealed() || root.getAttribute(ENVELOPE_ATTR) === "ready";
    if (root.getAttribute(ENVELOPE_ATTR) !== "open") root.removeAttribute(ENVELOPE_ATTR);
    if (covered) focusPageStart(doc);
    writeSeen(key, "failed");
  } finally {
    watch.disconnect();
    disarm?.();
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    playing = false;
  }
}

function armAfterConsent(
  win: Window,
  doc: Document,
  { consentRecord, hydrateConsent }: ConsentReader,
  arm: () => void,
): () => void {
  hydrateConsent();
  const disposeRoot = createRoot((dispose) => {
    createEffect(
      () => consentRecord() !== null,
      (recorded) => {
        if (!recorded) return;
        arm();
        dispose();
      },
    );
    return dispose;
  });
  const fallback = win.setTimeout(() => {
    if (consentRecord() === null && !doc.querySelector("dialog[open]")) arm();
  }, CONSENT_FALLBACK_MS);
  return () => {
    disposeRoot();
    win.clearTimeout(fallback);
  };
}

function replay(doc: Document): void {
  const win = doc.defaultView;
  const root = doc.documentElement;
  const key = root.getAttribute(ENVELOPE_KEY_ATTR);
  const state = root.getAttribute(ENVELOPE_ATTR);
  if (!win || !key || playing || state === "sealed" || state === "ready") return;
  win.scrollTo({ top: 0, left: 0, behavior: "instant" });
  root.setAttribute(ENVELOPE_ATTR, "sealed");
  win.clearTimeout(replayWatchdog);
  replayWatchdog = win.setTimeout(() => {
    if (root.getAttribute(ENVELOPE_ATTR) !== "sealed") return;
    root.removeAttribute(ENVELOPE_ATTR);
    focusPageStart(doc);
    writeSeen(key, "failed");
  }, ENVELOPE_WATCHDOG_MS);
  void play(doc);
}

export function startEnvelope(doc: Document = document): void {
  for (const button of doc.querySelectorAll<HTMLElement>(`[${ENVELOPE_REPLAY_ATTR}]`)) {
    button.addEventListener("click", () => replay(doc));
  }
  if (doc.documentElement.getAttribute(ENVELOPE_ATTR) === "sealed") void play(doc);
}

import { createEffect, onCleanup } from "solid-js";

import { lightThrough, thingsOf } from "./art";
import { type Leaves, SCATTERS, type Scatter } from "./catalogue";
import type { Desk, Lit } from "./desk";
import { EASE_CROSS, EASE_OUT, fade, still } from "./motion";
import { lightsOf } from "./seasons";

const LIGHT_MS = 760;
const LEAVES_MS = 900;
const STILL_MS = 260;
const REST_MS = 140;
const READ_APART_MS = 60;
const LEAVES_WITHOUT_A_MONTH: Leaves = "full";
const LAID_DOWN = new Set(["daisy", "wheat", "rosemary", "eucalyptus", "palm"]);

interface DeskProps {
  desk: Desk;
}

/** The month's colour. Each is laid over the last and faded in, so changing twice in a hurry never dips to dark. */
export function Light(props: DeskProps & { class: string }) {
  let box!: HTMLDivElement;
  const lay = (light: Lit | null) => {
    const layer = document.createElement("div");
    layer.className = "sc-glow";
    if (light) {
      layer.dataset.month = "";
      for (const [name, value] of Object.entries(light.vars)) layer.style.setProperty(name, value);
    }
    const older = [...box.children];
    box.append(layer);
    if (older.length === 0) return;
    fade(layer, [0, 1], { duration: still() ? STILL_MS : LIGHT_MS, easing: EASE_OUT }, () =>
      older.forEach((one) => one.remove()),
    );
  };
  createEffect(() => props.desk.light(), lay);
  return <div ref={box} class={`sc-light ${props.class}`} />;
}

/**
 * The tree outside. Its boughs stay where they are; the leaves come and go as
 * one picture fades into the next, from what each shows now, so they always add
 * up to one and a quick sweep never flickers. `onLit` is called once the first
 * is drawn.
 */
export function Leafy(props: DeskProps & { onLit: () => void }) {
  let box!: HTMLDivElement;
  let current: Leaves | null = null;
  let timers: ReturnType<typeof setTimeout>[] = [];

  const show = async (kind: Leaves) => {
    if (kind === current) return;
    current = kind;
    const light = await lightThrough(kind);
    if (current !== kind) return;
    if (!light) current = null;
    if (!light || !box.isConnected) return;
    const others = [...box.children].filter((one) => one !== light);
    const shown = new Map(
      [...others, light].map((one) => [
        one,
        one.isConnected ? Number(getComputedStyle(one).opacity) : 0,
      ]),
    );
    for (const one of [...others, light]) for (const run of one.getAnimations()) run.cancel();
    box.append(light);
    props.onLit();
    if (others.length === 0) return;
    const timing = { duration: still() ? STILL_MS : LEAVES_MS, easing: EASE_CROSS };
    fade(light, [shown.get(light)!, 1], timing);
    for (const old of others) {
      const run = fade(old, [shown.get(old)!, 0], { ...timing, hold: true }, () => {
        if (current !== kind) return;
        old.remove();
        run.cancel();
      });
    }
  };
  createEffect(
    () => props.desk.light()?.leaves ?? LEAVES_WITHOUT_A_MONTH,
    (kind) => void show(kind),
  );

  const stop = () => {
    for (const timer of timers) clearTimeout(timer);
    timers = [];
  };
  createEffect(
    () => (props.desk.page() === "month" ? props.desk.year() : null),
    (year) => {
      stop();
      if (year === null) return;
      const kinds = new Set(lightsOf(year).map(({ leaves }) => leaves));
      timers = [...kinds].map((kind, i) =>
        setTimeout(() => void lightThrough(kind), i * READ_APART_MS),
      );
    },
  );
  onCleanup(stop);

  return <div ref={box} class="sc-leaves" />;
}

/** What the season has left on the cloth. The last month's things go at once; the
 *  new month's come down once the choice has rested a moment. */
export function Fallen(props: DeskProps) {
  let box!: HTMLDivElement;
  let turn = 0;
  const lay = async (name: Scatter | undefined) => {
    turn += 1;
    const mine = turn;
    for (const group of box.children) {
      const from = Number(getComputedStyle(group).opacity);
      const away = { duration: STILL_MS, easing: EASE_OUT, hold: true };
      fade(group, [from, 0], away, () => group.remove());
    }
    if (!name) return;
    const [things] = await Promise.all([
      thingsOf(name),
      new Promise((resolve) => setTimeout(resolve, REST_MS)),
    ]);
    if (mine !== turn || !box.isConnected) return;
    const group = document.createElement("div");
    group.className = "sc-scatter";
    for (const { piece, shadow, at, wide, shadowWide } of things) {
      const { x, y, far, kind } = SCATTERS[name][at]!;
      const spot = document.createElement("div");
      spot.className = "sc-piece";
      spot.toggleAttribute("data-far", far === true);
      spot.toggleAttribute("data-low", y > 44);
      spot.toggleAttribute("data-laid", LAID_DOWN.has(kind));
      const place = { "--x": x, "--y": y, "--w": wide, "--sw": shadowWide, "--n": at };
      for (const [key, value] of Object.entries(place)) spot.style.setProperty(key, String(value));
      shadow.className = "sc-piece-shade";
      piece.className = "sc-piece-top";
      spot.append(shadow, piece);
      group.append(spot);
    }
    if (still()) fade(group, [0, 1], { duration: STILL_MS, easing: EASE_CROSS });
    box.append(group);
  };
  createEffect(
    () => props.desk.light()?.loose,
    (name) => void lay(name),
  );
  return <div ref={box} class="sc-fallen" />;
}

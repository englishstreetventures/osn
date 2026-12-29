import { createMemo, For, Show } from "solid-js";

import { placeName } from "../../../lib/place-names";
import { fourSeasons, yearOf } from "./calendar";
import type { Desk } from "./desk";
import { widthOf } from "./type-width";

const TRACKING = 0.05;

const W = 130;
const H = 100;

const EDGE = (() => {
  const bite = 3.1;
  const side = (length: number, count: number, step: (along: number) => string, arc: string) => {
    const pitch = length / count;
    let d = "";
    for (let i = 0; i < count; i++) {
      d += `L${step(pitch * (i + 0.5) - bite)} A${bite} ${bite} 0 0 0 ${step(pitch * (i + 0.5) + bite)}`;
    }
    return d + arc;
  };
  return (
    "M0 0" +
    side(W, 14, (a) => `${a.toFixed(2)} 0`, `L${W} 0`) +
    side(H, 11, (a) => `${W} ${a.toFixed(2)}`, `L${W} ${H}`) +
    side(W, 14, (a) => `${(W - a).toFixed(2)} ${H}`, `L0 ${H}`) +
    side(H, 11, (a) => `0 ${(H - a).toFixed(2)}`, "Z")
  );
})();

function setName(name: string): { lines: string[]; size: number } {
  const words = name.toLocaleUpperCase("en").split(" ");
  let best = { lines: [name], size: 0 };
  const tryLines = (lines: string[]) => {
    const wide = Math.max(...lines.map((line) => widthOf(line, 600) + line.length * TRACKING));
    const size = Math.min(104 / wide, [0, 18, 13, 9.4][lines.length]!);
    if (size > best.size) best = { lines, size };
  };
  tryLines([words.join(" ")]);
  for (let i = 1; i < words.length; i++) {
    tryLines([words.slice(0, i).join(" "), words.slice(i).join(" ")]);
    for (let j = i + 1; j < words.length; j++)
      tryLines([
        words.slice(0, i).join(" "),
        words.slice(i, j).join(" "),
        words.slice(j).join(" "),
      ]);
  }
  return best;
}

const sprig = (warm: boolean) => {
  const leaves: string[] = [];
  const N = warm ? 9 : 8;
  for (let i = 0; i < N; i++) {
    const t = (i + 0.6) / N;
    const x = 18 + t * 88;
    const y = 41 - Math.sin(t * Math.PI) * 9 + (warm ? 0 : 2);
    const long = (warm ? 26 : 17) * (0.62 + 0.5 * Math.sin(Math.PI * Math.min(1, t * 1.08)));
    const wide = warm ? long * 0.1 : long * 0.27;
    for (const side of [-1, 1]) {
      const turn = side * (warm ? 52 - t * 18 : 50 - t * 14) - (0.5 - t) * -38;
      leaves.push(
        `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(1)})"><path d="M0 0Q${(long * 0.42).toFixed(1)} ${(-wide).toFixed(1)} ${long.toFixed(1)} 0Q${(long * 0.42).toFixed(1)} ${wide.toFixed(1)} 0 0Z"/></g>`,
      );
    }
  }
  return `<path d="M14 45Q60 22 118 44" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>${leaves.join("")}`;
};
const PICTURE = { cool: sprig(false), warm: sprig(true) };

function Print(props: { country: string }) {
  const set = setName(placeName(props.country));
  const top = 80.5 - ((set.lines.length - 1) * set.size * 0.98) / 2;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} class="sc-st-paper">
      <path d={EDGE} class="sc-st-stock" />
      <path d={EDGE} fill="url(#sc-grain)" />
      <rect x="8.5" y="8.5" width="113" height="55" class="sc-st-ink" />
      <rect x="8.5" y="8.5" width="113" height="55" fill="url(#sc-st-lines)" />
      <g
        class="sc-st-sprig"
        innerHTML={fourSeasons(yearOf(props.country)) ? PICTURE.cool : PICTURE.warm}
      />
      <rect x="10.6" y="10.6" width="108.8" height="50.8" class="sc-st-rule" />
      <For each={set.lines}>
        {(line, i) => (
          <text
            x={W / 2}
            y={top + i() * set.size * 0.98 + set.size * 0.32}
            font-size={String(set.size)}
            class="sc-st-name"
            text-anchor="middle"
          >
            {line}
          </text>
        )}
      </For>
    </svg>
  );
}

/** The stamp beside the card. A new country lands on it as the one before slides out from under. */
export default function Stamp(props: { desk: Desk }) {
  let laid = 0;
  const pile = createMemo<string[]>((was) => {
    const now = props.desk.isAt("country") ? (props.desk.country() ?? "") : "";
    const last = was?.at(-1) ?? "0:";
    if (last.slice(last.indexOf(":") + 1) === now) return was ?? [last];
    return [last, `${++laid}:${now}`];
  });
  return (
    <div class="sc-stamp">
      <svg class="sc-defs" width="0" height="0">
        <defs>
          <pattern id="sc-st-lines" width="2.2" height="2.2" patternUnits="userSpaceOnUse">
            <path d="M0 .55H2.2" stroke="#fff" stroke-opacity=".2" stroke-width=".6" />
          </pattern>
        </defs>
      </svg>
      <For each={pile()}>
        {(key) => {
          const arriving = props.desk.hasJustCome();
          const country = key.slice(key.indexOf(":") + 1);
          return (
            <Show when={country}>
              <div
                class="sc-st"
                data-gone={pile().at(-1) === key ? undefined : ""}
                style={{ "--st-wait": arriving ? "260ms" : "0ms" }}
              >
                <div class="sc-st-cast" />
                <Print country={country} />
              </div>
            </Show>
          );
        }}
      </For>
    </div>
  );
}

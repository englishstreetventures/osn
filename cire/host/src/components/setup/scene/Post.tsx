import type { JSX } from "@solidjs/web";
import { createMemo, For, Show } from "solid-js";

import type { Tier } from "../../../lib/tiers";
import { GRAIN } from "./art";
import { initial, initialsOf } from "./Card";
import type { Desk } from "./desk";

interface DeskProps {
  desk: Desk;
}

const TIERS: readonly Tier[] = ["ivory", "gold", "crimson"];
const FLAP = "M0 0 C16 15 36 38 46.5 47.2 Q52 51.6 57.5 47.2 C68 38 88 15 104 0 Z";
const LINER = "M5.4 0 C20 14 37.5 34.5 47.6 43.2 Q52 46.8 56.4 43.2 C66.5 34.5 84 14 98.6 0 Z";

function Part(
  props: DeskProps & { children: (tier: Tier) => JSX.Element; height: number; class: string },
) {
  return (
    <div class={props.class} style={{ height: `calc(${props.height} * var(--u))` }}>
      <For each={TIERS}>
        {(tier) => (
          <svg
            viewBox={`0 0 104 ${props.height}`}
            class={`sc-stock sc-${tier}`}
            data-on={props.desk.tier() === tier ? "" : undefined}
          >
            {props.children(tier)}
          </svg>
        )}
      </For>
    </div>
  );
}

/** What the envelopes, the card and the stamp are filled and lit with. */
export function Defs() {
  return (
    <svg class="sc-defs" width="0" height="0">
      <defs>
        <pattern id="sc-grain" width="46" height="46" patternUnits="userSpaceOnUse">
          <image href={GRAIN} width="46" height="46" />
        </pattern>
        <For each={TIERS}>
          {(tier) => (
            <pattern
              id={`sc-sprig-${tier}`}
              width="11"
              height="13"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(8)"
            >
              <g class={`sc-${tier} sc-sprig`}>
                <path d="M2.6 6 C2.8 4 3 2.4 2.6 .6 M2.7 4.7 C1.4 4.5 .8 3.7 .7 2.8 C1.8 2.9 2.6 3.6 2.7 4.7 Z M2.8 3.6 C4 3.4 4.6 2.7 4.7 1.7 C3.6 1.9 2.9 2.5 2.8 3.6 Z" />
                <path d="M8.1 12.5 C8.3 10.5 8.5 8.9 8.1 7.1 M8.2 11.2 C6.9 11 6.3 10.2 6.2 9.3 C7.3 9.4 8.1 10.1 8.2 11.2 Z M8.3 10.1 C9.5 9.9 10.1 9.2 10.2 8.2 C9.1 8.4 8.4 9 8.3 10.1 Z" />
              </g>
            </pattern>
          )}
        </For>
        <linearGradient id="sc-down" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#000" stop-opacity=".2" />
          <stop offset=".35" stop-color="#000" stop-opacity=".04" />
          <stop offset="1" stop-color="#000" stop-opacity="0" />
        </linearGradient>
        <linearGradient id="sc-up" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stop-color="#000" stop-opacity=".22" />
          <stop offset=".4" stop-color="#000" stop-opacity=".05" />
          <stop offset="1" stop-color="#fff" stop-opacity=".12" />
        </linearGradient>
        <linearGradient id="sc-sheen" x1="0" y1="0" x2="1" y2=".55">
          <stop offset=".08" stop-color="#fff" stop-opacity="0" />
          <stop offset=".34" stop-color="#fff" stop-opacity=".34" />
          <stop offset=".52" stop-color="#fff" stop-opacity=".04" />
          <stop offset=".74" stop-color="#fff" stop-opacity=".22" />
          <stop offset="1" stop-color="#000" stop-opacity=".1" />
        </linearGradient>
        <filter id="sc-soft" x="-10%" y="-20%" width="120%" height="150%">
          <feGaussianBlur stdDeviation="1.1" />
        </filter>
        <filter
          id="sc-wax"
          x="-10%"
          y="-10%"
          width="120%"
          height="120%"
          color-interpolation-filters="sRGB"
        >
          <feGaussianBlur in="SourceAlpha" stdDeviation="1.9" result="h" />
          <feDiffuseLighting
            in="h"
            surfaceScale="4.6"
            diffuseConstant="1.12"
            lighting-color="#8d1a28"
            result="body"
          >
            <feDistantLight azimuth="232" elevation="52" />
          </feDiffuseLighting>
          <feSpecularLighting
            in="h"
            surfaceScale="4.2"
            specularConstant=".5"
            specularExponent="26"
            lighting-color="#ffcfc4"
            result="shine"
          >
            <feDistantLight azimuth="232" elevation="46" />
          </feSpecularLighting>
          <feComposite
            in="shine"
            in2="body"
            operator="arithmetic"
            k1="0"
            k2=".7"
            k3="1"
            k4="0"
            result="lit"
          />
          <feComponentTransfer in="SourceAlpha" result="solid">
            <feFuncA type="linear" slope="1.9" />
          </feComponentTransfer>
          <feComposite in="lit" in2="solid" operator="in" />
        </filter>
      </defs>
    </svg>
  );
}

/** The envelope behind the card: its open flap and its lining. */
export const EnvelopeBack = (props: DeskProps) => (
  <div class="sc-env">
    <div class="sc-cast sc-cast-env" />
    <Part desk={props.desk} class="sc-flap-open" height={50}>
      {(tier) => (
        <g transform="translate(0 50) scale(1 -1)">
          <path d={FLAP} class="sc-paperfill" />
          <path d={FLAP} fill="url(#sc-grain)" />
          <path d={LINER} class="sc-lining" />
          <path d={LINER} fill={`url(#sc-sprig-${tier})`} />
          <path d={LINER} fill="url(#sc-sheen)" class="sc-sheen" />
          <path d={FLAP} fill="url(#sc-down)" opacity=".7" />
          <path d={FLAP} class="sc-edge" />
        </g>
      )}
    </Part>
    <Part desk={props.desk} class="sc-inside" height={75}>
      {(tier) => (
        <>
          <rect width="104" height="75" rx="1.1" class="sc-paperfill" />
          <rect x="5.4" width="93.2" height="71" class="sc-lining" />
          <rect x="5.4" width="93.2" height="71" fill={`url(#sc-sprig-${tier})`} />
          <rect width="104" height="75" rx="1.1" fill="#000" opacity=".12" />
        </>
      )}
    </Part>
  </div>
);

const SIDE_L = "M0 .9 Q0 0 1 .7 L46 37.4 Q49.6 41 46 44.4 L1.4 74.4 Q0 75 0 73.8 Z";
const BOTTOM = "M1 75 Q-.6 75 .8 73.6 L46.4 36.6 Q52 32.4 57.6 36.6 L103.2 73.6 Q104.6 75 103 75 Z";

/** The envelope in front of the card: its pocket and its shut flap. */
export const EnvelopeFront = (props: DeskProps) => (
  <div class="sc-env sc-env-front">
    <Part desk={props.desk} class="sc-pocket" height={75}>
      {() => (
        <>
          <path d={SIDE_L} class="sc-paperfill" />
          <path d={SIDE_L} class="sc-paperfill" transform="translate(104 0) scale(-1 1)" />
          <path d={SIDE_L} fill="#000" opacity=".045" />
          <path d={SIDE_L} fill="#000" opacity=".08" transform="translate(104 0) scale(-1 1)" />
          <path d={SIDE_L} fill="url(#sc-grain)" />
          <path d={SIDE_L} fill="url(#sc-grain)" transform="translate(104 0) scale(-1 1)" />
          <path d={SIDE_L} class="sc-edge" />
          <path d={SIDE_L} class="sc-edge" transform="translate(104 0) scale(-1 1)" />
          <path
            d={BOTTOM}
            fill="#000"
            opacity=".3"
            filter="url(#sc-soft)"
            transform="translate(0 -.9)"
          />
          <path d={BOTTOM} class="sc-paperfill" />
          <path d={BOTTOM} fill="url(#sc-grain)" />
          <path d={BOTTOM} fill="url(#sc-up)" opacity=".34" />
          <path d={BOTTOM} class="sc-edge" />
        </>
      )}
    </Part>
    <Part desk={props.desk} class="sc-flap-shut" height={54}>
      {() => (
        <>
          <path
            d={FLAP}
            fill="#000"
            opacity=".34"
            filter="url(#sc-soft)"
            transform="translate(0 1.5)"
          />
          <path d={FLAP} class="sc-paperfill" />
          <path d={FLAP} fill="url(#sc-grain)" />
          <path d={FLAP} fill="url(#sc-up)" opacity=".5" />
          <path d={FLAP} class="sc-edge" />
        </>
      )}
    </Part>
  </div>
);

const WAX = (() => {
  const points = Array.from({ length: 72 }, (_, i) => {
    const a = (i / 72) * Math.PI * 2;
    const r =
      53 +
      2.1 * Math.sin(3 * a + 0.6) +
      1.7 * Math.sin(5 * a + 2.1) +
      1.1 * Math.sin(8 * a + 4) +
      0.7 * Math.sin(13 * a + 1);
    return `${(60 + r * Math.cos(a)).toFixed(2)} ${(60 + r * Math.sin(a)).toFixed(2)}`;
  });
  return `M${points.join("L")}Z`;
})();
const RING = "M60 19 a41 41 0 1 0 .01 0Z";

function Wax(props: DeskProps & { letters: boolean }) {
  return (
    <svg
      viewBox="0 0 120 120"
      class="sc-wax"
      data-on={props.letters === props.desk.isAt("country") ? "" : undefined}
    >
      <path d={WAX} class="sc-wax-under" />
      <g filter="url(#sc-wax)">
        <path d={`${WAX} ${RING}`} fill="#000" fill-opacity=".92" fill-rule="evenodd" />
        <path d={RING} fill="#000" fill-opacity=".56" />
        <circle
          cx="60"
          cy="60"
          r="36.5"
          fill="none"
          stroke="#000"
          stroke-opacity=".5"
          stroke-width="1.6"
        />
        <Show when={props.letters}>
          <g fill="#000" fill-opacity=".62" class="sc-die">
            <text x={initialsOf(props.desk.names()) ? 47 : 60} y="69" text-anchor="middle">
              {initialsOf(props.desk.names())?.[0] ?? initial(props.desk.names().first)}
            </text>
            <text x="74" y="80" text-anchor="middle">
              {initialsOf(props.desk.names())?.[1] ?? ""}
            </text>
          </g>
        </Show>
      </g>
    </svg>
  );
}

/** The seal, blank until the partner page is answered either way. */
export const Seal = (props: DeskProps) => (
  <div class="sc-seal">
    <div class="sc-seal-cast" />
    <div class="sc-seal-in">
      <Wax desk={props.desk} letters={false} />
      <Wax desk={props.desk} letters />
    </div>
  </div>
);

const PILES = [
  { x: 0, y: 0, turn: 0, hold: 26 },
  { x: -39, y: -7, turn: -4, hold: 24 },
  { x: 41, y: -9, turn: 3.5, hold: 24 },
  { x: -80, y: -3, turn: 5, hold: 28 },
  { x: 82, y: -5, turn: -5, hold: 28 },
  { x: -20, y: -19, turn: 2, hold: 30 },
  { x: 24, y: -22, turn: -3, hold: 34 },
] as const;
const ORDER = [6, 5, 4, 3, 2, 1, 0];

/** How many envelopes stand for a number of guests. */
export function envelopesFor(guests: number): number {
  const n = Math.max(0, Math.min(10_000, Math.floor(guests) || 0));
  return n <= 10 ? n : Math.round(10 * (n / 10) ** 0.42);
}
/** How many lie in each pile, the one in front first. */
export function pilesFor(guests: number): number[] {
  let left = envelopesFor(guests);
  return PILES.map(({ hold }) => {
    const here = Math.min(left, hold);
    left -= here;
    return here;
  });
}
const jitter = (n: number) => ((Math.sin(n * 91.7) * 43758.5) % 1) * 2;

/** The post on the desk: an envelope for each guest up to ten, then fewer as the number climbs. */
export function Mail(props: DeskProps) {
  const piles = createMemo(() => pilesFor(props.desk.isAt("size") ? props.desk.guests() : 0));
  return (
    <div class="sc-mail">
      <For each={ORDER}>
        {(p) => {
          const at = PILES[p]!;
          return (
            <div
              class="sc-pile"
              data-on={piles()[p]! > 0 ? "" : undefined}
              style={{ "--px": at.x, "--py": at.y, "--turn": `${at.turn}deg` }}
            >
              <For each={Array.from({ length: piles()[p]! }, (_, i) => i)}>
                {(i) => (
                  <div
                    class="sc-sheet"
                    style={{
                      "--i": i,
                      "--dx": jitter(i + p * 31).toFixed(2),
                      "--dr": `${(jitter(i * 3 + p * 17) * 0.55).toFixed(2)}deg`,
                      "--wait": `${Math.min(260, i * 9 + (6 - ORDER.indexOf(p)) * 24)}ms`,
                    }}
                  />
                )}
              </For>
              <Show when={p !== 0 && piles()[p]! > 0}>
                <div class="sc-top" style={{ "--i": piles()[p]! }}>
                  <svg viewBox="0 0 104 75" class="sc-ivory">
                    <rect width="104" height="75" rx="1.1" class="sc-paperfill" />
                    <rect width="104" height="75" rx="1.1" fill="#000" opacity=".07" />
                    <path d={BOTTOM} class="sc-paperfill" />
                    <path d={BOTTOM} fill="url(#sc-up)" opacity=".4" />
                    <path d={BOTTOM} class="sc-edge" />
                    <path
                      d={FLAP}
                      fill="#000"
                      opacity=".3"
                      filter="url(#sc-soft)"
                      transform="translate(0 1.4)"
                    />
                    <path d={FLAP} class="sc-paperfill" />
                    <path d={FLAP} fill="url(#sc-up)" opacity=".5" />
                    <rect width="104" height="75" rx="1.1" fill="url(#sc-grain)" />
                    <path d={FLAP} class="sc-edge" />
                  </svg>
                </div>
              </Show>
            </div>
          );
        }}
      </For>
    </div>
  );
}

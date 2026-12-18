import type { JSX } from "@solidjs/web";
import { createUniqueId, Show } from "solid-js";

import type { SeatingFeature } from "../../lib/seating-api";

const PARQUET_CM = 60;
const LABEL_GAP_CM = 30;

const shorten = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most - 1)}…` : text;

/**
 * Something in the room that is not a table — a dance floor, a stage, a bar,
 * doors — drawn to its stored size and named. It is a picture, not a control:
 * nothing about it can be chosen in this phase.
 */
export default function FloorFeature(props: {
  feature: SeatingFeature;
  /** A font size in centimetres, raised to the smallest the floor may draw. */
  font: (cm: number) => number;
}): JSX.Element {
  const parquet = createUniqueId();
  const w = () => props.feature.widthCm;
  const h = () => props.feature.lengthCm;
  const doors = () => props.feature.kind === "doors";
  const swing = () => {
    const half = w() / 2;
    const top = -h() / 2;
    return `M${-half} ${top}A${half} ${half} 0 0 1 0 ${top - half}M${half} ${top}A${half} ${half} 0 0 0 0 ${top - half}`;
  };
  return (
    <g
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- an SVG `<g>` drawing, not an HTML `<img>`
      role="img"
      aria-label={props.feature.name}
      data-feature={props.feature.kind}
      transform={`translate(${props.feature.xCm} ${props.feature.yCm}) rotate(${props.feature.rotation})`}
    >
      <Show when={props.feature.kind === "dance"}>
        <defs>
          <pattern
            id={parquet}
            width={PARQUET_CM}
            height={PARQUET_CM}
            patternUnits="userSpaceOnUse"
          >
            <rect width={PARQUET_CM} height={PARQUET_CM} class="fill-surface" />
            <path
              d={`M0 ${PARQUET_CM / 2}H${PARQUET_CM}M${PARQUET_CM / 2} 0V${PARQUET_CM / 2}M0 ${PARQUET_CM / 2}V${PARQUET_CM}`}
              class="stroke-border-strong"
              stroke-width="1"
              opacity="0.6"
              vector-effect="non-scaling-stroke"
            />
          </pattern>
        </defs>
      </Show>
      <rect
        x={-w() / 2}
        y={-h() / 2}
        width={w()}
        height={h()}
        rx="4"
        class={
          props.feature.kind === "dance"
            ? "stroke-border-strong"
            : "fill-surface stroke-border-strong"
        }
        fill={props.feature.kind === "dance" ? `url(#${parquet})` : undefined}
        stroke-width="1"
        vector-effect="non-scaling-stroke"
      />
      <Show when={doors()}>
        <path
          d={swing()}
          class="stroke-border-strong fill-none"
          stroke-width="1"
          vector-effect="non-scaling-stroke"
        />
      </Show>
      <g
        transform={`${doors() ? `translate(0 ${h() / 2 + LABEL_GAP_CM}) ` : ""}rotate(${-props.feature.rotation})`}
        class="pointer-events-none"
      >
        <text
          class="fill-text-muted font-body font-medium uppercase"
          text-anchor="middle"
          dominant-baseline="central"
          letter-spacing="0.08em"
          font-size={String(props.font(28))}
        >
          {shorten(props.feature.name, doors() ? 18 : 12)}
        </text>
      </g>
    </g>
  );
}

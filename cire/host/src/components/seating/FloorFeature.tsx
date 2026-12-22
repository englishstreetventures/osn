import type { JSX } from "@solidjs/web";
import { createUniqueId, Show } from "solid-js";

import type { SeatingFeature } from "../../lib/seating-api";
import { featureLocal, shorten } from "../../lib/seating-floor";
import { ARRANGE_HINT, type ArrangeLook, FootprintOutline } from "./FloorTable";

const PARQUET_CM = 60;
const LABEL_GAP_CM = 30;

const metres = (cm: number) => String(Number((cm / 100).toFixed(2)));

/**
 * Something in the room that is not a table — a dance floor, a stage, a bar,
 * doors — drawn to its stored size and named. While guests are seated it is a
 * picture. In Arrange room it is a button like a table: it selects it, takes
 * focus with the floor's ring, and can be dragged and moved by key. Its
 * spacing outline lies over its face, so a clash's hatch shows on it.
 */
export default function FloorFeature(props: {
  feature: SeatingFeature;
  /** A font size in centimetres, raised to the smallest the floor may draw. */
  font: (cm: number) => number;
  /** Set in Arrange room. */
  arrange?: ArrangeLook;
  selected?: boolean;
  /** Pixels a centimetre, for the focus ring's 3px gap. */
  scale?: number;
  onToggle?: () => void;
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
  const selected = () => props.arrange !== undefined && props.selected === true;
  const gap = () => 3 / (props.scale ?? 1);
  const onKeyDown: JSX.EventHandler<SVGGElement, KeyboardEvent> = (event) => {
    if (!props.arrange || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    props.onToggle?.();
  };
  return (
    <g
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- an SVG `<g>`: a picture while seating, a button while arranging
      role={props.arrange ? "button" : "img"}
      tabindex={props.arrange ? "0" : undefined}
      aria-pressed={props.arrange ? (selected() ? "true" : "false") : undefined}
      aria-label={
        props.arrange
          ? `${props.feature.name}, ${metres(w())} m by ${metres(h())} m. ${ARRANGE_HINT}`
          : props.feature.name
      }
      data-feature={props.feature.kind}
      data-feature-id={props.feature.id}
      data-item={props.arrange ? props.feature.id : undefined}
      data-settling={props.arrange?.settling ? "" : undefined}
      class={props.arrange ? "group/feature cursor-grab touch-none outline-none" : undefined}
      transform={`translate(${props.feature.xCm} ${props.feature.yCm}) rotate(${props.feature.rotation})`}
      style={props.arrange ? { transform: props.arrange.transform } : undefined}
      onClick={() => props.arrange && props.onToggle?.()}
      onKeyDown={onKeyDown}
    >
      <Show when={props.arrange}>
        <rect
          x={-w() / 2 - gap()}
          y={-h() / 2 - gap()}
          width={w() + 2 * gap()}
          height={h() + 2 * gap()}
          rx={8 / (props.scale ?? 1)}
          class="stroke-focus invisible fill-none group-focus-visible/feature:visible"
          stroke-width="2"
          vector-effect="non-scaling-stroke"
        />
      </Show>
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
        class={[
          props.feature.kind === "dance" ? "" : "fill-surface",
          selected() ? "stroke-gold-ink" : "stroke-border-strong",
        ].join(" ")}
        fill={props.feature.kind === "dance" ? `url(#${parquet})` : undefined}
        stroke-width={selected() ? 2 : 1}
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
      <Show when={props.arrange}>
        {(look) => (
          <FootprintOutline
            local={featureLocal(props.feature)}
            corner={4}
            look={look()}
            selected={selected()}
          />
        )}
      </Show>
      <g
        transform={`${doors() ? `translate(0 ${h() / 2 + LABEL_GAP_CM}) ` : ""}rotate(${-props.feature.rotation})`}
        class="pointer-events-none"
      >
        <text
          class="fill-text-muted font-body tracking-ui-wider font-medium uppercase"
          text-anchor="middle"
          dominant-baseline="central"
          font-size={String(props.font(28))}
        >
          {shorten(props.feature.name, doors() ? 18 : 12)}
        </text>
      </g>
    </g>
  );
}

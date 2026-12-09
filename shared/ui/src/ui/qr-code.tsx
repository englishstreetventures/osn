// oxlint-disable anti-slop/no-shape-in-symbol-names -- `shape-rendering` is an
import { clsx } from "clsx";
import { createMemo, Show, type Component } from "solid-js";

import { encodeQr } from "../lib/qr";

const QUIET_ZONE = 4;

export interface QrCodeProps {
  /** The string to encode. */
  value: string;
  /**
   * What the graphic is and where its text alternative is — not the payload.
   * Read out in place of the image.
   */
  label: string;
  class?: string;
}

export const QrCode: Component<QrCodeProps> = (props) => {
  const symbol = createMemo(() => {
    try {
      return encodeQr(props.value);
    } catch {
      return null;
    }
  });

  const path = createMemo(() => {
    const qr = symbol();
    if (!qr) return "";
    const parts: string[] = [];
    for (let row = 0; row < qr.size; row++) {
      for (let col = 0; col < qr.size; col++) {
        if (qr.modules[row]![col]) parts.push(`M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`);
      }
    }
    return parts.join("");
  });

  return (
    <Show when={symbol()}>
      {(qr) => (
        <svg
          role="img"
          aria-label={props.label}
          viewBox={`0 0 ${qr().size + QUIET_ZONE * 2} ${qr().size + QUIET_ZONE * 2}`}
          shape-rendering="crispEdges"
          class={clsx("base:h-auto base:w-full base:max-w-60", props.class)}
        >
          <rect width="100%" height="100%" fill="#fff" />
          <path d={path()} fill="#000" />
        </svg>
      )}
    </Show>
  );
};

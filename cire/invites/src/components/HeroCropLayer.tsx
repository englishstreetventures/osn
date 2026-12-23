import { Show } from "solid-js";

interface HeroCropLayerProps {
  /** One layer of `heroCropLayers`: the backdrop as a cover focal-point background. */
  readonly layer: Record<string, string>;
  /** The backdrop's URL, the same one the layer's `background-image` names. */
  readonly src: string;
  /** The breakpoint classes that pick which layer shows. */
  readonly breakpoint: "hidden md:block" | "md:hidden";
  /** `anonymous` on a page that opens from an envelope (the hero's `imageCrossOrigin`). */
  readonly crossOrigin: "anonymous" | undefined;
}

const HERO_FADE =
  "opacity-(--hero-photo,0) transition-opacity duration-[calc(700ms*var(--motion-scale))]";

/**
 * One of the hero backdrop's crop layers, shared by every design pack.
 *
 * As a rule it is a `<div>` with the crop as a cover `background-image`. On a
 * page that opens from an envelope it is an anonymous-CORS `<img>` instead:
 * a CSS background is always fetched without CORS, so beside the backdrop's
 * anonymous `<img>` it would fetch the same picture a second time and push
 * the other's copy out of the browser's cache (cire-api varies images on
 * `Origin`). `object-fit: cover` with `object-position` at the layer's
 * `background-position` places the picture exactly as `background-size:
 * cover` does at that position.
 *
 * It fades in with the backdrop: its opacity is the hero section's
 * `--hero-photo` (`heroImgFadeClass`).
 */
export function HeroCropLayer(props: HeroCropLayerProps) {
  return (
    <Show
      when={props.crossOrigin}
      fallback={
        <div
          aria-hidden="true"
          class={
            props.breakpoint === "md:hidden"
              ? `absolute inset-0 h-full w-full bg-cover ${HERO_FADE} md:hidden`
              : `absolute inset-0 hidden h-full w-full bg-cover ${HERO_FADE} md:block`
          }
          style={props.layer}
        />
      }
    >
      {(crossOrigin) => (
        <img
          src={props.src}
          crossorigin={crossOrigin()}
          alt=""
          aria-hidden="true"
          class={
            props.breakpoint === "md:hidden"
              ? `absolute inset-0 h-full w-full object-cover ${HERO_FADE} md:hidden`
              : `absolute inset-0 hidden h-full w-full object-cover ${HERO_FADE} md:block`
          }
          style={{ "object-position": props.layer["background-position"] }}
        />
      )}
    </Show>
  );
}

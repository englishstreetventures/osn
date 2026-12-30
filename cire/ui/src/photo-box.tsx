import type { JSX } from "@solidjs/web";
import { createSignal, Show } from "solid-js";

const BOX =
  "base:relative base:block base:aspect-4/3 base:overflow-hidden base:rounded-ui-sm base:bg-ui-ink/5 base:forced-colors:border";

interface PhotoBoxProps {
  /** The photo, or `null` where there is none and the box holds its `children` alone. */
  src: string | null;
  /** Wider copies of the same photo, each with its width, for the browser to choose from by {@link PhotoBoxProps.sizes}. */
  srcset?: string;
  /** How wide the box is on each screen, as `<img sizes>` says it. Goes with `srcset`. */
  sizes?: string;
  /** What the vendor wrote of the photo, or an empty string. */
  altText: string;
  /** Whose photo it is, which names one with no description. */
  business: string;
  /** The box's width; its height follows, at 4:3. */
  class?: string;
  /** Drawn in the box in place of a photo that does not load, or that there is not. */
  children?: JSX.Element;
}

/**
 * One of a listing's photos in a 4:3 box that holds its room: plain until the
 * photo is in, and plain, or with its `children`, if it never is, so no broken
 * picture shows. The photo's words stay for a screen reader either way. With
 * no photo the box says nothing.
 */
export default function PhotoBox(props: PhotoBoxProps) {
  const [failed, setFailed] = createSignal<string | null>(null);
  const words = () => props.altText || `Photo from ${props.business}`;
  return (
    <span class={`${BOX} ${props.class ?? ""}`}>
      <Show
        when={props.src !== null && failed() !== props.src ? props.src : null}
        fallback={
          <>
            {props.children}
            <Show when={props.src !== null}>
              <span class="base:sr-only">{words()}</span>
            </Show>
          </>
        }
      >
        {(src) => (
          <img
            sizes={props.sizes}
            srcset={props.srcset}
            src={src()}
            alt={words()}
            class="base:size-full base:object-cover"
            loading="lazy"
            decoding="async"
            draggable="false"
            onError={() => setFailed(src())}
          />
        )}
      </Show>
    </span>
  );
}

/** The box alone, for a photo a loading outline stands in for. */
export const StillPhotoBox = (props: { class?: string }) => (
  <span data-skeleton="block" class={`${BOX} ${props.class ?? ""}`} />
);

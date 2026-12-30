import { priceWords } from "@cire/places";
import Button from "@cire/ui/button";
import PhotoBox from "@cire/ui/photo-box";
import { createEffect, createMemo, createSignal, createUniqueId, For, Show } from "solid-js";

import type { ListingPackage, ListingPhoto } from "../lib/directory-store";
import { graphemes } from "../lib/graphemes";
import { listingPhotoUrl } from "../lib/listing-photo";
import { shortName } from "../lib/short-name";

const Letter = (props: { name: string }) => (
  <span
    aria-hidden="true"
    class="font-display text-text-muted text-ui-2xl grid size-full place-items-center font-light select-none"
  >
    {graphemes(shortName(props.name))[0]?.toUpperCase()}
  </span>
);

/**
 * The top of a vendor's card on a page that has covers: its photo, or for a
 * vendor with none a plain plate of the same size with the first letter of its
 * name, so the names in a row stay level. One column has nothing to level, so
 * there the plate is out and the card is as short as its words. A photo that does
 * not load gets the letter too, in the room it has. Pressing any of them does what
 * `onOpen` does; the card's View button is the way in for a keyboard.
 */
export function ListingCover(props: {
  cover: ListingPhoto | null;
  name: string;
  onOpen: () => void;
}) {
  return (
    <div
      data-cover
      class={`cursor-pointer ${props.cover ? "" : "hidden @min-[39rem]/listings:block"}`}
      onClick={() => props.onOpen()}
    >
      <Show
        when={props.cover}
        fallback={
          <span class="bg-ui-ink/5 rounded-ui-sm block aspect-4/3 w-full forced-colors:border">
            <Letter name={props.name} />
          </span>
        }
      >
        {(cover) => (
          <PhotoBox
            src={listingPhotoUrl(cover().id)}
            altText={cover().altText}
            business={props.name}
            class="w-full"
          >
            <Letter name={props.name} />
          </PhotoBox>
        )}
      </Show>
    </div>
  );
}

function Turn(props: { label: string; d: string; end: boolean; onTurn: () => void }) {
  return (
    <Button
      variant="round"
      size="md"
      type="button"
      class="pointer-events-auto [--turn-size:44px] max-md:size-(--turn-size)"
      aria-label={props.label}
      aria-disabled={props.end ? "true" : undefined}
      onClick={() => {
        if (!props.end) props.onTurn();
      }}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        class="size-4 rtl:-scale-x-100"
      >
        <path d={props.d} />
      </svg>
    </Button>
  );
}

/**
 * An opened listing's photos, one at a time in a strip, so twelve take the room
 * of one. A finger or a wheel moves the strip and two buttons turn it, at once
 * and with no slide. Photos that arrive later join its end, and the one in view
 * stays, with its number when the vendor has moved it. Each is read at 800 or
 * 1,600 pixels, as `sizes` and the screen's density need. Draws nothing for no
 * photos.
 */
export function ListingPhotos(props: {
  photos: readonly ListingPhoto[];
  business: string;
  /** How wide the strip is on each screen, as `<img sizes>` says it. */
  sizes: string;
}) {
  const [shownId, setShownId] = createSignal<string | null>(null);
  const place = createMemo(() => props.photos.findIndex((photo) => photo.id === shownId()));
  const at = () => Math.max(0, place());
  const count = createMemo(() => props.photos.length);
  const show = (index: number) => setShownId(props.photos[index]?.id ?? null);
  let strip: HTMLUListElement | undefined;

  const turnTo = (next: number) => {
    const photo = strip?.children[next];
    if (!strip || !(photo instanceof HTMLElement)) return;
    strip.scrollTo({ left: photo.offsetLeft, behavior: "instant" });
    show(next);
  };
  const follow = () => {
    const [first, second] = strip?.children ?? [];
    if (!strip || !(first instanceof HTMLElement) || !(second instanceof HTMLElement)) return;
    const step = Math.abs(second.offsetLeft - first.offsetLeft);
    if (step > 0) show(Math.min(count() - 1, Math.round(Math.abs(strip.scrollLeft) / step)));
  };
  createEffect(
    () => count() > 0 && place() === -1,
    (lost) => {
      if (!lost) return;
      show(0);
      follow();
    },
  );

  return (
    <Show when={count() > 0}>
      <div class="relative">
        <ul
          ref={strip}
          aria-label="Photos"
          onScroll={follow}
          class="rounded-ui-sm relative m-0 flex snap-x snap-mandatory [scrollbar-width:none] list-none gap-2 overflow-x-auto overscroll-x-contain p-0"
        >
          <For each={props.photos} keyed={(photo) => photo.id}>
            {(photo) => (
              <li class="w-full shrink-0 snap-start snap-always">
                <PhotoBox
                  src={listingPhotoUrl(photo().id)}
                  srcset={`${listingPhotoUrl(photo().id)} 800w, ${listingPhotoUrl(photo().id, "full")} 1600w`}
                  sizes={props.sizes}
                  altText={photo().altText}
                  business={props.business}
                  class="w-full"
                />
              </li>
            )}
          </For>
        </ul>
        <Show when={count() > 1}>
          <div class="pointer-events-none absolute inset-x-2 bottom-2 flex flex-wrap-reverse items-center gap-x-2 gap-y-1">
            <p
              aria-live="polite"
              aria-atomic="true"
              class="bg-ui-surface text-text text-ui-xs rounded-ui-pill px-2.5 py-1 tabular-nums"
            >
              <span class="sr-only">Photo </span>
              {`${at() + 1} of ${count()}`}
            </p>
            <div class="ms-auto flex gap-2">
              <Turn
                label="Previous photo"
                d="M15 6l-6 6 6 6"
                end={at() === 0}
                onTurn={() => turnTo(at() - 1)}
              />
              <Turn
                label="Next photo"
                d="M9 6l6 6-6 6"
                end={at() >= count() - 1}
                onTurn={() => turnTo(at() + 1)}
              />
            </div>
          </div>
        </Show>
      </div>
    </Show>
  );
}

/**
 * An opened listing's packages: each one's name, its price in words where it
 * has one, and what it holds. Draws nothing for no packages.
 */
export function ListingPackages(props: { packages: readonly ListingPackage[] }) {
  const titleId = createUniqueId();
  return (
    <Show when={props.packages.length > 0}>
      <section class="flex flex-col gap-1 pt-2">
        <h3 id={titleId} class="text-text text-ui-base font-medium">
          Packages
        </h3>
        <ul
          aria-labelledby={titleId}
          class="divide-ui-hairline m-0 flex list-none flex-col divide-y p-0"
        >
          <For each={props.packages} keyed={(one) => one.id}>
            {(one) => (
              <li class="flex flex-col gap-1 py-3 last:pb-0">
                <div class="flex flex-wrap items-baseline justify-between gap-x-4">
                  <p dir="auto" class="text-text text-ui-base min-w-0">
                    {one().name}
                  </p>
                  <Show when={one().price}>
                    {(price) => (
                      <p class="text-text text-ui-sm tabular-nums">{priceWords(price())}</p>
                    )}
                  </Show>
                </div>
                <Show when={one().description}>
                  <p
                    dir="auto"
                    class="text-text-muted text-ui-sm leading-ui-normal whitespace-pre-line"
                  >
                    {one().description}
                  </p>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  );
}

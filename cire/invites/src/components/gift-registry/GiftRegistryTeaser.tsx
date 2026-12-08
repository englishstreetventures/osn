import { buttonClass } from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import { createMemo, For, Show } from "solid-js";

import {
  giftRegistryBody,
  giftRegistryEyebrow,
  giftRegistryHeading,
  giftRegistryImageBase,
  giftRegistryPath,
  sortGiftRegistryItems,
} from "../../lib/gift-registry-display";
import type { GiftRegistry } from "../../lib/gift-registry-read";
import { buildSrcSet, variantSrc } from "../invite-images";

const GIFT_TEASER_PREVIEW_COUNT = 4;

export interface GiftRegistryTeaserProps {
  /** cire-api origin. */
  apiUrl: string;
  /** The wedding this invite renders. */
  slug: string;
  /** The list read's answer, when it was a list. */
  registry: GiftRegistry;
  /** Section copy from the invite payload; `null` ⇒ the built-in default. */
  eyebrow?: string | null;
  heading?: string | null;
  body?: string | null;
  /** Validated CSS-variable map for this section's surface (`sectionVars(theme, "registry")`). */
  themeVars?: Record<string, string>;
}

export function GiftRegistryTeaser(props: GiftRegistryTeaserProps) {
  const previewItems = createMemo(() =>
    sortGiftRegistryItems([...props.registry.items, ...(props.registry.funds ?? [])])
      .filter((entry) => entry.imageName !== null)
      .slice(0, GIFT_TEASER_PREVIEW_COUNT),
  );

  const eyebrow = createMemo(() => giftRegistryEyebrow(props.eyebrow));
  const heading = createMemo(() => giftRegistryHeading(props.heading, props.registry.headline));
  const body = createMemo(() => giftRegistryBody(props.body, props.registry.message));

  function imageBase(item: { imageName: string | null }): string {
    return giftRegistryImageBase(props.apiUrl, props.slug, item.imageName ?? "");
  }

  return (
    <section
      data-gift-teaser
      class="border-border border-t px-6 py-16 md:px-8 md:py-20"
      style={{
        ...props.themeVars,
        "background-color": "var(--invite-section-bg)",
      }}
    >
      <div class="md:max-w-ui-xl max-w-column-lg mx-auto text-center">
        <Eyebrow class="mb-3">{eyebrow()}</Eyebrow>
        <h2 class="font-display text-text leading-ui-none mb-5 text-[calc(clamp(2rem,5vw,3rem)*var(--invite-heading-scale,1))] [font-weight:var(--invite-heading-weight,300)] [font-style:var(--invite-heading-style,normal)]">
          {heading()}
        </h2>

        <Show when={body()}>
          {(text) => (
            <p class="font-body text-text-muted text-ui-base leading-ui-normal max-w-ui-md mx-auto mb-8 break-words whitespace-pre-line">
              {text()}
            </p>
          )}
        </Show>

        <Show when={previewItems().length > 0}>
          <ul
            data-gift-teaser-preview
            aria-hidden="true"
            class="max-w-ui-md mx-auto mb-8 grid list-none grid-cols-3 gap-3 md:grid-cols-4"
          >
            <For each={previewItems()}>
              {(item, index) => (
                <li class={index() === 3 ? "hidden md:block" : ""}>
                  <img
                    src={variantSrc(imageBase(item), "thumb")}
                    srcset={buildSrcSet(imageBase(item), ["thumb", "card"])}
                    sizes="(min-width: 768px) 8rem, 30vw"
                    alt=""
                    loading="lazy"
                    decoding="async"
                    class="border-border rounded-ui-field aspect-4/3 w-full border object-cover"
                  />
                </li>
              )}
            </For>
          </ul>
        </Show>

        <a
          data-gift-teaser-link
          href={giftRegistryPath(props.slug)}
          class={buttonClass({ variant: "cta", size: "lg" })}
        >
          See the gift list
        </a>
      </div>
    </section>
  );
}

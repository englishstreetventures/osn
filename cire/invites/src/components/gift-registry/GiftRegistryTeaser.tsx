import { buttonClass } from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import { createMemo, createSignal, For, Show } from "solid-js";

import {
  giftRegistryBody,
  giftRegistryEyebrow,
  giftRegistryHeading,
  giftRegistryImageBase,
  giftRegistryPath,
} from "../../lib/gift-registry-display";
import type { GiftRegistrySummary } from "../../lib/gift-registry-read";
import { buildSrcSet, variantSrc } from "../invite-images";

export interface GiftRegistryTeaserProps {
  /** cire-api origin. */
  apiUrl: string;
  /** The wedding this invite renders. */
  slug: string;
  /** The summary read's answer, when it found a list. */
  summary: GiftRegistrySummary;
  /** Section copy from the invite payload; `null` ⇒ the built-in default. */
  eyebrow?: string | null;
  heading?: string | null;
  /** Validated CSS-variable map for this section's surface (`sectionVars(theme, "registry")`). */
  themeVars?: Record<string, string>;
}

export function GiftRegistryTeaser(props: GiftRegistryTeaserProps) {
  const eyebrow = createMemo(() => giftRegistryEyebrow(props.eyebrow));
  const heading = createMemo(() => giftRegistryHeading(props.heading, props.summary.headline));
  const body = createMemo(() => giftRegistryBody(props.summary.intro, props.summary.message));

  const [failedNames, setFailedNames] = createSignal<readonly string[]>([]);
  const pictures = createMemo(() =>
    props.summary.previewImageNames.filter((name) => !failedNames().includes(name)),
  );

  function imageBase(name: string): string {
    return giftRegistryImageBase(props.apiUrl, props.slug, name);
  }

  return (
    <section
      data-gift-teaser
      class="border-border border-t px-6 py-16 max-[20rem]:px-4 md:px-8 md:py-20"
      style={{
        ...props.themeVars,
        "background-color": "var(--invite-section-bg)",
      }}
    >
      <div class="md:max-w-ui-xl max-w-column-lg mx-auto text-center">
        <Eyebrow class="mb-3">{eyebrow()}</Eyebrow>
        <h2 class="font-display text-text leading-ui-none mb-5 text-[calc(min(clamp(2rem,5vw,3rem),15vw)*var(--invite-heading-scale,1))] [font-weight:var(--invite-heading-weight,300)] break-words [font-style:var(--invite-heading-style,normal)]">
          {heading()}
        </h2>

        <Show when={body()}>
          {(text) => (
            <p class="font-body text-text-muted text-ui-base leading-ui-relaxed max-w-ui-md mx-auto mb-8 break-words whitespace-pre-line">
              {text()}
            </p>
          )}
        </Show>

        <Show when={pictures().length > 0}>
          <ul
            data-gift-teaser-preview
            aria-hidden="true"
            class="max-w-ui-md mx-auto mb-8 grid list-none grid-cols-3 gap-3 md:grid-cols-4"
          >
            <For each={pictures()}>
              {(name, index) => (
                <li class={index() === 3 ? "hidden md:block" : ""}>
                  <img
                    src={variantSrc(imageBase(name), "thumb")}
                    srcset={buildSrcSet(imageBase(name), ["thumb", "card"])}
                    sizes="(min-width: 48rem) 8rem, 30vw"
                    alt=""
                    loading="lazy"
                    decoding="async"
                    onError={() => setFailedNames((failed) => [...failed, name])}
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

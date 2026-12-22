import Eyebrow from "@cire/ui/eyebrow";
import { createEffect, Show } from "solid-js";

import { createHeroBackdrop } from "../../components/hero-backdrop";
import { HeroCropLayer } from "../../components/HeroCropLayer";
import { HeroFallbackTitle } from "../../components/HeroFallbackTitle";
import { HeroScrollCue } from "../../components/HeroScrollCue";
import {
  cropAspectRatio,
  cropBackgroundStyle,
  heroCropLayers,
  heroImgRevealClass,
  type HeroCropLayers,
} from "../../components/image-crop";
import { heroState, storyState } from "../../components/invite-emptiness";
import { buildSrcSet, HERO_BG_VARIANT, variantSrc } from "../../components/invite-images";
import { createInviteRetry } from "../../components/invite-retry";
import { applyPaletteToRoot, filterThemeVars, sectionVars } from "../../components/invite-theme";
import type { HeroDisplay, InviteCustomisation } from "../types";

const STORY_DEFAULT_ASPECT = 4 / 5;

const SECTION_SURFACE = { "background-color": "var(--invite-section-bg)" };

const DEFAULT_HERO_DISPLAY: HeroDisplay = { blur: 28, titleBackdrop: { opacity: 0, blur: 0 } };

function clampNum(value: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

interface InviteHeaderProps {
  apiUrl: string;
  slug: string;
  /**
   * The customisation the `[slug]` route fetched for this request, so the hero
   * paints with the real image and copy in the server-rendered HTML. `null`
   * when that fetch failed: the island then retries it from the browser.
   */
  initial?: InviteCustomisation | null;
  /**
   * `anonymous` on a page that opens from an envelope: the backdrop `<img>`
   * and its crop layers load in CORS mode, so the opening's copy of the image
   * is served from the cache they fill instead of downloaded again. Unset,
   * the backdrop loads as it always has.
   */
  imageCrossOrigin?: "anonymous";
}

/**
 * Atelier's hero + "Our Story" sections: an architectural stationery frame
 * pairing an inset double-rule border and arched hero portal with a split
 * editorial story spread whose portrait sits inside a tall arch at every width.
 */
export default function InviteHeader(props: InviteHeaderProps) {
  const data = createInviteRetry<InviteCustomisation, InviteCustomisation | null>({
    apiUrl: () => props.apiUrl,
    slug: () => (props.initial ? undefined : props.slug),
    fallback: () => props.initial ?? null,
    select: (body) => body,
  });

  const hero = () => data()?.hero;
  const story = () => data()?.story;
  const theme = () => data()?.theme ?? null;
  const titleBackdropOpacity = () =>
    clampNum(
      data()?.heroDisplay?.titleBackdrop?.opacity,
      0,
      100,
      DEFAULT_HERO_DISPLAY.titleBackdrop.opacity,
    );
  const titleBackdropBlur = () =>
    clampNum(
      data()?.heroDisplay?.titleBackdrop?.blur,
      0,
      20,
      DEFAULT_HERO_DISPLAY.titleBackdrop.blur,
    );
  const showTitleBackdrop = () => titleBackdropOpacity() > 0;

  const heroVars = () => sectionVars(theme(), "hero");
  const storyVars = () => sectionVars(theme(), "story");

  createEffect(theme, (value) => {
    applyPaletteToRoot(value);
  });

  const showHero = () => {
    const h = hero();
    return (
      heroState(data()?.visibility?.hero, {
        imageUrl: h?.imageUrl,
        title: h?.title,
        subtitle: h?.subtitle,
      }) === "shown"
    );
  };
  const showStory = () => {
    const s = story();
    return (
      storyState(data()?.visibility?.story, {
        heading: s?.heading,
        body: s?.body,
        imageUrl: s?.imageUrl,
      }) === "shown"
    );
  };

  const heroImageUrl = () => {
    const url = hero()?.imageUrl;
    return url ? `${props.apiUrl}${url}` : null;
  };
  const storyImageUrl = () => {
    const url = story()?.imageUrl;
    return url ? `${props.apiUrl}${url}` : null;
  };

  const heroBackdropSrc = (): string | null => {
    const url = heroImageUrl();
    return url ? variantSrc(url, HERO_BG_VARIANT) : null;
  };

  const heroBackdrop = createHeroBackdrop(heroBackdropSrc);

  const heroCrops = (): HeroCropLayers => {
    const src = heroBackdropSrc();
    if (!src) return { wide: null, narrow: null };
    return heroCropLayers(src, hero()?.imageCrop ?? null, hero()?.imageCropMobile ?? null);
  };

  return (
    <>
      <Show when={showHero()}>
        <section
          data-edge-hero
          data-hero-backdrop={heroBackdropSrc() ? heroBackdrop.state() : "none"}
          class="relative min-h-dvh overflow-hidden"
          style={{ ...filterThemeVars(heroVars()), ...SECTION_SURFACE }}
        >
          <div
            class="absolute inset-0 bg-cover bg-center"
            style="background: linear-gradient(160deg, var(--invite-hero-grad-1) 0%, var(--invite-hero-grad-2) 40%, var(--invite-hero-grad-3) 100%);"
          />
          <Show when={heroBackdropSrc()}>
            {(src) => (
              <Show when={heroBackdrop.state() !== "error"}>
                <img
                  ref={heroBackdrop.setImgRef}
                  src={src()}
                  crossorigin={props.imageCrossOrigin}
                  sizes="100vw"
                  alt=""
                  onLoad={heroBackdrop.onLoad}
                  onError={heroBackdrop.onError}
                  class={`absolute inset-0 h-full w-full object-cover transition-opacity duration-[calc(700ms*var(--motion-scale))] ${
                    heroBackdrop.state() === "loaded"
                      ? heroImgRevealClass(heroCrops())
                      : "opacity-0"
                  }`}
                />
                <Show when={heroCrops().wide}>
                  {(cropStyle) => (
                    <HeroCropLayer
                      layer={cropStyle()}
                      src={src()}
                      shown={heroBackdrop.state() === "loaded"}
                      breakpoint="hidden md:block"
                      crossOrigin={props.imageCrossOrigin}
                    />
                  )}
                </Show>
                <Show when={heroCrops().narrow}>
                  {(cropStyle) => (
                    <HeroCropLayer
                      layer={cropStyle()}
                      src={src()}
                      shown={heroBackdrop.state() === "loaded"}
                      breakpoint="md:hidden"
                      crossOrigin={props.imageCrossOrigin}
                    />
                  )}
                </Show>
              </Show>
            )}
          </Show>
          <div
            aria-hidden="true"
            class="border-gold/25 rounded-ui-lg pointer-events-none absolute inset-3 border sm:inset-5 md:inset-7"
          />
          <div
            aria-hidden="true"
            data-atelier-arch
            class="border-gold/40 rounded-b-ui-field md:max-w-column-lg rounded-t-ui-pill pointer-events-none absolute inset-x-6 top-6 bottom-12 border sm:inset-x-10 sm:top-8 md:inset-x-auto md:left-1/2 md:w-full md:-translate-x-1/2"
          />
          <div class="relative flex min-h-dvh flex-col items-center justify-center bg-[radial-gradient(ellipse_at_center,var(--invite-scrim-from)_0%,var(--invite-scrim-to)_100%)] px-10 pt-[max(3rem,env(safe-area-inset-top))] pb-[max(3.5rem,env(safe-area-inset-bottom))]">
            <div
              class={[
                "max-w-column-md flex flex-col items-center gap-4 text-center",
                {
                  "rounded-ui-lg px-[clamp(1.5rem,6vw,4rem)] py-[clamp(1.25rem,5vw,3rem)]":
                    showTitleBackdrop(),
                },
              ]}
              style={
                showTitleBackdrop()
                  ? {
                      "background-color": `color-mix(in oklab, var(--invite-panel) ${titleBackdropOpacity()}%, transparent)`,
                      "backdrop-filter": `blur(${titleBackdropBlur()}px)`,
                      "-webkit-backdrop-filter": `blur(${titleBackdropBlur()}px)`,
                    }
                  : undefined
              }
            >
              <span aria-hidden="true" class="bg-gold/50 block h-7 w-px shrink-0" />
              <Show
                when={hero()?.title}
                fallback={
                  <HeroFallbackTitle
                    align="center"
                    class="font-display text-gold leading-ui-none max-w-full pb-1 text-center text-[calc(clamp(2.5rem,8vw,5.5rem)*var(--invite-heading-scale,1))] [font-weight:var(--invite-heading-weight,300)] break-words [font-style:var(--invite-heading-style,normal)] select-none"
                  />
                }
              >
                {(title) => (
                  <span class="font-display text-gold leading-ui-none max-w-full pb-1 text-center text-[calc(clamp(2.75rem,9vw,6.25rem)*var(--invite-heading-scale,1))] [font-weight:var(--invite-heading-weight,300)] break-words [font-style:var(--invite-heading-style,normal)] select-none">
                    {title()}
                  </span>
                )}
              </Show>
              <Show when={hero()?.subtitle}>
                {(subtitle) => (
                  <div class="flex max-w-full items-center justify-center gap-3">
                    <span class="bg-gold/50 h-px w-6 shrink-0" aria-hidden="true" />
                    <p class="font-body text-gold-ink text-ui-sm tracking-ui-ultra min-w-0 text-center text-balance break-words uppercase">
                      {subtitle()}
                    </p>
                    <span class="bg-gold/50 h-px w-6 shrink-0" aria-hidden="true" />
                  </div>
                )}
              </Show>
            </div>
          </div>
          <HeroScrollCue />
        </section>
      </Show>

      <Show when={showStory()}>
        <section
          class="border-border border-y px-6 py-16 md:px-10 md:py-24"
          style={{ ...filterThemeVars(storyVars()), ...SECTION_SURFACE }}
        >
          <Show
            when={storyImageUrl()}
            fallback={
              <div
                class="border-border rounded-ui-lg max-w-column-lg mx-auto border px-7 py-12 text-center md:px-12 md:py-16"
                data-has-image="false"
              >
                <span aria-hidden="true" class="bg-gold/50 mx-auto mb-5 block h-px w-10" />
                <Eyebrow class="mb-3">{story()?.eyebrow ?? "Our Story"}</Eyebrow>
                <h2 class="font-display text-text leading-ui-none mb-5 text-[calc(clamp(2rem,5vw,3rem)*var(--invite-heading-scale,1))] [font-weight:var(--invite-heading-weight,300)] [font-style:var(--invite-heading-style,normal)]">
                  {story()?.heading ?? "How It All Began"}
                </h2>
                <div class="max-w-column-md mx-auto">
                  <Show
                    when={story()?.body}
                    fallback={
                      <p class="font-body text-text-muted text-ui-base leading-ui-relaxed font-light">
                        Every love story is beautiful, and we can't wait to celebrate the next
                        chapter of ours with the people we love most. Thank you for being part of
                        our day — it wouldn't be the same without you.
                      </p>
                    }
                  >
                    {(body) => (
                      <p class="font-body text-text-muted text-ui-base leading-ui-relaxed font-light whitespace-pre-line">
                        {body()}
                      </p>
                    )}
                  </Show>
                </div>
              </div>
            }
          >
            {(url) => {
              const cropStyle = () =>
                cropBackgroundStyle(variantSrc(url(), "card"), story()?.imageCrop);
              return (
                <div
                  class="max-w-column-xl md:max-w-column-3xl mx-auto flex flex-col gap-10 text-center md:grid md:grid-cols-12 md:items-center md:gap-x-10 md:text-left"
                  data-has-image="true"
                >
                  <div class="md:border-border/60 md:col-span-6 md:border-r md:pr-10">
                    <Eyebrow class="mb-3">{story()?.eyebrow ?? "Our Story"}</Eyebrow>
                    <h2 class="font-display text-text leading-ui-none mb-5 text-[calc(clamp(2rem,5vw,3rem)*var(--invite-heading-scale,1))] [font-weight:var(--invite-heading-weight,300)] [font-style:var(--invite-heading-style,normal)]">
                      {story()?.heading ?? "How It All Began"}
                    </h2>
                    <div class="max-w-column-md mx-auto md:mx-0">
                      <Show
                        when={story()?.body}
                        fallback={
                          <p class="font-body text-text-muted text-ui-base leading-ui-relaxed font-light">
                            Every love story is beautiful, and we can't wait to celebrate the next
                            chapter of ours with the people we love most. Thank you for being part
                            of our day — it wouldn't be the same without you.
                          </p>
                        }
                      >
                        {(body) => (
                          <p class="font-body text-text-muted text-ui-base leading-ui-relaxed font-light whitespace-pre-line">
                            {body()}
                          </p>
                        )}
                      </Show>
                    </div>
                  </div>
                  <div class="order-first md:order-none md:col-span-5 md:col-start-8">
                    <Show
                      when={cropStyle()}
                      fallback={
                        <img
                          src={url()}
                          srcset={buildSrcSet(url(), ["thumb", "card"])}
                          sizes="(min-width: 768px) 440px, 100vw"
                          alt=""
                          loading="lazy"
                          decoding="async"
                          class="border-border rounded-b-ui-field max-w-column-xs rounded-t-ui-pill mx-auto w-full border object-cover md:max-w-full"
                          style={{ "aspect-ratio": String(STORY_DEFAULT_ASPECT) }}
                        />
                      }
                    >
                      {(style) => (
                        <div
                          aria-hidden="true"
                          class="border-border rounded-b-ui-field max-w-column-xs rounded-t-ui-pill mx-auto w-full overflow-hidden border md:max-w-full"
                          style={{
                            ...style(),
                            "aspect-ratio": String(
                              cropAspectRatio(story()?.imageCrop, STORY_DEFAULT_ASPECT),
                            ),
                          }}
                        />
                      )}
                    </Show>
                  </div>
                </div>
              );
            }}
          </Show>
        </section>
      </Show>
    </>
  );
}

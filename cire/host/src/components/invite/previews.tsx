/**
 * Live preview rendering for the invite builder, split in two layers:
 *
 * - `HeroSample` / `SectionSample` — the raw section content, styled with the
 *   SAME derived tokens the guest invite consumes (`derivePalette` +
 *   `typographyVars` in `@cire/theme`, resolved once in the builder's
 *   `previewTokens` memo). One markup source, two consumers.
 * - `HeroPreview` / `SectionPreview` — the labelled inline preview cards shown
 *   under each section's controls on narrow layouts; hidden at the builder's
 *   wide breakpoint, where the composed `PreviewPane` takes over.
 *
 * The hero preview is CROP-AWARE (it renders the saved rectangle with the same
 * background-fraction technique as the guest site, so the framing never lies)
 * and offers a desktop/phone toggle — the phone view is the whole reason the
 * hero's second crop rectangle exists (0046).
 */

import { headingSizeCss, typographyVar } from "@cire/theme";
import Button from "@cire/ui/button";
import { createMemo, createSignal, Show } from "solid-js";

import { cropAspectRatio, cropBackgroundStyle, type ImageCrop } from "../../lib/image-crop";
import { inviteImageSrc } from "../../lib/invite-image";
import { designLayout } from "./design-layout";
import { DEFAULTS } from "./model";

/**
 * The closing band's shape when a crop carries no captured source dims (a
 * legacy rectangle). Mirrors `LEGACY_CROP_ASPECT` in the guest site's
 * `InviteClosing.tsx` — the closing slot's editor frame — so the preview and
 * the invite fall back to the same shape. Exported for the drift guard in the
 * tests, which pins it to `CROP_ASPECT.footer`: hand-kept copies across two
 * packages are only safe if something fails when they diverge.
 */
export const LEGACY_CROP_ASPECT = 16 / 9;

/**
 * The tallest a closing band may be IN THIS PREVIEW — the guest site's
 * `BAND_MAX_HEIGHT` (85dvh) scaled to the sample frame. It bounds the band's
 * WIDTH (`min(100%, cap × aspect)`), never clipping its height, so a tall crop
 * previews whole exactly as it publishes. Kept equal to the `max-h-24` on the
 * uncropped path, which has to be a Tailwind literal.
 */
const BAND_MAX_HEIGHT = "6rem";

// The guest hero's base gradient and title panel, expressed in the SAME derived
// tokens the guest site uses — so the preview cannot drift from the real hero
// the way the old hand-copied colour literals could.
const PREVIEW_HERO_GRADIENT =
  "linear-gradient(160deg, var(--invite-hero-grad-1) 0%, var(--invite-hero-grad-2) 40%, var(--invite-hero-grad-3) 100%)";
const PREVIEW_HERO_SCRIM =
  "radial-gradient(ellipse at center, var(--invite-scrim-from) 0%, var(--invite-scrim-to) 100%)";

export type PreviewDevice = "desktop" | "phone";

/** Desktop/phone frame switch for the hero preview + preview pane. */
export function DeviceToggle(props: {
  value: PreviewDevice;
  onChange: (v: PreviewDevice) => void;
}) {
  const option = (device: PreviewDevice, label: string) => (
    <Button
      variant="glass"
      size="sm"
      type="button"
      aria-pressed={props.value === device ? "true" : "false"}
      onClick={() => props.onChange(device)}
    >
      {label}
    </Button>
  );
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<fieldset>`: its border and padding would change the layout; this only names the buttons as a set
    <span class="flex gap-1.5" role="group" aria-label="Preview device">
      {option("desktop", "Desktop")}
      {option("phone", "Phone")}
    </span>
  );
}

/** The preview's image URL, the same one the builder's image field loads
 *  (`inviteImageSrc`), so the CSS blur is the only blur in the preview. */
function previewVariantSrc(imageUrl: string | null): string | null {
  return imageUrl ? inviteImageSrc(imageUrl) : null;
}

/**
 * The hero section's raw content: photo backdrop (crop-aware) + live CSS blur
 * (free — no Cloudflare Images calls), the radial scrim, the title legibility
 * panel from the two backdrop sliders, and the title in the scheme's accent +
 * chosen typography. With no image it falls back to the same derived gradient
 * the real hero uses, so the sample is never empty. The caller owns the frame
 * (size + border) and the token scope.
 */
export function HeroSample(props: {
  imageUrl: string | null;
  /** Saved crop for the active device — rendered with the guest's
   *  background-fraction technique so the preview framing matches the invite. */
  crop?: ImageCrop | null;
  title: string;
  heroBlur: number;
  backdropOpacity: number;
  backdropBlur: number;
  /** The surface the hero's tone paints, behind the gradient. */
  surface: string;
  /** The wedding's design pack id — decides where the title block sits (see
   *  `design-layout.ts`). Absent ⇒ the default pack's centred hero. */
  design?: string;
  class?: string;
}) {
  const layout = () => designLayout(props.design);
  const src = () => previewVariantSrc(props.imageUrl);
  const cropStyle = () => {
    const url = src();
    return url ? cropBackgroundStyle(url, props.crop) : null;
  };
  const titleText = () => (props.title.trim().length > 0 ? props.title : DEFAULTS.heroTitle);
  return (
    // `@container` (unnamed — no descendant needs to name it) so the title
    // below scales off THIS box's own width, not the real browser viewport.
    // The frame is a small fixed-size preview (a 12rem phone toggle, a 10rem
    // inline card) sitting inside a much wider organiser screen — `vw` used to
    // resolve against that wide screen, so the title read wildly oversized for
    // the tiny box it was actually in.
    // The anchoring is the pack's single loudest structural move — classic
    // centres the title in the frame, gala pins it bottom-left (the editorial
    // hero it is named for). Both class strings are literal, per the Tailwind
    // scanner rule: a computed `items-${…}` emits no CSS at all.
    <div
      class={`@container relative flex overflow-hidden ${
        layout().heroAnchor === "center"
          ? "items-center justify-center"
          : "flex-col items-start justify-end p-3"
      } ${props.class ?? "h-44"}`}
      style={{
        "background-color": props.surface,
        "background-image": PREVIEW_HERO_GRADIENT,
      }}
    >
      {/* Background photo with a live CSS blur. A saved crop renders its exact
          rectangle (scaled slightly up so the blur never bleeds the frame edge);
          without one, the plain object-cover image. */}
      <Show
        when={cropStyle()}
        fallback={
          <Show when={src()}>
            {(url) => (
              <img
                src={url()}
                alt=""
                class="absolute inset-0 h-full w-full object-cover"
                style={{ filter: `blur(${props.heroBlur}px)`, transform: "scale(1.1)" }}
              />
            )}
          </Show>
        }
      >
        {(style) => (
          <div
            aria-hidden="true"
            class="absolute inset-0"
            style={{
              ...style(),
              filter: `blur(${props.heroBlur}px)`,
              transform: "scale(1.1)",
            }}
          />
        )}
      </Show>
      {/* Radial scrim, mirroring the guest hero, so the title always reads. */}
      <div class="absolute inset-0" style={{ background: PREVIEW_HERO_SCRIM }} />
      {/* Title legibility panel — opacity + frosted blur from the two sliders,
          tinted by the scheme's derived panel colour. Painted only when opacity
          > 0 (mirrors the guest behaviour). */}
      <div
        class={`rounded-ui-lg relative flex px-6 py-4 ${
          layout().heroAnchor === "center" ? "items-center justify-center" : "items-start"
        }`}
        style={
          props.backdropOpacity > 0
            ? {
                "background-color": `color-mix(in oklab, var(--invite-panel) ${props.backdropOpacity}%, transparent)`,
                "backdrop-filter": `blur(${props.backdropBlur}px)`,
                "-webkit-backdrop-filter": `blur(${props.backdropBlur}px)`,
              }
            : undefined
        }
      >
        {/* Follows the typography variables — including the pack's base look
            as each fallback, taken from `@cire/theme` rather than retyped, so
            a pack that changes its base can't leave this sample behind. */}
        <span
          class={`max-w-full leading-none break-words ${
            layout().heroAnchor === "center" ? "text-center" : "text-left"
          }`}
          style={{
            color: "var(--color-gold)",
            "font-family": "var(--font-display)",
            "font-size": headingSizeCss("clamp(1.25rem,9cqi,2rem)"),
            "font-weight": typographyVar("headingWeight"),
            "font-style": typographyVar("headingStyle"),
          }}
        >
          {titleText()}
        </span>
      </div>
    </div>
  );
}

/**
 * The inline WYSIWYG hero preview: labelled frame + device toggle around
 * `HeroSample`. The phone frame is a tall 9∶16 slice using the hero's phone
 * rectangle (falling back to the desktop crop, exactly as the guest site does).
 * Hidden at the builder's wide breakpoint — the sticky `PreviewPane` shows the
 * hero there instead.
 */
export function HeroPreview(props: {
  imageUrl: string | null;
  crop?: ImageCrop | null;
  cropMobile?: ImageCrop | null;
  title: string;
  heroBlur: number;
  backdropOpacity: number;
  backdropBlur: number;
  tokens: Record<string, string>;
  /** The surface the hero's tone paints, behind the gradient. */
  surface: string;
  /** The wedding's design pack id — forwarded so the inline card shows the same
   *  hero shape the composed pane does. */
  design?: string;
}) {
  const [device, setDevice] = createSignal<PreviewDevice>("desktop");
  const activeCrop = () =>
    device() === "phone" ? (props.cropMobile ?? props.crop ?? null) : (props.crop ?? null);
  return (
    <div class="flex flex-col gap-2 @4xl/builder:hidden">
      <span class="flex items-center justify-between gap-2">
        <span class="font-body text-text-muted text-ui-sm">Live preview</span>
        <Show when={props.imageUrl}>
          <DeviceToggle value={device()} onChange={setDevice} />
        </Show>
      </span>
      <div
        aria-label="Hero preview"
        class="border-border overflow-hidden rounded-sm border"
        style={{ ...props.tokens, "border-color": "var(--color-border)" }}
      >
        <HeroSample
          imageUrl={props.imageUrl}
          crop={activeCrop()}
          title={props.title}
          heroBlur={props.heroBlur}
          backdropOpacity={props.backdropOpacity}
          backdropBlur={props.backdropBlur}
          surface={props.surface}
          design={props.design}
          class={device() === "phone" ? "mx-auto h-64 w-40" : "h-44"}
        />
      </div>
    </div>
  );
}

/**
 * One section's raw preview content: eyebrow / heading / optional motif image /
 * body, on the section's tone surface, in the scheme's derived tokens. The
 * caller owns the token scope and the frame.
 */
export function SectionSample(props: {
  /** The surface this section's tone paints, as a `var(--color-…)` reference. */
  surface: string;
  eyebrow?: string;
  heading?: string;
  /**
   * Optional image (today only the closing section's). It renders EDGE TO EDGE
   * across the top of the sample, mirroring the guest invite, where the closing
   * image is a band above the note — a centred thumbnail here would understate
   * what the organiser is about to publish. The guest band settles onto the
   * pack's events column above 1536px, which this sample never reaches: at the
   * frame's width the guest band is edge to edge too, so edge to edge is what
   * the preview owes it.
   */
  imageUrl?: string | null;
  /**
   * The saved crop for that image. Rendered with the guest site's exact-region
   * technique at the crop's own aspect, because on the guest page the crop
   * DECIDES the band's shape — so this sample is the answer to "what will my
   * closing image look like", and it has to be the real answer.
   */
  imageCrop?: ImageCrop | null;
  body: string;
  /** Optional mini event card (the events section's preview). */
  card?: { name: string; meta: string };
  /** The wedding's design pack id — decides copy alignment (see
   *  `design-layout.ts`). Absent ⇒ the default pack's centred column. */
  design?: string;
  /** Close the header with a hairline rule where the pack does (gala's events
   *  section). Only honoured when the pack asks for it. */
  rule?: boolean;
  /** Render the content as an INSET bordered panel rather than filling the
   *  surface — gala's code-entry card, which sits on the section instead of
   *  being it. Only honoured when the pack asks for it. */
  panel?: boolean;
  class?: string;
}) {
  const layout = () => designLayout(props.design);
  const leftAligned = () => layout().align === "left";
  // Memoised on the image + crop alone: the props object this sample receives is
  // rebuilt by the builder on every keystroke in the closing note, and without
  // this the URL string-building and the four `toFixed(4)` calls re-run per
  // character. Cheap either way, but the recompute rate should follow crop saves
  // and uploads, not typing.
  const imageCropStyle = createMemo(() => {
    const url = previewVariantSrc(props.imageUrl ?? null);
    return url ? cropBackgroundStyle(url, props.imageCrop) : null;
  });
  const bandAspect = createMemo(() => cropAspectRatio(props.imageCrop, LEGACY_CROP_ASPECT));
  return (
    // The body weight + style ride the section wrapper alongside the body face
    // and cascade to every line inside it — eyebrow, body copy and the event
    // card — mirroring `global.css`'s `body` rule on the guest invite. Pinning
    // them on the body line alone left the rest of the sample on the pack's
    // default, so a "Body weight: Bold" pick only moved one span.
    //
    // They are Tailwind arbitrary properties rather than inline style, which is
    // the idiom the guest packs' heading elements already use
    // (`[font-weight:var(--invite-heading-weight,300)]`). It also keeps them out
    // of a style object that carries a dynamic value: Solid applies that one
    // through `setProperty`, and happy-dom discards a `var()` value there, so
    // the contract would be invisible to the tests.
    <div
      style={{ "background-color": props.surface, "font-family": "var(--font-body)" }}
      class={`flex flex-col [font-weight:var(--invite-body-weight,400)] [font-style:var(--invite-body-style,normal)] ${props.class ?? ""}`}
    >
      {/* The closing band: the frame's full width, at the shape the guest page
          will publish — the saved crop's own aspect (its exact region, same
          background technique as the invite), or the image's natural
          proportions when nothing is cropped. It sits OUTSIDE the padded
          content block below, which is what lets it reach the sample's edges.

          `BAND_MAX_HEIGHT` mirrors the guest cap, scaled to this small frame,
          and — like the invite — a tall crop gives up WIDTH rather than being
          clipped (`min(100%, cap × aspect)`, centred). Clipping here would be
          worse than on the guest page: this frame is short, so the cap fires
          often, and a preview that trims the organiser's framing is a preview
          that lies about the one thing it is for. */}
      <Show when={props.imageUrl}>
        {(url) => (
          <Show
            when={imageCropStyle()}
            fallback={
              <img
                src={previewVariantSrc(url())!}
                // Named, not `alt=""`, and matching the crop path's label below:
                // whether a non-sighted organiser is told their closing image
                // exists must not depend on whether a crop happens to be saved.
                // "artwork", not "image" — a name that repeats the role
                // AT tools already announce is the `img-redundant-alt` lint.
                // The GUEST band stays decorative on both paths; this is a
                // preview, where "the band is populated" is the point.
                alt="Closing section artwork"
                class="mx-auto block max-h-24 w-full shrink-0 object-cover"
              />
            }
          >
            {(style) => (
              <div
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a drawn picture with a name; an `<img>` would need a file
                role="img"
                aria-label="Closing section artwork"
                class="mx-auto block w-full shrink-0"
                style={{
                  ...style(),
                  "aspect-ratio": String(bandAspect()),
                  // `width: 100%` + this cap is `min(100%, cap × aspect)`, the
                  // guest band's rule — a tall crop narrows rather than being
                  // clipped, so the preview shows it whole exactly as it
                  // publishes.
                  "max-width": `calc(${BAND_MAX_HEIGHT} * ${bandAspect()})`,
                }}
              />
            )}
          </Show>
        )}
      </Show>
      {/* The content block. Classic centres it on the section's own axis; gala
          runs it along the leading edge. When the pack asks for a PANEL (gala's
          code-entry card) the block also stops filling the surface: it becomes a
          bordered card sitting on it, narrow and flush left, which is what an
          organiser is looking at when they compare the two packs' claim screens.
          Every class string is literal — see the Tailwind scanner note above. */}
      <div
        class={`flex flex-1 flex-col justify-center gap-1.5 ${
          leftAligned() ? "items-start text-left" : "items-center text-center"
        } ${
          props.panel && layout().welcome === "panel"
            ? "rounded-ui-lg m-4 max-w-44 border p-3"
            : "p-4"
        }`}
        style={
          props.panel && layout().welcome === "panel"
            ? { "border-color": "var(--color-border)" }
            : undefined
        }
      >
        <Show when={props.eyebrow}>
          <span
            style={{ color: "var(--color-gold)" }}
            class="text-ui-xs tracking-ui-widest uppercase opacity-80"
          >
            {props.eyebrow}
          </span>
        </Show>
        {/* The heading sample follows the typography variables, with fallbacks
          from `@cire/theme` — hardcoding it italic here would lie about an
          explicit "Normal" pick. */}
        <Show when={props.heading}>
          <span
            style={{
              color: "var(--color-text)",
              "font-family": "var(--font-display)",
              "font-size": headingSizeCss("1.5rem"),
              "font-weight": typographyVar("headingWeight"),
              "font-style": typographyVar("headingStyle"),
            }}
            class="leading-none"
          >
            {props.heading}
          </span>
        </Show>
        {/* Gala closes its events header with a full-width hairline before the
            cards; classic runs straight from heading to list. */}
        <Show when={props.rule && layout().eventsRule}>
          <hr
            aria-hidden="true"
            class="h-0 w-full border-t"
            style={{ "border-color": "var(--color-border)" }}
          />
        </Show>
        {/* Body sample in the body font on the section surface, so the font and
          the text-on-surface contrast are both visible. Weight + style are
          inherited from the wrapper above. */}
        <span
          style={{ color: "var(--color-text-muted)" }}
          class="text-ui-xs max-w-full break-words"
        >
          {props.body}
        </span>
        <Show when={props.card}>
          {(card) => (
            <div
              class="rounded-ui-lg mt-1 flex w-full max-w-56 flex-col gap-1 border p-2 text-left"
              style={{
                "background-color": "var(--color-surface)",
                "border-color": "var(--color-border)",
              }}
            >
              <span class="text-ui-xs" style={{ color: "var(--color-text)" }}>
                {card().name}
              </span>
              <span class="text-ui-xs" style={{ color: "var(--color-text-muted)" }}>
                {card().meta}
              </span>
              <span
                class="text-ui-xs rounded-ui-control w-fit px-2 py-0.5"
                style={{ "background-color": "var(--color-gold)", color: "var(--color-on-gold)" }}
              >
                Respond
              </span>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}

/**
 * The labelled inline preview card for one section — `SectionSample` in a
 * bordered figure, driven by the live scheme + copy buffers so every
 * colour/font/copy change is visible instantly, before saving. Hidden at the
 * builder's wide breakpoint in favour of the composed `PreviewPane`.
 */
export function SectionPreview(props: {
  label: string;
  tokens: Record<string, string>;
  surface: string;
  eyebrow?: string;
  heading?: string;
  imageUrl?: string | null;
  /** Forwarded to `SectionSample` — without it this wrapper silently shows the
   *  UNCROPPED image while the composed pane shows the crop, i.e. the inline
   *  preview goes back to lying about what publishes. */
  imageCrop?: ImageCrop | null;
  body: string;
  card?: { name: string; meta: string };
  /** The wedding's design pack id — forwarded for the same reason as on the
   *  hero: the inline card and the composed pane must show one shape. */
  design?: string;
  rule?: boolean;
  panel?: boolean;
}) {
  return (
    <div class="flex flex-col gap-1.5 @4xl/builder:hidden">
      <span class="font-body text-text-muted text-ui-sm">Live preview</span>
      <figure
        aria-label={`${props.label} preview`}
        style={{ ...props.tokens, "border-color": "var(--color-border)" }}
        class="overflow-hidden rounded-sm border"
      >
        <SectionSample
          surface={props.surface}
          eyebrow={props.eyebrow}
          heading={props.heading}
          imageUrl={props.imageUrl}
          imageCrop={props.imageCrop}
          body={props.body}
          card={props.card}
          design={props.design}
          rule={props.rule}
          panel={props.panel}
          class="min-h-28"
        />
        <figcaption
          style={{ color: "var(--color-text-muted)", "background-color": props.surface }}
          class="font-body text-ui-xs tracking-ui-wider px-4 pb-2 text-center uppercase"
        >
          {props.label}
        </figcaption>
      </figure>
    </div>
  );
}

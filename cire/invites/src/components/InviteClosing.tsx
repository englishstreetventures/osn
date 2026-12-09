import { createSignal, Show } from "solid-js";

import { BackgroundProbe } from "./BackgroundProbe";
import {
  cropAspectRatio,
  cropBackgroundImageSetDeclaration,
  cropBackgroundStyle,
  type ImageCrop,
} from "./image-crop";
import { footerState } from "./invite-emptiness";
import { buildSrcSet, variantSrc } from "./invite-images";

/**
 * The tallest a closing band may be. `dvh`, not `vh`, so a phone's collapsing
 * URL bar doesn't leave it measured against a viewport that isn't there.
 *
 * Exported for the drift guard in the tests: it appears BOTH as a literal
 * inside {@link BAND_IMG_CLASS} (Tailwind's scanner reads source text — a
 * computed class emits no CSS at all) and as this value in the cropped path's
 * width `calc`, so the two have to be asserted equal rather than trusted.
 */
export const BAND_MAX_HEIGHT = "85dvh";

/**
 * The uncropped band: the full width its column allows, the source's own
 * proportions (`h-auto`), bounded by the screen. `object-cover` bites only when
 * that bound does, and crops centred — acceptable for an image the organiser
 * never framed.
 */
export const BAND_IMG_CLASS = "block h-auto max-h-[85dvh] w-full object-cover";

/**
 * The widest a CROPPED band may be, so the screen-height bound never becomes a
 * `max-height` clip: paired with `width: 100%` this is `min(100%, cap × aspect)`
 * — the column's full width at any ordinary landscape shape, a narrower centred
 * box only when the band would otherwise outgrow the screen.
 */
export function bandMaxWidth(aspect: number): string {
  return `calc(${BAND_MAX_HEIGHT} * ${aspect})`;
}

const BAND_WIDTH_VAR = "--invite-band-width";

/**
 * The band's cap above `2xl` (1536px), keyed by the content-cap token the pack
 * measures its events column with — so a change to the column moves the band
 * with it rather than leaving a third copy of the number behind.
 *
 * The class strings are LITERAL because Tailwind's scanner reads source text: a
 * computed class emits no CSS at all.
 */
export const BAND_CAP_CLASS = {
  "column-xl": "2xl:[--invite-band-width:var(--container-column-xl)]",
  "column-2xl": "2xl:[--invite-band-width:var(--container-column-2xl)]",
} as const;

/** A pack's events-column cap, as {@link BAND_CAP_CLASS} keys it. */
type BandCap = keyof typeof BAND_CAP_CLASS;

/**
 * The same caps in CSS pixels, for `sizes` — which has no access to a custom
 * property and so must restate the number. `InviteClosing.test.tsx` reads the
 * token block in `src/styles/global.css` and fails if either value drifts from
 * the token its class above points at.
 */
export const BAND_CAP_PX = {
  "column-xl": "640px",
  "column-2xl": "960px",
} as const satisfies Record<BandCap, string>;

const BAND_CAP_MIN_WIDTH = "1536px";

/**
 * How long the band takes to settle into or out of its cap. Only a live resize
 * across 1536px ever plays it; a guest who loads at a wide width sees the
 * capped band already in place. Slower than `--dur-slow`, which is sized for
 * controls and panels, so it keeps its own time, scaled like every cire
 * duration. The global `prefers-reduced-motion` clamp in `src/styles/global.css`
 * overrides this to 0.01ms.
 */
export const BAND_WIDTH_TRANSITION_CLASS =
  "transition-[max-width] duration-[calc(500ms*var(--motion-scale))] ease-out";

const LEGACY_CROP_ASPECT = 16 / 9;

interface InviteClosingProps {
  /**
   * The closing section's visibility switch, from the claim response. Off ⇒
   * render nothing even with content. Absent (an API older than the switch)
   * reads as on.
   */
  visible?: boolean | null;
  /** The couple's closing note. Blank/whitespace-only ⇒ no note. */
  message?: string | null;
  /**
   * The closing image's URL *path* as the API reports it, or null for none. The
   * component prepends `apiUrl` — callers pass the payload value unchanged.
   */
  imageUrl?: string | null;
  /** Crop rectangle the organiser framed the closing image with, if any. */
  imageCrop?: ImageCrop | null;
  /** cire-api origin the image path is resolved against. */
  apiUrl: string;
  /**
   * The pack's events-column width, which the band is capped to above 1536px.
   * Omitted ⇒ the band runs edge to edge at every width.
   */
  bandCap?: BandCap;
  /**
   * Validated CSS-variable map for this section's surface — the WELCOME
   * section's vars (`sectionVars(theme, "welcome")`), since this section
   * deliberately shares that tone rather than carrying one of its own.
   */
  themeVars?: Record<string, string>;
}

/**
 * The invite's CLOSING SECTION — the couple's own sign-off: an optional
 * EDGE-TO-EDGE image over an optional closing note ("Looking forward to
 * celebrating with you", "No boxed gifts please").
 *
 * This is a SECTION OF THE INVITE, not part of the site footer:
 *   - `GuestFooter.astro` is site-wide chrome — the couple's names plus the
 *     legal links + privacy control, drawn by `@cire/ui`'s footer. It renders
 *     on EVERY document (invite, gift page, /privacy, /terms, 404) and must
 *     always be there: the privacy notice is linked wherever guest data is
 *     collected.
 *   - This is invite content, rendered by `InvitePage` as the last thing above
 *     that footer, and — like the events list — only AFTER the guest has
 *     claimed their code, because it is addressed to the invited household.
 *
 * That gate is enforced at the API, not here: `GET /api/invite/:slug` is
 * unauthenticated, so it REDACTS the closing section, and the content is
 * delivered in the claim response instead (`ClaimResult.closing`). The motif's
 * bytes are likewise session-gated and served `Cache-Control: private`. This
 * component therefore receives nothing at all until a code is entered — the
 * render gate and the data gate are the same gate.
 *
 * Like the hero and Our Story it is a conditional segment: switched off, or
 * with neither a note nor an image, it renders NOTHING — no empty surface, no
 * stray band above the footer.
 *
 * IMAGE SHAPE — the image is a band spanning the viewport edge to edge, with the
 * note (when there is one) reading below it on the section surface. The section
 * carries no horizontal padding of its own; the note's block does, because the
 * band has to reach past it.
 *
 * Above 1536px the band stops growing and centres on its pack's events column
 * ({@link InviteClosingProps.bandCap}): edge to edge on a 2560px display makes
 * the sign-off several times larger than the event cards it closes, which reads
 * as a banner rather than as the couple's last word. Below that width it is
 * still edge to edge, and a live resize across the boundary eases between the
 * two ({@link BAND_WIDTH_TRANSITION_CLASS}).
 *
 * THE CROP DECIDES THE SHAPE. Full width, and then the HEIGHT follows what the
 * organiser framed: the box takes the crop's true pixel aspect and renders the
 * cropped region exactly (`cropBackgroundStyle`, the story photo's technique),
 * so an organiser who crops a 3∶1 panorama gets a 3∶1 panorama and one who crops
 * a 4∶3 scene gets a 4∶3 scene. What you frame is what publishes, and the
 * builder's preview shows it.
 *
 * With no crop saved, the image keeps its NATURAL aspect (`h-auto`) — nothing
 * is chosen, so nothing is cut.
 *
 * THE HEIGHT BOUND, and why it bounds the WIDTH. A band may not grow taller
 * than {@link BAND_MAX_HEIGHT}. On the cropped path that bound is applied to
 * the box's WIDTH (`min(100%, max-height × aspect)`, centred) and NEVER as a
 * `max-height` clip, which would render only a top-anchored crop's TOP strip.
 * So an extreme portrait crop stops being edge-to-edge — it becomes a centred
 * column at the widest size that fits a screen — but is still shown WHOLE and
 * exact. The plain `<img>` path keeps a `max-h` + `object-cover`, which
 * genuinely does crop centred, and applies only to an image nobody framed.
 *
 * SURFACE — it deliberately has NO tone setting of its own. It paints whatever
 * the organiser chose for the "Code Entry & Welcome" section (`themeVars`,
 * supplied by the caller as `sectionVars(theme, "welcome")`): the welcome
 * greeting and this closing note are the couple's two direct addresses to their
 * guests, so they read as a matched pair, and the builder gains no extra knob.
 *
 * NAMING — storage and the wire say `footer_*` / `footer` (the invite's footer
 * section, and the image slot's R2 namespace + public URL segment), while the
 * organiser-facing label is "Closing Section". Deliberate, not drift: showing an
 * organiser "footer" next to a page that also has a legal footer would be
 * ambiguous about which one they are editing.
 *
 * @see wiki/decisions/closing-band-width-bound-over-height-clip.md — why the
 * crop decides the shape here but not in the hero, and why the height bound is
 * applied to the width.
 */
export function InviteClosing(props: InviteClosingProps) {
  const [failedPath, setFailedPath] = createSignal<string | null>(null);
  const imagePath = () =>
    props.imageUrl && props.imageUrl !== failedPath() ? props.imageUrl : null;
  const fail = () => setFailedPath(props.imageUrl ?? null);

  const show = () =>
    footerState(props.visible, { message: props.message, imageUrl: imagePath() }) === "shown";

  const note = () => props.message?.trim() ?? "";

  const imageSrc = () => {
    const path = imagePath();
    return path ? `${props.apiUrl}${path}` : null;
  };

  const wideCropStyle = () => {
    const url = imageSrc();
    return url ? cropBackgroundStyle(variantSrc(url, "hero"), props.imageCrop) : null;
  };

  const narrowCropStyle = () => {
    const url = imageSrc();
    if (!url) return null;
    const bg = cropBackgroundImageSetDeclaration(
      variantSrc(url, "card"),
      variantSrc(url, "hero"),
      props.imageCrop,
    );
    if (!bg) return null;
    const aspect = bandAspect();
    return `${bg}aspect-ratio:${aspect};max-width:${bandMaxWidth(aspect)};`;
  };

  const bandAspect = () => cropAspectRatio(props.imageCrop, LEGACY_CROP_ASPECT);

  const intrinsicSize = () =>
    imageSrc() ? `auto calc(var(${BAND_WIDTH_VAR}) / ${bandAspect()} + 24rem)` : "auto 24rem";

  const capClass = () => (props.bandCap ? BAND_CAP_CLASS[props.bandCap] : "");
  const bandSizes = () =>
    props.bandCap
      ? `(min-width: ${BAND_CAP_MIN_WIDTH}) ${BAND_CAP_PX[props.bandCap]}, 100vw`
      : "100vw";

  return (
    <Show when={show()}>
      <section
        data-invite-closing
        class={`text-center [--invite-band-width:100vw] [content-visibility:auto] ${capClass()}`.trim()}
        style={{
          ...props.themeVars,
          "background-color": "var(--invite-section-bg)",
          "contain-intrinsic-size": intrinsicSize(),
        }}
      >
        <Show when={imageSrc()}>
          {(url) => (
            <div
              class={`mx-auto w-full ${BAND_WIDTH_TRANSITION_CLASS}`}
              style={{ "max-width": `var(${BAND_WIDTH_VAR})` }}
            >
              <Show
                when={wideCropStyle()}
                fallback={
                  <img
                    src={variantSrc(url(), "card")}
                    srcset={buildSrcSet(url(), ["card", "hero"])}
                    sizes={bandSizes()}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    class={BAND_IMG_CLASS}
                    onError={fail}
                    style={{ "aspect-ratio": `auto ${LEGACY_CROP_ASPECT}` }}
                  />
                }
              >
                {(style) => (
                  <>
                    <div
                      aria-hidden="true"
                      class="relative mx-auto block w-full md:hidden"
                      style={narrowCropStyle() ?? undefined}
                    >
                      <BackgroundProbe
                        src={variantSrc(url(), "card")}
                        srcset={`${variantSrc(url(), "card")} 1x, ${variantSrc(url(), "hero")} 2x`}
                        onError={fail}
                      />
                    </div>
                    <div
                      aria-hidden="true"
                      class="relative mx-auto hidden w-full md:block"
                      style={{
                        ...style(),
                        "aspect-ratio": String(bandAspect()),
                        "max-width": bandMaxWidth(bandAspect()),
                      }}
                    >
                      <BackgroundProbe src={variantSrc(url(), "hero")} onError={fail} />
                    </div>
                  </>
                )}
              </Show>
            </div>
          )}
        </Show>
        <Show when={note()}>
          <div class="px-6 py-16 md:px-8 md:py-20">
            <p
              class="font-body text-text max-w-ui-md leading-ui-normal mx-auto text-[clamp(1rem,2vw,1.125rem)] break-words whitespace-pre-line italic"
              data-has-image={imageSrc() ? "true" : "false"}
            >
              {note()}
            </p>
          </div>
        </Show>
      </section>
    </Show>
  );
}

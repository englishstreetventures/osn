import { Z_CLASS } from "../lib/z-index";
import { createFirstScroll } from "./first-scroll";

const ALIGN = {
  center: "inset-x-0 justify-center",
  end: "right-6",
} as const;

type HeroScrollCueAlign = keyof typeof ALIGN;

interface HeroScrollCueProps {
  align?: HeroScrollCueAlign;
}

/**
 * A small gold chevron at the foot of the invite's full-screen hero, telling
 * the guest the page carries on below. Render it as the last child of the
 * hero `<section>`, which must be `relative`.
 *
 * It is a hint, not a control: `aria-hidden`, and `pointer-events-none` so a
 * tap goes to the hero beneath it. It fades in a beat after the title, drifts
 * down and back twice and rests (`animate-scroll-cue`, `styles/global.css`;
 * the motion lasts under five seconds). The guest's first scroll fades it out
 * for good; scrolling back to the top does not bring it back. Under reduced
 * motion the global clamp lands it at once, still.
 *
 * It takes the bottom 1.875rem of the hero (a 1rem offset under a 0.875rem
 * glyph; the drift moves it down, never up). A pack's hero keeps at least
 * 2.5rem of bottom padding beneath its title, so the two never meet.
 */
export function HeroScrollCue(props: HeroScrollCueProps) {
  const scrolled = createFirstScroll();

  return (
    <div
      aria-hidden="true"
      data-scroll-cue={scrolled() ? "hidden" : "shown"}
      class={`pointer-events-none absolute bottom-4 flex ${Z_CLASS.HERO_CUE} transition-opacity duration-[calc(500ms*var(--motion-scale))] ${ALIGN[props.align ?? "center"]} ${scrolled() ? "opacity-0" : "opacity-100"}`}
    >
      <svg
        viewBox="0 0 28 14"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="text-gold-ink animate-scroll-cue block h-3.5 w-7"
        style={scrolled() ? { "animation-play-state": "paused" } : undefined}
      >
        <path d="M2 2 14 12 26 2" />
      </svg>
    </div>
  );
}

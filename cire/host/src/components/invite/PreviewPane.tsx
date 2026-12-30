import { FRAMES } from "@cire/invite-frames";
import type { SectionState } from "@cire/theme";
import { createSignal, onSettled, Show } from "solid-js";

import type { ImageCrop } from "../../lib/image-crop";
import { frameLayout } from "./frame-layout";
import { DEFAULTS, faqSampleBody, sampleCopy, type ThemeSection } from "./model";
import { DeviceToggle, HeroSample, type PreviewDevice, SectionSample } from "./previews";

const PAIR_PX = 680;
const MINIATURE_PX = 384;
const PHONE_ZOOM = 1.35;
const PHONE_ROOM_PX = 290;
const MOST_ZOOM = 2.1;

export interface PreviewPaneProps {
  tokens: Record<string, string>;
  toneSurface: (section: ThemeSection) => string;
  /** The wedding's frame pack id (`classic` / `gala` / `atelier` / …). */
  frame: string;
  hero: {
    state: SectionState;
    imageUrl: string | null;
    crop: ImageCrop | null;
    cropMobile: ImageCrop | null;
    title: string;
    heroBlur: number;
    backdropOpacity: number;
    backdropBlur: number;
  };
  story: { state: SectionState; eyebrow: string; heading: string; body: string };
  welcome: { message: string };
  events: { eyebrow: string; heading: string };
  /** The FAQ's state and its questions, in order. */
  faq: { state: SectionState; questions: string[] };
  closing: {
    state: SectionState;
    message: string;
    imageUrl: string | null;
    imageCrop: ImageCrop | null;
  };
  /** The room the preview has, in px. Left out, one device is drawn at its own size. */
  width?: number;
}

export default function PreviewPane(props: PreviewPaneProps) {
  const [chosen, setChosen] = createSignal<PreviewDevice>("desktop");
  const both = () => (props.width ?? 0) >= PAIR_PX;
  const zoomOf = (device: PreviewDevice) => {
    if (device === "phone") return both() ? PHONE_ZOOM : 1;
    const room = (props.width ?? 0) - (both() ? PHONE_ROOM_PX : 0);
    return Math.min(MOST_ZOOM, Math.max(1, room / MINIATURE_PX));
  };
  const layout = () => frameLayout(props.frame);
  const frameName = () => FRAMES.find((f) => f.id === props.frame)?.name ?? props.frame;
  const heroCrop = (device: PreviewDevice) =>
    device === "phone" ? (props.hero.cropMobile ?? props.hero.crop) : props.hero.crop;

  const hiddenStrip = (label: string, state: SectionState) => (
    <div
      data-hidden-strip={state}
      class="text-ui-xs tracking-ui-wider p-2 text-center uppercase"
      style={{ color: "var(--color-text-muted)", "background-color": "var(--color-bg)" }}
    >
      {label} — {state === "off" ? "switched off" : "hidden until it has content"}
    </div>
  );

  const miniature = (device: () => PreviewDevice, name: string) => (
    <figure
      aria-label={name}
      style={{
        ...props.tokens,
        "border-color": "var(--color-border)",
        zoom: String(zoomOf(device())),
      }}
      class={["overflow-hidden rounded-sm border", { "mx-auto w-48": device() === "phone" }]}
    >
      <Show when={props.hero.state === "shown"} fallback={hiddenStrip("Hero", props.hero.state)}>
        <HeroSample
          imageUrl={props.hero.imageUrl}
          crop={heroCrop(device())}
          title={props.hero.title}
          heroBlur={props.hero.heroBlur}
          backdropOpacity={props.hero.backdropOpacity}
          backdropBlur={props.hero.backdropBlur}
          surface={props.toneSurface("hero")}
          frame={props.frame}
          class={device() === "phone" ? "h-64" : "h-36"}
        />
      </Show>
      <Show
        when={props.story.state === "shown"}
        fallback={hiddenStrip("Our Story", props.story.state)}
      >
        <SectionSample
          surface={props.toneSurface("story")}
          frame={props.frame}
          eyebrow={sampleCopy(props.story.eyebrow, DEFAULTS.storyEyebrow, 40)}
          heading={sampleCopy(props.story.heading, DEFAULTS.storyHeading, 60)}
          body={sampleCopy(props.story.body, DEFAULTS.storyBody)}
        />
      </Show>
      <SectionSample
        surface={props.toneSurface("welcome")}
        frame={props.frame}
        panel={layout().welcome !== "band"}
        eyebrow="Your Invitation"
        heading="Enter your code"
        body={sampleCopy(props.welcome.message, DEFAULTS.welcomeMessage)}
      />
      <SectionSample
        surface={props.toneSurface("details")}
        frame={props.frame}
        rule={layout().eventsRule}
        eyebrow={sampleCopy(props.events.eyebrow, DEFAULTS.detailsEyebrow, 40)}
        heading={sampleCopy(props.events.heading, DEFAULTS.detailsHeading, 60)}
        body="Your events, from the spreadsheet import."
        card={{ name: "Ceremony", meta: "Saturday, 4pm · St Mary's" }}
      />
      <Show when={props.faq.state === "shown"} fallback={hiddenStrip("FAQ", props.faq.state)}>
        <SectionSample
          surface={props.toneSurface("details")}
          frame={props.frame}
          eyebrow={DEFAULTS.faqEyebrow}
          heading={DEFAULTS.faqHeading}
          body={faqSampleBody(props.faq.questions)}
        />
      </Show>
      <Show
        when={props.closing.state === "shown"}
        fallback={hiddenStrip("Closing", props.closing.state)}
      >
        <SectionSample
          surface={props.toneSurface("welcome")}
          frame={props.frame}
          imageUrl={props.closing.imageUrl}
          imageCrop={props.closing.imageCrop}
          body={
            props.closing.message.trim().length > 0
              ? sampleCopy(props.closing.message, "")
              : "Your closing note appears here."
          }
        />
      </Show>
    </figure>
  );

  return (
    <div class="flex flex-col gap-2">
      <span class="flex items-center justify-between gap-2 max-[20rem]:flex-wrap">
        <span class="font-body text-text-muted text-ui-sm">Live invite preview</span>
        <Show when={!both()}>
          <DeviceToggle value={chosen()} onChange={setChosen} />
        </Show>
      </span>
      <span
        data-testid="preview-frame"
        class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase"
      >
        {frameName()} frame
      </span>
      <Show when={both()} fallback={miniature(chosen, "Invite preview")}>
        <div class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-6">
          {miniature(() => "desktop", "Invite preview, desktop")}
          {miniature(() => "phone", "Invite preview, phone")}
        </div>
      </Show>
      <p class="font-body text-text-muted text-ui-xs italic">
        A miniature of the guest invite, updating as you edit — colours, fonts and copy are exact;
        spacing is compressed.
      </p>
    </div>
  );
}

/**
 * The preview beside the builder's form. It is measured from outside the box it
 * scrolls in, so a scrollbar that comes or goes cannot change how it is laid out.
 */
export function PreviewColumn(props: PreviewPaneProps) {
  let column!: HTMLElement;
  const [width, setWidth] = createSignal(0);
  onSettled(() => {
    setWidth(column.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(column);
    return () => observer.disconnect();
  });
  return (
    <aside
      ref={(el) => (column = el)}
      class="hidden min-w-0 @4xl/builder:block @4xl/builder:w-80 @4xl/builder:shrink-0 @6xl/builder:w-auto @6xl/builder:shrink @6xl/builder:grow-13 @6xl/builder:basis-0"
    >
      <div class="sticky top-[calc(var(--chrome-h)+var(--bar-h,0px)+1.5rem)] max-h-[calc(100svh-var(--chrome-h)-var(--bar-h,0px)-var(--save-bar-h,0px)-1.5rem)] overflow-y-auto">
        <PreviewPane {...props} width={width()} />
      </div>
    </aside>
  );
}

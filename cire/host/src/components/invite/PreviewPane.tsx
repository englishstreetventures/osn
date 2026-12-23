import type { SectionState } from "@cire/theme";
import { createSignal, Show } from "solid-js";

import type { ImageCrop } from "../../lib/image-crop";
import { FrameNote, type FrameTrouble } from "./FrameNote";
import type { ShownFrame } from "./frames/load";
import { DEFAULTS, faqSampleBody, frameName, sampleCopy, type ThemeSection } from "./model";
import { DeviceToggle, HeroSample, type PreviewDevice, SectionSample } from "./previews";

export interface PreviewPaneProps {
  tokens: Record<string, string>;
  toneSurface: (section: ThemeSection) => string;
  /** The frame drawn: its shape, and the id its name comes from. */
  frame: ShownFrame;
  /** Set when that is not the wedding's own frame, because its file is late or failed. */
  trouble?: FrameTrouble;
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
}

export default function PreviewPane(props: PreviewPaneProps) {
  const [device, setDevice] = createSignal<PreviewDevice>("desktop");
  const heroCrop = () =>
    device() === "phone" ? (props.hero.cropMobile ?? props.hero.crop) : props.hero.crop;

  const hiddenStrip = (label: string, state: SectionState) => (
    <div
      data-hidden-strip={state}
      class="text-ui-xs tracking-ui-wider p-2 text-center uppercase"
      style={{ color: "var(--color-text-muted)", "background-color": "var(--color-bg)" }}
    >
      {label} — {state === "off" ? "switched off" : "hidden until it has content"}
    </div>
  );

  return (
    <div class="flex flex-col gap-2">
      <span class="flex items-center justify-between gap-2">
        <span class="font-body text-text-muted text-ui-sm">Live invite preview</span>
        <DeviceToggle value={device()} onChange={setDevice} />
      </span>
      <span
        data-testid="preview-frame"
        class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase"
      >
        {frameName(props.frame.id)} frame
      </span>
      <FrameNote trouble={props.trouble} />
      <figure
        aria-label="Invite preview"
        style={{ ...props.tokens, "border-color": "var(--color-border)" }}
        class={["overflow-hidden rounded-sm border", { "mx-auto w-48": device() === "phone" }]}
      >
        <Show when={props.hero.state === "shown"} fallback={hiddenStrip("Hero", props.hero.state)}>
          <HeroSample
            imageUrl={props.hero.imageUrl}
            crop={heroCrop()}
            title={props.hero.title}
            heroBlur={props.hero.heroBlur}
            backdropOpacity={props.hero.backdropOpacity}
            backdropBlur={props.hero.backdropBlur}
            surface={props.toneSurface("hero")}
            frame={props.frame.preview}
            class={device() === "phone" ? "h-64" : "h-36"}
          />
        </Show>
        <Show
          when={props.story.state === "shown"}
          fallback={hiddenStrip("Our Story", props.story.state)}
        >
          <SectionSample
            surface={props.toneSurface("story")}
            frame={props.frame.preview}
            eyebrow={sampleCopy(props.story.eyebrow, DEFAULTS.storyEyebrow, 40)}
            heading={sampleCopy(props.story.heading, DEFAULTS.storyHeading, 60)}
            body={sampleCopy(props.story.body, DEFAULTS.storyBody)}
          />
        </Show>
        <SectionSample
          surface={props.toneSurface("welcome")}
          frame={props.frame.preview}
          panel
          eyebrow="Your Invitation"
          heading="Enter your code"
          body={sampleCopy(props.welcome.message, DEFAULTS.welcomeMessage)}
        />
        <SectionSample
          surface={props.toneSurface("details")}
          frame={props.frame.preview}
          rule
          eyebrow={sampleCopy(props.events.eyebrow, DEFAULTS.detailsEyebrow, 40)}
          heading={sampleCopy(props.events.heading, DEFAULTS.detailsHeading, 60)}
          body="Your events, from the spreadsheet import."
          card={{ name: "Ceremony", meta: "Saturday, 4pm · St Mary's" }}
        />
        <Show when={props.faq.state === "shown"} fallback={hiddenStrip("FAQ", props.faq.state)}>
          <SectionSample
            surface={props.toneSurface("details")}
            frame={props.frame.preview}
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
            frame={props.frame.preview}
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
      <p class="font-body text-text-muted text-ui-xs italic">
        A miniature of the guest invite, updating as you edit — colours, fonts and copy are exact;
        spacing is compressed.
      </p>
    </div>
  );
}

import { DESIGNS } from "@cire/invite-designs";
import type { SectionState } from "@cire/theme";
import { createSignal, Show } from "solid-js";

import type { ImageCrop } from "../../lib/image-crop";
import { designLayout } from "./design-layout";
import { DEFAULTS, faqSampleBody, sampleCopy, type ThemeSection } from "./model";
import { DeviceToggle, HeroSample, type PreviewDevice, SectionSample } from "./previews";

export interface PreviewPaneProps {
  tokens: Record<string, string>;
  toneSurface: (section: ThemeSection) => string;
  /** The wedding's design pack id (`classic` / `gala` / …). */
  design: string;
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
  const layout = () => designLayout(props.design);
  const designName = () => DESIGNS.find((d) => d.id === props.design)?.name ?? props.design;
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
        data-testid="preview-design"
        class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase"
      >
        {designName()} design
      </span>
      <figure
        aria-label="Invite preview"
        style={{ ...props.tokens, "border-color": "var(--color-border)" }}
        class="overflow-hidden rounded-sm border"
        classList={{ "mx-auto w-48": device() === "phone" }}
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
            design={props.design}
            class={device() === "phone" ? "h-64" : "h-36"}
          />
        </Show>
        <Show
          when={props.story.state === "shown"}
          fallback={hiddenStrip("Our Story", props.story.state)}
        >
          <SectionSample
            surface={props.toneSurface("story")}
            design={props.design}
            eyebrow={sampleCopy(props.story.eyebrow, DEFAULTS.storyEyebrow, 40)}
            heading={sampleCopy(props.story.heading, DEFAULTS.storyHeading, 60)}
            body={sampleCopy(props.story.body, DEFAULTS.storyBody)}
          />
        </Show>
        <SectionSample
          surface={props.toneSurface("welcome")}
          design={props.design}
          panel={layout().welcome === "panel"}
          eyebrow="Your Invitation"
          heading="Enter your code"
          body={sampleCopy(props.welcome.message, DEFAULTS.welcomeMessage)}
        />
        <SectionSample
          surface={props.toneSurface("details")}
          design={props.design}
          rule={layout().eventsRule}
          eyebrow={sampleCopy(props.events.eyebrow, DEFAULTS.detailsEyebrow, 40)}
          heading={sampleCopy(props.events.heading, DEFAULTS.detailsHeading, 60)}
          body="Your events, from the spreadsheet import."
          card={{ name: "Ceremony", meta: "Saturday, 4pm · St Mary's" }}
        />
        <Show when={props.faq.state === "shown"} fallback={hiddenStrip("FAQ", props.faq.state)}>
          <SectionSample
            surface={props.toneSurface("details")}
            design={props.design}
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
            design={props.design}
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

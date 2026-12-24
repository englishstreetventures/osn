import { EnquiryDetailsBox } from "@cire/ui/enquiry-details";
import type { JSX } from "@solidjs/web";
import { type ComponentProps, For } from "solid-js";

import type { Story, StoryArgs } from "../../lab/types.ts";
import { Eyebrow } from "../design-system/chrome.tsx";
import { type CireTheme, cireStyle } from "./cire-mapping.ts";

export const meta = { title: "cire/ui/EnquiryDetails", layout: "padded" as const };

function CirePanel(props: { theme: CireTheme; children: JSX.Element }) {
  return (
    <div
      class="rounded-ui-lg border-ui-hairline bg-ui-ground text-ui-ink flex min-w-0 flex-1 basis-80 flex-col gap-5 border p-5"
      style={cireStyle(props.theme)}
    >
      <Eyebrow>cire · {props.theme}</Eyebrow>
      {props.children}
    </div>
  );
}

function BothRamps(props: { children: () => JSX.Element }) {
  return (
    <div class="flex flex-wrap items-start gap-6">
      <For each={["dark", "light"] as const}>
        {(theme) => <CirePanel theme={theme}>{props.children()}</CirePanel>}
      </For>
    </div>
  );
}

const ALWAYS = "Your message, your wedding's name, its currency and the service always go.";

/** The composer before anything is chosen: no rows, only what always goes. */
export const NothingChosen = () => (
  <BothRamps>
    {() => (
      <EnquiryDetailsBox title="What this vendor will get" details={{}} nested>
        <p class="text-ui-xs text-ui-ink-secondary">{ALWAYS}</p>
      </EnquiryDetailsBox>
    )}
  </BothRamps>
);

/** One date without its event's name, and nothing else: a detail left out has no row. */
export const DateAlone = () => (
  <BothRamps>
    {() => (
      <EnquiryDetailsBox
        title="From the couple"
        details={{ events: [{ date: "2027-03-06" }] }}
        nested
      />
    )}
  </BothRamps>
);

/** Every detail on a bare page, with an event's name that has no space to break at. */
export const Everything = () => (
  <BothRamps>
    {() => (
      <EnquiryDetailsBox
        title="Sent with your enquiry"
        details={{
          events: [
            { date: "2027-03-06", name: "Garden Ceremony" },
            { date: "2027-03-07", name: "Sangeetandmehndi".repeat(6) },
            { date: "2027-03-08" },
          ],
          area: "Southern Highlands",
          guestCount: 1200,
        }}
      />
    )}
  </BothRamps>
);

type Details = ComponentProps<typeof EnquiryDetailsBox>["details"];

interface DetailsArgs extends StoryArgs {
  eventName: string;
  area: string;
  guests: number;
}

/** Empty a control to leave its detail out. */
export const Playground: Story<DetailsArgs> = {
  args: { eventName: "Garden Ceremony", area: "Southern Highlands", guests: 140 },
  render: (args) => {
    const details = (): Details => ({
      events: [{ date: "2027-03-06", name: args.eventName }],
      area: args.area,
      guestCount: args.guests > 0 ? args.guests : undefined,
    });
    return (
      <BothRamps>
        {() => <EnquiryDetailsBox title="From the couple" details={details()} />}
      </BothRamps>
    );
  },
};

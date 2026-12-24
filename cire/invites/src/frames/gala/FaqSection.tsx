import Eyebrow from "@cire/ui/eyebrow";

import { FAQ_EYEBROW, FAQ_HEADING, FAQ_HEADING_ID, FaqList } from "../../components/InviteFaq";
import type { FaqEntry } from "../../components/types";

export function FaqSection(props: {
  entries: readonly FaqEntry[];
  themeVars?: Record<string, string>;
}) {
  return (
    <section
      data-invite-faq
      aria-labelledby={FAQ_HEADING_ID}
      class="border-border border-b px-6 py-16 max-[20rem]:px-4 md:px-10 md:py-20"
      style={{ ...props.themeVars, "background-color": "var(--invite-section-bg)" }}
    >
      <div class="max-w-column-4xl mx-auto">
        <div class="max-w-column-2xl text-left">
          <Eyebrow class="mb-3">{FAQ_EYEBROW}</Eyebrow>
          <h2
            id={FAQ_HEADING_ID}
            class="font-display text-text leading-ui-none mb-5 text-[calc(min(clamp(1.75rem,4vw,2.5rem),15vw)*var(--invite-heading-scale,1))] [font-weight:var(--invite-heading-weight,300)] [font-style:var(--invite-heading-style,normal)]"
          >
            {FAQ_HEADING}
          </h2>
          <hr class="border-border mb-2 h-0 w-full border-t" aria-hidden="true" />
          <FaqList entries={props.entries} />
        </div>
      </div>
    </section>
  );
}

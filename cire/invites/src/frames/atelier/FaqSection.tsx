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
      class="border-border border-b px-6 py-16 max-[20rem]:px-4 md:px-10 md:py-24"
      style={{ ...props.themeVars, "background-color": "var(--invite-section-bg)" }}
    >
      <div class="max-w-column-2xl mx-auto text-center">
        <div class="mb-3 flex items-center justify-center gap-3">
          <span class="bg-border h-px w-8 shrink-0" aria-hidden="true" />
          <Eyebrow>{FAQ_EYEBROW}</Eyebrow>
          <span class="bg-border h-px w-8 shrink-0" aria-hidden="true" />
        </div>
        <h2
          id={FAQ_HEADING_ID}
          class="font-display text-text leading-ui-none mb-8 text-[calc(min(clamp(2rem,5vw,3rem),15vw)*var(--invite-heading-scale,1))] [font-weight:var(--invite-heading-weight,300)] [font-style:var(--invite-heading-style,normal)]"
        >
          {FAQ_HEADING}
        </h2>
        <div class="border-border rounded-ui-lg border px-6 py-2 max-[20rem]:px-4 md:px-8">
          <FaqList entries={props.entries} />
        </div>
      </div>
    </section>
  );
}

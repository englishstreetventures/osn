import type { LoginPanelClasses } from "../../components/LoginSection";

/**
 * Gala's claim and welcome panel: an inset bordered card, centred on phones and
 * flush with the page's left gutter from `md` up.
 */
export const LOGIN_PANEL = {
  section: "px-6 py-16 max-[20rem]:px-4 md:px-10 md:py-20",
  column: "max-w-column-4xl mx-auto",
  card: "border-border rounded-ui-lg max-w-column-xs mx-auto border px-7 py-10 md:mx-0",
  headingSize: "text-[calc(min(clamp(1.5rem,4vw,2rem),15vw)*var(--invite-heading-scale,1))]",
  greeting: "text-gold-ink",
  form: "",
  measure: "",
  line: "",
  box: "rounded-sm",
} as const satisfies LoginPanelClasses;

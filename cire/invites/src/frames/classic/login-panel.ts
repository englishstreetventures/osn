import type { LoginPanelClasses } from "../../components/LoginSection";

/**
 * Classic's claim and welcome panel: a full-bleed section on a centred column.
 */
export const LOGIN_PANEL = {
  section: "border-border border-b px-6 py-16 max-[20rem]:px-4 md:px-8 md:py-20",
  column: "max-w-column-lg md:max-w-column-xl mx-auto text-center",
  card: null,
  headingSize: "text-[calc(min(clamp(2rem,5vw,3rem),15vw)*var(--invite-heading-scale,1))]",
  greeting: "text-gold",
  form: "max-w-column-2xs mx-auto",
  measure: "max-w-column-sm mx-auto",
  line: "flex justify-center text-left",
  box: "rounded-ui-lg",
} as const satisfies LoginPanelClasses;

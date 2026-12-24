import type { LoginPanelClasses } from "../../components/LoginSection";

/**
 * Atelier's claim and welcome panel: a centred, double-bordered stationery card on
 * the page ground.
 */
export const LOGIN_PANEL = {
  section: "px-6 py-16 max-[20rem]:px-4 md:px-10 md:py-20",
  column: "max-w-column-lg mx-auto text-center",
  card: "border-border rounded-ui-lg mx-auto border px-7 py-10 shadow-[inset_0_0_0_5px_var(--invite-section-bg),inset_0_0_0_6px_var(--color-border)] md:px-10 md:py-12",
  headingSize: "text-[calc(min(clamp(2rem,5vw,2.75rem),15vw)*var(--invite-heading-scale,1))]",
  greeting: "text-gold-ink",
  form: "max-w-column-2xs mx-auto",
  measure: "max-w-column-sm mx-auto",
  line: "flex justify-center text-left",
  box: "rounded-sm",
} as const satisfies LoginPanelClasses;

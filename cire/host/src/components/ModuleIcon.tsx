import { dynamic } from "@solidjs/web";

import type { LucideIcon } from "./lucide-icon";

/** One navigation icon, drawn at the portal's single icon size. Every surface
 *  that marks a module — the rail, the sheet, the command palette, Overview's
 *  agenda — renders through this, so `--size-icon` and the stroke weight are
 *  set in one place rather than at each call site.
 *
 *  Always decoration: the row's own text carries the meaning, so the icon is
 *  hidden from assistive tech. Colour comes from the surrounding text
 *  (`currentColor`), so a caller tints it with a text utility on `class`. A
 *  contrast theme leaves an SVG the tint set on it, so there it takes the
 *  colour of the text around it. */
export default function ModuleIcon(props: { icon: LucideIcon; class?: string }) {
  const Icon = dynamic(() => props.icon);
  return (
    <Icon
      aria-hidden="true"
      strokeWidth={1.75}
      class={`size-icon shrink-0 forced-colors:text-current ${props.class ?? ""}`}
    />
  );
}

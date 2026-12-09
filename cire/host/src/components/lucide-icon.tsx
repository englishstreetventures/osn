import { dynamic, type JSX } from "@solidjs/web";
import type { IconNode } from "lucide";
import { omit } from "solid-js";

/** What an icon takes: any `<svg>` attribute, plus lucide's three shorthands.
 *  `class` is a string, merged after lucide's own classes. */
export type IconProps = Omit<JSX.SvgSVGAttributes<SVGSVGElement>, "class"> & {
  class?: string;
  /** Width and height, in pixels or any length; 24 when unset. */
  size?: number | string;
  /** The stroke colour; `currentColor` when unset. */
  color?: string;
  /** 2 when unset. */
  strokeWidth?: number | string;
};

export type LucideIcon = (props: IconProps) => JSX.Element;

/** Each class once, in the order first given. */
function classes(...parts: (string | undefined)[]): string {
  const tokens = new Set<string>();
  for (const part of parts) {
    for (const token of part?.split(/\s+/) ?? []) if (token) tokens.add(token);
  }
  return [...tokens].join(" ");
}

/** True when the caller names the icon to assistive tech: an `aria-*`, `role`
 *  or `title` with a value. Otherwise the icon is decoration and hidden. */
function named(attrs: IconProps): boolean {
  return Object.entries(attrs).some(
    ([key, value]) =>
      (key.startsWith("aria-") || key === "role" || key === "title") && value != null,
  );
}

/**
 * A Solid component for one of `lucide`'s icon nodes. It draws the `<svg>`
 * `lucide-solid` 1.77.0 drew for the same props: lucide's default attributes,
 * the classes `lucide lucide-<name> lucide-<alias>… lucide-icon` before the
 * caller's, `aria-hidden="true"` unless something names the icon, and the
 * caller's other attributes last, so they win. Children are never drawn; as in
 * `lucide-solid`, passing any only stops the icon being hidden.
 *
 * `name` and `aliases` are the icon's lucide names, which `lucide` keeps out of
 * its icon data; they only feed the class list.
 */
export function lucideIcon(
  name: string,
  node: IconNode,
  aliases: readonly string[] = [],
): LucideIcon {
  const own = classes(
    "lucide",
    `lucide-${name}`,
    ...aliases.map((a) => `lucide-${a}`),
    "lucide-icon",
  );
  const pieces = node.map(([tag, attrs]) => ({ Piece: dynamic(() => tag), attrs }));
  return (props) => {
    const rest = omit(props, "size", "color", "strokeWidth", "class", "children");
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={props.size ?? 24}
        height={props.size ?? 24}
        viewBox="0 0 24 24"
        fill="none"
        stroke={props.color ?? "currentColor"}
        stroke-width={props.strokeWidth ?? 2}
        stroke-linecap="round"
        stroke-linejoin="round"
        class={classes(own, props.class)}
        aria-hidden={props.children || named(rest) ? undefined : "true"}
        {...rest}
      >
        {pieces.map(({ Piece, attrs }) => (
          <Piece {...attrs} />
        ))}
      </svg>
    );
  };
}

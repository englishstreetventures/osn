const COLOR_INNER = "[\\d \\t,.%/+\\-a-zA-Z]*";

const COLOR_PATTERNS = [
  /^#[0-9a-fA-F]{3,8}$/,
  new RegExp(`^rgb\\(${COLOR_INNER}\\)$`),
  new RegExp(`^rgba\\(${COLOR_INNER}\\)$`),
  new RegExp(`^hsl\\(${COLOR_INNER}\\)$`),
  new RegExp(`^hsla\\(${COLOR_INNER}\\)$`),
  new RegExp(`^oklch\\(${COLOR_INNER}\\)$`),
];

export * from "./css-ramp";
export * from "@shared/color";
export * from "./palette";
export * from "./sections";
export * from "./typography";

export function isSafeCssColor(value: string): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 64) return false;
  return COLOR_PATTERNS.some((pattern) => pattern.test(trimmed));
}

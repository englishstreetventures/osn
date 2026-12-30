/** Markup that is safe to draw as it stands. Only {@link markup} makes it. */
export class Markup {
  constructor(readonly text: string) {}
}

const ENTITIES = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#39;"],
]);

/** Writes `text` so that a browser shows it as it is, in an element or in a quoted attribute. */
export const escapeHtml = (text: string): string =>
  text.replaceAll(/[&<>"']/g, (character) => ENTITIES.get(character) ?? character);

type Drawn = string | number | Markup | null | readonly Markup[];

const drawnAs = (value: Drawn): string => {
  if (value === null) return "";
  if (value instanceof Markup) return value.text;
  if (typeof value === "string" || typeof value === "number") return escapeHtml(String(value));
  return value.map(({ text }) => text).join("");
};

// WARNING: draw every page with this and join no markup by hand; it is the one place a customer's text is escaped. Do not name it html; the formatter rewrites such templates, and their spaces show in what a person wrote.
/** Draws markup. Each value that is not {@link Markup} itself goes through {@link escapeHtml}, and `null` draws nothing. */
export const markup = (parts: TemplateStringsArray, ...values: readonly Drawn[]): Markup =>
  new Markup(
    parts
      .map((part, place) => part + (place < values.length ? drawnAs(values[place] ?? null) : ""))
      .join(""),
  );

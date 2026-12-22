const NAME_PARAM = "name";

const UNWANTED = new RegExp(
  "[\\u0000-\\u0008\\u000e-\\u001f\\u007f-\\u009f" +
    "\\u202a-\\u202e\\u2066-\\u2069\\u200e\\u200f\\u061c" +
    "\\u00ad\\u180e\\u200b\\u2060-\\u2064\\ufeff\\ufff9-\\ufffb\\u{e0000}-\\u{e007f}\\p{Cs}]",
  "gu",
);

const SPACES = /\s+/gu;

/**
 * Text nobody here wrote, made fit for a name, or `null` when nothing is left.
 *
 * Stripped, then each run of whitespace made one space, then trimmed, then cut
 * to `maxLength` UTF-16 units — the unit cire-api's length check counts —
 * dropping a character rather than leaving half of one.
 */
export function tidyName(raw: string, maxLength: number): string | null {
  let name = "";
  for (const char of raw.replace(UNWANTED, "").replace(SPACES, " ").trim()) {
    if (name.length + char.length > maxLength) break;
    name += char;
  }
  name = name.trimEnd();
  return name.length > 0 ? name : null;
}

/** The name to prefill, by {@link tidyName}, or `null` when the query carries none worth using. */
export function readNamePrefill(search: string, maxLength: number): string | null {
  const raw = new URLSearchParams(search).get(NAME_PARAM);
  return raw === null ? null : tidyName(raw, maxLength);
}

/**
 * The URL without the name, everything else kept.
 *
 * Required, not tidiness: `OrganiserApp` rebuilds the URL as
 * `pathname + search + hash` on every hash write, so a name left in the query
 * would fill the form again on every reload and every later wedding.
 */
export function clearNamePrefill(url: URL): string {
  const next = new URL(url.href);
  next.searchParams.delete(NAME_PARAM);
  return `${next.pathname}${next.search}${next.hash}`;
}

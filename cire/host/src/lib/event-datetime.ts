export interface DateTimeParts {
  /** `YYYY-MM-DD` or "" when unset. */
  date: string;
  /** `HH:MM` or "" when unset. */
  time: string;
  /** `+HH:MM` / `-HH:MM` / `Z` — the UTC offset. Defaults to `+00:00`. */
  offset: string;
}

const ISO_RE = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::\d{2})?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/** Split a stored ISO timestamp into editable parts. A date-only value (the
 *  partial a picked-but-untimed date leaves behind) yields that date with an
 *  empty time; a blank/malformed value yields empty date+time. Either way the
 *  offset falls back to a neutral `+00:00`. */
export function splitIso(value: string): DateTimeParts {
  const m = ISO_RE.exec(value.trim());
  if (!m) return { date: "", time: "", offset: "+00:00" };
  const [, date, time, rawOffset] = m;
  let offset = rawOffset ?? "+00:00";
  if (/^[+-]\d{4}$/.test(offset)) offset = `${offset.slice(0, 3)}:${offset.slice(3)}`;
  return { date: date!, time: time ?? "", offset };
}

/**
 * Recombine parts into the canonical `YYYY-MM-DDTHH:MM:SS±HH:MM` string.
 *
 * With no date at all the value is "" — nothing has been chosen, which for an
 * End means "open-ended" and for a Start is the required-field case. With a
 * date but no time it is the bare date: a partial the validator flags (see the
 * header note), NOT a timestamp.
 */
export function joinIso(parts: DateTimeParts): string {
  const { date, time, offset } = parts;
  if (date.trim().length === 0) return "";
  if (time.trim().length === 0) return date.trim();
  const off = offset.trim().length === 0 ? "+00:00" : offset.trim();
  return `${date}T${time}:00${off === "Z" ? "Z" : off}`;
}

/** A value that names a day but no time — the partial {@link joinIso} emits
 *  while an organiser is halfway through filling a Start/End in. Lets the
 *  validator say "the time is missing" instead of the generic "not a valid
 *  date, time & timezone offset", which is true but unhelpful. */
export function isDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
}

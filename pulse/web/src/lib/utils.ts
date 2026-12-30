import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";

import { localClock, timeLabel } from "./local-time";

export function formatTime(iso: string): string {
  return timeLabel(isoToEpochMilliseconds(iso), {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/** The value of a `datetime-local` field for an epoch time, rounded up to the minute; empty for `NaN`. */
export function toDatetimeLocal(ms: number): string {
  const at = localClock(Math.ceil(ms / 60_000) * 60_000);
  return at ? `${at.day}T${pad(at.hour)}:${pad(at.minute)}` : "";
}

/** The UTC time a `datetime-local` value names on the reader's clock. Throws for text that is no time. */
export function localToIso(local: string): string {
  return epochMillisecondsToIso(isoToEpochMilliseconds(local));
}

export interface PhotonFeature {
  geometry: {
    coordinates: [number, number];
  };
  properties: {
    name?: string;
    street?: string;
    city?: string;
    state?: string;
    country?: string;
  };
}

export function composeLabel(p: PhotonFeature["properties"]): string {
  return [p.name, p.street, p.city, p.state, p.country].filter(Boolean).join(", ");
}

/** Returns true when end is set and is not strictly after start (form validation). */
export function isEndBeforeOrAtStart(start: string, end: string): boolean {
  return !!end && end <= start;
}

/**
 * Given a start datetime-local string and a duration in hours, returns
 * the corresponding end datetime-local string. Returns an empty string
 * if `start` cannot be parsed, so the caller can leave `endTime` empty.
 */
export function deriveEndFromDuration(start: string, hours: number): string {
  return toDatetimeLocal(isoToEpochMilliseconds(start) + hours * 3_600_000);
}

/** The identity fields any signed-in surface needs to label a person. */
interface DisplayIdentity {
  displayName: string | null;
  handle: string | null;
  email: string | null;
}

/**
 * Picks the best name we hold for someone: their chosen display name, else
 * `@handle`, else the local part of their email. Null when we hold none of
 * the three, which is a signed-out viewer.
 */
export function displayNameOf(identity: DisplayIdentity | null | undefined): string | null {
  if (!identity) return null;
  if (identity.displayName) return identity.displayName;
  if (identity.handle) return `@${identity.handle}`;
  if (identity.email) return identity.email.split("@")[0] ?? null;
  return null;
}

/** First character of a name, upper-cased — the fallback when no avatar renders. */
export function initialOf(name: string | null): string {
  return name?.trim().charAt(0).toUpperCase() || "?";
}

/**
 * The avatar URL arrives from the issuer's `picture` claim and is stored
 * verbatim at login, so it is third-party data by the time it reaches an
 * `<img src>`. Only an absolute `https:` URL is rendered — that rules out
 * `javascript:`, `data:` and protocol-relative URLs without needing the
 * sink to be careful.
 */
export function safeAvatarUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

import { Schema } from "effect";
import { t } from "elysia";

export const SHARE_SOURCES = [
  "instagram",
  "facebook",
  "tiktok",
  "x",
  "whatsapp",
  "copy_link",
  "other",
] as const;

export type ShareSource = (typeof SHARE_SOURCES)[number];

/** Effect Schema literal — for service-layer decode. */
export const ShareSourceSchema = Schema.Literals(SHARE_SOURCES);

/**
 * TypeBox union over the share-source enum — for the HTTP boundary.
 *
 * A single module-level const (not a per-call factory): Elysia
 * reference-tracks schemas at route-registration time, so sharing one
 * frozen instance across the RSVP / share / exposure routes is correct
 * and avoids re-allocating eight AST nodes per registration. Keep the
 * literal list in sync with `SHARE_SOURCES` above.
 */
export const shareSourceTypeBox = t.Union([
  t.Literal("instagram"),
  t.Literal("facebook"),
  t.Literal("tiktok"),
  t.Literal("x"),
  t.Literal("whatsapp"),
  t.Literal("copy_link"),
  t.Literal("other"),
]);

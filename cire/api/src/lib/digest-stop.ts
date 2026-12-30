import { deriveKey } from "./derive-key";

const DIGEST_STOP_HMAC_INFO = "cire-rsvp-digest-stop-v1";

const TOKEN_VERSION = "v2";

const GENERATION = /^(?:0|[1-9]\d{0,14})$/;

const encoder = new TextEncoder();

const bytesToB64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

function b64urlToBytes(raw: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(raw)) return null;
  try {
    return Uint8Array.from(atob(raw.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
      c.charCodeAt(0),
    );
  } catch {
    return null;
  }
}

/** The MAC key. Derive once per run or per isolate, not per token. */
export function deriveDigestStopKey(secret: string): Promise<CryptoKey> {
  return deriveKey(secret, DIGEST_STOP_HMAC_INFO, { name: "HMAC", hash: "SHA-256", length: 256 }, [
    "sign",
    "verify",
  ]);
}

/** Who a stop link speaks for, and the digest it stops. */
export interface DigestStopTarget {
  weddingId: string;
  osnProfileId: string;
  /** The seat (`wedding_hosts.id`) the email went to; `null` for a v1 token, which names none. */
  seatId: string | null;
  /** The digest's `digest_generation` when the email was sent; 0 for a v1 token. */
  generation: number;
}

/** What a new link is signed for: a seat is always known. */
export interface DigestStopSubject extends DigestStopTarget {
  seatId: string;
}

/** `<base64url payload>.<base64url MAC>`. The payload is the version, the
 *  wedding, the profile, the seat and the generation, newline-separated; no id
 *  can hold a newline. */
export async function signDigestStopToken(
  key: CryptoKey,
  target: DigestStopSubject,
): Promise<string> {
  const payload = encoder.encode(
    [
      TOKEN_VERSION,
      target.weddingId,
      target.osnProfileId,
      target.seatId,
      String(target.generation),
    ].join("\n"),
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, payload));
  return `${bytesToB64url(payload)}.${bytesToB64url(mac)}`;
}

/** The target a token names, or `null` when it is malformed or its MAC does not
 *  verify. The comparison is the platform's own constant-time verify. A `v1`
 *  token holds the wedding and the profile alone, and reads as generation 0.
 *  Whether the link still stops a digest is `rsvpDigestService.stop`'s to say. */
export async function verifyDigestStopToken(
  key: CryptoKey,
  token: string,
): Promise<DigestStopTarget | null> {
  if (token.length > 512) return null;
  const [payloadPart, macPart, extra] = token.split(".");
  if (payloadPart === undefined || macPart === undefined || extra !== undefined) return null;
  const payload = b64urlToBytes(payloadPart);
  const mac = b64urlToBytes(macPart);
  if (!payload || !mac) return null;
  const valid = await crypto.subtle.verify("HMAC", key, mac, payload);
  if (!valid) return null;
  const [version, weddingId, osnProfileId, ...rest] = new TextDecoder().decode(payload).split("\n");
  if (!weddingId || !osnProfileId) return null;
  if (version === "v1") {
    return rest.length === 0 ? { weddingId, osnProfileId, seatId: null, generation: 0 } : null;
  }
  const [seatId, generation, ...extraFields] = rest;
  if (version !== TOKEN_VERSION || extraFields.length > 0) return null;
  if (!seatId || generation === undefined || !GENERATION.test(generation)) return null;
  return { weddingId, osnProfileId, seatId, generation: Number(generation) };
}

/** The stop link for one recipient, on the API's own origin. */
export async function digestStopUrl(
  apiOrigin: string,
  key: CryptoKey,
  target: DigestStopSubject,
): Promise<string> {
  const token = await signDigestStopToken(key, target);
  return `${apiOrigin.replace(/\/+$/, "")}/api/rsvp-digest/stop?t=${encodeURIComponent(token)}`;
}

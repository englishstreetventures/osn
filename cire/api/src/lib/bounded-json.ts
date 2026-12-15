import { readBoundedText } from "./webhook-body";

/** What a route answers, with 413, when {@link readBoundedJson} gives up. */
export const PAYLOAD_TOO_LARGE = { error: "Payload too large" } as const;

/** Whether the request says its own body is longer than `max` bytes. */
export function declaresMoreThan(request: Request, max: number): boolean {
  const declared = Number.parseInt(request.headers.get("content-length") ?? "", 10);
  return Number.isFinite(declared) && declared > max;
}

/**
 * Read a JSON body of at most `max` bytes, or `null` when it is longer: on the
 * length the request declares, before a byte is read, and again as the bytes
 * arrive, since a chunked upload declares none. `value` is what the body
 * parses to, or `null` for one that is missing, cut short or not JSON, which a
 * route's schema then refuses as any other malformed body.
 */
export async function readBoundedJson(
  request: Request,
  max: number,
): Promise<{ value: unknown } | null> {
  if (declaresMoreThan(request, max)) return null;
  const text = await readBoundedText(request, max).catch(() => "");
  if (text === null) return null;
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return { value: null };
  }
}

/**
 * The most a webhook event can be, in bytes.
 *
 * The endpoints are public, unauthenticated and unlimited — the signature IS
 * the authentication, and it cannot run until the body has been read. So the
 * body is what an attacker gets to choose the size of. Rejecting on the
 * declared `content-length` costs one map lookup and happens before a single
 * byte is buffered into isolate memory; the same bound is then enforced *as the
 * body arrives*, because `Content-Length` is theirs to lie about. Stripe's own
 * events run to a few KB.
 */
export const MAX_EVENT_BYTES = 64 * 1024;

/**
 * Read a body of at most `max` bytes, or `null` when it is longer.
 *
 * The stream is drained a chunk at a time and abandoned the moment the running
 * count passes `max`, whatever length the request declares. Leaving the loop
 * cancels the stream, which is what tells the runtime to stop pulling the rest
 * of the upload. A request with no body answers no bytes.
 */
export async function readBoundedBytes(request: Request, max: number): Promise<ArrayBuffer | null> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of request.body ?? []) {
    length += chunk.byteLength;
    if (length > max) return null;
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes.buffer;
}

/**
 * Read at most `max` BYTES of the body, or give up.
 *
 * Two things the obvious `await request.text()` gets wrong on a public,
 * pre-authentication endpoint:
 *
 *  - **It buffers everything first.** A checked length after the await is a
 *    check on memory already spent: a lying `Content-Length` — or none at all,
 *    which chunked encoding allows — puts the whole body in the isolate before
 *    the bound is consulted. Cloudflare kills a Worker that exceeds its memory
 *    limit, so the failure is the isolate, not a 400.
 *  - **`String.length` is not bytes.** It counts UTF-16 code units, so any
 *    body of non-Latin text passes a byte bound it is over — twice over for
 *    text outside the BMP.
 *
 * So the bytes come from {@link readBoundedBytes}, which stops at the bound.
 *
 * Returns the decoded text, or `null` when the body was too big.
 */
export async function readBoundedText(request: Request, max: number): Promise<string | null> {
  const bytes = await readBoundedBytes(request, max);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

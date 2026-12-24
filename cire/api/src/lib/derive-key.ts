type DeriveKey = Parameters<typeof crypto.subtle.deriveKey>;

/**
 * A key of its own for one use of `secret`: HKDF-SHA-256 under `info`, which
 * names the use, so what is made under one `info` never checks under another.
 * Derive it once per isolate or run, not per call.
 */
export async function deriveKey(
  secret: string,
  info: string,
  use: DeriveKey[2],
  usages: DeriveKey[4],
): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const ikm = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: encoder.encode(info) },
    ikm,
    use,
    false,
    usages,
  );
}

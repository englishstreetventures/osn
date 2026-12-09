import { createECDH, createHash, createPrivateKey } from "node:crypto";

const P256 = "prime256v1";

/** The passkey row's own fields, as `seedOsn` writes them. */
export interface SeededPasskey {
  /** `passkeys.credential_id`: base64url of the raw credential id. */
  readonly credentialId: string;
  /** `passkeys.public_key`: base64 of the COSE_Key, as enrolment stores it. */
  readonly publicKey: string;
}

/** What Chrome's virtual authenticator takes (`WebAuthn.addCredential`). */
export interface HeldPasskey {
  /** Base64 of the raw credential id. */
  readonly credentialId: string;
  /** Base64 of the PKCS#8 private key. */
  readonly privateKey: string;
}

const digest = (label: string): Buffer => createHash("sha256").update(label).digest();

const scalar = (passkeyId: string): Buffer => digest(`osn-e2e-passkey-key:${passkeyId}`);
const rawCredentialId = (passkeyId: string): Buffer =>
  digest(`osn-e2e-passkey-credential:${passkeyId}`).subarray(0, 16);

function publicPoint(passkeyId: string): Buffer {
  const ecdh = createECDH(P256);
  ecdh.setPrivateKey(scalar(passkeyId));
  return ecdh.getPublicKey();
}

/** The passkey row `seedOsn` writes for `passkeyId`. */
export function seededPasskey(passkeyId: string): SeededPasskey {
  const point = publicPoint(passkeyId);
  const cose = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    point.subarray(1, 33),
    Buffer.from([0x22, 0x58, 0x20]),
    point.subarray(33, 65),
  ]);
  return {
    credentialId: rawCredentialId(passkeyId).toString("base64url"),
    publicKey: cose.toString("base64"),
  };
}

/** The same passkey, as a virtual authenticator holds it. */
export function heldPasskey(passkeyId: string): HeldPasskey {
  const point = publicPoint(passkeyId);
  const key = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      d: scalar(passkeyId).toString("base64url"),
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33, 65).toString("base64url"),
    },
    format: "jwk",
  });
  return {
    credentialId: rawCredentialId(passkeyId).toString("base64"),
    privateKey: (key.export({ type: "pkcs8", format: "der" }) as Buffer).toString("base64"),
  };
}

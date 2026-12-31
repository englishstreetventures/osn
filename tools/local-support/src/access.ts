import { exportJWK, generateKeyPair, SignJWT } from "jose";

/** The Cloudflare Access team the stand-in plays. No such host exists. */
export const ACCESS_TEAM = "team.example.test";

/** The audience tag of the inbox's Access application. */
export const ACCESS_AUDIENCE = "the-inbox-audience";

/** The owner, the one address the inbox opens for. */
export const OPERATOR = "kim@example.test";

const KEY_ID = "local-support-key";

/** Where the Worker fetches the team's signing keys. */
export const ACCESS_KEYS_URL = `https://${ACCESS_TEAM}/cdn-cgi/access/certs`;

/** Cloudflare Access as the Worker meets it: the team's signing keys, and the tokens it adds to a request. */
export interface AccessStandIn {
  /** What {@link ACCESS_KEYS_URL} answers. */
  keys(): Response;
  /** A token Access would add to a request from `email`, who is the owner unless a test says otherwise. */
  token(email?: string): Promise<string>;
}

let made: ReturnType<typeof generateKeyPair> | undefined;

/**
 * Plays the Access team. Its key pair is made at the first call and kept for
 * the life of the process, as the Worker keeps the keys it has fetched.
 */
export async function createAccessStandIn(): Promise<AccessStandIn> {
  made ??= generateKeyPair("RS256");
  const { publicKey, privateKey } = await made;
  const published = {
    keys: [{ ...(await exportJWK(publicKey)), kid: KEY_ID, alg: "RS256", use: "sig" }],
  };
  return {
    keys: () => Response.json(published),
    token: (email = OPERATOR) =>
      new SignJWT({ email })
        .setProtectedHeader({ alg: "RS256", kid: KEY_ID })
        .setIssuer(`https://${ACCESS_TEAM}`)
        .setAudience([ACCESS_AUDIENCE])
        .setIssuedAt()
        .setExpirationTime("1h")
        .sign(privateKey),
  };
}

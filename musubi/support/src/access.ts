import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";

import type { InboxConfig } from "./env";

/**
 * Whether a request may open the inbox. `unavailable` is a setting that is
 * missing, or keys that could not be fetched or read; it never means yes.
 */
export type AccessVerdict = "allowed" | "refused" | "unavailable";

const TOKEN_HEADER = "Cf-Access-Jwt-Assertion";

class KeysUnreadable extends Error {}

const keysByTeam = new Map<string, JWTVerifyGetKey>();

const keysOf = (team: string): JWTVerifyGetKey => {
  const known = keysByTeam.get(team);
  if (known !== undefined) return known;
  const made = createRemoteJWKSet(new URL(`https://${team}/cdn-cgi/access/certs`));
  keysByTeam.set(team, made);
  return made;
};

const namesNoKey = (error: unknown): boolean =>
  error instanceof errors.JWKSNoMatchingKey || error instanceof errors.JWKSMultipleMatchingKeys;

// WARNING: judge an error by where it was thrown; a network failure reaches here as a plain TypeError, not one of jose's.
const markingUnreadable =
  (keys: JWTVerifyGetKey): JWTVerifyGetKey =>
  async (header, token) => {
    try {
      return await keys(header, token);
    } catch (error) {
      throw namesNoKey(error) ? error : new KeysUnreadable();
    }
  };

// WARNING: fold A to Z alone; toLowerCase also turns the Kelvin sign into k, which makes two addresses one.
const folded = (email: string): string =>
  email.replaceAll(/[A-Z]/g, (letter) => letter.toLowerCase());

/**
 * Checks the token Cloudflare Access adds to a request: its signature, issuer,
 * audience and expiry, and that it names the operator. It reads the header
 * alone, never the cookie. `keys` stands in for the team's own.
 */
export const verifyAccess = async (
  request: Request,
  config: InboxConfig | null,
  keys?: JWTVerifyGetKey,
): Promise<AccessVerdict> => {
  if (config === null) return "unavailable";
  const token = request.headers.get(TOKEN_HEADER);
  if (token === null) return "refused";
  try {
    const { payload } = await jwtVerify(token, markingUnreadable(keys ?? keysOf(config.team)), {
      algorithms: ["RS256"],
      issuer: `https://${config.team}`,
      audience: config.audience,
      requiredClaims: ["exp"],
    });
    return typeof payload.email === "string" && folded(payload.email) === folded(config.operator)
      ? "allowed"
      : "refused";
  } catch (error) {
    return error instanceof KeysUnreadable ? "unavailable" : "refused";
  }
};

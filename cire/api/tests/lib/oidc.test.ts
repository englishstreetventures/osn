import { describe, expect, it } from "bun:test";

import { CIRE_OIDC_TX_HMAC_INFO, oidcConfigFromEnv, type CireOidcEnv } from "../../src/lib/oidc";

const COMPLETE: Required<CireOidcEnv> = {
  OSN_ISSUER_URL: "https://id.musubi.social",
  OSN_JWKS_URL: "https://id.musubi.social/.well-known/jwks.json",
  CIRE_API_ORIGIN: "https://api.cireweddings.com",
  CIRE_OIDC_CLIENT_ID: "cid_cire",
  CIRE_OIDC_CLIENT_SECRET: "not-a-real-secret",
};

const ORIGINS = ["https://invite.cireweddings.com", "https://host.cireweddings.com"];

describe("oidcConfigFromEnv", () => {
  it("builds no config when any one of the five values is missing or empty", () => {
    for (const name of Object.keys(COMPLETE) as Array<keyof CireOidcEnv>) {
      const { [name]: _dropped, ...missing } = COMPLETE;
      expect(oidcConfigFromEnv(missing, ORIGINS)).toBeNull();
      expect(oidcConfigFromEnv({ ...COMPLETE, [name]: "" }, ORIGINS)).toBeNull();
    }
  });

  it("drops trailing slashes so the issuer and the redirect URI match byte for byte", () => {
    const config = oidcConfigFromEnv(
      {
        ...COMPLETE,
        OSN_ISSUER_URL: "https://id.musubi.social//",
        CIRE_API_ORIGIN: "https://api.cireweddings.com//",
      },
      ORIGINS,
    );
    expect(config?.issuer).toBe("https://id.musubi.social");
    expect(config?.redirectUri).toBe("https://api.cireweddings.com/api/auth/oidc/callback");
  });

  it("allows a return only to the origins it is given, and keys its cookie MAC to cire", () => {
    const config = oidcConfigFromEnv(COMPLETE, ORIGINS);
    expect(config).toEqual({
      issuer: "https://id.musubi.social",
      jwksUrl: "https://id.musubi.social/.well-known/jwks.json",
      clientId: "cid_cire",
      clientSecret: "not-a-real-secret",
      redirectUri: "https://api.cireweddings.com/api/auth/oidc/callback",
      allowedReturnOrigins: ORIGINS,
      txHmacInfo: "cire-oidc-tx-hmac-v1",
    });
    expect(config?.txHmacInfo).toBe(CIRE_OIDC_TX_HMAC_INFO);
  });
});

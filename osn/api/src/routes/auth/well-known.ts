import { Elysia, t } from "elysia";

import { metricAuthJwksServed } from "../../metrics";
import { jwtAlgorithmOf } from "../../services/auth/helpers";
import type { AuthRouteContext } from "./context";

const openidConfiguration = t.Object({
  issuer: t.String(),
  authorization_endpoint: t.String(),
  token_endpoint: t.String(),
  jwks_uri: t.String(),
  response_types_supported: t.Array(t.String()),
  response_modes_supported: t.Array(t.String()),
  grant_types_supported: t.Array(t.String()),
  scopes_supported: t.Array(t.String()),
  subject_types_supported: t.Array(t.String()),
  id_token_signing_alg_values_supported: t.Array(t.String()),
  code_challenge_methods_supported: t.Array(t.String()),
  authorization_response_iss_parameter_supported: t.Boolean(),
  token_endpoint_auth_methods_supported: t.Array(t.String()),
  claims_supported: t.Array(t.String()),
});

const jwkSet = t.Object({
  keys: t.Array(
    t.Object(
      {
        kty: t.Optional(t.String()),
        crv: t.Optional(t.String()),
        x: t.Optional(t.String()),
        y: t.Optional(t.String()),
        pub: t.Optional(t.String()),
        use: t.String(),
        alg: t.String(),
        kid: t.String(),
        key_ops: t.Array(t.String()),
      },
      { additionalProperties: true },
    ),
  ),
});

export function createWellKnownRoutes(ctx: AuthRouteContext) {
  const { authConfig, jwksResponse } = ctx;
  return new Elysia()
    .get(
      "/.well-known/openid-configuration",
      {
        response: { 200: openidConfiguration },
        detail: { operationId: "getOpenIdConfiguration" },
      },
      () => ({
        issuer: authConfig.issuerUrl,
        authorization_endpoint: `${authConfig.issuerUrl}/authorize`,
        token_endpoint: `${authConfig.issuerUrl}/oidc/token`,
        jwks_uri: `${authConfig.issuerUrl}/.well-known/jwks.json`,
        response_types_supported: ["code"],
        response_modes_supported: ["query"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        scopes_supported: ["openid", "profile", "email"],
        subject_types_supported: ["pairwise"],
        id_token_signing_alg_values_supported: [jwtAlgorithmOf(authConfig.jwtPublicKey)],
        code_challenge_methods_supported: ["S256"],
        authorization_response_iss_parameter_supported: true,
        token_endpoint_auth_methods_supported: [
          "client_secret_basic",
          "client_secret_post",
          "none",
        ],
        claims_supported: [
          "sub",
          "iss",
          "aud",
          "exp",
          "iat",
          "auth_time",
          "nonce",
          "name",
          "preferred_username",
          "picture",
          "email",
          "email_verified",
        ],
      }),
    )
    .get(
      "/.well-known/jwks.json",
      {
        response: { 200: jwkSet },
        detail: { operationId: "getJwks" },
      },
      ({ set }) => {
        set.headers["cache-control"] = "public, max-age=300, stale-while-revalidate=60";
        metricAuthJwksServed();
        return jwksResponse;
      },
    );
}

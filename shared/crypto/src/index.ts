export {
  ArcTokenError,
  ARC_ALG,
  DEFAULT_ALLOWED_ALGORITHMS,
  SUPPORTED_SIGNING_ALGS,
  type AkpJwk,
  type Es256Jwk,
  type ImportJwkOptions,
  type MldsaAlgorithm,
  type SigningAlgorithm,
  type SigningJwk,
  isMldsaAlgorithm,
  isSigningAlgorithm,
  normaliseAllowedAlgorithms,
  signingAlgorithmOf,
  subtleSignAlgorithmOf,
  generateArcKeyPair,
  exportKeyToJwk,
  importKeyFromJwk,
  importPublicKeyFromJwk,
  thumbprintKid,
  signArcToken,
  ARC_DEFAULT_TTL_SECONDS,
} from "./jwk";

export {
  type ArcTokenClaims,
  type ArcTokenPayload,
  type VerifyArcTokenOptions,
  createArcToken,
  verifyArcToken,
  resolvePublicKey,
  PUBLIC_KEY_CACHE_TTL_SECONDS,
  clearPublicKeyCache,
  evictPublicKeyCacheEntry,
  getOrCreateArcToken,
  clearTokenCache,
  evictExpiredTokens,
  tokenCacheSize,
} from "./arc";

export { ARC_METRICS, metricArcTokenVerification } from "./arc-metrics";

export {
  RECOVERY_CODE_COUNT,
  generateRecoveryCode,
  generateRecoveryCodes,
  hashRecoveryCode,
  hashRecoveryCodeCandidates,
  normaliseRecoveryCode,
  verifyRecoveryCode,
} from "./recovery";

export {
  ArcTokenError,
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

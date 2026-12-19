import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect } from "effect";
import { Elysia } from "elysia";

import { getClientIp, isUnresolvedIp } from "../lib/client-ip";
import { readBoundedText } from "../lib/webhook-body";
import {
  bucketCspDirective,
  bucketCspDisposition,
  metricCspReport,
  type CspDisposition,
  type CspSite,
} from "../metrics";
import { runCire } from "../observability";

const MAX_REPORT_BYTES = 16 * 1024;

const MAX_FIELD_CHARS = 128;

/**
 * The most violations one request may log and count. A browser batches only a
 * handful of reports per upload; the cap stops one 16 KB array from writing
 * thousands of log lines.
 */
export const MAX_VIOLATIONS_PER_REQUEST = 20;

/** The normalised, bounded slice of a single CSP violation we log + count. */
export interface NormalisedCspViolation {
  /** The (effective) directive that was violated, raw-ish for the log line. */
  effectiveDirective: string;
  /** The blocked resource reduced to its origin, or truncated to 128 chars. */
  blockedUri: string;
  /** The document's `scheme://host[:port]` origin, or `""` when it has none. */
  documentOrigin: string;
  /** The document the violation occurred on — PATH ONLY (query/hash stripped). */
  documentPath: string;
  /** Whether the browser blocked the load or only reported it; bounded. */
  disposition: CspDisposition;
}

interface ReportingApiEntry {
  type?: unknown;
  body?: unknown;
}

interface CspViolationBody {
  documentURL?: unknown;
  effectiveDirective?: unknown;
  violatedDirective?: unknown;
  blockedURL?: unknown;
  disposition?: unknown;
}

interface LegacyCspReportDocument {
  "csp-report"?: unknown;
}

interface LegacyCspReport {
  "document-uri"?: unknown;
  "violated-directive"?: unknown;
  "effective-directive"?: unknown;
  "blocked-uri"?: unknown;
  disposition?: unknown;
}

const isJsonObject = (value: unknown): boolean => typeof value === "object" && value !== null;

function isReportingApiEntry(value: unknown): value is ReportingApiEntry {
  return isJsonObject(value);
}

function isCspViolationBody(value: unknown): value is CspViolationBody {
  return isJsonObject(value);
}

function isLegacyCspReportDocument(value: unknown): value is LegacyCspReportDocument {
  return isJsonObject(value);
}

function isLegacyCspReport(value: unknown): value is LegacyCspReport {
  return isJsonObject(value);
}

/**
 * Reduce a blocked-URI to a safe-to-log value: its `scheme://host[:port]` origin
 * when it parses as an absolute URL, otherwise the raw token TRUNCATED to
 * {@link MAX_FIELD_CHARS}. Keyword values the spec emits (`inline`, `eval`,
 * `self`, `data`, `blob`, …) are passed through (already tiny + non-sensitive).
 * Never returns the full URL with its query string (which could carry PII).
 */
export function reduceBlockedUri(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0) return "";
  const value = raw.trim();
  if (!value.includes("://")) return value.slice(0, MAX_FIELD_CHARS);
  try {
    const url = new URL(value);
    if (url.origin && url.origin !== "null") return url.origin.slice(0, MAX_FIELD_CHARS);
  } catch {}
  return value.slice(0, MAX_FIELD_CHARS);
}

/** A document URL reduced to the two fields the collector logs. */
export interface ReducedDocumentUrl {
  /** `scheme://host[:port]`, or `""` when the document has none. */
  origin: string;
  /** The path alone, with no query or fragment. */
  path: string;
}

/**
 * Reduce a document URL, parsed once, to two fields: its `scheme://host[:port]`
 * origin and its PATH. Neither carries the query, fragment or userinfo — a
 * guest-site document URL is `https://invite.cireweddings.com/<slug>?code=…`,
 * where the slug is public but the query can carry a claim code. Both are
 * truncated to {@link MAX_FIELD_CHARS}. A document with an opaque origin
 * (`about:blank`, `data:`) has origin `""`; a value that is not an absolute URL
 * is treated as a path already, with origin `""`.
 */
export function reduceDocumentUrl(raw: unknown): ReducedDocumentUrl {
  if (typeof raw !== "string" || raw.length === 0) return { origin: "", path: "" };
  const value = raw.trim();
  try {
    const url = new URL(value);
    return {
      origin: url.origin === "null" ? "" : url.origin.slice(0, MAX_FIELD_CHARS),
      path: url.pathname.slice(0, MAX_FIELD_CHARS),
    };
  } catch {
    const path = value.split(/[?#]/)[0] ?? value;
    return { origin: "", path: path.slice(0, MAX_FIELD_CHARS) };
  }
}

function reduceDisposition(raw: unknown): CspDisposition {
  return bucketCspDisposition(typeof raw === "string" ? raw : undefined);
}

function toViolation(fields: {
  effectiveDirective: unknown;
  violatedDirective: unknown;
  blockedUri: unknown;
  documentUrl: unknown;
  disposition: unknown;
}): NormalisedCspViolation | null {
  const effectiveDirective = pickDirective(fields.effectiveDirective, fields.violatedDirective);
  if (effectiveDirective.length === 0) return null;
  const document = reduceDocumentUrl(fields.documentUrl);
  return {
    effectiveDirective,
    blockedUri: reduceBlockedUri(fields.blockedUri),
    documentOrigin: document.origin,
    documentPath: document.path,
    disposition: reduceDisposition(fields.disposition),
  };
}

/**
 * Normalise whatever CSP-report shape arrived into a flat list of bounded
 * violations. Handles BOTH wire formats, skips an entry that names no
 * directive, and tolerates any malformed input by returning `[]` (the caller
 * still answers 204):
 *
 *  - Legacy `report-uri` (`application/csp-report`): a single object
 *    `{ "csp-report": { "document-uri", "violated-directive",
 *    "effective-directive", "blocked-uri", "disposition" } }`.
 *  - Reporting API `report-to` (`application/reports+json`): an ARRAY of
 *    `{ "type": "csp-violation", "body": { "documentURL", "effectiveDirective",
 *    "blockedURL", "disposition" } }` (non-csp-violation entries are skipped).
 */
export function normaliseCspReports(body: unknown): NormalisedCspViolation[] {
  if (Array.isArray(body)) {
    const out: NormalisedCspViolation[] = [];
    for (const entry of body) {
      if (!entry || !isReportingApiEntry(entry)) continue;
      if (entry.type !== undefined && entry.type !== "csp-violation") continue;
      const inner: CspViolationBody = isCspViolationBody(entry.body) ? entry.body : {};
      const violation = toViolation({
        effectiveDirective: inner.effectiveDirective,
        violatedDirective: inner.violatedDirective,
        blockedUri: inner.blockedURL,
        documentUrl: inner.documentURL,
        disposition: inner.disposition,
      });
      if (violation) out.push(violation);
    }
    return out;
  }

  if (body && isLegacyCspReportDocument(body)) {
    const inner = body["csp-report"];
    if (inner && isLegacyCspReport(inner)) {
      const violation = toViolation({
        effectiveDirective: inner["effective-directive"],
        violatedDirective: inner["violated-directive"],
        blockedUri: inner["blocked-uri"],
        documentUrl: inner["document-uri"],
        disposition: inner.disposition,
      });
      return violation ? [violation] : [];
    }
  }

  return [];
}

function pickDirective(effective: unknown, violated: unknown): string {
  const value =
    typeof effective === "string" && effective.length > 0
      ? effective
      : typeof violated === "string"
        ? violated
        : "";
  return value.slice(0, MAX_FIELD_CHARS);
}

/** The origin each reporting site is served from on this tier. */
export interface CspSiteOrigins {
  /** The guest site (`cire/invites`) — `WEB_ORIGIN` entry 1. */
  invites: string;
  /** The organiser portal (`cire/host`) — `WEB_ORIGIN` entry 2. */
  host: string;
  /** The vendor portal (`cire/vendor`) — `WEB_ORIGIN` entry 3. */
  vendor: string;
}

/**
 * Build the lookup from a reduced document origin to its {@link CspSite}
 * label. Each configured value is compared by its parsed `URL.origin`, so a
 * trailing slash still matches; a value that does not parse is skipped. When two
 * sites share an origin the first, in invites, host, vendor order, keeps it.
 * Anything not configured — including `""` — is `other`.
 */
export function createCspSiteResolver(
  origins: CspSiteOrigins,
): (documentOrigin: string) => CspSite {
  const byOrigin = new Map<string, CspSite>();
  const sites: readonly Exclude<CspSite, "other">[] = ["invites", "host", "vendor"];
  for (const site of sites) {
    let origin: string;
    try {
      origin = new URL(origins[site]).origin;
    } catch {
      continue;
    }
    if (origin !== "null" && !byOrigin.has(origin)) byOrigin.set(origin, site);
  }
  return (documentOrigin) => byOrigin.get(documentOrigin) ?? "other";
}

export interface CspReportRouteOptions {
  /** Per-IP rate limiter (generous bucket — just stops log-spam DoS). */
  limiter: RateLimiterBackend;
  /** The origins that label a report's site; any other origin is `other`. */
  siteOrigins: CspSiteOrigins;
}

/**
 * `POST /api/csp-report` — the public CSP report collector. Mounted as its own
 * sibling Elysia instance (no auth, no Origin gate) so the app's organiser/guest
 * gates never touch it. Always 204.
 *
 * Unlike the other route factories this one takes NO `Db` — it deliberately does
 * no D1 access (log + metric only, to avoid a write-amplification DoS on a
 * public endpoint).
 */
export const createCspReportRoutes = ({ limiter, siteOrigins }: CspReportRouteOptions) => {
  const siteOf = createCspSiteResolver(siteOrigins);

  const recordViolation = (v: NormalisedCspViolation): Promise<void> => {
    const site = siteOf(v.documentOrigin);
    metricCspReport({
      effectiveDirective: bucketCspDirective(v.effectiveDirective),
      site,
      disposition: v.disposition,
    });
    return runCire(
      Effect.logWarning("csp violation report", {
        effectiveDirective: v.effectiveDirective,
        blockedUri: v.blockedUri,
        documentOrigin: v.documentOrigin,
        documentPath: v.documentPath,
        site,
        disposition: v.disposition,
      }),
    );
  };

  return new Elysia({ prefix: "/api/csp-report" }).post(
    "/",
    { parse: () => ({}) },
    async ({ request, set }) => {
      set.status = 204;

      const declared = request.headers.get("content-length");
      if (declared) {
        const n = Number.parseInt(declared, 10);
        if (Number.isFinite(n) && n > MAX_REPORT_BYTES) return null;
      }

      try {
        const ip = getClientIp(request.headers);
        if (isUnresolvedIp(ip) || !(await limiter.check(ip))) return null;
      } catch {
        return null;
      }

      let raw: string | null;
      try {
        raw = await readBoundedText(request, MAX_REPORT_BYTES);
      } catch {
        return null;
      }
      if (raw === null) return null;

      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return null;
      }

      const violations = normaliseCspReports(parsed);
      const recorded = violations.slice(0, MAX_VIOLATIONS_PER_REQUEST);
      try {
        await Promise.all(recorded.map(recordViolation));
        if (violations.length > recorded.length) {
          await runCire(
            Effect.logWarning("csp report batch truncated", {
              dropped: violations.length - recorded.length,
            }),
          );
        }
      } catch {}
      return null;
    },
  );
};

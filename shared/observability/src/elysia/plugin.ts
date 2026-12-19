import { Elysia } from "elysia";

import type { HttpMethod } from "../metrics/attrs";
import { httpServerActiveRequests, recordHttpRequest, toHttpMethod } from "../metrics/http";

type RequestState = {
  start: bigint;
  route: string;
  method: HttpMethod;
};

const REQUEST_STATE = new WeakMap<Request, RequestState>();

const genRequestId = (): string => {
  return `req_${crypto.randomUUID().replace(/-/g, "")}`;
};

const STATIC_ROUTE_RE = /^\/[A-Za-z0-9/_.-]{0,127}$/;

const REQUEST_ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;

const sanitizeInboundRequestId = (raw: string | null): string | null => {
  if (raw === null) return null;
  return REQUEST_ID_RE.test(raw) ? raw : null;
};

export const observabilityPlugin = () => {
  return new Elysia({ name: "@shared/observability/plugin" })
    .onRequest(({ request, set }) => {
      const method = toHttpMethod(request.method);

      const inboundRequestId = sanitizeInboundRequestId(request.headers.get("x-request-id"));
      const requestId = inboundRequestId ?? genRequestId();

      set.headers["x-request-id"] = requestId;

      httpServerActiveRequests.inc({ "http.request.method": method });

      REQUEST_STATE.set(request, {
        start: process.hrtime.bigint(),
        route: "unmatched",
        method,
      });
    })
    .onAfterHandle(({ request, route, path }) => {
      const state = REQUEST_STATE.get(request);
      const matched = route ?? (STATIC_ROUTE_RE.test(path) ? path : undefined);
      if (state && matched) state.route = matched;
    })
    .onAfterResponse(({ request, set }) => {
      const state = REQUEST_STATE.get(request);
      if (!state) return;

      const durationNs = process.hrtime.bigint() - state.start;
      const durationSeconds = Number(durationNs) / 1e9;
      const status = typeof set.status === "number" ? set.status : 200;

      recordHttpRequest({
        method: state.method,
        route: state.route,
        status,
        durationSeconds,
      });
      httpServerActiveRequests.dec({ "http.request.method": state.method });

      REQUEST_STATE.delete(request);
    })
    .as("global");
};

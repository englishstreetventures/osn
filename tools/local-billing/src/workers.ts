import type { BillingServiceCalls } from "@cire/billing/service";

import { SECRET_HEADER } from "./local";

const SERVICE_METHODS = {
  check: true,
  status: true,
  checkout: true,
  portal: true,
  catalogue: true,
  products: true,
  purchase: true,
  purchaseStatus: true,
  completePurchase: true,
  refundPurchase: true,
  acknowledgePurchase: true,
} as const satisfies Record<Exclude<keyof BillingServiceCalls, "forget">, true>;

/** The method names `POST /<method>` reaches on `BillingService`. */
export const BRIDGED_METHODS: readonly string[] = Object.keys(SERVICE_METHODS);

/**
 * The worker Miniflare routes every request to unless the request names
 * another with Miniflare's own `MF-Route-Override` header, which nothing in
 * front of Miniflare can strip; so the billing Worker's webhook holds by its
 * signing secret, drawn at each boot, and not by this bridge. The bridge
 * refuses any request whose `Host` is not a loopback name or `*.localhost`,
 * any a proxy passed on for another machine (an `X-Forwarded-For` address
 * that is not loopback, or an `X-Forwarded-Host` that is not such a name),
 * and any that carries `Origin`, which every browser `POST` and every
 * cross-origin request carries; `/__local/*` it also refuses when a browser
 * marks it `Sec-Fetch-Site` other than `none`. Then `POST /webhook` goes to
 * the billing Worker's default export, `POST /forget` to `BillingErasure`,
 * `POST /<method>` to `BillingService` with a JSON array of arguments, and
 * `/__local/*` to the Node side with the boot's secret. Each call is
 * recorded first.
 */
export const BRIDGE_SCRIPT = `
const SECRET_HEADER = ${JSON.stringify(SECRET_HEADER)};
const LOOPBACK_HOST = /^(?:localhost|127\\.0\\.0\\.1|\\[::1\\]|(?:[a-z0-9-]+\\.)+localhost)(?::\\d{1,5})?$/i;
const LOOPBACK_ADDRESS = /^(?:::1|(?:::ffff:)?127(?:\\.\\d{1,3}){3})$/i;

const refuse = (status, reason) => new Response(reason, { status });

const each = (value) => (value === null ? [] : value.split(",").map((one) => one.trim()));

const fromThisMachine = (headers) => {
  const host = headers.get("host");
  return (
    host !== null &&
    LOOPBACK_HOST.test(host) &&
    each(headers.get("x-forwarded-for")).every((one) => LOOPBACK_ADDRESS.test(one)) &&
    each(headers.get("x-forwarded-host")).every((one) => LOOPBACK_HOST.test(one))
  );
};

const refOf = (args) => {
  const [first] = args;
  if (typeof first === "string") return first;
  if (first !== null && typeof first === "object") {
    if (typeof first.ref === "string") return first.ref;
    if (typeof first.reference === "string") return first.reference;
  }
  return "";
};

export default {
  async fetch(request, env) {
    if (!fromThisMachine(request.headers) || request.headers.has("origin")) {
      return refuse(403, "forbidden");
    }
    const headers = new Headers(request.headers);
    headers.delete(SECRET_HEADER);
    const url = new URL(request.url);
    const path = url.pathname;
    if (path.startsWith("/__local/")) {
      const site = request.headers.get("sec-fetch-site");
      if (site !== null && site !== "none") return refuse(403, "forbidden");
      headers.set(SECRET_HEADER, env.LOCAL_SECRET);
      const body = request.method === "GET" || request.method === "HEAD" ? undefined : request.body;
      return env.LOCAL.fetch(new Request("http://local" + path + url.search, {
        method: request.method,
        headers,
        body,
      }));
    }
    if (request.method !== "POST") return refuse(404, "not found");
    if (path === "/webhook") {
      return env.WEBHOOK.fetch(new Request(request.url, { method: "POST", headers, body: request.body }));
    }
    const method = path.slice(1);
    const erasure = method === "forget";
    if (!erasure && !env.METHODS.includes(method)) return refuse(404, "not found");
    const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (type !== "application/json") return refuse(415, "a call's arguments are a JSON array");
    let args;
    try {
      args = await request.json();
    } catch {
      return refuse(400, "a call's arguments are a JSON array");
    }
    if (!Array.isArray(args)) return refuse(400, "a call's arguments are a JSON array");
    await env.LOCAL.fetch("http://local/internal/calls", {
      method: "POST",
      headers: { [SECRET_HEADER]: env.LOCAL_SECRET, "content-type": "application/json" },
      body: JSON.stringify({
        method,
        ref: refOf(args),
        feature: method === "check" && typeof args[1] === "string" ? args[1] : "",
      }),
    });
    const target = erasure ? env.ERASURE : env.BILLING;
    try {
      return Response.json(await target[method](...args));
    } catch {
      return refuse(500, "the billing Worker failed the call");
    }
  },
};
`;

/**
 * The consumer of the Worker's events queue: hands each message to the Node
 * side, which records it and posts it on, and retries it when that fails, as
 * a Queue consumer that throws would be retried.
 */
export const SINK_SCRIPT = `
const SECRET_HEADER = ${JSON.stringify(SECRET_HEADER)};

export default {
  async queue(batch, env) {
    for (const message of batch.messages) {
      let delivered = false;
      try {
        const answer = await env.LOCAL.fetch("http://local/internal/outbox", {
          method: "POST",
          headers: { [SECRET_HEADER]: env.LOCAL_SECRET, "content-type": "application/json" },
          body: JSON.stringify({ id: message.id, attempt: message.attempts, body: message.body }),
        });
        delivered = answer.ok;
      } catch {
        delivered = false;
      }
      if (delivered) message.ack();
      else message.retry();
    }
  },
};
`;

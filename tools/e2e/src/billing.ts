/** One call the stand-in served. `ref` and `feature` are `""` where the call had none. */
export interface BillingCall {
  readonly method: string;
  readonly ref: string;
  readonly feature: string;
}

export interface BillingServer {
  readonly port: number;
  readonly calls: readonly BillingCall[];
  stop(): Promise<void>;
}

const UNAVAILABLE = { ok: false, error: "unavailable" } as const;

function wellFormedRef(ref: string): boolean {
  const at = ref.lastIndexOf(":");
  if (at < 0) return false;
  const issuer = ref.slice(0, at);
  const orgId = ref.slice(at + 1);
  if (!URL.canParse(issuer)) return false;
  const url = new URL(issuer);
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    url.origin === issuer &&
    orgId !== "" &&
    orgId.trim() === orgId
  );
}

function checkAnswer(active: ReadonlySet<string>, ref: string, feature: string) {
  if (!wellFormedRef(ref)) return { ok: false, error: "invalid_ref" } as const;
  if (feature !== "vendor_pro") return { ok: false, error: "unknown_feature" } as const;
  return active.has(ref)
    ? { ok: true, allowed: true, reason: "subscription", status: "active", until: null }
    : { ok: true, allowed: false, reason: "none", status: null, until: null };
}

/** `activeAtBoot`: the references that hold `vendor_pro` when the run starts. */
export function startBillingServer(port: number, activeAtBoot: Iterable<string>): BillingServer {
  const active = new Set(activeAtBoot);
  const calls: BillingCall[] = [];

  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method === "POST" && url.pathname === "/__e2e/billing/state") {
        const { ref, active: on } = (await request.json()) as { ref?: unknown; active?: unknown };
        if (typeof ref !== "string" || typeof on !== "boolean") {
          return new Response("ref and active are required", { status: 400 });
        }
        if (on) active.add(ref);
        else active.delete(ref);
        return new Response(null, { status: 204 });
      }
      if (request.method === "GET" && url.pathname === "/__e2e/billing/calls") {
        return Response.json(calls);
      }
      const method = url.pathname.slice(1);
      if (request.method !== "POST" || !/^[a-z]+$/.test(method)) {
        return new Response("not found", { status: 404 });
      }
      const args: unknown = await request.json().catch(() => null);
      const list = Array.isArray(args) ? args : [];
      const ref = typeof list[0] === "string" ? list[0] : "";
      const feature = method === "check" && typeof list[1] === "string" ? list[1] : "";
      calls.push({ method, ref, feature });
      if (method === "check") return Response.json(checkAnswer(active, ref, feature));
      if (method === "forget") {
        if (!wellFormedRef(ref)) return Response.json({ ok: false, error: "invalid_ref" });
        return Response.json({ ok: true, forgotten: active.delete(ref) });
      }
      return Response.json(UNAVAILABLE);
    },
  });

  return { port: server.port ?? port, calls, stop: () => server.stop(true) };
}

import { listingFetch } from "./listing-api";

interface Answer {
  status: number;
  error: string;
}

interface Held {
  landed: Promise<void>;
  read: () => void;
}

const held = new Map<string, Held[]>();
const refused = new Map<string, Answer[]>();
const lost = new Set<string>();

function signal() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const push = <T>(into: Map<string, T[]>, route: string, one: T) =>
  into.set(route, [...(into.get(route) ?? []), one]);

const routeOf = (input: RequestInfo | URL, init?: RequestInit) =>
  `${init?.method ?? "GET"} ${new URL(String(input)).pathname.includes("/photos") ? "/photos" : "/listing"}`;

export function resetHeld(): void {
  held.clear();
  refused.clear();
  lost.clear();
}

/**
 * Hold the answer to the next request on a route: the API does what was asked
 * at once, and the portal hears of it when the returned function is called.
 * That function resolves once the portal has read the answer's body with
 * `json()`, and never if the portal reads it in another way or not at all.
 */
export function holdNext(route: string): () => Promise<void> {
  const landed = signal();
  const read = signal();
  push(held, route, { landed: landed.promise, read: read.resolve });
  return () => {
    landed.resolve();
    return read.promise;
  };
}

/** Refuse the next request on a route, which then changes nothing. */
export function refuseNext(route: string, status: number, error: string): void {
  push(refused, route, { status, error });
}

/** Do what the next request on a route asks, and answer it with a fault. */
export function loseNext(route: string): void {
  lost.add(route);
}

/** `listingFetch`, with the answers held or refused as a test asked. */
export async function heldListingFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const route = routeOf(input, init);
  const wait = held.get(route)?.shift();
  const refusal = refused.get(route)?.shift();
  let answer = refusal
    ? Response.json({ error: refusal.error }, { status: refusal.status })
    : await listingFetch(input, init);
  if (!refusal && lost.delete(route)) {
    answer = Response.json({ error: "Internal error" }, { status: 500 });
  }
  if (!wait) return answer;
  await wait.landed;
  const body: unknown = await answer.json();
  const late = Response.json(body, { status: answer.status });
  late.json = async () => {
    queueMicrotask(wait.read);
    return body;
  };
  return late;
}

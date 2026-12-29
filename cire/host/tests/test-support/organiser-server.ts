import { vi } from "vitest";

import { answerFor, json, toolRoute, WEDDING } from "./agent-tool-answers";

/**
 * cire-api as the organiser portal's own `fetch` meets it: the session, the
 * wedding list, sign-out and the five routes the agent tools read. The auth
 * client and everything above it stay real. A test changes `weddings`,
 * `signedIn` or `route` as it goes, and reads what was asked in `asked`.
 */
export interface OrganiserServer {
  weddings: { id: string; role: string }[];
  signedIn: boolean;
  /** Answers one of the five routes; the fixture unless a test replaces it. */
  route: (url: string) => Response | Promise<Response>;
  /** Holds the sign-out request's answer back until it settles. */
  signOut: Promise<void>;
  /** Every API path asked for, in order, with its method. */
  asked: string[];
  /**
   * What went back for each request to one of the five routes, as sent, in the
   * order they were asked; `status` is null until the answer is known.
   */
  answered: { request: string; status: number | null; body: unknown }[];
}

export function startOrganiserServer(): OrganiserServer {
  const server: OrganiserServer = {
    weddings: [{ id: "wed_a", role: "owner" }],
    signedIn: true,
    route: answerFor,
    signOut: Promise.resolve(),
    asked: [],
    answered: [],
  };
  const network = globalThis.fetch;
  async function answer(pathname: string): Promise<Response> {
    if (pathname === "/api/auth/signout") {
      await server.signOut;
      server.signedIn = false;
      return json({});
    }
    if (pathname === "/api/auth/session") {
      return json({
        signedIn: server.signedIn,
        osnProfileId: "usr_host",
        displayName: "Rosa Host",
        handle: "rosa",
        email: null,
        avatarUrl: null,
        expiresAt: "2099-01-01T00:00:00Z",
      });
    }
    if (!server.signedIn) return json({ error: "unauthorised" }, 401);
    if (pathname === "/api/organiser/weddings") {
      return json({
        weddings: server.weddings.map((wedding) => ({
          slug: wedding.id,
          displayName: WEDDING,
          entitlements: [],
          guestCap: 100,
          tier: "gold",
          ...wedding,
        })),
      });
    }
    return toolRoute(pathname) ? server.route(pathname) : json({});
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const { pathname } = new URL(url, window.location.href);
    if (!pathname.startsWith("/api/")) return network(input, init);
    const request = `${init?.method ?? "GET"} ${pathname}`;
    server.asked.push(request);
    if (!toolRoute(pathname)) return answer(pathname);
    const record: OrganiserServer["answered"][number] = { request, status: null, body: null };
    server.answered.push(record);
    const response = await answer(pathname);
    record.body = await response.clone().json();
    record.status = response.status;
    return response;
  });
  return server;
}

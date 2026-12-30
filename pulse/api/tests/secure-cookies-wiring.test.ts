import { ManagedRuntime } from "effect";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app";
import { webSessionService } from "../src/services/webSession";
import { createTestLayer } from "./helpers/db";
import { moment } from "./helpers/time";

const ORIGIN = "https://pulse.example";

describe("Pulse createApp({ secureCookies: true }) strict __Host- wiring", () => {
  it("enforces __Host-pulse_web_session on originGuard and all six authenticated route groups", async () => {
    const dbLayer = createTestLayer();
    const runtime = ManagedRuntime.make(dbLayer);
    const created = await runtime.runPromise(
      webSessionService.create(
        {
          osnProfileId: "usr_secure_wiring",
          osnSub: "pw_secure_wiring",
          email: "wiring@example.test",
          handle: "wiring",
          displayName: "Wiring User",
          avatarUrl: null,
        },
        moment(),
      ),
    );

    const app = createApp({
      dbLayer,
      corsOrigins: [ORIGIN],
      secureCookies: true,
    });

    const legacyCookie = `pulse_web_session=${created.token}`;
    const hostCookie = `__Host-pulse_web_session=${created.token}`;

    const blockedNoOrigin = await app.handle(
      new Request("http://localhost/events", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: hostCookie,
        },
        body: JSON.stringify({
          title: "No Origin Event",
          startTime: "2026-12-20T18:00:00.000Z",
        }),
      }),
    );
    expect(blockedNoOrigin.status).toBe(403);

    const endpoints: Array<{
      name: string;
      method: string;
      path: string;
      body?: Record<string, unknown>;
    }> = [
      {
        name: "events",
        method: "POST",
        path: "/events",
        body: { title: "Wiring Event", startTime: "2026-12-20T18:00:00.000Z" },
      },
      {
        name: "series",
        method: "POST",
        path: "/series",
        body: {
          title: "Wiring Series",
          rrule: "FREQ=WEEKLY;COUNT=2",
          dtstart: "2026-12-20T18:00:00.000Z",
        },
      },
      {
        name: "settings",
        method: "PATCH",
        path: "/me/settings",
        body: { attendanceVisibility: "connections" },
      },
      { name: "closeFriends", method: "GET", path: "/close-friends" },
      { name: "onboarding", method: "GET", path: "/me/onboarding" },
      { name: "account", method: "GET", path: "/account/deletion-status" },
    ];

    for (const ep of endpoints) {
      const makeReq = (cookie: string) =>
        new Request(`http://localhost${ep.path}`, {
          method: ep.method,
          headers: {
            ...(ep.body ? { "content-type": "application/json", origin: ORIGIN } : {}),
            cookie,
          },
          ...(ep.body ? { body: JSON.stringify(ep.body) } : {}),
        });

      const refusedLegacy = await app.handle(makeReq(legacyCookie));
      expect(refusedLegacy.status, `${ep.name} must refuse legacy cookie`).toBe(401);

      const acceptedHost = await app.handle(makeReq(hostCookie));
      expect(acceptedHost.status, `${ep.name} must accept __Host- cookie`).not.toBe(401);
      expect(acceptedHost.status, `${ep.name} must not 403 with allowed Origin`).not.toBe(403);
    }
  });
});

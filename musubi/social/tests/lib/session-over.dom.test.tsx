import { OsnAuth } from "@osn/client";
import { AuthProvider, useAuth } from "@osn/client/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, render, waitFor } from "@tools/solid-testing";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { osnAuth } from "../../src/lib/auth";
import { writeDeleteAccountDraft } from "../../src/lib/delete-account-draft";
import {
  captureEmailLinkSecret,
  clearEmailLinkSecret,
  emailLinkSecret,
} from "../../src/lib/email-link";
import { signOut } from "../../src/lib/sign-out";

const REQUEST = "signup_0123456789ab";
const WAITS = [
  "osn.step_up.pending",
  "osn.email_change.pending",
  "osn.verify.link",
  "musubi.delete_account.draft",
] as const;

const waits = () => WAITS.filter((key) => sessionStorage.getItem(key) !== null);

function leaveWaits() {
  sessionStorage.setItem("osn.step_up.pending", JSON.stringify({ requestId: "stepup_1" }));
  sessionStorage.setItem("osn.email_change.pending", JSON.stringify({ requestId: "email_1" }));
  writeDeleteAccountDraft({ profileId: "usr_alice", everything: false, answers: {} });
  window.history.replaceState(null, "", `/verify/${REQUEST}#${"c".repeat(64)}`);
  captureEmailLinkSecret();
  expect(waits()).toEqual([...WAITS]);
}

const requests: Array<{ path: string; waits: readonly string[] }> = [];
let token: () => Response;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

let auth: ReturnType<typeof useAuth>;
function Reader() {
  auth = useAuth();
  return null;
}

beforeEach(() => {
  requests.length = 0;
  token = () => json(503, { error: "temporarily_unavailable" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const { pathname } = new URL(input instanceof Request ? input.url : String(input));
      requests.push({ path: pathname, waits: waits() });
      return pathname === "/token" ? token() : json(200, {});
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
  clearEmailLinkSecret();
  window.history.replaceState(null, "", "/");
});

describe("what the tab waits on goes with the session", () => {
  it.each([
    ["the page's own logout", () => auth.logout()],
    ["the account menu's Sign out", () => signOut(auth.logout)],
  ])("%s forgets it before osn-api is told", async (_, leave) => {
    render(() => (
      <AuthProvider auth={osnAuth}>
        <Reader />
      </AuthProvider>
    ));
    leaveWaits();

    await leave();

    expect(requests.find((request) => request.path === "/logout")).toEqual({
      path: "/logout",
      waits: [],
    });
    expect(waits()).toEqual([]);
    expect(emailLinkSecret(REQUEST)).toBeNull();
  });

  it("a session osn-api refuses to renew forgets it", async () => {
    await osnAuth.run(
      Effect.flatMap(OsnAuth, (service) =>
        service.setSession({
          accessToken: `h.${btoa(JSON.stringify({ sub: "usr_alice" }))}.s`,
          idToken: null,
          expiresAt: epochMilliseconds() + 300_000,
          scopes: [],
        }),
      ),
    );
    leaveWaits();
    token = () => json(401, { error: "invalid_grant" });

    await osnAuth
      .run(Effect.flatMap(OsnAuth, (service) => service.refreshSession()))
      .catch(() => undefined);

    await waitFor(() => expect(waits()).toEqual([]));
    expect(emailLinkSecret(REQUEST)).toBeNull();
  });
});

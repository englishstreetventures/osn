import { epochMilliseconds } from "@shared/temporal/now";
import { Effect, Option, type Layer } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import openapi from "../../../shared/openapi/osn.json";
import { ROTATION_RACE_MESSAGE } from "../../api/src/lib/grant-failure";
import { AuthError, DatabaseError } from "../../api/src/services/auth/errors";
import { createOsnAuthRuntime } from "../src/runtime";
import { Storage, createEphemeralStorage } from "../src/storage";
import { decodeDeleteProfileResponse } from "../src/tokens";
import { fakeSleeps, untilSettled } from "./helpers/fake-sleeps";

const ISSUER = "https://osn.example.com";
const KEY = "@osn/client:account_session";
const SUB = "usr_default00001";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function jwt(claims: object): string {
  const enc = (o: object) =>
    btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${enc({ alg: "none" })}.${enc(claims)}.sig`;
}

function seeded(): Layer.Layer<Storage> {
  const storage = createEphemeralStorage();
  const account = { hasSession: true, activeProfileId: SUB };
  Effect.runSync(
    Effect.flatMap(Storage, (s) => s.set(KEY, JSON.stringify(account))).pipe(
      Effect.provide(storage),
    ),
  );
  return storage;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function granted(): Response {
  const now = Math.floor(epochMilliseconds() / 1000);
  return json(200, {
    access_token: jwt({ sub: SUB, iat: now, exp: now + 300 }),
    token_type: "Bearer",
    expires_in: 300,
    scope: "openid",
  });
}

describe("a refused grant osn-api marks as 'status unknown'", () => {
  it.each([
    ["the rotation race", new AuthError({ message: ROTATION_RACE_MESSAGE })],
    ["a DatabaseError", new DatabaseError({ cause: "down" })],
  ])("%s, printed as the route prints it, is retried once", async (_name, failure) => {
    let grants = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) !== `${ISSUER}/token`) return json(200, { ok: true });
      grants += 1;
      if (grants === 1) {
        return json(400, { error: "invalid_grant", message: String(failure) });
      }
      return granted();
    });
    vi.stubGlobal("fetch", fetchMock);
    const runtime = createOsnAuthRuntime({ issuerUrl: ISSUER }, { storage: seeded() });
    fakeSleeps();

    const res = await untilSettled(runtime.authFetch(`${ISSUER}/thing`));

    expect(res.status).toBe(200);
    expect(grants).toBe(2);
  });
});

describe("the grant's profile_id", () => {
  it("is a field POST /token accepts, in the form the client sends", async () => {
    const body = (
      openapi as unknown as {
        paths: Record<
          string,
          Record<
            string,
            {
              requestBody: {
                content: Record<string, { schema: { properties: Record<string, unknown> } }>;
              };
            }
          >
        >;
      }
    ).paths["/token"]!["post"]!.requestBody.content["application/x-www-form-urlencoded"]!;

    expect(Object.keys(body.schema.properties)).toContain("profile_id");

    let sent = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) !== `${ISSUER}/token`) return json(200, { ok: true });
        sent = String(init?.body);
        return granted();
      }),
    );
    const runtime = createOsnAuthRuntime({ issuerUrl: ISSUER }, { storage: seeded() });
    await runtime.authFetch(`${ISSUER}/thing`);

    const fields = [...new URLSearchParams(sent).keys()];
    expect(fields).toContain("profile_id");
    for (const field of fields) expect(Object.keys(body.schema.properties)).toContain(field);
  });

  it("after the active profile is deleted, comes from a field POST /profiles/delete always answers", () => {
    const answer = (
      openapi as unknown as {
        paths: Record<
          string,
          Record<
            string,
            {
              responses: Record<
                string,
                {
                  content: Record<
                    string,
                    {
                      schema: {
                        required?: string[];
                        properties: Record<string, { type?: string }>;
                      };
                    }
                  >;
                }
              >;
            }
          >
        >;
      }
    ).paths["/profiles/delete"]!["post"]!.responses["200"]!.content["application/json"]!;

    expect(answer.schema.required).toContain("default_profile_id");

    const named = "usr_default00002";
    const minimal = Object.fromEntries(
      (answer.schema.required ?? []).map((field) => [
        field,
        answer.schema.properties[field]?.type === "boolean" ? true : named,
      ]),
    );
    expect(Option.getOrUndefined(decodeDeleteProfileResponse(minimal))?.default_profile_id).toBe(
      named,
    );
  });
});

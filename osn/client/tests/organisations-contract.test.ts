import { afterEach, describe, expect, it, vi } from "vitest";

import openapi from "../../../shared/openapi/osn.json";
import {
  createOrgClient,
  type OrgCaller,
  type OrgClient,
  type OrgInvite,
  type OrgMember,
  type OrgPendingInvite,
  type OrgSummary,
} from "../src/organisations";
import { authFetchSpy, expectAllThroughAuthFetch } from "./helpers/auth-fetch-spy";

const authFetch = authFetchSpy();

interface Schema {
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
}

interface Operation {
  parameters?: { in: string; name: string }[];
  requestBody?: { content: Record<string, { schema: Schema }> };
  responses: Record<string, { content?: Record<string, { schema: Schema }> }>;
}

const spec = openapi as unknown as { paths: Record<string, Record<string, Operation>> };

const client = createOrgClient({ issuerUrl: "https://osn.example.com", authFetch });

afterEach(() => {
  expectAllThroughAuthFetch(authFetch, "same-origin");
  vi.unstubAllGlobals();
});

const trimSlashes = (path: string) => path.replace(/^\/+|\/+$/g, "");

function operationFor(method: string, url: string): Operation | undefined {
  const segments = trimSlashes(new URL(url).pathname).split("/").map(decodeURIComponent);
  for (const [template, operations] of Object.entries(spec.paths)) {
    const parts = trimSlashes(template).split("/");
    if (parts.length !== segments.length) continue;
    if (!parts.every((part, i) => /^\{[^}]+\}$/.test(part) || part === segments[i])) continue;
    const operation = operations[method.toLowerCase()];
    if (operation) return operation;
  }
  return undefined;
}

async function sent(run: () => Promise<unknown>) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve({}),
  });
  vi.stubGlobal("fetch", fetchMock);
  await run();
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return {
    method: init.method ?? "GET",
    url,
    body: typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null,
  };
}

const CALLS: Record<keyof OrgClient, () => Promise<unknown>> = {
  listMyOrgs: () => client.listMyOrgs({ limit: 5, offset: 0 }),
  getOrg: () => client.getOrg("acme"),
  createOrg: () => client.createOrg({ handle: "acme", name: "Acme", description: "d" }),
  updateOrg: () => client.updateOrg("acme", { name: "Acme", description: "d" }),
  deleteOrg: () => client.deleteOrg("acme"),
  listMembers: () => client.listMembers("acme", { limit: 5, offset: 10 }),
  removeMember: () => client.removeMember("acme", "alice"),
  updateMemberRole: () => client.updateMemberRole("acme", "alice", "admin"),
  declineOwnership: () => client.declineOwnership("acme"),
  declineOwnershipStatus: () => client.declineOwnershipStatus("acme"),
  invite: () => client.invite("acme", "alice", "admin"),
  listInvites: () => client.listInvites("acme", { limit: 5, offset: 10 }),
  withdrawInvite: () => client.withdrawInvite("acme", "alice"),
  acceptInvite: () => client.acceptInvite("acme"),
  declineInvite: () => client.declineInvite("acme"),
  leave: () => client.leave("acme"),
  offerOwnership: () => client.offerOwnership("acme", "alice"),
};

function successBody(method: string, template: string): Schema {
  const operation = spec.paths[template]?.[method];
  const response = operation?.responses["200"] ?? operation?.responses["201"];
  const schema = response?.content?.["application/json"]?.schema;
  if (!schema) throw new Error(`no success body for ${method} ${template}`);
  return schema;
}

const fieldsOf = (schema: Schema | undefined) => new Set(Object.keys(schema?.properties ?? {}));
const keysOf = (record: Record<string, true>) => new Set(Object.keys(record));

const ORG_SUMMARY: Record<keyof OrgSummary, true> = {
  handle: true,
  name: true,
  description: true,
  avatarUrl: true,
  createdAt: true,
  updatedAt: true,
};

const ORG_MEMBER: Record<keyof OrgMember, true> = {
  handle: true,
  displayName: true,
  role: true,
  joinedAt: true,
};

const ORG_CALLER: Record<keyof OrgCaller, true> = { role: true, owner: true };

const ORG_PENDING_INVITE: Record<keyof OrgPendingInvite, true> = {
  kind: true,
  role: true,
  expiresAt: true,
  organisation: true,
  inviter: true,
};
const PENDING_ORGANISATION: Record<keyof OrgPendingInvite["organisation"], true> = {
  handle: true,
  name: true,
  avatarUrl: true,
};
const PENDING_INVITER: Record<keyof OrgPendingInvite["inviter"], true> = {
  handle: true,
  displayName: true,
};

const ORG_INVITE: Record<keyof OrgInvite, true> = {
  kind: true,
  role: true,
  expiresAt: true,
  createdAt: true,
  invitee: true,
  inviterHandle: true,
};
const INVITEE: Record<keyof OrgInvite["invitee"], true> = { handle: true, displayName: true };

type Body<K extends keyof OrgClient> = Awaited<ReturnType<OrgClient[K]>>;

const LIST_MY_ORGS: Record<keyof Body<"listMyOrgs">, true> = {
  organisations: true,
  invites: true,
};
const LIST_INVITES: Record<keyof Body<"listInvites">, true> = { invites: true };
const ACCEPT: Record<keyof Body<"acceptInvite">, true> = { ok: true, kind: true };
const GET_ORG: Record<keyof Body<"getOrg">, true> = {
  organisation: true,
  caller: true,
  offer: true,
};
const OFFER: Record<keyof Body<"offerOwnership">, true> = { ok: true, offer: true };
const CREATE_ORG: Record<keyof Body<"createOrg">, true> = { ok: true, organisation: true };
const UPDATE_ORG: Record<keyof Body<"updateOrg">, true> = { ok: true, organisation: true };
const LIST_MEMBERS: Record<keyof Body<"listMembers">, true> = { members: true };
const DECLINE: Record<keyof Body<"declineOwnership">, true> = { outcome: true };
const DECLINE_STATUS: Record<keyof Body<"declineOwnershipStatus">, true> = { declineUntil: true };

describe("organisations client against shared/openapi/osn.json", () => {
  it.each(Object.entries(CALLS))("%s calls a route the spec has", async (_name, run) => {
    const request = await sent(run);
    const operation = operationFor(request.method, request.url);
    expect(operation, `${request.method} ${new URL(request.url).pathname}`).toBeDefined();
    const accepted = new Set(
      (operation?.parameters ?? [])
        .filter((parameter) => parameter.in === "query")
        .map((parameter) => parameter.name),
    );
    expect(
      [...new URL(request.url).searchParams.keys()].filter((key) => !accepted.has(key)),
      "query keys the route does not accept",
    ).toEqual([]);
  });

  it.each(
    (["createOrg", "updateOrg", "invite", "updateMemberRole"] as const).map(
      (name) => [name, CALLS[name]] as const,
    ),
  )("%s sends a body its route accepts", async (_name, run) => {
    const request = await sent(run);
    const schema = operationFor(request.method, request.url)?.requestBody?.content[
      "application/json"
    ]?.schema;
    expect(schema, "request body schema").toBeDefined();
    const accepted = Object.keys(schema?.properties ?? {});
    const keys = Object.keys(request.body ?? {});
    expect(
      keys.filter((key) => !accepted.includes(key)),
      "keys the route does not accept",
    ).toEqual([]);
    expect(
      (schema?.required ?? []).filter((key) => !keys.includes(key)),
      "required keys left out",
    ).toEqual([]);
  });

  it("OrgSummary names the fields every organisation route answers with", () => {
    const expected = keysOf(ORG_SUMMARY);
    expect(
      fieldsOf(successBody("get", "/organisations/").properties?.organisations?.items),
    ).toEqual(expected);
    expect(
      fieldsOf(successBody("get", "/organisations/{handle}").properties?.organisation),
    ).toEqual(expected);
    expect(fieldsOf(successBody("post", "/organisations/").properties?.organisation)).toEqual(
      expected,
    );
    expect(
      fieldsOf(successBody("patch", "/organisations/{handle}").properties?.organisation),
    ).toEqual(expected);
  });

  it("OrgCaller names the fields of the caller's standing", () => {
    expect(fieldsOf(successBody("get", "/organisations/{handle}").properties?.caller)).toEqual(
      keysOf(ORG_CALLER),
    );
  });

  it("OrgMember names the fields of a roster row", () => {
    expect(
      fieldsOf(successBody("get", "/organisations/{handle}/members").properties?.members?.items),
    ).toEqual(keysOf(ORG_MEMBER));
  });

  it("OrgPendingInvite names the fields of an invite the caller's list carries", () => {
    const invite = successBody("get", "/organisations/").properties?.invites?.items;
    expect(fieldsOf(invite)).toEqual(keysOf(ORG_PENDING_INVITE));
    expect(fieldsOf(invite?.properties?.organisation)).toEqual(keysOf(PENDING_ORGANISATION));
    expect(fieldsOf(invite?.properties?.inviter)).toEqual(keysOf(PENDING_INVITER));
  });

  it("OrgInvite names the fields of an invite an admin's list carries, and of the standing offer", () => {
    const invite = successBody("get", "/organisations/{handle}/invites").properties?.invites?.items;
    const read = successBody("get", "/organisations/{handle}").properties?.offer;
    const offered = successBody("post", "/organisations/{handle}/ownership-offer/{profileHandle}")
      .properties?.offer;
    for (const listed of [invite, read, offered]) {
      expect(fieldsOf(listed)).toEqual(keysOf(ORG_INVITE));
      expect(fieldsOf(listed?.properties?.invitee)).toEqual(keysOf(INVITEE));
    }
  });

  it("each read and write declares the body its route answers with", () => {
    expect(fieldsOf(successBody("get", "/organisations/"))).toEqual(keysOf(LIST_MY_ORGS));
    expect(fieldsOf(successBody("get", "/organisations/{handle}"))).toEqual(keysOf(GET_ORG));
    expect(fieldsOf(successBody("post", "/organisations/"))).toEqual(keysOf(CREATE_ORG));
    expect(fieldsOf(successBody("patch", "/organisations/{handle}"))).toEqual(keysOf(UPDATE_ORG));
    expect(fieldsOf(successBody("post", "/organisations/{handle}/decline-ownership"))).toEqual(
      keysOf(DECLINE),
    );
    expect(fieldsOf(successBody("get", "/organisations/{handle}/decline-ownership"))).toEqual(
      keysOf(DECLINE_STATUS),
    );
    expect(fieldsOf(successBody("get", "/organisations/{handle}/members"))).toEqual(
      keysOf(LIST_MEMBERS),
    );
    expect(fieldsOf(successBody("get", "/organisations/{handle}/invites"))).toEqual(
      keysOf(LIST_INVITES),
    );
    expect(fieldsOf(successBody("post", "/organisations/{handle}/invite-accept"))).toEqual(
      keysOf(ACCEPT),
    );
    expect(
      fieldsOf(successBody("post", "/organisations/{handle}/ownership-offer/{profileHandle}")),
    ).toEqual(keysOf(OFFER));
  });
});

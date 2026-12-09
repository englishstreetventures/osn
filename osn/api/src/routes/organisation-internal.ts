import { DbLive, type Db } from "@osn/db/service";
import { Layer } from "effect";
import { Elysia, t } from "elysia";

import { requireArc } from "../lib/arc-middleware";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import { makeSafeError } from "../lib/safe-error";
import { createOrganisationService } from "../services/organisation";

const AUDIENCE = "osn-api";
const SCOPE_ORG_READ = "org:read";
const _SCOPE_ORG_WRITE = "org:write";
void _SCOPE_ORG_WRITE;

function orgSummary(o: {
  id: string;
  handle: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  ownerId: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: o.id,
    handle: o.handle,
    name: o.name,
    description: o.description ?? null,
    avatarUrl: o.avatarUrl ?? null,
    ownerId: o.ownerId,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  };
}

const safeError = makeSafeError(["OrgError", "NotFoundError"]);

export function createInternalOrganisationRoutes(
  dbLayer: Layer.Layer<Db> = DbLive,
  runtime?: AppRuntime,
) {
  const org = createOrganisationService();

  const { run } = makeAppRunner(runtime, dbLayer);

  return new Elysia({ prefix: "/organisations/internal" })
    .get(
      "/profile-orgs",
      async ({ query, headers, set }) => {
        const caller = await requireArc(headers.authorization, set, run, AUDIENCE, SCOPE_ORG_READ);
        if (!caller) return { error: "Unauthorized" };

        try {
          const list = await run(org.listProfileOrganisations(query.profileId));
          return { organisations: list.map(orgSummary) };
        } catch (e) {
          set.status = 500;
          return { error: safeError(e) };
        }
      },
      {
        query: t.Object({
          profileId: t.String({ minLength: 1, maxLength: 50 }),
        }),
      },
    )
    .get(
      "/membership",
      async ({ query, headers, set }) => {
        const caller = await requireArc(headers.authorization, set, run, AUDIENCE, SCOPE_ORG_READ);
        if (!caller) return { error: "Unauthorized" };

        try {
          const role = await run(org.getMemberRole(query.orgId, query.profileId));
          return { role };
        } catch (e) {
          set.status = 500;
          return { error: safeError(e) };
        }
      },
      {
        query: t.Object({
          orgId: t.String({ minLength: 1, maxLength: 50 }),
          profileId: t.String({ minLength: 1, maxLength: 50 }),
        }),
      },
    );
}

import {
  accounts,
  blocks,
  connections,
  organisationMembers,
  organisations,
  users,
} from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { jsonEachIn } from "@shared/db-utils";
import {
  handlePrefixRange,
  hasScanworthyToken,
  joinTokens,
  likeContains,
  normaliseHandleQuery,
  tokenContentLength,
  tokeniseQuery,
  tokensPrefixName,
} from "@shared/db-utils/search";
import { and, asc, eq, gte, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { alias, unionAll, type SQLiteColumn } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

class DatabaseError extends Data.TaggedError("DatabaseError")<{
  readonly cause: unknown;
}> {}

const MAX_MY_CONNECTIONS_FOR_FOF = 500;

const MAX_MY_EDGE_ROWS = 1_000;

const MAX_MY_ORGANISATIONS = 50;

const MAX_FOF_FANOUT_ROWS = 10_000;

const MAX_ORG_COMEMBER_ROWS = 2_000;

const MAX_ORG_COMEMBER_ARMS_PER_QUERY = 5;

function hydrateOrganisation(
  organisationId: string | null,
  organisationMap: Map<string, { handle: string; name: string }>,
): { handle: string; name: string } | null {
  if (organisationId === null) return null;
  const organisation = organisationMap.get(organisationId);
  return organisation ? { handle: organisation.handle, name: organisation.name } : null;
}

const MIN_SEARCH_QUERY_LENGTH = 1;

const MIN_GLOBAL_QUERY_LENGTH = 2;

const MIN_INFIX_QUERY_LENGTH = 3;

const MAX_QUERY_TOKENS = 6;

const MAX_CONNECTION_MATCH_ROWS = 50;

const SEARCH_OVERFETCH_FACTOR = 3;

type SuggestionReason = "mutual_connections" | "shared_organisation";

interface Suggestion {
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  mutualCount: number;
  reason: SuggestionReason;
  sharedOrganisation: { handle: string; name: string } | null;
}

type SearchConnectionState = "none" | "pending_sent" | "pending_received" | "connected";

export interface ProfileSearchResult {
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  connectionStatus: SearchConnectionState;
}

interface ProfileRow {
  id: string;
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface OrganisationSearchResult {
  handle: string;
  name: string;
  avatarUrl: string | null;
  isMember: boolean;
}

interface ParsedQuery {
  readonly phrase: string;
  readonly tokens: string[];
  readonly handleQuery: string;
  readonly contentLength: number;
}

function parseQuery(raw: string): ParsedQuery {
  const phrase = normaliseHandleQuery(raw);
  const allTokens = tokeniseQuery(phrase);
  const tokens = allTokens.slice(0, MAX_QUERY_TOKENS);
  return {
    phrase,
    tokens,
    handleQuery: joinTokens(tokens),
    contentLength: tokenContentLength(tokens),
  };
}

const LEXICAL_SCORE = {
  exactHandle: 100,
  handlePrefix: 60,
  nameTokenPrefix: 50,
  handleInfix: 25,
  nameInfix: 20,
  none: 0,
} as const;

const PROXIMITY_SCORE = {
  connected: 40,
  pending: 25,
  sharedOrganisation: 15,
  none: 0,
} as const;

function lexicalScore(handle: string, name: string | null, query: ParsedQuery): number {
  const { phrase, tokens, handleQuery } = query;
  if (handle === handleQuery) return LEXICAL_SCORE.exactHandle;
  if (handleQuery.length > 0 && handle.startsWith(handleQuery)) return LEXICAL_SCORE.handlePrefix;
  if (tokensPrefixName(name, tokens)) return LEXICAL_SCORE.nameTokenPrefix;
  if (handleQuery.length > 0 && handle.includes(handleQuery)) return LEXICAL_SCORE.handleInfix;
  const lowered = name?.toLowerCase() ?? "";
  if (lowered.includes(phrase)) return LEXICAL_SCORE.nameInfix;
  if (lowered.length > 0 && tokens.length > 0 && tokens.every((t) => lowered.includes(t))) {
    return LEXICAL_SCORE.nameInfix;
  }
  return LEXICAL_SCORE.none;
}

function compareRanked<T extends { handle: string; score: number; lexical: number }>(
  a: T,
  b: T,
): number {
  return b.score - a.score || b.lexical - a.lexical || (a.handle < b.handle ? -1 : 1);
}

function containsAllTokens(tokens: string[], ...columns: SQLiteColumn[]) {
  return and(
    ...tokens.map((token) => {
      const pattern = likeContains(token);
      return or(...columns.map((column) => sql`${column} LIKE ${pattern} ESCAPE '\\'`));
    }),
  );
}

export function createRecommendationService() {
  const suggestConnections = (
    profileId: string,
    limit = 10,
  ): Effect.Effect<Suggestion[], DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const safeLimit = Math.min(Math.max(Number.isFinite(limit) ? limit : 10, 1), 50);

      const [myEdgeRows, blockRows, myOrgRows] = yield* Effect.all(
        [
          Effect.tryPromise({
            try: () =>
              db
                .select({
                  requesterId: connections.requesterId,
                  addresseeId: connections.addresseeId,
                  status: connections.status,
                })
                .from(connections)
                .where(
                  or(
                    eq(connections.requesterId, profileId),
                    eq(connections.addresseeId, profileId),
                  ),
                )
                .limit(MAX_MY_EDGE_ROWS),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          Effect.tryPromise({
            try: () =>
              db
                .select({ blockerId: blocks.blockerId, blockedId: blocks.blockedId })
                .from(blocks)
                .where(or(eq(blocks.blockerId, profileId), eq(blocks.blockedId, profileId))),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          Effect.tryPromise({
            try: () =>
              db
                .select({ organisationId: organisationMembers.organisationId })
                .from(organisationMembers)
                .where(eq(organisationMembers.profileId, profileId))
                .limit(MAX_MY_ORGANISATIONS),
            catch: (cause) => new DatabaseError({ cause }),
          }),
        ],
        { concurrency: "unbounded" },
      );

      const counterpartOf = (row: { requesterId: string; addresseeId: string }) =>
        row.requesterId === profileId ? row.addresseeId : row.requesterId;

      const myConnectionIds = myEdgeRows
        .filter((r) => r.status === "accepted")
        .map(counterpartOf)
        .slice(0, MAX_MY_CONNECTIONS_FOR_FOF);

      const blockedIds = blockRows.map((r) =>
        r.blockerId === profileId ? r.blockedId : r.blockerId,
      );
      const myOrgIds = myOrgRows.map((r) => r.organisationId);

      const myConnectionIdSet = new Set(myConnectionIds);
      const excludeIds = new Set<string>([
        profileId,
        ...myEdgeRows.map(counterpartOf),
        ...blockedIds,
      ]);

      if (myConnectionIds.length === 0 && myOrgIds.length === 0) return [];

      const [fofRows, coMemberRows] = yield* Effect.all(
        [
          myConnectionIds.length === 0
            ? Effect.succeed([] as { requesterId: string; addresseeId: string }[])
            : Effect.tryPromise({
                try: () => {
                  const myConnectionsSeed = db
                    .select({
                      counterpart: sql<string>`(CASE WHEN ${connections.requesterId} = ${profileId} THEN ${connections.addresseeId} ELSE ${connections.requesterId} END)`,
                    })
                    .from(connections)
                    .where(
                      and(
                        eq(connections.status, "accepted"),
                        or(
                          eq(connections.requesterId, profileId),
                          eq(connections.addresseeId, profileId),
                        ),
                      ),
                    )
                    .limit(MAX_MY_CONNECTIONS_FOR_FOF);

                  return db
                    .select({
                      requesterId: connections.requesterId,
                      addresseeId: connections.addresseeId,
                    })
                    .from(connections)
                    .where(
                      and(
                        eq(connections.status, "accepted"),
                        or(
                          inArray(connections.requesterId, myConnectionsSeed),
                          inArray(connections.addresseeId, myConnectionsSeed),
                        ),
                      ),
                    )
                    .limit(MAX_FOF_FANOUT_ROWS);
                },
                catch: (cause) => new DatabaseError({ cause }),
              }),
          myOrgIds.length === 0
            ? Effect.succeed([] as { profileId: string; organisationId: string }[])
            : Effect.gen(function* () {
                const orgComemberShare = Math.floor(MAX_ORG_COMEMBER_ROWS / myOrgIds.length);
                const sortedOrgIds = [...myOrgIds].toSorted();
                const batches: string[][] = [];
                for (let i = 0; i < sortedOrgIds.length; i += MAX_ORG_COMEMBER_ARMS_PER_QUERY) {
                  batches.push(sortedOrgIds.slice(i, i + MAX_ORG_COMEMBER_ARMS_PER_QUERY));
                }

                const batchResults = yield* Effect.all(
                  batches.map((batchOrgIds) =>
                    Effect.tryPromise({
                      try: () => {
                        const arms = batchOrgIds.map((organisationId, index) => {
                          const capped = db
                            .select({
                              profileId: organisationMembers.profileId,
                              organisationId: organisationMembers.organisationId,
                            })
                            .from(organisationMembers)
                            .where(eq(organisationMembers.organisationId, organisationId))
                            .orderBy(asc(organisationMembers.profileId))
                            .limit(orgComemberShare)
                            .as(`org_share_${index}`);
                          return db
                            .select({
                              profileId: capped.profileId,
                              organisationId: capped.organisationId,
                            })
                            .from(capped);
                        });
                        return arms.length === 1
                          ? arms[0]!
                          : unionAll(arms[0]!, arms[1]!, ...arms.slice(2));
                      },
                      catch: (cause) => new DatabaseError({ cause }),
                    }),
                  ),
                  { concurrency: MAX_ORG_COMEMBER_ARMS_PER_QUERY },
                );

                return batchResults.flat();
              }),
        ],
        { concurrency: "unbounded" },
      );

      interface Candidate {
        mutualCount: number;
        organisationCount: number;
        sharedOrganisationId: string | null;
      }
      const candidates = new Map<string, Candidate>();
      const candidateFor = (id: string): Candidate => {
        const existing = candidates.get(id);
        if (existing) return existing;
        const fresh: Candidate = {
          mutualCount: 0,
          organisationCount: 0,
          sharedOrganisationId: null,
        };
        candidates.set(id, fresh);
        return fresh;
      };

      for (const row of fofRows) {
        const isMutualRequester = myConnectionIdSet.has(row.requesterId);
        const isMutualAddressee = myConnectionIdSet.has(row.addresseeId);

        if (isMutualRequester && isMutualAddressee) continue;

        const candidateId = isMutualRequester ? row.addresseeId : row.requesterId;

        if (excludeIds.has(candidateId)) continue;

        candidateFor(candidateId).mutualCount += 1;
      }

      for (const row of coMemberRows) {
        if (excludeIds.has(row.profileId)) continue;
        const candidate = candidateFor(row.profileId);
        candidate.organisationCount += 1;
        candidate.sharedOrganisationId ??= row.organisationId;
      }

      if (candidates.size === 0) return [];

      const sorted = [...candidates.entries()]
        .toSorted(
          ([idA, a], [idB, b]) =>
            b.mutualCount - a.mutualCount ||
            b.organisationCount - a.organisationCount ||
            (idA < idB ? -1 : idA > idB ? 1 : 0),
        )
        .slice(0, safeLimit);

      const rankedIds = sorted.map(([id]) => id);
      const recheckExcludedIds =
        rankedIds.length === 0
          ? new Set<string>()
          : yield* Effect.tryPromise({
              try: async () => {
                const freshConnectionCounterparts = db
                  .select({
                    counterpart:
                      sql<string>`(CASE WHEN ${connections.requesterId} = ${profileId} THEN ${connections.addresseeId} ELSE ${connections.requesterId} END)`.as(
                        "counterpart",
                      ),
                  })
                  .from(connections)
                  .where(
                    or(
                      eq(connections.requesterId, profileId),
                      eq(connections.addresseeId, profileId),
                    ),
                  )
                  .limit(MAX_MY_EDGE_ROWS)
                  .as("fresh_connection_counterparts");

                const freshBlockCounterparts = db
                  .select({
                    counterpart:
                      sql<string>`(CASE WHEN ${blocks.blockerId} = ${profileId} THEN ${blocks.blockedId} ELSE ${blocks.blockerId} END)`.as(
                        "counterpart",
                      ),
                  })
                  .from(blocks)
                  .where(or(eq(blocks.blockerId, profileId), eq(blocks.blockedId, profileId)))
                  .limit(MAX_MY_EDGE_ROWS)
                  .as("fresh_block_counterparts");

                const [freshEdges, freshBlocks] = await Promise.all([
                  db
                    .select({ counterpart: freshConnectionCounterparts.counterpart })
                    .from(freshConnectionCounterparts)
                    // oxlint-disable-next-line house/no-unbounded-in-array -- at most 50 ids (safeLimit), 54 parameters in all
                    .where(inArray(freshConnectionCounterparts.counterpart, rankedIds)),
                  db
                    .select({ counterpart: freshBlockCounterparts.counterpart })
                    .from(freshBlockCounterparts)
                    // oxlint-disable-next-line house/no-unbounded-in-array -- at most 50 ids (safeLimit), 54 parameters in all
                    .where(inArray(freshBlockCounterparts.counterpart, rankedIds)),
                ]);

                return new Set([
                  ...freshEdges.map((r) => r.counterpart),
                  ...freshBlocks.map((r) => r.counterpart),
                ]);
              },
              catch: (cause) => new DatabaseError({ cause }),
            });

      const survivors =
        recheckExcludedIds.size === 0
          ? sorted
          : sorted.filter(([id]) => !recheckExcludedIds.has(id));

      if (survivors.length === 0) return [];

      const candidateIds = survivors.map(([id]) => id);
      const survivingOrgIds = [
        ...new Set(survivors.map(([, c]) => c.sharedOrganisationId).filter((id) => id !== null)),
      ];

      const [profiles, organisationRows] = yield* Effect.all(
        [
          Effect.tryPromise({
            try: () =>
              db
                .select({
                  id: users.id,
                  handle: users.handle,
                  displayName: users.displayName,
                  avatarUrl: users.avatarUrl,
                })
                .from(users)
                .innerJoin(accounts, eq(users.accountId, accounts.id))
                // oxlint-disable-next-line house/no-unbounded-in-array -- at most 50 ids: survivors of the safeLimit slice
                .where(and(inArray(users.id, candidateIds), isNull(accounts.deletedAt))),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          survivingOrgIds.length === 0
            ? Effect.succeed([] as { id: string; handle: string; name: string }[])
            : Effect.tryPromise({
                try: () =>
                  db
                    .select({
                      id: organisations.id,
                      handle: organisations.handle,
                      name: organisations.name,
                    })
                    .from(organisations)
                    // oxlint-disable-next-line house/no-unbounded-in-array -- at most 50 ids: one per surviving candidate
                    .where(inArray(organisations.id, survivingOrgIds)),
                catch: (cause) => new DatabaseError({ cause }),
              }),
        ],
        { concurrency: "unbounded" },
      );

      const profileMap = new Map(profiles.map((p) => [p.id, p]));
      const organisationMap = new Map(organisationRows.map((o) => [o.id, o]));

      return survivors
        .map(([id, candidate]) => {
          const p = profileMap.get(id);
          if (!p) return null;
          const sharedOrganisation = hydrateOrganisation(
            candidate.sharedOrganisationId,
            organisationMap,
          );
          if (candidate.mutualCount === 0 && sharedOrganisation === null) return null;
          return {
            handle: p.handle,
            displayName: p.displayName,
            avatarUrl: p.avatarUrl,
            mutualCount: candidate.mutualCount,
            reason:
              candidate.mutualCount > 0
                ? ("mutual_connections" as const)
                : ("shared_organisation" as const),
            sharedOrganisation,
          };
        })
        .filter((s): s is Suggestion => s !== null);
    }).pipe(Effect.withSpan("recommendations.suggest_connections"));

  const searchProfiles = (
    profileId: string,
    rawQuery: string,
    limit = 8,
  ): Effect.Effect<ProfileSearchResult[], DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const safeLimit = Math.min(Math.max(Number.isFinite(limit) ? limit : 8, 1), 20);

      const query = parseQuery(rawQuery);
      if (query.contentLength < MIN_SEARCH_QUERY_LENGTH) return [];

      const overfetch = safeLimit * SEARCH_OVERFETCH_FACTOR;
      const containsQuery = containsAllTokens(query.tokens, users.handle, users.displayName);

      const selectGlobal = (where: ReturnType<typeof and>, rows: number) =>
        Effect.tryPromise({
          try: () =>
            db
              .select({
                id: users.id,
                handle: users.handle,
                displayName: users.displayName,
                avatarUrl: users.avatarUrl,
              })
              .from(users)
              .innerJoin(accounts, eq(users.accountId, accounts.id))
              .where(and(isNull(accounts.deletedAt), ne(users.id, profileId), where))
              .orderBy(asc(users.handle))
              .limit(rows),
          catch: (cause) => new DatabaseError({ cause }),
        });

      const selectConnected = (mine: SQLiteColumn, theirs: SQLiteColumn) =>
        Effect.tryPromise({
          try: () =>
            db
              .select({
                id: users.id,
                handle: users.handle,
                displayName: users.displayName,
                avatarUrl: users.avatarUrl,
              })
              .from(connections)
              .innerJoin(users, eq(users.id, theirs))
              .innerJoin(accounts, eq(users.accountId, accounts.id))
              .where(
                and(
                  eq(mine, profileId),
                  isNull(accounts.deletedAt),
                  ne(users.id, profileId),
                  containsQuery,
                ),
              )
              .orderBy(asc(users.handle))
              .limit(MAX_CONNECTION_MATCH_ROWS),
          catch: (cause) => new DatabaseError({ cause }),
        });

      const range = handlePrefixRange(query.handleQuery);
      const runGlobal = query.handleQuery.length >= MIN_GLOBAL_QUERY_LENGTH;
      const matched = new Map<string, ProfileRow>();

      const [sentRows, receivedRows, prefixRows] = yield* Effect.all(
        [
          selectConnected(connections.requesterId, connections.addresseeId),
          selectConnected(connections.addresseeId, connections.requesterId),
          range && runGlobal
            ? selectGlobal(
                and(gte(users.handle, range.lower), lt(users.handle, range.upper)),
                overfetch,
              )
            : Effect.succeed([] as ProfileRow[]),
        ],
        { concurrency: "unbounded" },
      );

      for (const row of [...sentRows, ...receivedRows, ...prefixRows]) matched.set(row.id, row);

      if (matched.size < safeLimit && hasScanworthyToken(query.tokens, MIN_INFIX_QUERY_LENGTH)) {
        for (const row of yield* selectGlobal(containsQuery, overfetch)) {
          matched.set(row.id, row);
        }
      }

      if (matched.size === 0) return [];

      const candidateIds = [...matched.keys()];
      const memberships = alias(organisationMembers, "caller_memberships");

      const [blockRows, edgeRows, sharedOrgRows] = yield* Effect.all(
        [
          Effect.tryPromise({
            try: () =>
              db
                .select({ blockerId: blocks.blockerId, blockedId: blocks.blockedId })
                .from(blocks)
                .where(
                  or(
                    and(
                      eq(blocks.blockerId, profileId),
                      inArray(blocks.blockedId, jsonEachIn(candidateIds)),
                    ),
                    and(
                      eq(blocks.blockedId, profileId),
                      inArray(blocks.blockerId, jsonEachIn(candidateIds)),
                    ),
                  ),
                ),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          Effect.tryPromise({
            try: () =>
              db
                .select({
                  requesterId: connections.requesterId,
                  addresseeId: connections.addresseeId,
                  status: connections.status,
                })
                .from(connections)
                .where(
                  or(
                    and(
                      eq(connections.requesterId, profileId),
                      inArray(connections.addresseeId, jsonEachIn(candidateIds)),
                    ),
                    and(
                      eq(connections.addresseeId, profileId),
                      inArray(connections.requesterId, jsonEachIn(candidateIds)),
                    ),
                  ),
                ),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          Effect.tryPromise({
            try: () =>
              db
                .selectDistinct({ profileId: organisationMembers.profileId })
                .from(memberships)
                .innerJoin(
                  organisationMembers,
                  eq(organisationMembers.organisationId, memberships.organisationId),
                )
                .where(
                  and(
                    eq(memberships.profileId, profileId),
                    inArray(organisationMembers.profileId, jsonEachIn(candidateIds)),
                  ),
                ),
            catch: (cause) => new DatabaseError({ cause }),
          }),
        ],
        { concurrency: "unbounded" },
      );

      for (const row of blockRows) {
        matched.delete(row.blockerId === profileId ? row.blockedId : row.blockerId);
      }
      if (matched.size === 0) return [];

      const stateById = new Map<string, SearchConnectionState>();
      for (const row of edgeRows) {
        const otherId = row.requesterId === profileId ? row.addresseeId : row.requesterId;
        stateById.set(
          otherId,
          row.status === "accepted"
            ? "connected"
            : row.requesterId === profileId
              ? "pending_sent"
              : "pending_received",
        );
      }

      const sharesOrganisation = new Set(sharedOrgRows.map((r) => r.profileId));

      const proximityScore = (id: string): number => {
        const state = stateById.get(id);
        if (state === "connected") return PROXIMITY_SCORE.connected;
        if (state === "pending_sent" || state === "pending_received")
          return PROXIMITY_SCORE.pending;
        if (sharesOrganisation.has(id)) return PROXIMITY_SCORE.sharedOrganisation;
        return PROXIMITY_SCORE.none;
      };

      return [...matched.values()]
        .map((row) => {
          const lexical = lexicalScore(row.handle, row.displayName, query);
          return { row, lexical, handle: row.handle, score: lexical + proximityScore(row.id) };
        })
        .toSorted(compareRanked)
        .slice(0, safeLimit)
        .map(({ row }) => ({
          handle: row.handle,
          displayName: row.displayName,
          avatarUrl: row.avatarUrl,
          connectionStatus: stateById.get(row.id) ?? "none",
        }));
    }).pipe(Effect.withSpan("recommendations.search_profiles"));

  const searchOrganisations = (
    profileId: string,
    rawQuery: string,
    limit = 5,
  ): Effect.Effect<OrganisationSearchResult[], DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const safeLimit = Math.min(Math.max(Number.isFinite(limit) ? limit : 5, 1), 20);

      const query = parseQuery(rawQuery);
      if (query.contentLength < MIN_SEARCH_QUERY_LENGTH) return [];

      const overfetch = safeLimit * SEARCH_OVERFETCH_FACTOR;
      const containsQuery = containsAllTokens(
        query.tokens,
        organisations.handle,
        organisations.name,
      );

      const selectMatching = (where: ReturnType<typeof and>, rows: number) =>
        Effect.tryPromise({
          try: () =>
            db
              .select({
                id: organisations.id,
                handle: organisations.handle,
                name: organisations.name,
                avatarUrl: organisations.avatarUrl,
              })
              .from(organisations)
              .where(where)
              .orderBy(asc(organisations.handle))
              .limit(rows),
          catch: (cause) => new DatabaseError({ cause }),
        });

      const range = handlePrefixRange(query.handleQuery);
      const runGlobal = query.handleQuery.length >= MIN_GLOBAL_QUERY_LENGTH;
      const matches = new Map<
        string,
        { id: string; handle: string; name: string; avatarUrl: string | null }
      >();

      const [memberRows, prefixRows] = yield* Effect.all(
        [
          Effect.tryPromise({
            try: () =>
              db
                .select({
                  id: organisations.id,
                  handle: organisations.handle,
                  name: organisations.name,
                  avatarUrl: organisations.avatarUrl,
                })
                .from(organisationMembers)
                .innerJoin(organisations, eq(organisations.id, organisationMembers.organisationId))
                .where(and(eq(organisationMembers.profileId, profileId), containsQuery))
                .orderBy(asc(organisations.handle))
                .limit(MAX_MY_ORGANISATIONS),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          range && runGlobal
            ? selectMatching(
                and(gte(organisations.handle, range.lower), lt(organisations.handle, range.upper)),
                overfetch,
              )
            : Effect.succeed(
                [] as { id: string; handle: string; name: string; avatarUrl: string | null }[],
              ),
        ],
        { concurrency: "unbounded" },
      );

      for (const row of [...memberRows, ...prefixRows]) matches.set(row.id, row);

      if (matches.size < safeLimit && hasScanworthyToken(query.tokens, MIN_INFIX_QUERY_LENGTH)) {
        for (const row of yield* selectMatching(containsQuery, overfetch)) {
          matches.set(row.id, row);
        }
      }

      if (matches.size === 0) return [];

      const membershipRows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ organisationId: organisationMembers.organisationId })
            .from(organisationMembers)
            .where(
              and(
                eq(organisationMembers.profileId, profileId),
                inArray(organisationMembers.organisationId, jsonEachIn([...matches.keys()])),
              ),
            ),
        catch: (cause) => new DatabaseError({ cause }),
      });

      const memberOf = new Set(membershipRows.map((r) => r.organisationId));

      return [...matches.values()]
        .map((row) => {
          const lexical = lexicalScore(row.handle, row.name, query);
          return {
            row,
            lexical,
            handle: row.handle,
            score: lexical + (memberOf.has(row.id) ? PROXIMITY_SCORE.sharedOrganisation : 0),
          };
        })
        .toSorted(compareRanked)
        .slice(0, safeLimit)
        .map(({ row }) => ({
          handle: row.handle,
          name: row.name,
          avatarUrl: row.avatarUrl,
          isMember: memberOf.has(row.id),
        }));
    }).pipe(Effect.withSpan("recommendations.search_organisations"));

  return { suggestConnections, searchProfiles, searchOrganisations };
}

#!/usr/bin/env bun

import { existsSync, readFileSync } from "node:fs";

import type { BranchPull, Card, IssueReference, IssueSelection, SessionsRoots } from "./index.ts";
import {
  branchCards,
  buildCard,
  cardFileName,
  decideComplexity,
  defaultMetricsDir,
  defaultSessionsRoots,
  issueKey,
  issuesForWarning,
  issuesToRate,
  otherPullRequest,
  parseNumstat,
  ratingLabels,
  recordsByBranch,
  recordsInWindow,
  recordWindow,
  repoProjectPaths,
  resolveRepo,
  sameApartFromGeneratedAt,
  sameRepository,
  selectIssues,
  TRACKER_REPO,
} from "./index.ts";

interface PullRequest {
  number: number;
  headRefName: string;
  mergedAt: string;
  baseRefOid: string;
  headRefOid: string;
  body?: string | null;
  closingIssuesReferences: IssueReference[];
}

const DEFAULT_REPO = "englishstreetventures/osn";

const OPEN_WINDOW = { after: null, until: null };

function isOwnCard(
  disk: { pr?: Partial<Pick<Card["pr"], "number" | "branch" | "generated_at">> } | null,
  number: number | null,
  branch: string,
  window: { after: string | null; until: string | null } = OPEN_WINDOW,
): boolean {
  const owner = disk?.pr?.number;
  if (owner === number) return true;
  if (owner !== null || disk?.pr?.branch !== branch) return false;
  if (window.after === null && window.until === null) return true;

  const written = Date.parse(disk.pr.generated_at ?? "");
  const after = window.after === null ? Number.NEGATIVE_INFINITY : Date.parse(window.after);
  const until = window.until === null ? Number.POSITIVE_INFINITY : Date.parse(window.until);

  return !Number.isNaN(written) && written > after && written <= until;
}

/**
 * The card to write, given the card already on disk: `next`; `next` carrying
 * the disk card's rating; or `null`, meaning leave the disk card as it is.
 * `selection` is what the pull request links, here and in other repositories.
 *
 * A backfill rebuilds every card it can cost, and a run whose label lookup
 * failed, or that can no longer read an issue, produces a card with a null
 * rating. Writing it over a card that holds one throws away the only record of
 * that rating, so the disk card's `complexity` is carried into the new card
 * when its `declared` is set and the new one is not, or when it is `confirmed`
 * and the new one is not. Its `issue` comes with it only when this run links
 * that issue to this repository: the card is public, and an issue block
 * written some other way may name another repository's issue or carry its
 * labels.
 *
 * Two cases are not a lowered rating, or cannot carry one:
 *
 * - `next` records `part-of`. That null is the rule's answer, not a failed
 *   read: the issue's rating describes more than the branch did. A rating
 *   looked up from the issue (`confirmed`, `unconfirmed`) is not carried into
 *   it; one a caller gave by hand is.
 * - The disk rating covers fewer issues than the rating sums now
 *   ({@link issuesToRate}) — a card older than version 3, which rates one
 *   issue, for a pull request that closes several. `declared` is now the sum
 *   over all of them, and one issue's rating under that label would count
 *   several issues of work at one issue's rating. A new sum is written; when
 *   this run has none either, the disk card is left as it is, on its old
 *   version and true to that version's meaning — unless its `issue` names an
 *   issue this run does not link here, or carries labels with no issue: a
 *   public card must not keep those, so the rebuilt card is written instead.
 *
 * The disk card counts as this pull request's by {@link isOwnCard}, so the
 * card `retro` wrote before the pull request had a number keeps its rating too;
 * `window` is this pull request's record window on its branch name.
 */
export function keepRating(
  onDisk: unknown,
  next: Card,
  selection: IssueSelection,
  window: { after: string | null; until: string | null } = OPEN_WINDOW,
): Card | null {
  if (onDisk === null || typeof onDisk !== "object") return next;

  const disk = onDisk as Partial<Pick<Card, "pr" | "issue" | "complexity">>;
  const old = disk.complexity;
  const own = isOwnCard(disk, next.pr.number, next.pr.branch, window);
  if (!own || old === null || typeof old !== "object") {
    return next;
  }

  const oldDeclared = typeof old.declared === "number" ? old.declared : null;
  const lowered =
    (oldDeclared !== null && next.complexity.declared === null) ||
    (old.method === "confirmed" && next.complexity.method !== "confirmed");
  if (!lowered) return next;

  const lookedUp = old.method === "confirmed" || old.method === "unconfirmed";
  if (next.complexity.method === "part-of" && lookedUp) return next;

  const diskIssue = disk.issue?.number;
  const linkedHere =
    typeof diskIssue === "number" &&
    (diskIssue === next.issue.number ||
      selection.closed.includes(diskIssue) ||
      selection.partOf.includes(diskIssue));

  const rated = issuesToRate(selection);
  const covered = typeof old.issues === "number" ? old.issues : oldDeclared === null ? 0 : 1;
  if (covered < rated.here.length + rated.elsewhere.length) {
    if (next.complexity.declared !== null) return next;
    const issueless =
      (diskIssue === null || diskIssue === undefined) && (disk.issue?.labels ?? []).length === 0;

    return linkedHere || issueless ? null : next;
  }

  return {
    ...next,
    issue: linkedHere && disk.issue !== undefined ? disk.issue : next.issue,
    complexity: { declared: oldDeclared, method: old.method, issues: covered },
  };
}

export interface ChangedFile {
  filename: string;
  additions: number;
  deletions: number;
}

interface CommandResult {
  ok: boolean;
  out: string;
}

function sh(command: string[]): CommandResult {
  const result = Bun.spawnSync(command, { stdout: "pipe", stderr: "pipe" });

  return { ok: result.success, out: result.stdout.toString() };
}

function flag(name: string): string | null {
  const index = Bun.argv.indexOf(`--${name}`);

  return index >= 0 && Bun.argv[index + 1] ? Bun.argv[index + 1] : null;
}

/** GitHub's per-file additions and deletions, reshaped into the `git diff
 * --numstat` lines `parseNumstat` already understands. */
export function numstatFromApi(files: ChangedFile[]): string {
  return files
    .filter((f) => {
      if (typeof f.filename !== "string" || /[\t\n\r]/.test(f.filename)) {
        console.warn(`  ⚠️  skipping a changed file whose name carries a tab or newline.`);

        return false;
      }

      return true;
    })
    .map((f) => `${f.additions}\t${f.deletions}\t${f.filename}`)
    .join("\n");
}

function readCardFile(path: string): Card | null {
  try {
    return JSON.parse(readFileSync(path, "utf8") as string) as Card;
  } catch {
    return null;
  }
}

async function ghAsync(command: string[]): Promise<CommandResult> {
  const proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
  const [out] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);

  return { ok: proc.exitCode === 0, out };
}

const FILE_FETCH_CONCURRENCY = 8;

const COMMIT_QUERY_CHUNK = 50;

async function commitCounts(repo: string, numbers: number[]): Promise<Map<number, number>> {
  const [owner, name] = repo.split("/");
  const counts = new Map<number, number>();

  for (let i = 0; i < numbers.length; i += COMMIT_QUERY_CHUNK) {
    const chunk = numbers.slice(i, i + COMMIT_QUERY_CHUNK);
    const fields = chunk
      .map((n) => `p${n}: pullRequest(number: ${n}) { commits { totalCount } }`)
      .join("\n      ");

    const result = await ghAsync([
      "gh",
      "api",
      "graphql",
      "-f",
      `query=query { repository(owner: "${owner}", name: "${name}") { ${fields} } }`,
    ]);

    if (!result.ok) continue;

    let parsed: { data?: { repository?: Record<string, { commits?: { totalCount?: number } }> } };
    try {
      parsed = JSON.parse(result.out) as typeof parsed;
    } catch {
      continue;
    }

    for (const n of chunk) {
      const total = parsed.data?.repository?.[`p${n}`]?.commits?.totalCount;
      if (typeof total === "number") counts.set(n, total);
    }
  }

  return counts;
}

const NODE_QUERY_CHUNK = 50;

async function issueLabelsById(ids: string[]): Promise<Map<string, string[]>> {
  const labels = new Map<string, string[]>();

  for (let i = 0; i < ids.length; i += NODE_QUERY_CHUNK) {
    const chunk = ids.slice(i, i + NODE_QUERY_CHUNK);
    const idList = chunk.map((id) => JSON.stringify(id)).join(", ");

    const result = await ghAsync([
      "gh",
      "api",
      "graphql",
      "-f",
      `query=query { nodes(ids: [${idList}]) { ... on Issue { labels(first: 20) { nodes { name } } } } }`,
    ]);

    let parsed: { data?: { nodes?: ({ labels?: { nodes?: { name: string }[] } } | null)[] } };
    try {
      parsed = JSON.parse(result.out) as typeof parsed;
    } catch {
      continue;
    }

    const nodes = parsed.data?.nodes ?? [];
    chunk.forEach((id, idx) => {
      const node = nodes[idx];
      if (node)
        labels.set(
          id,
          (node.labels?.nodes ?? []).map((l) => l.name),
        );
    });
  }

  return labels;
}

async function fileLists(repo: string, numbers: number[]): Promise<Map<number, ChangedFile[]>> {
  const lists = new Map<number, ChangedFile[]>();
  const queue = [...numbers];

  const worker = async () => {
    for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
      const result = await ghAsync([
        "gh",
        "api",
        "--paginate",
        `repos/${repo}/pulls/${n}/files`,
        "--jq",
        ".[] | {filename, additions, deletions}",
      ]);

      lists.set(
        n,
        result.out
          .split("\n")
          .filter(Boolean)
          .flatMap((line) => {
            try {
              return [JSON.parse(line) as ChangedFile];
            } catch {
              return [];
            }
          }),
      );
    }
  };

  await Promise.all(Array.from({ length: Math.min(FILE_FETCH_CONCURRENCY, queue.length) }, worker));

  return lists;
}

if (import.meta.main) {
  const typedRepo = flag("repo") ?? DEFAULT_REPO;
  const repo = resolveRepo(typedRepo) ?? typedRepo;
  const limit = flag("limit") ?? "100";
  const outDir = flag("out-dir") ?? defaultMetricsDir();
  const sessionsDir: SessionsRoots = flag("sessions-dir") ?? defaultSessionsRoots();
  const dryRun = Bun.argv.includes("--dry-run");

  const listed = sh([
    "gh",
    "pr",
    "list",
    "--repo",
    repo,
    "--state",
    "merged",
    "--limit",
    limit,
    "--json",
    "number,headRefName,mergedAt,baseRefOid,headRefOid,body,closingIssuesReferences",
  ]);

  if (!listed.ok) {
    console.error("❌ pr-metrics backfill: `gh pr list` failed. Is `gh` authenticated?");
    process.exit(1);
  }

  const pulls = JSON.parse(listed.out) as PullRequest[];
  const byBranch = recordsByBranch(sessionsDir, { repoPaths: repoProjectPaths() });

  console.log(
    `pr-metrics backfill: ${pulls.length} merged PR(s), ${byBranch.size} branch(es) with transcripts.`,
  );

  const skipped: number[] = [];
  const heldBack: number[] = [];
  const leftAsIs: number[] = [];
  let written = 0;
  let unchanged = 0;
  const claimed = new Set<string>();

  const carded = pulls.filter((pull) => (byBranch.get(pull.headRefName)?.length ?? 0) > 0);
  for (const pull of pulls) {
    if (!carded.includes(pull)) skipped.push(pull.number);
  }

  const numbers = carded.map((pull) => pull.number);

  const selections = new Map(
    carded.map((pull) => [
      pull.number,
      selectIssues({
        body: pull.body ?? "",
        refs: pull.closingIssuesReferences ?? [],
        repo,
        closedFromBody: false,
      }),
    ]),
  );
  const localIssueIds = new Map<number, Map<number, string>>();
  for (const pull of carded) {
    const ids = new Map<number, string>();
    for (const ref of pull.closingIssuesReferences ?? []) {
      if (ref.id !== undefined && sameRepository(ref, repo)) ids.set(ref.number, ref.id);
    }
    localIssueIds.set(pull.number, ids);
  }
  const uniqueIssueIds = new Set<string>();
  for (const ids of localIssueIds.values()) for (const id of ids.values()) uniqueIssueIds.add(id);

  const trackerIssueIds = new Map<number, Map<string, string>>();
  for (const pull of carded) {
    const wanted = new Set(
      issuesToRate(selections.get(pull.number) as IssueSelection)
        .elsewhere.filter((issue) => issue.repo.toLowerCase() === TRACKER_REPO)
        .map(issueKey),
    );
    const ids = new Map<string, string>();
    for (const ref of pull.closingIssuesReferences ?? []) {
      const key = issueKey({
        repo: `${ref.repository.owner.login}/${ref.repository.name}`,
        number: ref.number,
      });
      if (ref.id !== undefined && wanted.has(key)) ids.set(key, ref.id);
    }
    trackerIssueIds.set(pull.number, ids);
  }
  const uniqueTrackerIds = new Set<string>();
  for (const ids of trackerIssueIds.values())
    for (const id of ids.values()) uniqueTrackerIds.add(id);

  const [counts, files, labelsById, trackerLabelsById] = await Promise.all([
    commitCounts(repo, numbers),
    fileLists(repo, numbers),
    issueLabelsById([...uniqueIssueIds]),
    issueLabelsById([...uniqueTrackerIds]).then(
      (found) => new Map([...found].map(([id, names]) => [id, ratingLabels(names)])),
    ),
  ]);

  carded.sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt));

  for (const pull of carded) {
    const branch = pull.headRefName;

    const onDiskCards = branchCards(outDir, branch);
    const others = new Map<number, BranchPull>();
    for (const other of pulls) {
      if (other.headRefName === branch && other.number !== pull.number) {
        others.set(other.number, {
          number: other.number,
          mergedAt: other.mergedAt,
          state: "MERGED",
        });
      }
    }
    for (const { card: other } of onDiskCards) {
      const number = other.pr.number;
      if (typeof number !== "number" || number === pull.number || others.has(number)) continue;
      const mergedAt = typeof other.pr.merged_at === "string" ? other.pr.merged_at : null;
      others.set(number, { number, mergedAt, state: mergedAt === null ? null : "MERGED" });
    }

    const window = recordWindow({ mergedAt: pull.mergedAt }, [...others.values()]);
    if (window.kind === "unplaceable") {
      process.stderr.write(
        `  ⚠️  #${pull.number}: \`${branch}\` also carried #${window.pull}, whose merge time is unknown — skipping rather than mixing their sessions.\n`,
      );
      heldBack.push(pull.number);
      continue;
    }

    const records = recordsInWindow(byBranch.get(branch) ?? [], window);
    if (records.length === 0) {
      process.stderr.write(
        `  ⚠️  #${pull.number}: no records between the merges around it on \`${branch}\` — skipping.\n`,
      );
      heldBack.push(pull.number);
      continue;
    }

    const slugOwner = onDiskCards.find(
      ({ file }) => file === cardFileName(branch, pull.number, true),
    )?.card.pr.number;
    const first =
      typeof slugOwner === "number"
        ? slugOwner === pull.number
        : [...others.values()].every(
            (other) =>
              other.mergedAt !== null && Date.parse(other.mergedAt) > Date.parse(pull.mergedAt),
          );

    const changed = files.get(pull.number) ?? [];

    const selection: IssueSelection = selections.get(pull.number) ?? {
      issue: null,
      closed: [],
      partOf: [],
      foreign: false,
      closedElsewhere: [],
      partOfElsewhere: [],
      candidates: [],
    };
    const ids = localIssueIds.get(pull.number) ?? new Map<number, string>();
    const issueLabels = new Map<number, string[] | null>(
      selection.closed.map((issue) => {
        const id = ids.get(issue);

        return [issue, id === undefined ? null : (labelsById.get(id) ?? null)];
      }),
    );
    const trackerIds = trackerIssueIds.get(pull.number) ?? new Map<string, string>();
    const labelsElsewhere = new Map<string, string[] | null>();
    for (const [key, id] of trackerIds) {
      const names = trackerLabelsById.get(id);
      if (names !== undefined) labelsElsewhere.set(key, names);
    }
    const complexity = decideComplexity(selection, issueLabels, labelsElsewhere);

    if (complexity.method === "lookup-failed") {
      const missing = selection.closed.filter((issue) => issueLabels.get(issue) === null);
      process.stderr.write(
        `  ⚠️  could not fetch labels for ${missing.map((n) => `#${n}`).join(", ")} (closed by PR #${pull.number}) — leaving complexity unrated rather than guessing.\n`,
      );
    }
    const rated = issuesToRate(selection);
    const unread = rated.elsewhere.filter((issue) => !labelsElsewhere.has(issueKey(issue)));
    if (unread.length > 0) {
      process.stderr.write(
        `  ⚠️  could not read ${issuesForWarning(unread.map(issueKey))} (closed by PR #${pull.number}) — recording not-fetched.\n`,
      );
    }
    if (complexity.unrated.length > 0) {
      process.stderr.write(
        `  ⚠️  no complexity: rating on ${issuesForWarning(complexity.unrated)} (closed by PR #${pull.number}), so the sum is unknown.\n`,
      );
    }

    const issueNumber = selection.issue;
    const labels = issueNumber === null ? [] : (issueLabels.get(issueNumber) ?? []);

    const file = cardFileName(branch, pull.number, first);
    const path = `${outDir}/${file}`;
    const onDisk = existsSync(path) ? readCardFile(path) : null;

    const built = buildCard(
      records,
      parseNumstat(numstatFromApi(changed), counts.get(pull.number) ?? 0),
      {
        review:
          onDisk !== null && isOwnCard(onDisk, pull.number, branch, window)
            ? (onDisk.review ?? null)
            : null,
        branch: pull.headRefName,
        prNumber: pull.number,
        issueNumber,
        issueType: null,
        issueLabels: labels,
        declaredComplexity: complexity.declared,
        complexityMethod: complexity.method,
        complexityIssues: complexity.issues,
        baseSha: pull.baseRefOid,
        headSha: pull.headRefOid,
        mergedAt: pull.mergedAt,
        phase: "at-merge",
        generatedAt: new Date().toISOString(),
      },
    );

    const card = keepRating(onDisk, built, selection, window);
    if (card !== null && card !== built) {
      process.stderr.write(
        `  ⚠️  #${pull.number}: keeping the rating already on disk (${card.complexity.method} ${card.complexity.declared}) over this run's (${built.complexity.method} ${built.complexity.declared}).\n`,
      );
    }

    const existing = claimed.has(file) ? (onDisk?.pr?.branch ?? null) : null;
    if (existing !== null && existing !== pull.headRefName) {
      console.warn(
        `  ⚠️  slug collision on ${file}: \`${existing}\` and \`${pull.headRefName}\` — keeping the first, skipping #${pull.number}.`,
      );
      skipped.push(pull.number);
      continue;
    }

    const owner = onDisk?.pr ? otherPullRequest(onDisk, pull.number) : null;
    if (owner !== null) {
      process.stderr.write(
        `  ⚠️  ${file} is the card for #${owner} — skipping #${pull.number} rather than writing over it.\n`,
      );
      heldBack.push(pull.number);
      continue;
    }

    const laterCard =
      onDisk?.pr?.number === null &&
      onDisk.pr.branch === branch &&
      !isOwnCard(onDisk, pull.number, branch, window);
    if (laterCard) {
      process.stderr.write(
        `  ⚠️  ${file} holds a card written after #${pull.number} merged, for a later pull request on \`${branch}\` — skipping #${pull.number} rather than writing over it.\n`,
      );
      heldBack.push(pull.number);
      continue;
    }

    claimed.add(file);

    if (card === null) {
      process.stderr.write(
        `  ⚠️  #${pull.number}: the card on disk rates fewer issues than the ${rated.here.length + rated.elsewhere.length} this pull request closes, and this run could not read their sum — leaving that card as it is.\n`,
      );
      leftAsIs.push(pull.number);
      continue;
    }

    if (onDisk !== null && sameApartFromGeneratedAt(onDisk, card)) {
      unchanged += 1;
      continue;
    }

    if (dryRun) {
      console.log(
        `  would write #${pull.number} ${pull.headRefName} — $${card.spend.usd_equivalent.toFixed(2)}`,
      );
    } else {
      require("node:fs").mkdirSync(outDir, { recursive: true });
      require("node:fs").writeFileSync(path, `${JSON.stringify(card, null, 2)}\n`);
      console.log(
        `  #${pull.number} ${pull.headRefName} — $${card.spend.usd_equivalent.toFixed(2)}`,
      );
    }

    written += 1;
  }

  console.log(`\n${dryRun ? "would write" : "wrote"} ${written} card(s).`);

  if (unchanged > 0) {
    console.log(`left ${unchanged} card(s) untouched — nothing but the timestamp would change.`);
  }

  if (leftAsIs.length > 0) {
    process.stdout.write(
      `left ${leftAsIs.length} card(s) as they were, each named above, rather than lose their rating: ${leftAsIs.join(", ")}\n`,
    );
  }

  if (heldBack.length > 0) {
    process.stdout.write(
      `held back ${heldBack.length} PR(s) with transcripts but no card, each named above: ${heldBack.join(", ")}\n`,
    );
  }

  if (skipped.length > 0) {
    console.log(
      `skipped ${skipped.length} PR(s) with no local transcript: ${skipped.slice(0, 10).join(", ")}${
        skipped.length > 10 ? ", …" : ""
      }`,
    );
    console.log(
      "A card is only written where the spend is real — a zero-cost card reads like a cheap PR.",
    );
  }
}

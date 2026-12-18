#!/usr/bin/env bun

import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";

/** The arguments of a tool call the rules read, parsed by `toolArgs`. */
export interface ToolArgs {
  readonly command?: string;
  readonly file_path?: string;
  readonly subagent_type?: string;
  readonly repo?: string;
  /** Every string the call carries, at any depth, for the tracker scan. */
  readonly texts: readonly string[];
}

export interface HookInput {
  readonly tool_name: string;
  readonly tool_input: ToolArgs;
  readonly cwd: string;
}

/** Everything the rules read from outside the input, so tests can stand it in. */
export interface GuardIo {
  /** The branch checked out in `dir`, or null when git cannot tell. */
  readonly branch: (dir: string) => string | null;
  /** A file's text, or null when it cannot be read. */
  readonly read: (path: string) => string | null;
  readonly exists: (path: string) => boolean;
  /** `git rev-parse --git-common-dir` for `dir`, absolute, or null. */
  readonly commonDir: (dir: string) => string | null;
  /**
   * Whether the worktree holding `dir` has uncommitted changes to tracked files,
   * or, when `untracked` is true, untracked files too. Null when git cannot tell.
   */
  readonly changes: (dir: string, untracked: boolean) => boolean | null;
}

const TRACKER_ID = /(^|[^A-Za-z0-9])[SPC]-[A-Z][0-9]+/;
const TRACKER_REPO = "englishstreetventures/osn-tracker";
const TEST_FILE = /[._](?:test|spec)\./i;
/** The GitHub MCP writes the guard reads; `.claude/settings.json` matches the same pattern. */
export const GITHUB_WRITE =
  /^mcp__(?:plugin_github_)?github__(create_|update_|add_|issue_write|push_files|pull_request_review_write|sub_issue_write|delete_file|merge_pull_request)/;

/** One simple command: its words, the text it reads on stdin, what it writes. */
interface Command {
  readonly kind: "command";
  words: string[];
  /** A word is unresolved when it holds an expansion the parser cannot evaluate. */
  unresolved: boolean[];
  stdin: string | null;
  writes: string[];
  /** Command substitutions inside this command's words, run before it. */
  subs: Group[];
  heredoc: boolean;
}

/** Commands run in a subshell: a `( … )` group, `$( … )` or backticks. */
interface Group {
  readonly kind: "group";
  readonly opener: "(" | "$(" | "`" | "top";
  readonly items: (Command | Group)[];
}

const newCommand = (): Command => ({
  kind: "command",
  words: [],
  unresolved: [],
  stdin: null,
  writes: [],
  subs: [],
  heredoc: false,
});

/**
 * Parses a command line into commands and subshell groups. Quotes, escapes,
 * heredocs and nested substitutions are handled; anything else is read as
 * words. It never throws on odd input: an unterminated construct just ends.
 */
export function parse(source: string): Group {
  let i = 0;
  const pendingHeredocs: { delimiter: string; strip: boolean; command: Command }[] = [];

  const readHeredocBodies = () => {
    for (const doc of pendingHeredocs.splice(0)) {
      const lines: string[] = [];
      while (i < source.length) {
        const end = source.indexOf("\n", i);
        const line = end === -1 ? source.slice(i) : source.slice(i, end);
        i = end === -1 ? source.length : end + 1;
        const compared = doc.strip ? line.replace(/^\t+/, "") : line;
        if (compared === doc.delimiter) break;
        lines.push(line);
      }
      doc.command.stdin = `${doc.command.stdin ?? ""}${lines.join("\n")}`;
    }
  };

  const readBareWord = (): string => {
    while (source[i] === " " || source[i] === "\t") i += 1;
    let word = "";
    while (i < source.length && !/[\s;&|()<>]/.test(source[i] ?? "")) {
      const c = source[i] ?? "";
      if (c === "'" || c === '"') {
        const close = source.indexOf(c, i + 1);
        const end = close === -1 ? source.length : close;
        word += source.slice(i + 1, end);
        i = end + 1;
      } else if (c === "\\") {
        word += source[i + 1] ?? "";
        i += 2;
      } else {
        word += c;
        i += 1;
      }
    }
    return word;
  };

  const parseGroup = (opener: Group["opener"]): Group => {
    const items: (Command | Group)[] = [];
    let command = newCommand();
    let word: string | null = null;
    let wordUnresolved = false;

    const endWord = () => {
      if (word !== null) {
        command.words.push(word);
        command.unresolved.push(wordUnresolved);
      }
      word = null;
      wordUnresolved = false;
    };
    const endCommand = () => {
      endWord();
      if (command.words.length > 0 || command.subs.length > 0) items.push(command);
      command = newCommand();
    };
    const append = (text: string) => {
      word = (word ?? "") + text;
    };

    const substitution = (kind: "$(" | "`") => {
      const group = parseGroup(kind);
      command.subs.push(group);
      append("\u0000");
      wordUnresolved = true;
    };

    while (i < source.length) {
      const c = source[i] ?? "";
      const next = source[i + 1] ?? "";

      if (opener === "`" && c === "`") {
        i += 1;
        break;
      }
      if ((opener === "$(" || opener === "(") && c === ")") {
        i += 1;
        break;
      }

      if (c === "\\") {
        if (next === "\n") {
          i += 2;
          continue;
        }
        append(next);
        i += 2;
        continue;
      }
      if (c === "'") {
        const close = source.indexOf("'", i + 1);
        const end = close === -1 ? source.length : close;
        append(source.slice(i + 1, end));
        i = end + 1;
        continue;
      }
      if (c === '"') {
        i += 1;
        let text = "";
        while (i < source.length && source[i] !== '"') {
          const d = source[i] ?? "";
          if (d === "\\" && /["\\$`\n]/.test(source[i + 1] ?? "")) {
            text += source[i + 1] ?? "";
            i += 2;
          } else if (d === "$" && source[i + 1] === "(" && source[i + 2] !== "(") {
            append(text);
            text = "";
            i += 2;
            substitution("$(");
          } else if (d === "`") {
            append(text);
            text = "";
            i += 1;
            substitution("`");
          } else {
            if (d === "$") wordUnresolved = true;
            text += d;
            i += 1;
          }
        }
        append(text);
        i += 1;
        continue;
      }
      if (c === "$" && next === "(" && source[i + 2] === "(") {
        const close = source.indexOf("))", i + 3);
        const end = close === -1 ? source.length : close + 2;
        append(source.slice(i, end));
        i = end;
        continue;
      }
      if (c === "$" && next === "(") {
        i += 2;
        substitution("$(");
        continue;
      }
      if (c === "`") {
        i += 1;
        substitution("`");
        continue;
      }
      if (c === "$") {
        wordUnresolved = true;
        append(c);
        i += 1;
        continue;
      }
      if (c === "~" && word === null) {
        wordUnresolved = true;
        append(c);
        i += 1;
        continue;
      }
      if (c === "#" && word === null) {
        const end = source.indexOf("\n", i);
        i = end === -1 ? source.length : end;
        continue;
      }
      if (c === "\n") {
        endCommand();
        i += 1;
        readHeredocBodies();
        continue;
      }
      if (c === " " || c === "\t") {
        endWord();
        i += 1;
        continue;
      }
      if (c === ";" || c === "&" || c === "|") {
        endCommand();
        i += c === next ? 2 : 1;
        continue;
      }
      if (c === "(") {
        endCommand();
        i += 1;
        items.push(parseGroup("("));
        continue;
      }
      if (c === "<" && next === "<" && source[i + 2] === "<") {
        endWord();
        i += 3;
        command.stdin = `${command.stdin ?? ""}${readBareWord()}`;
        continue;
      }
      if (c === "<" && next === "<") {
        endWord();
        i += 2;
        const strip = source[i] === "-";
        if (strip) i += 1;
        pendingHeredocs.push({ delimiter: readBareWord(), strip, command });
        command.heredoc = true;
        continue;
      }
      if (c === ">" || (/[0-9]/.test(c) && next === ">" && word === null)) {
        endWord();
        if (c !== ">") i += 1;
        i += 1;
        if (source[i] === ">") i += 1;
        if (source[i] === "&") {
          i += 1;
          readBareWord();
          continue;
        }
        command.writes.push(readBareWord());
        continue;
      }
      if (c === "<") {
        endWord();
        i += 1;
        readBareWord();
        continue;
      }
      append(c);
      i += 1;
    }
    endCommand();
    return { kind: "group", opener, items };
  };

  return parseGroup("top");
}

interface State {
  dir: string | null;
  branch: string | null | "?";
  readonly written: Set<string>;
}

interface Context {
  readonly io: GuardIo;
  readonly projectDir: string;
}

const isAssignment = (word: string) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(word);

interface Argv {
  readonly words: string[];
  readonly unresolved: boolean[];
}

function argv(command: Command): Argv {
  let start = 0;
  while (start < command.words.length && isAssignment(command.words[start] ?? "")) start += 1;
  return { words: command.words.slice(start), unresolved: command.unresolved.slice(start) };
}

function branchOf(state: State, ctx: Context): string | null {
  if (state.branch === "?") state.branch = state.dir === null ? null : ctx.io.branch(state.dir);
  return state.branch;
}

function inBunWorkspace(dir: string, io: GuardIo): boolean {
  let current = dir;
  for (;;) {
    if (io.exists(join(current, "bun.lock"))) return true;
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

function flagValues(words: readonly string[], names: readonly string[]): string[] {
  const values: string[] = [];
  for (let k = 0; k < words.length; k += 1) {
    const word = words[k] ?? "";
    for (const name of names) {
      if (word === name && k + 1 < words.length) values.push(words[k + 1] ?? "");
      else if (name.startsWith("--") && word.startsWith(`${name}=`)) {
        values.push(word.slice(name.length + 1));
      }
    }
  }
  return values;
}

function substitutionText(command: Command): string {
  const parts: string[] = [];
  const walk = (item: Command | Group) => {
    if (item.kind === "group") {
      for (const inner of item.items) walk(inner);
      return;
    }
    parts.push(item.words.join(" "));
    if (item.stdin !== null) parts.push(item.stdin);
    for (const sub of item.subs) walk(sub);
  };
  for (const sub of command.subs) walk(sub);
  return parts.join("\n");
}

function fileText(path: string, command: Command, state: State, ctx: Context): string | null {
  if (path === "-") return command.stdin;
  if (state.dir === null && !isAbsolute(path)) return null;
  const full = isAbsolute(path) ? path : resolve(state.dir ?? "/", path);
  if (state.written.has(full)) return null;
  return ctx.io.read(full);
}

const trackerReason = (where: string) =>
  `${where} names a tracker finding ID. Public text states the constraint instead and names a tracker issue only as a bare \`Closes ${TRACKER_REPO}#N\` (AGENTS.md §Issues).`;

const hasTrackerId = (texts: readonly (string | null)[]) =>
  texts.some((text) => text !== null && TRACKER_ID.test(text));

const WHOLE_TREE: ReadonlySet<string> = new Set([".", "./", ":/", ":(top)", "*"]);

const shortFlags = (words: readonly string[]): string =>
  words
    .filter((word) => /^-[A-Za-z]+$/.test(word))
    .map((word) => word.slice(1))
    .join("");

function beforeDashDash(words: readonly string[]): readonly string[] {
  const at = words.indexOf("--");
  return at < 0 ? words : words.slice(0, at);
}

function namesWholeTree(rest: readonly string[], valueFlags: readonly string[]): boolean {
  const at = rest.indexOf("--");
  if (at >= 0) return rest.slice(at + 1).some((word) => WHOLE_TREE.has(word));
  for (let k = 0; k < rest.length; k += 1) {
    const word = rest[k] ?? "";
    if (valueFlags.includes(word)) k += 1;
    else if (!word.startsWith("-") && WHOLE_TREE.has(word)) return true;
  }
  return false;
}

const discardReason = (command: string, dir: string) =>
  `\`git ${command}\` would discard uncommitted work in \`${dir}\`. Commit it, or \`git stash push -u -m <tag>\` first, or name the files to drop (\`git restore <file>\`) (wiki/conventions/agent-tooling.md §The guard hook).`;

function inThisRepo(dir: string, ctx: Context): boolean {
  const common = ctx.io.commonDir(dir);
  return common !== null && common === ctx.io.commonDir(ctx.projectDir);
}

function discardRule(
  verb: string,
  rest: string[],
  dir: string | null,
  ctx: Context,
): string | null {
  const flags = beforeDashDash(rest);
  const letters = shortFlags(flags);
  if (verb === "clean") {
    if (/[xX]/.test(letters)) {
      return "`git clean -x` deletes ignored files: `.env`, `.dev.vars`, `node_modules`, `NEW-FEAT.md`. Never run it; remove the files you mean by name (global CLAUDE.md, wiki/conventions/agent-tooling.md §The guard hook).";
    }
    const dry = letters.includes("n") || flags.includes("--dry-run");
    if (dry || dir === null) return null;
    return inThisRepo(dir, ctx) && ctx.io.changes(dir, true) === true
      ? discardReason("clean", dir)
      : null;
  }
  if (dir === null || !inThisRepo(dir, ctx)) return null;
  const tracked = () => ctx.io.changes(dir, false) === true;
  if (verb === "reset") {
    return flags.includes("--hard") && tracked() ? discardReason("reset --hard", dir) : null;
  }
  if (verb === "checkout") {
    const forced = letters.includes("f") || flags.includes("--force");
    const whole = namesWholeTree(rest, ["-b", "-B", "--orphan"]);
    return (forced || whole) && tracked() ? discardReason(`checkout ${rest.join(" ")}`, dir) : null;
  }
  if (verb === "restore") {
    const staged = letters.includes("S") || flags.includes("--staged");
    const worktree = letters.includes("W") || flags.includes("--worktree");
    if (staged && !worktree) return null;
    return namesWholeTree(rest, ["-s", "--source"]) && tracked()
      ? discardReason(`restore ${rest.join(" ")}`, dir)
      : null;
  }
  if (verb === "switch") {
    const forced =
      letters.includes("f") || flags.includes("--force") || flags.includes("--discard-changes");
    return forced && tracked() ? discardReason(`switch ${rest.join(" ")}`, dir) : null;
  }
  if (verb === "worktree" && rest[0] === "remove") {
    const args = rest.slice(1);
    const forced = shortFlags(args).includes("f") || args.includes("--force");
    const target = args.find((word) => !word.startsWith("-"));
    if (!forced || target === undefined) return null;
    const path = resolve(dir, target);
    return inThisRepo(path, ctx) && ctx.io.changes(path, true) === true
      ? discardReason(`worktree remove --force`, path)
      : null;
  }
  return null;
}

function gitRule(words: string[], command: Command, state: State, ctx: Context): string | null {
  let k = 1;
  let dir = state.dir;
  while (k < words.length && (words[k] ?? "").startsWith("-")) {
    const option = words[k] ?? "";
    if (option === "-C") {
      const target = words[k + 1] ?? "";
      dir = dir === null && !isAbsolute(target) ? null : resolve(dir ?? "/", target);
      k += 2;
    } else if (option === "-c" || option === "--git-dir" || option === "--work-tree") {
      k += 2;
    } else {
      k += 1;
    }
  }
  const verb = words[k] ?? "";
  const rest = words.slice(k + 1);
  const scoped: State = dir === state.dir ? state : { dir, branch: "?", written: state.written };

  const discard = discardRule(verb, rest, dir, ctx);
  if (discard !== null) return discard;

  if (verb === "commit" || verb === "push") {
    if (branchOf(scoped, ctx) === "main") {
      return `\`git ${verb}\` on \`main\`. Never commit or push to main: cut a branch with \`/new-feat\` (AGENTS.md §How work runs).`;
    }
  }

  if (verb === "push") {
    const positional = rest.filter((word) => !word.startsWith("-"));
    for (const refspec of positional.slice(1)) {
      const destination = (
        refspec.includes(":") ? refspec.slice(refspec.indexOf(":") + 1) : refspec
      ).replace(/^\+/, "");
      if (destination === "main" || destination === "refs/heads/main") {
        return "`git push` to `main`. Never push to main: push your branch and open a pull request (AGENTS.md §How work runs).";
      }
    }
  }

  if (verb === "commit") {
    const texts: (string | null)[] = [substitutionText(command)];
    for (let m = 0; m < rest.length; m += 1) {
      const word = rest[m] ?? "";
      if (word === "-m" || word === "--message") texts.push(rest[m + 1] ?? "");
      else if (word.startsWith("--message=")) texts.push(word.slice("--message=".length));
      else if (word === "-F" || word === "--file")
        texts.push(fileText(rest[m + 1] ?? "", command, scoped, ctx));
      else if (word.startsWith("--file="))
        texts.push(fileText(word.slice("--file=".length), command, scoped, ctx));
      else if (/^-[a-zA-Z]+$/.test(word) && word.includes("m")) {
        const after = word.slice(word.indexOf("m") + 1);
        texts.push(after === "" ? (rest[m + 1] ?? "") : after);
      }
    }
    if (hasTrackerId(texts)) return trackerReason("This commit message");
  }

  if (verb === "switch" || verb === "checkout") {
    if (!rest.includes("--")) {
      const created = flagValues(rest, ["-c", "-C", "-b", "-B", "--create"]);
      const target = created[0] ?? rest.find((word) => !word.startsWith("-"));
      if (target !== undefined) state.branch = target === "main" ? "main" : null;
    }
  } else if (verb === "rebase") {
    const positional = rest.filter((word) => !word.startsWith("-"));
    if (positional.length >= 2) state.branch = positional[1] === "main" ? "main" : null;
  }
  return null;
}

const BYPASS_REASON =
  "a merge that bypasses the `main` ruleset (admin merge, a PUT to `pulls/<n>/merge`, or `mergePullRequest`). Queue it with `gh pr merge <n> --squash --auto` (wiki/conventions/agent-tooling.md §Deny rules).";

const API_VALUE_FLAGS: ReadonlySet<string> = new Set([
  "-X",
  "--method",
  "-H",
  "--header",
  "-f",
  "--raw-field",
  "-F",
  "--field",
  "--input",
  "-q",
  "--jq",
  "-t",
  "--template",
  "--hostname",
  "--cache",
  "-p",
  "--preview",
]);

function apiMethod(words: readonly string[]): string {
  for (let k = 2; k < words.length; k += 1) {
    const word = words[k] ?? "";
    if (word === "-X" || word === "--method") return (words[k + 1] ?? "").toUpperCase();
    if (word.startsWith("--method=")) return word.slice("--method=".length).toUpperCase();
    if (/^-X[A-Za-z]+$/.test(word)) return word.slice(2).toUpperCase();
  }
  return "";
}

function apiEndpoint(words: readonly string[]): string {
  for (let k = 2; k < words.length; k += 1) {
    const word = words[k] ?? "";
    if (API_VALUE_FLAGS.has(word)) k += 1;
    else if (!word.startsWith("-")) return word;
  }
  return "";
}

function mergeBypassRule(
  words: string[],
  command: Command,
  state: State,
  ctx: Context,
): string | null {
  const area = words[1] ?? "";
  if (area === "pr" && words[2] === "merge") {
    const admin = words.some(
      (word) => word === "--admin" || (word.startsWith("--admin=") && word !== "--admin=false"),
    );
    return admin ? BYPASS_REASON : null;
  }
  if (area !== "api") return null;
  const method = apiMethod(words);
  const fields = words.some((word) =>
    ["-f", "--raw-field", "-F", "--field", "--input"].includes(word),
  );
  const writes = method === "" ? fields : method !== "GET";
  if (writes && /pulls\/\d+\/merge(?:[/?#]|$)/.test(apiEndpoint(words))) return BYPASS_REASON;
  if (!words.includes("graphql")) return null;
  const texts = [
    ...flagValues(words, ["-f", "--raw-field", "-F", "--field"]).map((pair) => {
      const value = pair.slice(pair.indexOf("=") + 1);
      return value.startsWith("@") ? fileText(value.slice(1), command, state, ctx) : value;
    }),
    ...flagValues(words, ["--input"]).map((input) => fileText(input, command, state, ctx)),
  ];
  return texts.some((text) => text !== null && /\bmergePullRequest\b/.test(text))
    ? BYPASS_REASON
    : null;
}

function ghRule(words: string[], command: Command, state: State, ctx: Context): string | null {
  const bypass = mergeBypassRule(words, command, state, ctx);
  if (bypass !== null) return bypass;
  const repo = flagValues(words, ["-R", "--repo"])[0];
  if (repo === TRACKER_REPO) return null;
  const area = words[1] ?? "";
  const verb = words[2] ?? "";
  const texts: (string | null)[] = [substitutionText(command)];

  if (area === "api") {
    const path = words.slice(2).find((word) => !word.startsWith("-") && word.includes("/"));
    if (path !== undefined && path.replace(/^\//, "").startsWith(`repos/${TRACKER_REPO}/`))
      return null;
    for (const field of flagValues(words, ["-f", "--raw-field"]))
      texts.push(field.slice(field.indexOf("=") + 1));
    for (const pair of flagValues(words, ["-F", "--field"])) {
      const value = pair.slice(pair.indexOf("=") + 1);
      texts.push(value.startsWith("@") ? fileText(value.slice(1), command, state, ctx) : value);
    }
    for (const input of flagValues(words, ["--input"]))
      texts.push(fileText(input, command, state, ctx));
  } else if (
    (area === "pr" || area === "issue") &&
    ["create", "edit", "comment", "review", "merge", "close", "reopen"].includes(verb)
  ) {
    texts.push(...flagValues(words, ["-t", "--title", "-b", "--body", "--subject"]));
    if (verb === "close" || verb === "reopen")
      texts.push(...flagValues(words, ["-c", "--comment"]));
    for (const file of flagValues(words, ["-F", "--body-file"]))
      texts.push(fileText(file, command, state, ctx));
  } else {
    return null;
  }
  return hasTrackerId(texts) ? trackerReason(`This \`gh ${area}\` text`) : null;
}

const PRODUCTION_READ =
  "an agent never reads a production database, not even a read-only `SELECT`, and `wrangler d1 execute|export` is refused unless it is clearly local or dev. Run it with `--local`, or against the dev database by its dev name (`cire-db-dev`, `osn-db-dev`, `zap-db-dev`) with no production `--env`. Otherwise make the change safe in code: tolerate the old shape, let the migration guard itself, or add a release-time check that prints counts only (AGENTS.md §Standing rules, Production data).";

const PRODUCTION_DATABASES: ReadonlySet<string> = new Set([
  "cire-db",
  "osn-db",
  "osn-db-prod",
  "billing-db-prod",
  "zap-db-prod",
  "pulse-db-prod",
]);

const isWrangler = (word: string): boolean => basename(word).replace(/@[^/]*$/, "") === "wrangler";

const VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--env",
  "-e",
  "--config",
  "-c",
  "--command",
  "--file",
  "--output",
  "--persist-to",
]);

const namesProduction = (words: string[], rest: string[]): boolean =>
  words.some((word) => /^(?:CLOUDFLARE_ENV|WRANGLER_ENV)=production$/.test(word)) ||
  rest.some(
    (word, k) =>
      word === "--env=production" ||
      word === "-e=production" ||
      word === "-eproduction" ||
      ((word === "--env" || word === "-e") && rest[k + 1] === "production"),
  );

const PRODUCTION_MIGRATE =
  "Wrangler is no deployed database's migrator: each stack migrates its database with Alchemy, so `wrangler d1 migrations apply` would apply again every migration Alchemy applied since it took the ledger over, and `migrations list` reads a production ledger. `wrangler d1 migrations apply|list` passes only with `--local`, or against a dev database by its dev name with no production `--env` (wiki/shared/production-deploy.md §4).";

function productionDbRule(words: string[]): string | null {
  const at = words.findIndex(isWrangler);
  if (at < 0) return null;
  const rest = words.slice(at + 1);
  const positional: string[] = [];
  for (let k = 0; k < rest.length; k += 1) {
    const word = rest[k] ?? "";
    if (VALUE_FLAGS.has(word)) k += 1;
    else if (!word.startsWith("-")) positional.push(word);
  }
  if (!positional.includes("d1")) return null;
  const read = positional.findIndex((word) => word === "execute" || word === "export");
  const migrate = positional.findIndex(
    (word, k) => (word === "apply" || word === "list") && positional[k - 1] === "migrations",
  );
  const verb = read >= 0 ? read : migrate;
  if (verb < 0) return null;
  if (isLocalOnly(rest)) return null;
  if (!isCleanDevCommand(words, rest, positional, verb)) {
    return read >= 0 ? PRODUCTION_READ : PRODUCTION_MIGRATE;
  }
  return null;
}

function isLocalOnly(rest: string[]): boolean {
  const at = rest.indexOf("--local");
  if (at < 0 || rest.lastIndexOf("--local") !== at) return false;
  if (!(rest[at + 1] ?? "-").startsWith("-")) return false;
  return !rest.some(
    (word) =>
      word === "--" ||
      word === "--no-local" ||
      word.startsWith("--local=") ||
      word === "--remote" ||
      word.startsWith("--remote=") ||
      word === "--preview" ||
      word.startsWith("--preview="),
  );
}

const REDIRECT_FLAG = /^(?:--config|--cwd|--env-file|-c)(?:=|$)|^-c[^-]/;

const SAFE_FLAGS: ReadonlySet<string> = new Set([
  "--remote",
  "--json",
  "--yes",
  "-y",
  "--command",
  "--file",
  "--persist-to",
  "--preview",
  "--env",
  "-e",
  "--output",
]);

function isCleanDevCommand(
  words: string[],
  rest: string[],
  positional: string[],
  verb: number,
): boolean {
  if (positional.length !== verb + 2) return false;
  const database = positional[verb + 1] ?? "";
  if (!database.endsWith("-dev")) return false;
  if (namesProduction(words, rest)) return false;
  if (rest.some((word) => REDIRECT_FLAG.test(word))) return false;
  if (rest.some((word) => PRODUCTION_DATABASES.has(word))) return false;
  return rest.every((word) => !word.startsWith("-") || SAFE_FLAGS.has(word.split("=")[0] ?? ""));
}

function installRule(words: string[], state: State, ctx: Context): string | null {
  const verb = words[1] ?? "";
  if (words[0] === "bun" && verb === "run" && words[2] === "clean") {
    return state.dir !== null && inBunWorkspace(state.dir, ctx.io)
      ? "`bun run clean` runs `git clean -fdX`, which deletes ignored files: `.env`, `.dev.vars`, `node_modules`, `NEW-FEAT.md`. Remove what you mean by name (wiki/conventions/agent-tooling.md §The guard hook)."
      : null;
  }
  if (words[0] !== "bun" || !["install", "i", "update", "add"].includes(verb)) return null;
  if (state.dir === null || !inBunWorkspace(state.dir, ctx.io)) return null;
  const flags = words.slice(2);
  if (verb === "install" || verb === "i") {
    if (flags.includes("--frozen-lockfile") || flags.includes("-g") || flags.includes("--global"))
      return null;
    return "a bare `bun install` drops other platforms' lockfile entries. Use `bun install --frozen-lockfile`; to change a dependency, use `bun add <pkg> --cwd <dir>` (AGENTS.md §Standing rules, Installs).";
  }
  if (verb === "update") {
    return "`bun update` re-resolves the whole lockfile. Bump each dependency with `bun add '<pkg>@<version>' --cwd <dir>` (AGENTS.md §Standing rules, Installs).";
  }
  if (verb === "add" && flags.some((flag) => flag === "--filter" || flag.startsWith("--filter="))) {
    return "add a dependency with `bun add <pkg> --cwd <dir>`, not `--filter` (AGENTS.md §Standing rules, Installs).";
  }
  return null;
}

function hasHeredoc(group: Group): boolean {
  return group.items.some((item) =>
    item.kind === "group" ? hasHeredoc(item) : item.heredoc || item.subs.some(hasHeredoc),
  );
}

function evaluate(group: Group, state: State, ctx: Context): string | null {
  for (const item of group.items) {
    if (item.kind === "group") {
      const reason = evaluate(item, { ...state, written: new Set(state.written) }, ctx);
      if (reason !== null) return reason;
      continue;
    }
    for (const sub of item.subs) {
      if (hasHeredoc(sub)) {
        return "a heredoc inside `$(…)`. Write the text to a file and pass the file (`git commit -F <file>`, `--body-file <file>`) (AGENTS.md §Commands).";
      }
      const reason = evaluate(sub, { ...state, written: new Set(state.written) }, ctx);
      if (reason !== null) return reason;
    }

    const { words, unresolved } = argv(item);
    const reason =
      installRule(words, state, ctx) ??
      productionDbRule(item.words) ??
      (words[0] === "git" ? gitRule(words, item, state, ctx) : null) ??
      (words[0] === "gh" ? ghRule(words, item, state, ctx) : null);
    if (reason !== null) return reason;

    if (words[0] === "cd") {
      const target = words[1];
      if (target === undefined || target === "-" || unresolved[1] === true || state.dir === null) {
        state.dir =
          target !== undefined && isAbsolute(target) && unresolved[1] !== true ? target : null;
      } else {
        state.dir = resolve(state.dir, target);
      }
      state.branch = "?";
    }
    for (const file of item.writes) {
      if (isAbsolute(file)) state.written.add(file);
      else if (state.dir !== null) state.written.add(resolve(state.dir, file));
    }
  }
  return null;
}

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

/** Parses a hook's `tool_input` into the arguments the rules read. */
export function toolArgs(raw: unknown): ToolArgs {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { texts: [] };
  const entries = new Map(Object.entries(raw));
  const text = (key: string) => {
    const value = entries.get(key);
    return typeof value === "string" ? value : undefined;
  };
  return {
    command: text("command"),
    file_path: text("file_path"),
    subagent_type: text("subagent_type"),
    repo: text("repo"),
    texts: strings(raw),
  };
}

function testLocationRule(path: string, ctx: Context): string | null {
  if (!isAbsolute(path) || !TEST_FILE.test(basename(path))) return null;
  const parts = path.split(sep);
  const srcAt = parts.lastIndexOf("src");
  if (srcAt <= 0) return null;
  let found = false;
  for (let k = srcAt; k > 0; k -= 1) {
    if (
      parts[k] === "src" &&
      ctx.io.exists(join(parts.slice(0, k).join(sep) || sep, "package.json"))
    ) {
      found = true;
      break;
    }
  }
  if (!found) return null;

  let existing = dirname(path);
  while (!ctx.io.exists(existing) && dirname(existing) !== existing) existing = dirname(existing);
  const ours = ctx.io.commonDir(ctx.projectDir);
  if (ours === null || ctx.io.commonDir(existing) !== ours) return null;
  return "a test file under `src/`. Tests live in `tests/` at the package root, mirroring `src/` (AGENTS.md §Standing rules, Tests).";
}

/** The reason to refuse this tool call, or null to let it through. */
export function decide(input: HookInput, io: GuardIo, projectDir: string): string | null {
  const ctx: Context = { io, projectDir };
  const tool = input.tool_input;

  if (input.tool_name === "Bash") {
    if (tool.command === undefined) return null;
    return evaluate(parse(tool.command), { dir: input.cwd, branch: "?", written: new Set() }, ctx);
  }
  if (input.tool_name === "Write" || input.tool_name === "Edit") {
    return tool.file_path === undefined ? null : testLocationRule(tool.file_path, ctx);
  }
  if (input.tool_name === "Agent") {
    return tool.subagent_type === undefined || tool.subagent_type === ""
      ? "an Agent call with no `subagent_type` runs `general-purpose` at this session's model and effort. Name the definition the `pick-agent` skill gives (AGENTS.md §How work runs)."
      : null;
  }
  if (GITHUB_WRITE.test(input.tool_name)) {
    if (tool.repo === "osn-tracker") return null;
    return hasTrackerId(tool.texts) ? trackerReason("This GitHub write") : null;
  }
  return null;
}

const fs = () => process.getBuiltinModule("node:fs");

function git(dir: string, args: readonly string[]): string | null {
  const result = process
    .getBuiltinModule("node:child_process")
    .spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 5000 });
  return result.status === 0 ? result.stdout.trim() : null;
}

export const realIo: GuardIo = {
  branch: (dir) => git(dir, ["branch", "--show-current"]),
  read: (path) => {
    try {
      return fs().readFileSync(path, "utf8");
    } catch {
      return null;
    }
  },
  exists: (path) => fs().existsSync(path),
  changes: (dir, untracked) => {
    const status = git(dir, [
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.untrackedCache=false",
      "status",
      "--porcelain",
      untracked ? "--untracked-files=normal" : "--untracked-files=no",
    ]);
    return status === null ? null : status !== "";
  },
  commonDir: (dir) => {
    const common = git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    return common === null ? null : resolve(common);
  },
};

async function main(): Promise<void> {
  try {
    const raw: unknown = JSON.parse(await Bun.stdin.text());
    if (raw === null || typeof raw !== "object") return;
    const entries = new Map(Object.entries(raw));
    const toolName = entries.get("tool_name");
    const cwd = entries.get("cwd");
    if (typeof toolName !== "string" || typeof cwd !== "string") return;
    const hook: HookInput = {
      tool_name: toolName,
      tool_input: toolArgs(entries.get("tool_input")),
      cwd,
    };
    const reason = decide(hook, realIo, Bun.env.CLAUDE_PROJECT_DIR ?? hook.cwd);
    if (reason === null) return;
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: `agent-guard: ${reason}`,
        },
      }),
    );
  } catch {}
}

if (import.meta.main) await main();

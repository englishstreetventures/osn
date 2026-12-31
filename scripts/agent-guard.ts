#!/usr/bin/env bun

import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";

/** The arguments of a tool call the rules read, parsed by `toolArgs`. */
export interface ToolArgs {
  readonly command?: string;
  readonly file_path?: string;
  readonly subagent_type?: string;
  readonly repo?: string;
  readonly branch?: string;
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
const GITHUB_FILE_WRITE =
  /^mcp__(?:plugin_github_)?github__(?:push_files|create_or_update_file|delete_file)$/;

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
  readonly projectCommon: () => string | null;
}

const isAssignment = (word: string) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(word);

interface Argv {
  readonly words: string[];
  readonly unresolved: boolean[];
}

const WRAPPERS: ReadonlySet<string> = new Set([
  "env",
  "command",
  "builtin",
  "exec",
  "nohup",
  "time",
  "xargs",
]);
const WRAPPER_VALUES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["env", new Set(["-u", "--unset", "-C", "--chdir", "-S", "--split-string"])],
  ["exec", new Set(["-a"])],
  ["xargs", new Set(["-n", "-I", "-L", "-P", "-d", "-E", "-s", "-a", "--max-args", "--replace"])],
]);

function argv(command: Command): Argv {
  const all = command.words;
  let start = 0;
  for (;;) {
    while (start < all.length && isAssignment(all[start] ?? "")) start += 1;
    const head = basename(all[start] ?? "");
    if (!WRAPPERS.has(head)) break;
    if (head === "command" && /^-[A-Za-z]*[vV]/.test(all[start + 1] ?? "")) {
      return { words: [], unresolved: [] };
    }
    const values = WRAPPER_VALUES.get(head);
    start += 1;
    while (start < all.length && (all[start] ?? "").startsWith("-") && all[start] !== "--") {
      start += values?.has(all[start] ?? "") === true ? 2 : 1;
    }
    if (all[start] === "--") start += 1;
  }
  const words = all.slice(start);
  if (words.length > 0) words[0] = basename(words[0] ?? "");
  return { words, unresolved: command.unresolved.slice(start) };
}

const SHELLS: ReadonlySet<string> = new Set(["bash", "sh", "zsh", "dash", "ksh"]);

function innerScript(words: readonly string[]): string | null {
  if (words[0] === "eval") return words.slice(1).join(" ");
  if (!SHELLS.has(words[0] ?? "")) return null;
  const at = words.findIndex((word, k) => k > 0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(word));
  return at < 0 ? null : (words[at + 1] ?? null);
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
  const ours = ctx.projectCommon();
  return ours !== null && ctx.io.commonDir(dir) === ours;
}

const CLEAN_X_REASON =
  "`git clean -x` deletes ignored files: `.env`, `.dev.vars`, `node_modules`, `NEW-FEAT.md`. Never run it; remove the files you mean by name (global CLAUDE.md, wiki/conventions/agent-tooling.md §The guard hook).";

interface Discard {
  readonly label: string;
  readonly untracked: boolean;
  readonly path?: string;
}

function discardForm(verb: string, rest: readonly string[]): Discard | null {
  const flags = beforeDashDash(rest);
  const letters = shortFlags(flags);
  const words = rest.join(" ");
  if (verb === "clean") {
    const dry = letters.includes("n") || flags.includes("--dry-run");
    return dry ? null : { label: "clean", untracked: true };
  }
  if (verb === "reset") {
    return flags.includes("--hard") ? { label: "reset --hard", untracked: false } : null;
  }
  if (verb === "checkout") {
    const forced = letters.includes("f") || flags.includes("--force");
    const whole = namesWholeTree(rest, ["-b", "-B", "--orphan"]);
    return forced || whole ? { label: `checkout ${words}`, untracked: false } : null;
  }
  if (verb === "restore") {
    const staged = letters.includes("S") || flags.includes("--staged");
    const worktree = letters.includes("W") || flags.includes("--worktree");
    if (staged && !worktree) return null;
    return namesWholeTree(rest, ["-s", "--source"])
      ? { label: `restore ${words}`, untracked: false }
      : null;
  }
  if (verb === "switch") {
    const forced =
      letters.includes("f") || flags.includes("--force") || flags.includes("--discard-changes");
    return forced ? { label: `switch ${words}`, untracked: false } : null;
  }
  if (verb === "worktree" && rest[0] === "remove") {
    const args = rest.slice(1);
    const forced = shortFlags(args).includes("f") || args.includes("--force");
    const target = args.find((word) => !word.startsWith("-"));
    return forced && target !== undefined
      ? { label: "worktree remove --force", untracked: true, path: target }
      : null;
  }
  return null;
}

function discardRule(
  verb: string,
  rest: string[],
  dir: string | null,
  ctx: Context,
): string | null {
  if (verb === "clean" && /[xX]/.test(shortFlags(beforeDashDash(rest)))) return CLEAN_X_REASON;
  const form = discardForm(verb, rest);
  if (form === null || dir === null) return null;
  const target = form.path === undefined ? dir : resolve(dir, form.path);
  return inThisRepo(target, ctx) && ctx.io.changes(target, form.untracked) === true
    ? discardReason(form.label, target)
    : null;
}

const PUSH_EVERY_BRANCH: ReadonlySet<string> = new Set(["--all", "--branches", "--mirror"]);
const PUSH_CONFIG = /^(?:push\.default=(?:upstream|tracking|matching)|remote\.[^=]+\.push=)/i;

function gitRule(words: string[], command: Command, state: State, ctx: Context): string | null {
  let k = 1;
  let dir = state.dir;
  const configs: string[] = [];
  while (k < words.length && (words[k] ?? "").startsWith("-")) {
    const option = words[k] ?? "";
    if (option === "-C") {
      const target = words[k + 1] ?? "";
      dir = dir === null && !isAbsolute(target) ? null : resolve(dir ?? "/", target);
      k += 2;
    } else if (option === "-c") {
      configs.push(words[k + 1] ?? "");
      k += 2;
    } else if (option === "--git-dir" || option === "--work-tree") {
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
    if (rest.some((word) => PUSH_EVERY_BRANCH.has(word))) {
      return "`git push --all`, `--branches` or `--mirror` pushes `main` with every other branch. Push your branch by name (AGENTS.md §How work runs).";
    }
    const positional = rest.filter((word) => !word.startsWith("-"));
    const refspecs = positional.slice(1);
    if (refspecs.some((refspec) => refspec.includes("*"))) {
      return "a `git push` refspec with a glob can update `main`. Push your branch by name (AGENTS.md §How work runs).";
    }
    if (refspecs.length === 0 && configs.some((config) => PUSH_CONFIG.test(config))) {
      return "a `git push` with no refspec under `-c push.default` or `-c remote.<name>.push` can push to the upstream, `main` for a branch cut from it. Push your branch by name (AGENTS.md §How work runs).";
    }
    for (const refspec of refspecs) {
      const destination = (
        refspec.includes(":") ? refspec.slice(refspec.indexOf(":") + 1) : refspec
      ).replace(/^\+/, "");
      if (/^(?:refs\/)?(?:heads\/)?main$/.test(destination)) {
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
  "a write to `main` that bypasses its ruleset: an admin merge, any call to `pulls/<n>/merge`, a REST branch merge (`/merges`), a ref write (`git/refs`), a contents write to the default branch, a GraphQL merge or ref mutation, or a change to the ruleset, branch protection or default branch. Queue a pull request with `gh pr merge <n> --squash --auto`; read merge state with `gh api repos/<owner>/<repo>/pulls/<n> --jq '{state, merged}'` (wiki/conventions/agent-tooling.md §Deny rules).";

const API_READ_SWITCHES: ReadonlySet<string> = new Set([
  "-i",
  "--include",
  "--silent",
  "--paginate",
  "--verbose",
]);
const API_READ_VALUES: ReadonlySet<string> = new Set([
  "-q",
  "--jq",
  "-t",
  "--template",
  "--hostname",
]);

function apiPlainGet(words: readonly string[]): boolean {
  let endpoints = 0;
  for (let k = 2; k < words.length; k += 1) {
    const word = words[k] ?? "";
    if (API_READ_SWITCHES.has(word)) continue;
    if (API_READ_VALUES.has(word) || word === "-X" || word === "--method") {
      const value = words[k + 1];
      if (value === undefined) return false;
      if ((word === "-X" || word === "--method") && value.toUpperCase() !== "GET") return false;
      k += 1;
    } else if (/^(?:--jq|--template|--hostname)=/.test(word)) continue;
    else if (/^(?:-X=?|--method=)/.test(word)) {
      if (word.replace(/^(?:-X=?|--method=)/, "").toUpperCase() !== "GET") return false;
    } else if (word.startsWith("-")) return false;
    else endpoints += 1;
  }
  return endpoints === 1;
}

const MERGE_ENDPOINT = /(?:^|\/)pulls\/[^/\s]+\/merge(?:[/?#]|$)/;
const MERGES_ENDPOINT = /(?:^|\/)repos\/[^/\s]+\/[^/\s]+\/merges(?:[/?#]|$)/;
const REFS_ENDPOINT = /(?:^|\/)git\/refs(?:[/?#]|$)/;
const CONTENTS_ENDPOINT = /(?:^|\/)repos\/([^/\s]+\/[^/\s]+)\/contents(?:[/?#]|$)/;
const REF_MUTATION =
  /\b(?:mergePullRequest|mergeBranch|updateRefs?|deleteRef|createCommitOnBranch)\b/;
const GRAPHQL_ENDPOINT = /^(?:https?:\/\/[^/]+)?\/?(?:api\/)?graphql(?:[?#]|$)/;
const PROTECTION_ENDPOINT = /(?:^|\/)(?:rulesets|branches\/\S+\/(?:protection|rename))(?:[/?#]|$)/;
const REPO_ENDPOINT = /^(?:https?:\/\/[^/]+)?\/?repos\/[^/\s]+\/[^/\s?#]+(?:[?#]\S*)?$/;
const FIELD_FLAGS: ReadonlySet<string> = new Set(["-f", "--raw-field", "-F", "--field"]);

interface Field {
  readonly value: string;
  readonly unresolved: boolean;
}

function apiFields(words: readonly string[], unresolved: readonly boolean[] = []): Field[] {
  const fields: Field[] = [];
  for (let k = 0; k < words.length; k += 1) {
    const word = words[k] ?? "";
    if (FIELD_FLAGS.has(word)) {
      fields.push({ value: words[k + 1] ?? "", unresolved: unresolved[k + 1] === true });
      k += 1;
    } else if (/^--(?:raw-)?field=/.test(word)) {
      fields.push({ value: word.slice(word.indexOf("=") + 1), unresolved: unresolved[k] === true });
    } else if (/^-[fF]./.test(word)) {
      fields.push({ value: word.slice(2), unresolved: unresolved[k] === true });
    }
  }
  return fields;
}

function apiExplicitGet(words: readonly string[]): boolean {
  const methods: string[] = [];
  for (let k = 2; k < words.length; k += 1) {
    const word = words[k] ?? "";
    if (
      word === "-H" ||
      word === "--header" ||
      word === "--input" ||
      /^--(?:header|input)=/.test(word)
    ) {
      return false;
    }
    if (word === "-X" || word === "--method") methods.push(words[k + 1] ?? "");
    else if (/^(?:-X=?|--method=)./.test(word))
      methods.push(word.replace(/^(?:-X=?|--method=)/, ""));
  }
  return methods.length > 0 && methods.every((method) => method.toUpperCase() === "GET");
}

const isMain = (branch: string | undefined): boolean =>
  branch === undefined || branch.trim() === "" || branch === "main" || branch === "refs/heads/main";

function contentsToMain(words: readonly string[]): boolean {
  const repo = words.map((word) => CONTENTS_ENDPOINT.exec(word)?.[1]).find((m) => m !== undefined);
  if (repo === undefined || repo === TRACKER_REPO) return false;
  if (apiPlainGet(words) || apiExplicitGet(words)) return false;
  const branches = apiFields(words)
    .map((field) => field.value)
    .filter((value) => value.startsWith("branch="))
    .map((value) => value.slice("branch=".length));
  return branches.length === 0 || branches.some(isMain);
}

function graphqlBypass(words: readonly string[], unresolved: readonly boolean[]): boolean {
  if (
    words.some((word) => word.includes("=@") || word === "--input" || word.startsWith("--input="))
  ) {
    return true;
  }
  return apiFields(words, unresolved).some(
    (field) => field.unresolved && field.value.startsWith("query="),
  );
}

function protectionWrite(words: readonly string[]): boolean {
  if (apiPlainGet(words)) return false;
  if (words.some((word) => PROTECTION_ENDPOINT.test(word))) return true;
  if (!words.some((word) => REPO_ENDPOINT.test(word))) return false;
  return (
    words.some((word) => word === "--input" || word.startsWith("--input=")) ||
    apiFields(words).some((field) => field.value.startsWith("default_branch="))
  );
}

function ghVerb(words: readonly string[]): string {
  for (let k = 2; k < words.length; k += 1) {
    const word = words[k] ?? "";
    if (word === "-R" || word === "--repo") k += 1;
    else if (!word.startsWith("-")) return word;
  }
  return "";
}

function mergeBypassRule(
  words: string[],
  unresolved: readonly boolean[],
  command: Command,
): string | null {
  const area = words[1] ?? "";
  if (area === "pr" && ghVerb(words) === "merge") {
    const admin = words.some(
      (word) => word === "--admin" || (word.startsWith("--admin=") && word !== "--admin=false"),
    );
    return admin ? BYPASS_REASON : null;
  }
  if (area === "repo" && ghVerb(words) === "edit") {
    const moves = words.some(
      (word) => word === "--default-branch" || word.startsWith("--default-branch="),
    );
    return moves ? BYPASS_REASON : null;
  }
  if (area !== "api") return null;
  if (words.some((word) => MERGE_ENDPOINT.test(word))) return BYPASS_REASON;
  const refWrite = words.some((word) => MERGES_ENDPOINT.test(word) || REFS_ENDPOINT.test(word));
  if (refWrite && !apiPlainGet(words)) return BYPASS_REASON;
  if (contentsToMain(words) || protectionWrite(words)) return BYPASS_REASON;
  const texts = [...words, command.stdin ?? "", substitutionText(command)];
  if (texts.some((text) => REF_MUTATION.test(text))) return BYPASS_REASON;
  const graphql = words.slice(2).some((word) => GRAPHQL_ENDPOINT.test(word));
  return graphql && graphqlBypass(words, unresolved) ? BYPASS_REASON : null;
}

function ghRule(
  words: string[],
  unresolved: readonly boolean[],
  command: Command,
  state: State,
  ctx: Context,
): string | null {
  const bypass = mergeBypassRule(words, unresolved, command);
  if (bypass !== null) return bypass;
  const repo = flagValues(words, ["-R", "--repo"])[0];
  if (repo === TRACKER_REPO) return null;
  const area = words[1] ?? "";
  const verb = ghVerb(words);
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
  "an agent never reads a production database, not even a read-only `SELECT`, and `wrangler d1 execute|export` is refused unless it is clearly local or dev. Run it with `--local`, or against the dev database by its dev name (`cire-db-dev`, `osn-db-dev`, `zap-db-dev`, `billing-db-dev`, `musubi-ai-db-dev`, `musubi-support-db-dev`) with no production `--env`. Otherwise make the change safe in code: tolerate the old shape, let the migration guard itself, or add a release-time check that prints counts only (AGENTS.md §Standing rules, Production data).";

const PRODUCTION_DATABASES: ReadonlySet<string> = new Set([
  "cire-db",
  "osn-db",
  "osn-db-prod",
  "billing-db-prod",
  "zap-db-prod",
  "pulse-db-prod",
  "musubi-ai-db-prod",
  "musubi-support-db-prod",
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

const BUN_VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--cwd",
  "-F",
  "--filter",
  "-c",
  "--config",
  "--env-file",
  "--elide-lines",
  "--shell",
  "--watch-kill-signal",
  "-r",
  "--preload",
  "--require",
  "--import",
  "-e",
  "--eval",
  "-p",
  "--print",
  "--install",
  "--port",
  "--conditions",
  "--fetch-preconnect",
  "--max-http-header-size",
  "--dns-result-order",
  "--redirect-warnings",
  "--disable-warning",
  "--title",
  "--unhandled-rejections",
  "--console-depth",
  "--user-agent",
  "--main-fields",
  "--extension-order",
  "--tsconfig-override",
  "-d",
  "--define",
  "--drop",
  "--feature",
  "-l",
  "--loader",
  "--jsx-factory",
  "--jsx-fragment",
  "--jsx-import-source",
  "--jsx-runtime",
]);

interface BunCall {
  readonly verb: string;
  readonly script: string;
  readonly cwd: string | undefined;
}

function bunCall(words: readonly string[]): BunCall {
  let cwd: string | undefined;
  const skip = (from: number): number => {
    let k = from;
    while (k < words.length && (words[k] ?? "").startsWith("-") && words[k] !== "--") {
      const word = words[k] ?? "";
      if (word === "--cwd") cwd = words[k + 1];
      else if (word.startsWith("--cwd=")) cwd = word.slice("--cwd=".length);
      k += BUN_VALUE_FLAGS.has(word) ? 2 : 1;
    }
    return words[k] === "--" ? k + 1 : k;
  };
  const at = skip(1);
  const verb = words[at] ?? "";
  const script = verb === "run" ? (words[skip(at + 1)] ?? "") : verb;
  return { verb, script, cwd };
}

function bunDir(state: State, cwd: string | undefined): string | null {
  if (cwd === undefined) return state.dir;
  if (isAbsolute(cwd)) return cwd;
  return state.dir === null ? null : resolve(state.dir, cwd);
}

const NODE_RUNNERS: ReadonlySet<string> = new Set(["npm", "pnpm", "yarn"]);
const RUNNER_VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--prefix",
  "-C",
  "--dir",
  "--cwd",
  "--filter",
  "-F",
  "-w",
  "--workspace",
]);
const RUNNER_DIR_FLAGS: ReadonlySet<string> = new Set(["--prefix", "-C", "--dir", "--cwd"]);

function runnerCall(words: readonly string[]): BunCall {
  let cwd: string | undefined;
  const skip = (from: number): number => {
    let k = from;
    while (k < words.length && (words[k] ?? "").startsWith("-") && words[k] !== "--") {
      const word = words[k] ?? "";
      if (RUNNER_DIR_FLAGS.has(word)) cwd = words[k + 1];
      else if (/^--(?:prefix|dir|cwd)=/.test(word)) cwd = word.slice(word.indexOf("=") + 1);
      k += RUNNER_VALUE_FLAGS.has(word) ? 2 : 1;
    }
    return words[k] === "--" ? k + 1 : k;
  };
  const at = skip(1);
  const verb = words[at] ?? "";
  if (verb === "run" || verb === "run-script")
    return { verb, script: words[skip(at + 1)] ?? "", cwd };
  return { verb, script: words[0] === "npm" ? "" : verb, cwd };
}

const CLEAN_REASON =
  "the root `clean` script runs `git clean -fdX`, which deletes ignored files: `.env`, `.dev.vars`, `node_modules`, `NEW-FEAT.md`. Remove what you mean by name (wiki/conventions/agent-tooling.md §The guard hook).";

function installRule(words: string[], state: State, ctx: Context): string | null {
  if (NODE_RUNNERS.has(words[0] ?? "")) {
    const { script, cwd } = runnerCall(words);
    const dir = bunDir(state, cwd);
    return script === "clean" && dir !== null && inBunWorkspace(dir, ctx.io) ? CLEAN_REASON : null;
  }
  if (words[0] !== "bun") return null;
  const { verb, script, cwd } = bunCall(words);
  const dir = bunDir(state, cwd);
  if (dir === null || !inBunWorkspace(dir, ctx.io)) return null;
  if (script === "clean") return CLEAN_REASON;
  const flags = words.slice(1);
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

const RUNNER_SCRIPTS: ReadonlySet<string> = new Set([
  "heavy.sh",
  "heavy.ts",
  "retry.sh",
  "e2e-with-retry.sh",
  "test-with-retry.sh",
]);
const RUNNER_OWN_WORDS = 6;

function runnerCommands(command: Command): Command[] {
  return command.words.flatMap((word, at) =>
    RUNNER_SCRIPTS.has(basename(word))
      ? Array.from({ length: RUNNER_OWN_WORDS }, (_, skip) => ({
          ...command,
          words: command.words.slice(at + 1 + skip),
          unresolved: command.unresolved.slice(at + 1 + skip),
        })).filter((rest) => rest.words.length > 0)
      : [],
  );
}

function judge(item: Command, state: State, ctx: Context): string | null {
  const { words, unresolved } = argv(item);
  const reason =
    installRule(words, state, ctx) ??
    productionDbRule(item.words) ??
    (words[0] === "git" ? gitRule(words, item, state, ctx) : null) ??
    (words[0] === "gh" ? ghRule(words, unresolved, item, state, ctx) : null);
  if (reason !== null) return reason;
  const inner = innerScript(words);
  if (inner === null) return null;
  return evaluate(parse(inner), { ...state, written: new Set(state.written) }, ctx);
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

    const reason = judge(item, state, ctx);
    if (reason !== null) return reason;
    for (const candidate of runnerCommands(item)) {
      const guessed = { ...state, written: new Set(state.written) };
      const inside = judge(candidate, guessed, ctx);
      if (inside !== null) return inside;
      if (guessed.branch === "main") state.branch = "main";
    }

    const { words, unresolved } = argv(item);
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
    branch: text("branch"),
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
  if (!inThisRepo(existing, ctx)) return null;
  return "a test file under `src/`. Tests live in `tests/` at the package root, mirroring `src/` (AGENTS.md §Standing rules, Tests).";
}

/** The reason to refuse this tool call, or null to let it through. */
export function decide(input: HookInput, io: GuardIo, projectDir: string): string | null {
  let common: string | null | undefined;
  const projectCommon = () => {
    if (common === undefined) common = io.commonDir(projectDir);
    return common;
  };
  const ctx: Context = { io, projectDir, projectCommon };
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
    if (GITHUB_FILE_WRITE.test(input.tool_name) && isMain(tool.branch)) {
      return "a GitHub write to `main` (its `branch` is `main` or unset, so the default branch). Never commit or push to main: write to your branch and open a pull request (AGENTS.md §How work runs).";
    }
    return hasTrackerId(tool.texts) ? trackerReason("This GitHub write") : null;
  }
  return null;
}

const fs = () => process.getBuiltinModule("node:fs");

const QUIET: readonly (readonly [string, string])[] = [
  ["core.fsmonitor", "false"],
  ["core.hooksPath", "/dev/null"],
];

function gitEnv(settings: readonly (readonly [string, string])[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_NO_LAZY_FETCH: "1",
    GIT_CONFIG_COUNT: String(settings.length),
  };
  settings.forEach(([key, value], at) => {
    env[`GIT_CONFIG_KEY_${at}`] = key;
    env[`GIT_CONFIG_VALUE_${at}`] = value;
  });
  return env;
}

function withoutFilters(dir: string): NodeJS.ProcessEnv | null {
  const listed = process
    .getBuiltinModule("node:child_process")
    .spawnSync("git", ["-C", dir, "config", "--null", "--name-only", "--list"], {
      encoding: "utf8",
      env: gitEnv(QUIET),
      maxBuffer: 32 * 1024 * 1024,
      timeout: 5000,
    });
  if (listed.error !== undefined || listed.status !== 0) return null;
  const commands = listed.stdout
    .split("\0")
    .filter((key) => /^filter[.][^]*[.](?:clean|smudge|process|required)$/.test(key));
  if (commands.some((key) => key.includes("\uFFFD"))) return null;
  const filters = commands.map((key): [string, string] => [
    key,
    key.endsWith(".required") ? "false" : "",
  ]);
  return gitEnv([...QUIET, ...filters]);
}

function git(dir: string, args: readonly string[], env = gitEnv(QUIET)): string | null {
  const result = process
    .getBuiltinModule("node:child_process")
    .spawnSync("git", ["--no-optional-locks", "-C", dir, ...args], {
      encoding: "utf8",
      env,
      timeout: 5000,
    });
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
    const env = withoutFilters(dir);
    if (env === null) return null;
    const status = git(
      dir,
      [
        "-c",
        "core.untrackedCache=false",
        "status",
        "--porcelain",
        "--ignore-submodules=all",
        untracked ? "--untracked-files=normal" : "--untracked-files=no",
      ],
      env,
    );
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

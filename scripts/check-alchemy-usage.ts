#!/usr/bin/env bun
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export type Finding = { readonly where: string; readonly problem: string };

export const STATE_STORE_FILE = "shared/infra/src/stack.ts";

const ALCHEMY_COMMAND = /(?:^|[\s;&|(`'"/])alchemy(?:@\S+)?\s+\S/m;

const INVOCATION = String.raw`\balchemy(?:@\S+)?\s+`;

const LOG_SETTING_VARIABLE = /\bALCHEMY_LOG_(?:LEVEL|FORMAT)\b/;

const LOG_FLAG = /(?:^|\s)--log-(level|format)(?:(?:=|\s+)(\S*))?(?=\s|$)/gi;

const ALLOWED_LOG_VALUES = { level: "info", format: "pretty" } as const;

export const LOG_LEVEL_WHY =
  "`--log-level` other than info: a lower level prints Debug records, which carry whole failure causes, into a public run log, a higher one prints no plan for the plan summary or the production plan guard to read, and a value the guard cannot read, or none, may be either";

export const LOG_FORMAT_WHY =
  "`--log-format` other than pretty: under json Alchemy prints no plan, which the plan summary and the production plan guard read";

export const LOG_VARIABLE_WHY =
  "ALCHEMY_LOG_LEVEL and ALCHEMY_LOG_FORMAT reach every Alchemy run after them, which the guard cannot follow; pass `--log-level` or `--log-format` instead";

export const ENV_EXPRESSION_WHY =
  "an env block given as one expression may set ALCHEMY_LOG_LEVEL or ALCHEMY_LOG_FORMAT, which the guard cannot read; write it as a mapping";

export const PASSED_ON_WHY =
  "a command passes an Alchemy package script no argument but --force: Bun appends what it passes to the script's command, which the guard reads only as the script writes it";

const FORBIDDEN: readonly { readonly pattern: RegExp; readonly why: string }[] = [
  {
    pattern: new RegExp(
      String.raw`${INVOCATION}(?:[^\n]*?\s)?state\b(?!\s+(?:ls|list|bootstrap)\b)`,
    ),
    why: "only `alchemy state ls` and `alchemy state bootstrap` may run; every other state command prints, reads or deletes Alchemy state",
  },
  {
    pattern: new RegExp(
      String.raw`${INVOCATION}(?:[^\n]*?\s)?state\s+bootstrap\b[^\n]*?\s--force(?=[\s=]|$)`,
    ),
    why: "`state bootstrap --force` redeploys a state store that is serving",
  },
  {
    pattern: new RegExp(String.raw`${INVOCATION}[^\n]*\bnuke\b`),
    why: "deletes every resource in the account",
  },
  {
    pattern: new RegExp(String.raw`${INVOCATION}[^\n]*\bdrift\b[^\n]*--repair\b`),
    why: "`drift --repair` is never run",
  },
  {
    pattern: new RegExp(String.raw`${INVOCATION}[^\n]*\bteardown\b`),
    why: "deletes the state store",
  },
  {
    pattern: new RegExp(String.raw`${INVOCATION}[^\n]*\bprovider\s+cloudflare\s+token\b`),
    why: "creates a Cloudflare API token and prints it to stdout, which lands in a public run log",
  },
  {
    pattern: new RegExp(String.raw`${INVOCATION}(?:[^\n]*?\s)?(?<!\bstate\s+)logs(?=\s|$)`),
    why: "prints a stage's Worker logs, which carry request paths, into a public run log",
  },
];

const DESTROY = new RegExp(String.raw`${INVOCATION}(?:[^\n]*?\s)?destroy(?=\s|$)`);

const STAGE_FLAG = /(?:^|\s)--stage(?:=|\s+)(\S+)/g;

const LITERAL_STAGE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const LONG_LIVED_STAGES: ReadonlySet<string> = new Set(["dev", "production"]);

function destroyProblem(segment: string): string | undefined {
  if (!DESTROY.test(segment)) return undefined;
  const stages = [...segment.matchAll(STAGE_FLAG)].map((match) => match[1] ?? "");
  const [stage] = stages;
  if (stages.length !== 1 || stage === undefined || !LITERAL_STAGE.test(stage)) {
    return "`destroy` names exactly one stage with a literal --stage; any other form may reach dev or production";
  }
  return LONG_LIVED_STAGES.has(stage)
    ? "`destroy` on dev or production deletes every resource and state row of a long-lived stage"
    : undefined;
}

const PROVIDER_MODULE = String.raw`@alchemy\.run\/(?:cloudflare|aws)(?:\/[^"'\n]*)?`;

const STORE_EXPORT = String.raw`(?:state|bootstrap)`;

const STATE_CONSTRUCTOR = new RegExp(
  String.raw`\b(?:localState|inMemoryState|postgresState|makeLocalState|makePostgresState|makeHttpStateStore|makeBucketState|InMemoryService)\b|\bCloudflare\.state\b|\bimport\s*\{[^}]*\b${STORE_EXPORT}\b[^}]*\}\s*from\s*["']${PROVIDER_MODULE}["']`,
);

const STATE_MODULE =
  /["'](?:alchemy\/(?:State|Contributions|Alchemist|Cli\/commands)|@alchemy\.run\/sql\/PostgresState|@alchemy\.run\/(?:cloudflare|aws)\/(?:StateStore|Alchemist|Contributions|Cli))(?:\/[^"'\n]*)?["']/;

const STATE_PROVIDER_MODULE = new RegExp(String.raw`["']${PROVIDER_MODULE}["']`);

const PROVIDER_STAR_EXPORT = new RegExp(
  String.raw`\bexport\s*\*\s*(?:as\s+\w+\s*)?from\s*["']${PROVIDER_MODULE}["']`,
);

const STORE_BINDING = new RegExp(
  String.raw`\.${STORE_EXPORT}\b|\[\s*(["'\x60])${STORE_EXPORT}\1\s*\]|[{,]\s*(["'\x60]?)${STORE_EXPORT}\2\s*(?:[:,}]|=(?!=))`,
);

const joinContinuations = (command: string): string => command.replace(/\\\r?\n\s*/g, " ");

const COMMAND_SEPARATOR = /&&|\|\||;|\||(?<![<>])&(?!>)/;

interface Segment {
  readonly text: string;
  readonly expands: boolean;
}

const QUOTED_SPACE = "\u0001";

const ALCHEMY_WORD = /(?:^|\/)alchemy(?:@\S+)?$/;

const BRACE_EXPANSION = /^\{[^{}\s]*(?:,|\.\.)[^{}\s]*\}/;

interface Word {
  readonly text: string;
  readonly expands: boolean;
}

function readWords(raw: string): Word[] {
  const words: Word[] = [];
  let text = "";
  let expands = false;
  let open = false;
  const end = (): void => {
    if (open) words.push({ text, expands });
    text = "";
    expands = false;
    open = false;
  };
  const quoted = (char: string): string => (/\s/.test(char) ? QUOTED_SPACE : char);
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i] ?? "";
    if (/\s/.test(char)) {
      end();
      continue;
    }
    open = true;
    if (char === "\\") {
      i++;
      text += quoted(raw[i] ?? "");
    } else if (char === "'" || (char === "$" && raw[i + 1] === "'")) {
      const ansi = char === "$";
      if (ansi) i++;
      for (i++; i < raw.length && raw[i] !== "'"; i++) {
        if (ansi && raw[i] === "\\") i++;
        text += quoted(raw[i] ?? "");
      }
    } else if (char === '"') {
      for (i++; i < raw.length && raw[i] !== '"'; i++) {
        const inner = raw[i] ?? "";
        if (inner === "\\" && /["\\$`]/.test(raw[i + 1] ?? "")) {
          i++;
          text += raw[i] ?? "";
          continue;
        }
        if (inner === "$" || inner === "`") expands = true;
        text += quoted(inner);
      }
    } else {
      if (char === "$" || char === "`" || (char === "{" && BRACE_EXPANSION.test(raw.slice(i)))) {
        expands = true;
      }
      text += char;
    }
  }
  end();
  return words;
}

function readSegment(raw: string): Segment {
  const words = readWords(raw);
  const command = words.findIndex((word) => ALCHEMY_WORD.test(word.text));
  return {
    text: words.map((word) => word.text).join(" "),
    expands: command !== -1 && words.slice(command + 1).some((word) => word.expands),
  };
}

const rawSegments = (command: string): string[] =>
  joinContinuations(command)
    .split("\n")
    .flatMap((line) => line.split(COMMAND_SEPARATOR));

const alchemySegments = (command: string): Segment[] =>
  rawSegments(command)
    .map(readSegment)
    .filter((segment) => ALCHEMY_COMMAND.test(segment.text));

/** Each package script that runs Alchemy, by its name: that script in every manifest that has one. */
export type AlchemyScripts = ReadonlyMap<string, readonly string[]>;

const NO_SCRIPTS: AlchemyScripts = new Map();

/** Every script of `manifestTexts` that runs Alchemy, keyed by its name. */
export function alchemyScripts(manifestTexts: readonly string[]): AlchemyScripts {
  const scripts = new Map<string, string[]>();
  for (const text of manifestTexts) {
    for (const [name, value] of Object.entries((JSON.parse(text) as Manifest).scripts ?? {})) {
      if (alchemySegments(value).length > 0)
        scripts.set(name, [...(scripts.get(name) ?? []), value]);
    }
  }
  return scripts;
}

const BUN_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  "--cwd",
  "--filter",
  "-F",
  "--elide-lines",
  "--env-file",
  "--config",
  "-c",
]);

const REDIRECTION = /^\d*(?:>>?|<|&>>?)$/;

const REDIRECTION_WITH_TARGET = /^\d*(?:>>?|<|&>>?)\S+$/;

const SET_ALTERNATIVE = /^\$\{[A-Za-z_]\w*:\+([^\s$`{}"'\\]+)\}$/;

function packageScriptCall(
  words: readonly Word[],
): { readonly name: string; readonly passed: readonly Word[] } | undefined {
  let at = 0;
  const skipOptions = (): void => {
    while ((words[at]?.text ?? "").startsWith("-")) {
      at += BUN_VALUE_OPTIONS.has(words[at]?.text ?? "") ? 2 : 1;
    }
  };
  while (/^[A-Za-z_]\w*=/.test(words[at]?.text ?? "")) at++;
  if (words[at]?.text !== "bun") return undefined;
  at++;
  skipOptions();
  if (words[at]?.text !== "run") return undefined;
  at++;
  skipOptions();
  const name = words[at]?.text;
  if (name === undefined) return undefined;
  const passed: Word[] = [];
  for (let next = at + 1; next < words.length; next++) {
    const word = words[next];
    if (word === undefined || REDIRECTION_WITH_TARGET.test(word.text)) continue;
    if (REDIRECTION.test(word.text)) {
      next++;
      continue;
    }
    passed.push(word);
  }
  if (passed[0]?.text === "--") passed.shift();
  return { name, passed };
}

function passedOnProblems(raw: string, scripts: AlchemyScripts): string[] {
  const call = packageScriptCall(readWords(raw));
  const bodies = call === undefined ? undefined : scripts.get(call.name);
  if (call === undefined || bodies === undefined) return [];
  const problems = new Set<string>();
  const appended: string[] = [];
  for (const word of call.passed) {
    const literal = word.expands ? SET_ALTERNATIVE.exec(word.text)?.[1] : word.text;
    if (literal !== "--force") problems.add(PASSED_ON_WHY);
    if (literal !== undefined) appended.push(literal);
  }
  for (const body of bodies) {
    const command = [body, ...appended].join(" ");
    for (const segment of alchemySegments(command)) {
      for (const { problem } of forbidden("", segment)) problems.add(problem);
    }
    for (const problem of logSettingProblems(command)) problems.add(problem);
  }
  return [...problems];
}

const passedOnFindings = (where: string, command: string, scripts: AlchemyScripts): Finding[] =>
  rawSegments(command).flatMap((raw) =>
    passedOnProblems(raw, scripts).map((problem) => ({ where, problem })),
  );

const LEADING_ASSIGNMENTS = /^\s*((?:[A-Za-z_]\w*=\S*\s+)*)/;

const inlineValue = (segment: Segment, name: string): string | undefined =>
  [...(LEADING_ASSIGNMENTS.exec(segment.text)?.[1] ?? "").matchAll(/(?:^|\s)([A-Za-z_]\w*)=(\S*)/g)]
    .filter((match) => match[1] === name)
    .map((match) => match[2])
    .at(-1);

const UNREADABLE = "an Alchemy command's arguments use a shell expansion the guard cannot read";

function forbidden(where: string, segment: Segment): Finding[] {
  if (segment.expands) return [{ where, problem: UNREADABLE }];
  const problems = FORBIDDEN.filter(({ pattern }) => pattern.test(segment.text)).map(
    ({ why }) => why,
  );
  const destroy = destroyProblem(segment.text);
  return [...problems, ...(destroy === undefined ? [] : [destroy])].map((problem) => ({
    where,
    problem,
  }));
}

interface Manifest {
  readonly scripts?: Readonly<Record<string, string>>;
}

const scriptSegments = (
  where: string,
  manifestText: string,
): { readonly at: string; readonly segment: Segment }[] =>
  Object.entries((JSON.parse(manifestText) as Manifest).scripts ?? {}).flatMap(([name, value]) =>
    alchemySegments(value).map((segment) => ({ at: `${where} scripts.${name}`, segment })),
  );

export function checkPackageScripts(
  where: string,
  manifestText: string,
  scripts: AlchemyScripts = NO_SCRIPTS,
): Finding[] {
  const findings: Finding[] = [];
  for (const [name, value] of Object.entries(
    (JSON.parse(manifestText) as Manifest).scripts ?? {},
  )) {
    for (const problem of logSettingProblems(value)) {
      findings.push({ where: `${where} scripts.${name}`, problem });
    }
    findings.push(...passedOnFindings(`${where} scripts.${name}`, value, scripts));
  }
  for (const { at, segment } of scriptSegments(where, manifestText)) {
    if (inlineValue(segment, "DO_NOT_TRACK") !== "1") {
      findings.push({ where: at, problem: "an Alchemy command must start with DO_NOT_TRACK=1" });
    }
    findings.push(...forbidden(at, segment));
  }
  return findings;
}

/**
 * Every Alchemy segment of a package script sets `CI=true`. A script runs on
 * someone's own machine as well as in CI; outside CI mode Alchemy reads a
 * stored profile, and a plan deploys a missing state store.
 */
export function checkScriptsRunAsCi(where: string, manifestText: string): Finding[] {
  return scriptSegments(where, manifestText)
    .filter(({ segment }) => inlineValue(segment, "CI") !== "true")
    .map(({ at }) => ({ where: at, problem: "an Alchemy package script must set CI=true" }));
}

type EnvBlock = Readonly<Record<string, string | number | boolean>>;

interface Step {
  readonly env?: EnvBlock;
  readonly run?: string;
}

interface Workflow {
  readonly env?: EnvBlock;
  readonly jobs?: Readonly<
    Record<string, { readonly env?: EnvBlock; readonly steps?: readonly Step[] }>
  >;
}

interface CompositeAction {
  readonly runs?: { readonly steps?: readonly Step[] };
}

function logSettingProblems(command: string): string[] {
  const problems = new Set<string>();
  if (LOG_SETTING_VARIABLE.test(command)) problems.add(LOG_VARIABLE_WHY);
  for (const segment of rawSegments(command).map(readSegment)) {
    for (const [, kind = "", value = ""] of segment.text.matchAll(LOG_FLAG)) {
      const level = kind.toLowerCase() === "level";
      const allowed = level ? ALLOWED_LOG_VALUES.level : ALLOWED_LOG_VALUES.format;
      if (value !== allowed) problems.add(level ? LOG_LEVEL_WHY : LOG_FORMAT_WHY);
    }
  }
  return [...problems];
}

const envLogProblems = (where: string, env: unknown): Finding[] => {
  if (env === undefined || env === null) return [];
  if (typeof env !== "object" || Array.isArray(env)) {
    return [{ where, problem: ENV_EXPRESSION_WHY }];
  }
  return Object.keys(env).some((key) => LOG_SETTING_VARIABLE.test(key))
    ? [{ where, problem: LOG_VARIABLE_WHY }]
    : [];
};

/**
 * A tracked env file that names either log variable. Bun loads `.env`,
 * `.env.local` and the file for `NODE_ENV` (`.env.development` when it is
 * unset) from the directory a run starts in, so a setting there reaches every
 * Alchemy run started in it.
 */
export function checkEnvFile(where: string, text: string): Finding[] {
  return LOG_SETTING_VARIABLE.test(text) ? [{ where, problem: LOG_VARIABLE_WHY }] : [];
}

const telemetryOff = (...levels: readonly (EnvBlock | undefined)[]): boolean => {
  const decider = levels.find((env) => env !== undefined && env.DO_NOT_TRACK !== undefined);
  return decider !== undefined && String(decider.DO_NOT_TRACK) === "1";
};

function checkSteps(
  where: string,
  steps: readonly Step[],
  outer: readonly (EnvBlock | undefined)[],
  scripts: AlchemyScripts,
): Finding[] {
  const findings: Finding[] = [];
  for (const [index, step] of steps.entries()) {
    const at = `${where}.steps[${index}]`;
    findings.push(...envLogProblems(`${at}.env`, step.env));
    if (typeof step.run !== "string") continue;
    for (const problem of logSettingProblems(step.run)) findings.push({ where: at, problem });
    findings.push(...passedOnFindings(at, step.run, scripts));
    const segments = alchemySegments(step.run);
    if (segments.length === 0) continue;
    const off = telemetryOff(step.env, ...outer);
    const segmentOff = (segment: Segment): boolean => {
      const inline = inlineValue(segment, "DO_NOT_TRACK");
      return inline === undefined ? off : inline === "1";
    };
    if (!segments.every(segmentOff)) {
      findings.push({ where: at, problem: 'an Alchemy step needs DO_NOT_TRACK: "1" in its env' });
    }
    for (const segment of segments) findings.push(...forbidden(at, segment));
  }
  return findings;
}

export function checkWorkflow(
  where: string,
  yamlText: string,
  scripts: AlchemyScripts = NO_SCRIPTS,
): Finding[] {
  const workflow = (Bun.YAML.parse(yamlText) ?? {}) as Workflow;
  const findings = envLogProblems(`${where} env`, workflow.env);
  for (const [jobId, job] of Object.entries(workflow.jobs ?? {})) {
    findings.push(...envLogProblems(`${where} jobs.${jobId}.env`, job.env));
    findings.push(
      ...checkSteps(`${where} jobs.${jobId}`, job.steps ?? [], [job.env, workflow.env], scripts),
    );
  }
  return findings;
}

export function checkCompositeAction(
  where: string,
  yamlText: string,
  scripts: AlchemyScripts = NO_SCRIPTS,
): Finding[] {
  const action = (Bun.YAML.parse(yamlText) ?? {}) as CompositeAction;
  return checkSteps(`${where} runs`, action.runs?.steps ?? [], [], scripts);
}

export function checkStackSource(where: string, text: string): Finding[] {
  const choosesState =
    STATE_CONSTRUCTOR.test(text) ||
    STATE_MODULE.test(text) ||
    PROVIDER_STAR_EXPORT.test(text) ||
    (STATE_PROVIDER_MODULE.test(text) && STORE_BINDING.test(text));
  return choosesState
    ? [{ where, problem: `a stack takes its state from stackOptions() (${STATE_STORE_FILE})` }]
    : [];
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, "..");
  let gitFailed = false;
  const tracked = (...patterns: string[]): string[] => {
    const result = spawnSync("git", ["ls-files", "--", ...patterns], {
      cwd: root,
      encoding: "utf8",
    });
    if (result.status !== 0) gitFailed = true;
    return (result.stdout ?? "").split("\n").filter((path) => path !== "");
  };
  const read = (path: string): string => readFileSync(resolve(root, path), "utf8");
  const manifests = tracked("package.json", "*/package.json");
  const scripts = alchemyScripts(manifests.map(read));
  const findings = [
    ...manifests.flatMap((path) => [
      ...checkPackageScripts(path, read(path), scripts),
      ...checkScriptsRunAsCi(path, read(path)),
    ]),
    ...tracked(".github/workflows/*.yml", ".github/workflows/*.yaml").flatMap((path) =>
      checkWorkflow(path, read(path), scripts),
    ),
    ...tracked(".github/actions/*/action.yml", ".github/actions/*/action.yaml").flatMap((path) =>
      checkCompositeAction(path, read(path), scripts),
    ),
    ...tracked(".env", ".env.*", "*/.env", "*/.env.*").flatMap((path) =>
      checkEnvFile(path, read(path)),
    ),
    ...tracked("*/infra/*.ts", "*alchemy.run.ts")
      .filter((path) => path !== STATE_STORE_FILE && !/(?:^|\/)tests\//.test(path))
      .flatMap((path) => checkStackSource(path, read(path))),
  ];
  if (gitFailed || !manifests.includes("package.json")) {
    process.stderr.write(
      "check-alchemy-usage: could not list the files git tracks; nothing was checked.\n",
    );
    process.exit(1);
  }
  for (const finding of findings) process.stderr.write(`${finding.where}: ${finding.problem}\n`);
  process.stdout.write(
    findings.length === 0
      ? "check-alchemy-usage: every Alchemy use passes.\n"
      : `check-alchemy-usage: ${findings.length} finding(s).\n`,
  );
  process.exit(findings.length === 0 ? 0 : 1);
}

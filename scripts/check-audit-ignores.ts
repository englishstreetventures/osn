#!/usr/bin/env bun

const MARKER = /^#\s*DROP AFTER\s+(\S+)\s+(\d{4}-\d{2}-\d{2})\s*$/;

const AUDIT_FORM = /^bun audit --audit-level=high( --ignore=GHSA(-[23456789cfghjmpqrvwx]{4}){3})*$/;

const DENIED_TOP_LEVEL = ["extends", "remotes", "rc", "templates"] as const;
const PRE_PUSH_KEYS = new Set(["parallel", "commands"]);
const AUDIT_KEYS = new Set(["run"]);

const MAX_IGNORE_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

export type Finding = {
  readonly name: string;
  readonly problem: string;
};

interface AuditEntry {
  readonly run?: unknown;
}
interface PrePushHook {
  readonly commands?: { readonly audit?: AuditEntry | null } | null;
}
interface LefthookFile {
  readonly "pre-push"?: PrePushHook | null;
}

function isMapping(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readLefthook(yamlText: string): LefthookFile | null {
  const parsed: unknown = Bun.YAML.parse(yamlText);

  return isMapping(parsed) ? (parsed as LefthookFile) : null;
}

function isValidCalendarDate(date: string): boolean {
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

/** The `pre-push` `audit` command as the shell receives it, whitespace
 * collapsed, or `null` when there is none. */
export function auditCommand(yamlText: string): string | null {
  const hook = readLefthook(yamlText)?.["pre-push"];
  const commands = isMapping(hook) ? hook.commands : undefined;
  const audit = isMapping(commands) ? commands.audit : undefined;
  const run = isMapping(audit) ? audit.run : undefined;

  return typeof run === "string" ? run.trim().split(/\s+/).join(" ") : null;
}

function markers(yamlText: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();

  for (const line of yamlText.split("\n")) {
    const match = MARKER.exec(line.trim());
    if (match) found.set(match[1]!, match[2]!);
  }

  return found;
}

function hookKeyFindings(parsed: LefthookFile | null): Finding[] {
  if (parsed === null) return [{ name: "lefthook.yml", problem: "not a YAML mapping" }];

  const findings: Finding[] = [];

  for (const key of DENIED_TOP_LEVEL) {
    if (key in parsed) {
      findings.push({
        name: key,
        problem: `top-level \`${key}\` can change the audit command from outside this file; remove it`,
      });
    }
  }

  const hook = parsed["pre-push"];
  if (!isMapping(hook)) return [...findings, { name: "pre-push", problem: "no pre-push hook" }];

  for (const key of Object.keys(hook)) {
    if (!PRE_PUSH_KEYS.has(key)) {
      findings.push({
        name: `pre-push.${key}`,
        problem: `\`pre-push.${key}\` can stop or change the audit; the hook may carry only \`parallel\` and \`commands\``,
      });
    }
  }

  const audit = isMapping(hook.commands) ? hook.commands.audit : undefined;
  if (!isMapping(audit))
    return [...findings, { name: "pre-push", problem: "no pre-push `audit` command" }];

  for (const key of Object.keys(audit)) {
    if (!AUDIT_KEYS.has(key)) {
      findings.push({
        name: `commands.audit.${key}`,
        problem: `\`commands.audit.${key}\` can stop or change the audit; it may carry only \`run\``,
      });
    }
  }

  return findings;
}

export function checkAuditIgnores(yamlText: string, now: Date = new Date()): readonly Finding[] {
  const findings = hookKeyFindings(readLefthook(yamlText));
  const command = auditCommand(yamlText);
  if (command === null) return findings;

  if (!AUDIT_FORM.test(command)) {
    return [
      ...findings,
      {
        name: "commands.audit.run",
        problem: `the audit command must be exactly "bun audit --audit-level=high" followed only by --ignore=<GHSA id> flags; found ${JSON.stringify(command)}`,
      },
    ];
  }

  const marked = markers(yamlText);
  const today = now.toISOString().slice(0, 10);
  const ids = command
    .split(" ")
    .filter((token) => token.startsWith("--ignore="))
    .map((token) => token.slice("--ignore=".length));

  for (const id of ids) {
    const dropDate = marked.get(id);

    if (dropDate === undefined) {
      findings.push({
        name: id,
        problem: `no "# DROP AFTER ${id} <YYYY-MM-DD>" marker comment found`,
      });
      continue;
    }

    if (!isValidCalendarDate(dropDate)) {
      findings.push({
        name: id,
        problem: `"DROP AFTER ${id} ${dropDate}" is not a real calendar date (want YYYY-MM-DD)`,
      });
      continue;
    }

    if (dropDate < today) {
      findings.push({
        name: id,
        problem: `"DROP AFTER ${id} ${dropDate}" has passed (today is ${today})`,
      });
      continue;
    }

    const daysOut = Math.round(
      (Date.parse(`${dropDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS,
    );
    if (daysOut > MAX_IGNORE_DAYS) {
      findings.push({
        name: id,
        problem: `"DROP AFTER ${id} ${dropDate}" is ${daysOut} days out, more than the ${MAX_IGNORE_DAYS}-day maximum`,
      });
    }
  }

  return findings;
}

if (import.meta.main) {
  const path = "lefthook.yml";
  const file = Bun.file(new URL(`../${path}`, import.meta.url));

  if (!(await file.exists())) {
    process.stderr.write(`❌ check-audit-ignores: ${path} not found\n`);
    process.exit(1);
  }

  const findings = checkAuditIgnores(await file.text());

  if (findings.length > 0) {
    process.stderr.write(
      [
        `❌ check-audit-ignores: ${path} failed the audit-ignore guard.`,
        ...findings.map(({ name, problem }) => `   ${name} — ${problem}`),
        "",
        "   For an expired or missing marker: repeat the reachability check in the comment",
        "   above `audit` in lefthook.yml. If it still holds, set a new",
        `   "# DROP AFTER <GHSA id> <YYYY-MM-DD>" marker no more than ${MAX_IGNORE_DAYS} days out;`,
        "   if it fails, remove the --ignore flag and its paragraph.",
        "",
      ].join("\n"),
    );
    process.exit(1);
  }

  process.stdout.write(`✅ check-audit-ignores: ${path} passes the audit-ignore guard.\n`);
}

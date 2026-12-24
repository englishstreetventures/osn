import { atom, read, update } from "claude-code";
import type { EngineInterface, Register } from "claude-code";

import type { Effort, EffortLevel } from "../types";

export const FAMILIES = [
  { match: /fable/i, name: "Fable", color: "#3B82F6" },
  { match: /opus/i, name: "Opus", color: "#D9481C" },
  { match: /haiku/i, name: "Haiku", color: "#22A35A" },
  { match: /sonnet/i, name: "Sonnet", color: "#E5B700" },
] as const;

export const familyOf = (model: string) => FAMILIES.find((f) => f.match.test(model)) ?? null;

const LEVELS: readonly EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];

// WARNING: the host keeps this atom across a hot reload, so a change to its value's fields needs a new shape tag.
// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- `shape` is the engine's own name for an atom's tag
const effort = atom({ plugin: "prompt-row", key: "effort" } as const, null, { shape: "effort-1" });

const BAR_CELLS = 10;

const currentFamily = async ($: EngineInterface) => familyOf(await $.session.model());

// oxlint-disable-next-line no-control-regex -- the point is to remove them
const printable = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, "");

const sessionIdOf = async ($: EngineInterface) => {
  const id = await $.session.id().catch(() => null);
  return id === null ? null : printable(id) || null;
};

const percentOf = async ($: EngineInterface) => {
  const usage = await $.session.usage().catch(() => null);
  return usage?.context.percent ?? null;
};

const levelOf = (value: unknown): EffortLevel | null =>
  LEVELS.find((level) => level === value) ?? null;

const redraw = ($: EngineInterface) => $.ui.invalidate("ui.render");

const record = async ($: EngineInterface, seen: Effort) => {
  try {
    const held = await read($, effort);
    if (held?.model !== seen.model || held.level !== seen.level) {
      await update($, effort, () => seen);
    }
  } catch {}
};

const PILL_COLUMNS = 28;
const SEPARATOR = " | ";

const LAYOUTS = [
  { rest: true, session: true, cells: true, agents: true, level: true },
  { rest: false, session: true, cells: true, agents: true, level: true },
  { rest: false, session: false, cells: true, agents: true, level: true },
  { rest: false, session: false, cells: false, agents: true, level: true },
  { rest: false, session: false, cells: false, agents: false, level: true },
  { rest: false, session: false, cells: false, agents: false, level: false },
] as const;

type Part = { text: string; color?: string; isStrong?: true };

const widthOf = (parts: readonly Part[]) =>
  parts.reduce((sum, part) => sum + [...part.text].length, 0) +
  SEPARATOR.length * Math.max(0, parts.length - 1);

const AGENTS = /←\s*\d+\s+agents?/;
const KEY_HINT = /\(shift\+tab to cycle\)/i;

const hintParts = (raw: string) => {
  const hint = printable(raw);
  const agents = hint.match(AGENTS)?.[0] ?? null;
  let rest = hint.replace(KEY_HINT, "");
  if (agents !== null) rest = rest.replace(agents, "");
  const left = rest
    .split("·")
    .map((piece) => piece.trim())
    .filter(Boolean)
    .join(" · ");
  return { agents, rest: left === "" ? null : left };
};

export const register: Register = (on) => {
  on("config.set", { key: "model" }, async ($, e, next) => {
    const set = await next(e);
    redraw($);
    return set;
  });

  on("prompt.submit", async ($, e, next) => {
    redraw($);
    return next(e);
  });

  on("session.end", async ($, e, next) => {
    const ended = await next(e);
    redraw($);
    return ended;
  });

  on("session.compact", async ($, e, next) => {
    const compacted = await next(e);
    redraw($);
    return compacted;
  });

  on("session.measure", async ($, e, next) => {
    const measured = await next(e);
    if (e.changed.includes("context")) redraw($);
    return measured;
  });

  on("turn.step", async function* ($, e, next) {
    const isMain = e.agentId === undefined;
    if (isMain) void record($, { model: e.model, level: levelOf(e.effort) });
    const result = yield* next(e);
    if (isMain) redraw($);
    return result;
  });

  on("ui.render", { component: "PromptHint" }, async ($, e) => {
    const [family, session, percent, held] = await Promise.all([
      currentFamily($),
      sessionIdOf($),
      percentOf($),
      read($, effort),
    ]);
    const { agents, rest } = hintParts(e.props.hint);
    const level =
      family && held && familyOf(held.model)?.name === family.name ? levelOf(held.level) : null;
    const full = Math.min(BAR_CELLS, Math.max(0, Math.floor((percent ?? 0) / 10)));
    const cells = "▰".repeat(full) + "▱".repeat(BAR_CELLS - full);

    const partsOf = (keep: (typeof LAYOUTS)[number]) => {
      const parts: Part[] = [];
      if (keep.agents && agents !== null) parts.push({ text: agents });
      if (family) {
        const tail = keep.level && level !== null ? ` · ${level}` : "";
        parts.push({ text: `● ${family.name}${tail}`, color: family.color, isStrong: true });
      }
      if (percent !== null) {
        const text = keep.cells ? `${cells} ${percent}%` : `${percent}%`;
        if (percent >= 70) parts.push({ text, color: percent >= 85 ? "error" : "warning" });
        else parts.push({ text });
      }
      if (keep.session && session !== null) parts.push({ text: `session ${session}` });
      if (keep.rest && rest !== null) parts.push({ text: rest });
      return parts;
    };

    const pill = e.surface === "terminal" ? PILL_COLUMNS : 0;
    const room = e.viewport === undefined ? Infinity : e.viewport.columns - pill;
    const layouts = LAYOUTS.map(partsOf).filter((parts) => parts.length > 0);
    const parts = layouts.find((shown) => widthOf(shown) <= room) ?? layouts.at(-1) ?? [];

    const { Box, Text } = $.ui.resolve(e);
    const draw = ({ text, color, isStrong }: Part) => {
      if (color === undefined) {
        return (
          <Text dimColor wrap="truncate-end">
            {text}
          </Text>
        );
      }
      return (
        <Text color={color} weight={isStrong ? "semibold" : undefined} wrap="truncate-end">
          {text}
        </Text>
      );
    };

    return (
      <Box flexDirection="row">
        {parts.flatMap((part, at) =>
          at === 0 ? [draw(part)] : [draw({ text: SEPARATOR }), draw(part)],
        )}
      </Box>
    );
  });
};

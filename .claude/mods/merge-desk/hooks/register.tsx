import { atom, read, update } from "claude-code";
import type { EngineInterface, Register } from "claude-code";

import type { Answer, Question, Shown } from "../types";
import { boardOf } from "./board";
import type { Board } from "./board";

// WARNING: the host keeps these atoms across a hot reload, so a change to a value's fields needs a new shape tag.
// oxlint-disable anti-slop/no-shape-in-symbol-names -- `shape` is the engine's own name for an atom's tag
const shown = atom({ plugin: "merge-desk", key: "shown" } as const, null, { shape: "shown-1" });
const answer = atom({ plugin: "merge-desk", key: "answer" } as const, null, {
  shape: "answer-1",
});
// oxlint-enable anti-slop/no-shape-in-symbol-names
const isOpen = atom({ plugin: "merge-desk", key: "isOpen" } as const, false);

const SENT = { plugin: "merge-desk", key: "sent" } as const;

const DESK = "Library/Application Support/osn-merge-desk";
const TICK_MS = 10_000;
const OLD_MS = 15 * 60_000;
const AWAKE_TICKS = 18;
const BOARD_CAP = 1024 * 1024;
const SENT_CAP = 100;
const HOLD_MINUTES = 15;

type Held = { version: string; board: Board | null };

const readBoard = async ($: EngineInterface, held: Held): Promise<Held> => {
  const home = await $.env.get("HOME");
  const path = `${home ?? ""}/${DESK}/board.json`;
  const stat = await $.fs.stat(path).catch(() => null);
  if (stat === null || stat.kind !== "file" || stat.isLink || stat.size > BOARD_CAP) {
    return { version: "", board: null };
  }
  const version = `${stat.version ?? ""} ${stat.mtimeMs} ${stat.size}`;
  if (version === held.version) return held;
  const text = await $.fs.read(path).catch(() => null);
  return text === null ? held : { version, board: boardOf(text) };
};

const isSame = (one: Shown | null, two: Shown | null) =>
  JSON.stringify(one) === JSON.stringify(two);

const show = async ($: EngineInterface, next: Shown | null) => {
  if (isSame(await read($, shown), next)) return;
  await update($, shown, () => next);
};

const deliver = async ($: EngineInterface, board: Board, session: string) => {
  if (!board.mail.some((one) => one.session === session)) return;
  const { value: before = [] } = await $.state.get(SENT);
  const mail = board.mail.find((one) => one.session === session && !before.includes(one.id));
  if (mail === undefined) return;
  const { state } = await $.session.info();
  if (state?.status !== "idle") return;
  const record = (ids: readonly string[]) => $.state.set(SENT, ids, { lasts: "transcript" });
  await record([...before, mail.id].slice(-SENT_CAP));
  const isIn = await $.prompt
    .submit({ text: mail.text })
    .then((entered) => !("drop" in entered))
    .catch(() => false);
  if (!isIn) await record(before);
};

const ask = async ($: EngineInterface, from: Shown, question: Question, verb: Answer["verb"]) => {
  const at = await $.clock.now();
  let isFirst = false;
  await update($, answer, (held) => {
    isFirst = held?.key !== question.key;
    return isFirst ? { key: question.key, verb, at } : held;
  });
  if (!isFirst) return;
  const folder = `${from.bare}/merge-turns`;
  const request = {
    verb,
    pulls: [question.pull],
    after: null,
    minutes: verb === "hold" ? HOLD_MINUTES : 0,
    why: "pressed in its session",
    question: question.key,
    session: from.session,
  };
  try {
    const stat = await $.fs.stat(folder).catch(() => null);
    if (stat !== null && (stat.isLink || stat.kind !== "dir")) throw new Error("not a folder");
    const path = `${folder}/${String(at).padStart(13, "0")}-${crypto.randomUUID()}.json`;
    await $.fs.write(`${path}.tmp`, JSON.stringify(request));
    await $.fs.rename(`${path}.tmp`, path);
  } catch {
    await update($, answer, () => null);
    $.ui.toast(
      `The merge desk could not be asked. Run bun tools/merge-desk/index.ts ${verb} ${question.pull} yourself.`,
    );
  }
};

const isInside = (folder: string, root: string) => `${folder}/`.startsWith(`${root}/`);

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    const started = await next(e);
    if (!e.isInteractive) return started;
    let held: Held = { version: "", board: null };
    let isBusy = false;
    let oldTicks = 0;

    const look = async () => {
      held = await readBoard($, held);
      const { board } = held;
      if (board === null) return show($, null);
      const cwd = await $.session.cwd();
      if (!board.places.some((place) => isInside(cwd, place))) return show($, null);
      const session = await $.session.id();
      const now = await $.clock.now();
      const isFresh = now - board.at <= OLD_MS;
      const question = isFresh && board.question?.session === session ? board.question : null;
      const given = await read($, answer);
      if (given && given.key === question?.key && board.at > given.at) {
        await update($, answer, () => null);
      }
      const age = board.lastOk === null ? 0 : now - board.lastOk;
      oldTicks = age > OLD_MS ? oldTicks + 1 : 0;
      await show($, {
        session,
        bare: board.bare,
        minutesOld: oldTicks > AWAKE_TICKS ? Math.floor(age / 60_000) : null,
        hasStopped: !isFresh,
        needs: board.needs,
        question,
      });
      if (isFresh) await deliver($, board, session);
    };

    $.clock.every(TICK_MS, async () => {
      if (isBusy) return;
      isBusy = true;
      try {
        await look();
      } catch {
      } finally {
        isBusy = false;
      }
    });
    return started;
  });

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const [now, given, isWhole] = await Promise.all([
      read($, shown),
      read($, answer),
      read($, isOpen),
    ]);
    const isEmpty =
      now === null || (now.needs.length === 0 && now.minutesOld === null && !now.question);
    if (e.props.hasSurvey || isEmpty) return next(e);

    const { Box, Button, Text } = $.ui.resolve(e);
    const { needs, question } = now;
    const isAnswered = question !== null && given?.key === question.key;
    const waiting = question?.waiting.map((n) => `#${n}`).join(", ") ?? "";
    const [first] = needs;

    return (
      <Box flexDirection="column">
        {question && !isAnswered ? (
          <Box flexDirection="row" gap="sm">
            <Text color="warning" wrap="truncate-end">
              {`#${question.pull} holds the merge turn, its CI is red${waiting === "" ? "" : `, and ${waiting} ${question.waiting.length === 1 ? "waits" : "wait"}`}.`}
            </Text>
            <Button
              key="hold"
              label={`Hold ${HOLD_MINUTES} min`}
              onPress={() => ask($, now, question, "hold")}
            />
            <Button
              key="bump"
              label="Give up the turn"
              onPress={() => ask($, now, question, "bump")}
            />
          </Box>
        ) : null}
        {question && isAnswered ? (
          <Text dimColor>
            {given?.verb === "hold"
              ? `Asked the merge desk to hold #${question.pull} for ${HOLD_MINUTES} minutes.`
              : `Asked the merge desk to give up #${question.pull}'s turn.`}
          </Text>
        ) : null}
        {now.minutesOld !== null ? (
          <Text color="warning">
            {now.hasStopped
              ? `Merge desk: stopped, no pass for ${now.minutesOld} minutes. In a terminal: launchctl print gui/(id -u)/social.osn.merge-desk says why, then, from main/, bun --no-env-file --no-install --config=/dev/null "$HOME/${DESK}/merge-desk.ts" install starts it.`
              : `Merge desk: no good pass for ${now.minutesOld} minutes. bun tools/merge-desk/index.ts status says why.`}
          </Text>
        ) : null}
        {first !== undefined ? (
          <Box flexDirection="row" gap="sm">
            <Text wrap="truncate-end">
              {`Merge desk: ${needs.length} ${needs.length === 1 ? "needs" : "need"} you${isWhole ? "" : `: ${first}`}`}
            </Text>
            <Button
              key="all"
              label={isWhole ? "Show less" : "Show all"}
              onPress={() => update($, isOpen, (open) => !open)}
            />
          </Box>
        ) : null}
        {isWhole ? needs.map((text) => <Text>{`- ${text}`}</Text>) : null}
      </Box>
    );
  });
};

import type { On, PromptSubmitResult } from "claude-code";
import { expect, mock, test } from "claude-code/testing";

const T0 = 1_798_000_000_000;
const MINUTE = 60_000;
const ME = "aef16703-ba2d-4d05-9570-0bab6be386ec";
const OTHER = "11111111-2222-3333-4444-555555555555";
const BARE = "/work/osn.git";
const BOARD = "/home/me/Library/Application Support/osn-merge-desk/board.json";
const TURNS = `${BARE}/merge-turns`;
const START = { cwd: `${BARE}/main`, surface: "terminal", isInteractive: true } as const;

const MAIL = { id: "m1", session: ME, text: "Your turn (message m1)" };
const QUESTION = { key: "7-1", session: ME, pull: 12, waiting: [14, 15] };

const BAND = {
  plugin: "merge-desk",
  component: "AbovePrompt",
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 4,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 4 },
    view: {},
  },
} as const;

const boardWith = (more: object = {}) =>
  JSON.stringify({
    at: T0,
    lastOk: T0,
    bare: BARE,
    needs: [],
    mail: [],
    question: null,
    first: { sessions: [], folders: [] },
    ...more,
  });

type Entered = PromptSubmitResult | { drop: string };
type Submit = () => Entered | Promise<Entered>;

type World = {
  board: string | null;
  isLink: boolean;
  cwd: string;
  session: string;
  status: "idle" | "busy" | "waiting";
  submit: Submit | null;
  turns: "dir" | "link" | "none";
  writes: string[];
  failWrites: boolean;
  files: Map<string, string>;
  submitted: string[];
  toasts: string[];
};

const world = (on: On, more: Partial<World> = {}) => {
  const clock = mock.clock(on, { now: T0 });
  const state: World = {
    board: boardWith(),
    isLink: false,
    cwd: `${BARE}/main`,
    session: ME,
    status: "idle",
    submit: null,
    turns: "dir",
    failWrites: false,
    files: new Map(),
    writes: [],
    submitted: [],
    toasts: [],
    ...more,
  };
  let seen: string | null = null;
  let version = 0;
  on("env.get", () => ({ value: "/home/me" }));
  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("session.cwd", () => ({ value: state.cwd }));
  on("session.id", () => ({ value: state.session }));
  on("session.info", () => ({
    value: { transcriptPath: "", state: { status: state.status } },
  }));
  on("fs.stat", (_, e) => {
    if (e.path === BOARD && state.board !== null) {
      if (state.board !== seen) version += 1;
      seen = state.board;
      const size = state.board.length;
      return { value: { kind: "file", size, mtimeMs: version, isLink: state.isLink } };
    }
    if (e.path === TURNS && state.turns !== "none") {
      return { value: { kind: "dir", size: 0, mtimeMs: 0, isLink: state.turns === "link" } };
    }
    return { deny: "ENOENT" };
  });
  on("fs.read", (_, e) =>
    e.path === BOARD && state.board !== null ? { value: state.board } : { deny: "ENOENT" },
  );
  on("fs.write", (_, e) => {
    if (state.failWrites) return { deny: "EPERM" };
    state.writes.push(e.path);
    state.files.set(e.path, e.text);
    return { value: undefined };
  });
  on("fs.rename", (_, e) => {
    state.files.set(e.to, state.files.get(e.from) ?? "");
    state.files.delete(e.from);
    return { value: undefined };
  });
  on("prompt.submit", (_, e) => {
    state.submitted.push(e.text);
    return state.submit ? state.submit() : { text: e.text };
  });
  on("ui.toast", (_, e) => {
    state.toasts.push(e.text);
    return { value: undefined };
  });
  return { state, tick: () => clock.advance(10_000), later: (ms: number) => clock.advance(ms) };
};

test("mail for this session is sent once, when it is idle", async ($, on) => {
  const { state, tick } = world(on, { board: boardWith({ mail: [MAIL] }), status: "busy" });
  await $.session.start(START);
  await tick();
  expect(state.submitted).toEqual([]);
  state.status = "idle";
  await tick();
  await tick();
  await tick();
  expect(state.submitted).toEqual([MAIL.text]);
});

test("a second start of the mod does not send it again", async ($, on) => {
  const { state, tick } = world(on, { board: boardWith({ mail: [MAIL] }) });
  await $.session.start(START);
  await tick();
  await $.session.start(START);
  await tick();
  expect(state.submitted).toEqual([MAIL.text]);
});

test("a submit that takes long is made once, also when the mod starts again", async ($, on) => {
  const { state, tick } = world(on, { board: boardWith({ mail: [MAIL] }) });
  let letGo = () => {};
  const entered = new Promise<Entered>((resolve) => {
    letGo = () => resolve({ text: MAIL.text });
  });
  state.submit = () => entered;
  await $.session.start(START);
  const first = tick();
  const second = tick();
  await $.session.start(START);
  const third = tick();
  letGo();
  await Promise.all([first, second, third]);
  await tick();
  expect(state.submitted).toEqual([MAIL.text]);
});

test("after /clear, mail for the old session id is not sent into the new one", async ($, on) => {
  const { state, tick } = world(on);
  await $.session.start(START);
  await tick();
  state.session = OTHER;
  state.board = boardWith({ mail: [MAIL] });
  await tick();
  expect(state.submitted).toEqual([]);
});

test("two messages go one at a time, in order", async ($, on) => {
  const second = { ...MAIL, id: "m2", text: "two" };
  const { state, tick } = world(on, { board: boardWith({ mail: [MAIL, second] }) });
  await $.session.start(START);
  await tick();
  expect(state.submitted).toEqual([MAIL.text]);
  await tick();
  expect(state.submitted).toEqual([MAIL.text, "two"]);
});

test("one that was refused or dropped is tried again", async ($, on) => {
  const { state, tick } = world(on, { board: boardWith({ mail: [MAIL] }) });
  state.submit = () => ({ drop: "not now" });
  await $.session.start(START);
  await tick();
  await tick();
  expect(state.submitted).toHaveLength(2);
  state.submit = null;
  await tick();
  await tick();
  expect(state.submitted).toHaveLength(3);
});

const UNSENT: readonly (readonly [string, Partial<World>])[] = [
  ["another session's mail", { board: boardWith({ mail: [{ ...MAIL, session: OTHER }] }) }],
  ["an old board", { board: boardWith({ mail: [MAIL], at: T0 - 16 * MINUTE }) }],
  ["a session elsewhere", { board: boardWith({ mail: [MAIL] }), cwd: "/work/osn.gitlab" }],
  [
    "a session in a repository of a like name",
    { board: boardWith({ mail: [MAIL], places: [BARE, "/work/osn"] }), cwd: "/work/osn2/one" },
  ],
  ["a board that is a link", { board: boardWith({ mail: [MAIL] }), isLink: true }],
  ["a board over 1 MiB", { board: boardWith({ mail: [MAIL], needs: ["x".repeat(1024 * 1024)] }) }],
  ["no board", { board: null }],
  ["a damaged board", { board: "{ half" }],
  ["a board of another shape", { board: JSON.stringify({ at: T0, bare: BARE, mail: 3 }) }],
];

test("a session in a worktree beside the bare folder gets its mail", async ($, on) => {
  const board = boardWith({ mail: [MAIL], places: [BARE, "/work/osn"] });
  const { state, tick } = world(on, { board, cwd: "/work/osn/one" });
  await $.session.start(START);
  await tick();
  expect(state.submitted).toEqual([MAIL.text]);
});

for (const [name, more] of UNSENT) {
  test(`${name}: nothing is sent`, async ($, on) => {
    const { state, tick } = world(on, more);
    await $.session.start(START);
    await tick();
    await tick();
    expect(state.submitted).toEqual([]);
  });
}

test("a session nobody sits at sends nothing", async ($, on) => {
  const { state, tick } = world(on, { board: boardWith({ mail: [MAIL] }) });
  await $.session.start({ ...START, isInteractive: false });
  await tick();
  expect(state.submitted).toEqual([]);
});

for (const surface of ["terminal", "desktop"] as const) {
  test(`${surface}: the list is one line, and opens`, async ($, on) => {
    const { tick } = world(on, {
      board: boardWith({ needs: ["first\u001b[2J\u202e thing", "second"] }),
    });
    await $.session.start(START);
    await tick();
    const ui = await $.ui.mount({ ...BAND, surface });
    expect(await ui.find({ type: "Text", text: /2 need you: first \[2J  thing/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /second/ })).toBe(undefined);
    await ui.press({ key: "all" });
    expect(await ui.find({ type: "Text", text: /second/ })).toBeDefined();
    await ui.unmount();
  });
}

test("with nothing to say, or a survey up, it draws nothing", async ($, on) => {
  const { state, tick } = world(on);
  await $.session.start(START);
  await tick();
  const ui = await $.ui.mount({ ...BAND, surface: "terminal" });
  expect(await ui.find({ type: "Text", text: /Merge desk/ })).toBe(undefined);
  state.board = boardWith({ needs: ["a thing"] });
  await tick();
  expect(await ui.find({ type: "Text", text: /1 needs you: a thing/ })).toBeDefined();
  await ui.unmount();
  const survey = { ...BAND, props: { ...BAND.props, hasSurvey: true } };
  const under = await $.ui.mount({ ...survey, surface: "terminal" });
  expect(await under.find({ type: "Text", text: /Merge desk/ })).toBe(undefined);
  await under.unmount();
});

test("a board that goes away takes the line with it", async ($, on) => {
  const { state, tick } = world(on, { board: boardWith({ needs: ["a thing"] }) });
  await $.session.start(START);
  await tick();
  const ui = await $.ui.mount({ ...BAND, surface: "terminal" });
  state.board = null;
  await tick();
  expect(await ui.find({ type: "Text", text: /Merge desk/ })).toBe(undefined);
  await ui.unmount();
});

for (const [name, at, text] of [
  ["fails", T0, /no good pass for 19 minutes\. .*status/],
  ["has stopped", T0 - 16 * MINUTE, /stopped, no pass for 19 minutes\. .*launchctl print.*install/],
] as const) {
  test(`a desk that ${name} is said to be so, after three minutes awake`, async ($, on) => {
    const { state, tick } = world(on, { board: boardWith({ at, lastOk: T0 - 16 * MINUTE }) });
    await $.session.start(START);
    const ui = await $.ui.mount({ ...BAND, surface: "terminal" });
    // oxlint-disable-next-line no-await-in-loop -- the ticks follow one another
    for (let n = 0; n < 18; n += 1) await tick();
    expect(await ui.find({ type: "Text", text: /Merge desk/ })).toBe(undefined);
    await tick();
    expect(await ui.find({ type: "Text", text })).toBeDefined();
    state.board = boardWith({ at: T0 + 4 * MINUTE, lastOk: T0 + 4 * MINUTE });
    await tick();
    expect(await ui.find({ type: "Text", text: /Merge desk/ })).toBe(undefined);
    await ui.unmount();
  });
}

for (const [key, minutes] of [
  ["hold", 15],
  ["bump", 0],
] as const) {
  test(`${key}: a press writes one request, and the buttons go`, async ($, on) => {
    const { state, tick } = world(on, { board: boardWith({ question: QUESTION }) });
    await $.session.start(START);
    await tick();
    const ui = await $.ui.mount({ ...BAND, surface: "terminal" });
    expect(await ui.find({ type: "Text", text: /#12 holds.*#14, #15 wait\./ })).toBeDefined();
    await ui.press({ key });
    const [[path = "", text = ""] = []] = state.files;
    expect(state.files.size).toBe(1);
    expect(state.writes).toEqual([`${path}.tmp`]);
    expect(path).toMatch(/^\/work\/osn\.git\/merge-turns\/\d{13}-[0-9a-f-]{36}\.json$/);
    expect(JSON.parse(text)).toMatchObject({
      verb: key,
      pulls: [12],
      minutes,
      session: ME,
      question: "7-1",
    });
    expect(await ui.find({ type: "Button", key: "hold" })).toBe(undefined);
    expect(await ui.find({ type: "Button", key: "bump" })).toBe(undefined);
    expect(await ui.find({ type: "Text", text: /Asked the merge desk/ })).toBeDefined();
    await ui.unmount();
  });
}

test("two presses on one row write one request", async ($, on) => {
  const { state, tick } = world(on, { board: boardWith({ question: QUESTION }), turns: "none" });
  await $.session.start(START);
  await tick();
  const ui = await $.ui.mount({ ...BAND, surface: "terminal" });
  await Promise.all([ui.press({ key: "hold" }), ui.press({ key: "bump" })]);
  expect(state.files.size).toBe(1);
  await ui.unmount();
});

test("a new question brings the buttons back", async ($, on) => {
  const { state, tick } = world(on, { board: boardWith({ question: QUESTION }) });
  await $.session.start(START);
  await tick();
  const ui = await $.ui.mount({ ...BAND, surface: "terminal" });
  await ui.press({ key: "hold" });
  state.board = boardWith({ question: { ...QUESTION, key: "9-22" } });
  await tick();
  expect(await ui.find({ type: "Button", key: "bump" })).toBeDefined();
  await ui.unmount();
});

test("a press the desk did not take brings the buttons back at its next pass", async ($, on) => {
  const { state, tick } = world(on, { board: boardWith({ question: QUESTION }) });
  await $.session.start(START);
  await tick();
  const ui = await $.ui.mount({ ...BAND, surface: "terminal" });
  await ui.press({ key: "hold" });
  await tick();
  expect(await ui.find({ type: "Button", key: "hold" })).toBe(undefined);
  state.board = boardWith({ question: QUESTION, at: T0 + 2 * MINUTE, needs: ["x"] });
  await tick();
  expect(await ui.find({ type: "Button", key: "hold" })).toBeDefined();
  await ui.unmount();
});

test("an old question, or a desk with no good pass yet, draws nothing", async ($, on) => {
  const { state, tick } = world(on, {
    board: boardWith({ question: QUESTION, at: T0 - 16 * MINUTE }),
  });
  await $.session.start(START);
  await tick();
  const ui = await $.ui.mount({ ...BAND, surface: "terminal" });
  expect(await ui.find({ type: "Button", key: "bump" })).toBe(undefined);
  state.board = boardWith({ lastOk: null });
  await tick();
  expect(await ui.find({ type: "Text", text: /Merge desk/ })).toBe(undefined);
  await ui.unmount();
});

for (const more of [{ turns: "link" }, { failWrites: true }] as const) {
  test(`${JSON.stringify(more)}: a press that fails says so and leaves the buttons`, async ($, on) => {
    const { state, tick } = world(on, { board: boardWith({ question: QUESTION }), ...more });
    await $.session.start(START);
    await tick();
    const ui = await $.ui.mount({ ...BAND, surface: "terminal" });
    await ui.press({ key: "bump" });
    expect(state.files.size).toBe(0);
    expect(state.toasts.join(" ")).toContain("tools/merge-desk/index.ts bump 12");
    expect(await ui.find({ type: "Button", key: "bump" })).toBeDefined();
    await ui.unmount();
  });
}

test("a question for another session shows no buttons here", async ($, on) => {
  const { tick } = world(on, {
    board: boardWith({ question: { ...QUESTION, session: OTHER }, needs: ["x"] }),
  });
  await $.session.start(START);
  await tick();
  const ui = await $.ui.mount({ ...BAND, surface: "terminal" });
  expect(await ui.find({ type: "Button", key: "hold" })).toBe(undefined);
  await ui.unmount();
});

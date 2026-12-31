import { expect, setDefaultTimeout, test } from "bun:test";

import type { SupportAttempt } from "./support/scenario";
import { BAD_REQUEST, OK, scenario } from "./support/scenario";
import { QUESTION } from "./support/seeds";
import { dayFromNow, MINUTE, now } from "./support/time";

setDefaultTimeout(240_000);

type Input = Readonly<Record<string, unknown>>;

const MANY = Array.from({ length: 201 }, (_, place) => `id_${place}`);
const LONG_ID = "k".repeat(256);

const without = (input: Input, name: string): Input =>
  Object.fromEntries(Object.entries(input).filter(([held]) => held !== name));

// WARNING: send a refused input under a key of its own; one already used answers as it first did, before anything is decoded.
const UNUSED = { sendKey: "key_unused" };

const broken = (input: Input): readonly unknown[] => [
  undefined,
  null,
  "text",
  [],
  ...Object.keys(input).flatMap((name) => [
    without(input, name),
    { ...input, [name]: null },
    { ...input, [name]: 7 },
    { ...input, [name]: "" },
  ]),
];

const TEXTS = ["   \n\t ", "a".repeat(4001)];
const LONG_TEXT = `  ${"a".repeat(4000)}\n`;

const aboutsRefused = (subjects: boolean): readonly unknown[] => [
  {},
  ...["", "Guests", "a b", "https://host.example.test/guests", "guests?x=1", "a".repeat(65)].map(
    (page) => ({ page }),
  ),
  { page: "guests", reason: "other" },
  { page: "guests", limit: { kind: "cire_free_ai", day: dayFromNow(0) } },
  { page: "guests", limit: { kind: "signed_out_tickets", day: dayFromNow(0) } },
  ...["today", "2026-13-01", "2026-02-30", `${dayFromNow(0)}T00:00`, ""].map((day) => ({
    page: "guests",
    limit: { kind: "cire_mail", day },
  })),
  { page: "guests", limit: { kind: "cire_mail" } },
  ...(subjects
    ? [
        { id: "wed_1" },
        { name: "Ana & Ben" },
        { id: "", name: "Ana & Ben" },
        ...["Ana\nBcc: all@example.test", "Ana\r\nBen", "Ana\rBen"].map((name) => ({
          id: "wed_1",
          name,
        })),
      ]
    : [{ id: "wed_1", name: "Ana & Ben" }]
  ).map((subject) => ({ page: "guests", subject })),
];

const ADDRESSES = [
  "nobody",
  "ana@example.test\nBcc: all@example.test",
  "ana@example.test\r\n",
  "\rana@example.test",
];

const WHOLE_ABOUT = {
  page: "a".repeat(64),
  reason: "plan_full",
  limit: { kind: "cire_mail", day: dayFromNow(0) },
};
const SUBJECT = { id: "wed_1", name: "Ana & Ben" };

const withEach = (input: Input, name: string, values: readonly unknown[]): readonly unknown[] =>
  values.map((value) => ({ ...input, [name]: value }));

const signedIn = (sender: string, about: Input): Input => ({
  sendKey: `${sender}${LONG_ID.slice(sender.length)}`,
  profile: `usr_${sender}`,
  sender,
  text: LONG_TEXT,
  about,
});
const signedOut = (sender: string, about: Input): Input => ({
  sendKey: `k_${sender}`,
  sender,
  text: LONG_TEXT,
  about,
  replyTo: "ana@example.test",
});

const openings = (input: Input, subjects: boolean): readonly unknown[] => [
  ...broken(input),
  { ...input, sendKey: `${LONG_ID}k` },
  ...withEach(input, "text", TEXTS),
  ...withEach(input, "about", aboutsRefused(subjects)),
  ...withEach(input, "replyTo", ADDRESSES),
];

interface Refusals {
  readonly of: "cire" | "musubi";
  readonly method: string;
  readonly taken: Input;
  readonly refused: readonly unknown[];
}

const opening = (
  of: "cire" | "musubi",
  method: "open" | "openSignedOut",
  sender: string,
): Refusals => {
  const subjects = sender === "host" || sender === "vendor" || sender === "guest";
  const about = subjects ? { ...WHOLE_ABOUT, subject: SUBJECT } : WHOLE_ABOUT;
  if (method === "openSignedOut" || of === "musubi") {
    const taken = method === "open" ? signedIn(sender, about) : signedOut(sender, about);
    return { of, method, taken, refused: openings({ ...taken, ...UNUSED }, subjects) };
  }
  const taken = { ...signedIn(sender, about), begunAt: now() };
  const unused = { ...taken, ...UNUSED };
  const begun = ["now", 0.5 + now(), now() - 6 * MINUTE, now() + 2 * MINUTE];
  return {
    of,
    method,
    taken,
    refused: [...openings(unused, subjects), ...withEach(unused, "begunAt", begun)],
  };
};

const PEOPLE = { profiles: MANY.slice(1) };
const timed = (profile: unknown): Input => ({ profile, before: 0 });
const FORGOTTEN = { people: PEOPLE.profiles.map(timed) };
const DAYS = ["today", "2026-13-01", "2026-02-30"];
const RAISE = { kind: "cire_mail", day: dayFromNow(0), cap: 100 };

const lists = (name: string): readonly unknown[] => [
  { [name]: MANY },
  { [name]: [""] },
  { [name]: [7] },
  { [name]: [null] },
];

const asking = (): readonly Refusals[] => [
  opening("cire", "open", "host"),
  opening("cire", "open", "vendor"),
  opening("musubi", "open", "account"),
  opening("cire", "openSignedOut", "guest"),
  opening("cire", "openSignedOut", "signed_out"),
  opening("musubi", "openSignedOut", "signed_out"),
  ...(["cire", "musubi"] as const).flatMap((of): readonly Refusals[] => {
    const profile = of === "cire" ? "usr_seeded" : "usr_member";
    const ticket = { profile, ticket: of === "cire" ? "ticket_cire" : "ticket_musubi" };
    const again = { ...ticket, sendKey: LONG_ID, text: LONG_TEXT };
    const asked = of === "cire" ? { profile, sender: "host" } : { profile };
    return [
      { of, method: "list", taken: asked, refused: broken(asked) },
      { of, method: "unread", taken: asked, refused: broken(asked) },
      { of, method: "read", taken: ticket, refused: broken(ticket) },
      {
        of,
        method: "writeAgain",
        taken: again,
        refused: [
          ...broken({ ...again, ...UNUSED }),
          ...withEach({ ...again, ...UNUSED }, "text", TEXTS),
        ],
      },
      { of, method: "close", taken: ticket, refused: broken(ticket) },
    ];
  }),
  {
    of: "cire",
    method: "raiseLimit",
    taken: RAISE,
    refused: [
      ...broken(RAISE).filter((input) => !Bun.deepEquals(input, { ...RAISE, cap: 7 })),
      ...withEach(RAISE, "cap", [null, "100", -1, 1.5]),
      ...withEach(RAISE, "kind", ["signed_out_tickets", "other"]),
      ...withEach(RAISE, "day", DAYS),
    ],
  },
  {
    of: "cire",
    method: "limit",
    taken: { day: dayFromNow(0) },
    refused: [...broken({ day: dayFromNow(0) }), ...withEach({}, "day", DAYS)],
  },
  {
    of: "cire",
    method: "forgetPeople",
    taken: FORGOTTEN,
    refused: [
      ...broken(FORGOTTEN),
      PEOPLE,
      { people: MANY.map(timed) },
      ...["", 7, null, `${LONG_ID}k`].map((profile) => ({ people: [timed(profile)] })),
      ...[undefined, null, "0", -1, 1.5].map((before) => ({
        people: [timed("usr_seeded"), { profile: "usr_seeded", before }],
      })),
    ],
  },
  {
    of: "cire",
    method: "forgetSubjects",
    taken: { ids: PEOPLE.profiles },
    refused: [...broken({ ids: PEOPLE.profiles }), ...lists("ids")],
  },
  {
    of: "musubi",
    method: "exportRows",
    taken: PEOPLE,
    refused: [...broken(PEOPLE), ...lists("profiles"), { ...PEOPLE, after: 7 }],
  },
  {
    of: "musubi",
    method: "forget",
    taken: PEOPLE,
    refused: [...broken(PEOPLE), ...lists("profiles")],
  },
];

test("S10: every method takes the longest input it may, and answers bad_request to one that does not decode, and stores nothing of it", () =>
  scenario("S10 inputs", async (s) => {
    await s.seed(
      { id: "ticket_cire", profile: "usr_seeded" },
      { id: "ticket_musubi", sender: "account", profile: "usr_member" },
    );
    const every = asking();
    const attempt = ({ of, method }: Refusals, input: unknown): SupportAttempt =>
      s.support[of].attempt(method, input);
    for (const asked of every) {
      const name = `${asked.of}.${asked.method} ${String(asked.taken.sender ?? "")}`;
      expect([name, await attempt(asked, asked.taken)]).toEqual([
        name,
        { answer: expect.objectContaining(OK) },
      ]);
      await s.rests();
    }
    const before = await s.everything();
    expect(before.tickets).toHaveLength(8);
    expect(
      before.messages.map(({ body }) => String(body).length).toSorted((a, b) => a - b),
    ).toEqual([
      ...Array.from({ length: 2 }, () => QUESTION.length),
      ...Array<number>(8).fill(4000),
    ]);
    const wrong: unknown[] = [];
    let sent = 0;
    for (const asked of every) {
      const outcomes = await Promise.all(
        asked.refused.map(async (input) => ({ input, outcome: await attempt(asked, input) })),
      );
      sent += outcomes.length;
      for (const { input, outcome } of outcomes) {
        if (!Bun.deepEquals(outcome, { answer: BAD_REQUEST })) {
          wrong.push([`${asked.of}.${asked.method}`, input, outcome]);
        }
      }
    }
    s.note("how many inputs were refused", sent);
    expect(wrong).toEqual([]);
    expect(await s.everything()).toEqual(before);
  }));

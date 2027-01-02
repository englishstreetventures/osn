import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { UNAVAILABLE } from "@musubi/support/contract";

import { recipientsOf } from "../../src/email";
import type { CapturedSpan } from "./support/capture-spans";
import { inProcess } from "./support/in-process";
import { ROUTES, TERM_FIELD, TEXT_FIELD, wordsOf } from "./support/inbox";
import { OK, refused, scenario, type Scenario } from "./support/scenario";
import { dayFromNow, now } from "./support/time";

setDefaultTimeout(240_000);

const MESSAGE = "MARKED-MESSAGE the tent is lilac";
const ANSWERED = "MARKED-ANSWER the tent is back";
const ADDRESS = "marked-address@example.test";
const NAME = "MARKED-NAME Ana and Ben";
const PROFILE = "usr_marked_profile";
const SUBJECT = "wed_marked_subject";

const ABOUT = { page: "guests", subject: { id: SUBJECT, name: NAME } };

const marked = () => ({
  sendKey: "key_marked",
  profile: PROFILE,
  sender: "host" as const,
  text: MESSAGE,
  about: ABOUT,
  replyTo: ADDRESS,
  begunAt: now(),
});

const markersOf = async (s: Scenario) => {
  const tickets = await s.rows("tickets");
  const messages = await s.rows("messages");
  return [
    MESSAGE,
    "MARKED",
    ANSWERED,
    ADDRESS,
    NAME,
    PROFILE,
    SUBJECT,
    ...tickets.map(({ reference }) => String(reference)),
    ...tickets.map(({ id }) => String(id)),
    ...messages.map(({ id }) => String(id)),
  ];
};

const FAILED = "musubi_support: the database failed";

const failuresIn = (text: string) => text.split(FAILED).length - 1;

const heldBy = (text: string, markers: readonly string[]) =>
  markers.filter((marker) => text.toLowerCase().includes(marker.toLowerCase()));

describe("S16: what leaves the Worker beside its answers", () => {
  test("S16: the logs of a whole run, its refusals and its failures among them, name no person, message or ticket", () =>
    scenario("S16 logs", async (s) => {
      s.email.always(ADDRESS, {
        kind: "refused",
        code: `E_${ADDRESS}`,
        message: `could not deliver to ${ADDRESS}: ${NAME}`,
      });
      const id = await s.opened(marked());
      const mine = { profile: PROFILE, ticket: id };
      expect(await s.cire.call("read", { ...mine, profile: `${PROFILE}_2` })).toEqual(
        refused("not_found"),
      );
      expect(await s.open({ ...marked(), profile: `${PROFILE}_2` })).toEqual(
        refused("bad_request"),
      );
      const page = await s.owner.open(ROUTES.ticket(id));
      const answered = await s.owner.press(page, ROUTES.answerTicket(id), {
        [TEXT_FIELD]: ANSWERED,
      });
      expect(answered.status).toBe(303);
      await s.rests();
      expect(s.email.tried.flatMap(recipientsOf)).toContain(ADDRESS);
      const searching = await s.owner.open(ROUTES.search);
      const found = await s.owner.press(searching, ROUTES.search, { [TERM_FIELD]: ADDRESS });
      expect(found.status).toBe(200);
      expect(await s.cire.call("read", mine)).toMatchObject({ ok: true, messages: [{}, {}] });
      expect(await s.musubi.call("exportRows", { profiles: [PROFILE] })).toMatchObject(OK);

      await s.execute(
        `CREATE TRIGGER broken BEFORE INSERT ON messages
          BEGIN SELECT RAISE(ABORT, '${MESSAGE} ${ADDRESS} ${PROFILE}'); END`,
      );
      const again = { ...mine, sendKey: "key_marked_again", text: MESSAGE };
      expect(await s.support.cire.attempt("writeAgain", again)).toEqual({ answer: UNAVAILABLE });
      const drawn = await s.owner.open(ROUTES.ticket(id));
      const failed = await s.owner.press(drawn, ROUTES.answerTicket(id), {
        [TEXT_FIELD]: ANSWERED,
      });
      expect(failed.status).toBeGreaterThanOrEqual(500);
      await s.execute("DROP TRIGGER broken");
      expect(await s.cire.call("writeAgain", again)).toEqual(OK);
      expect(await s.musubi.call("forget", { profiles: [`${PROFILE}_3`] })).toEqual(OK);
      await s.rests();

      const markers = await markersOf(s);
      const logs = await s.until(
        () => Promise.resolve(s.support.logs()),
        (text) => text.includes(FAILED),
      );
      expect(logs).toContain("musubi_support: call refused");
      expect(logs).toContain(FAILED);
      expect(heldBy(logs, markers)).toEqual([]);
    }));

  test("S16: with its database gone every call answers unavailable and the inbox fails without a word of a ticket", () =>
    scenario("S16 no database", async (s) => {
      const id = await s.opened(marked());
      await s.rests();
      const mine = { profile: PROFILE, ticket: id };
      const people = { profiles: [PROFILE] };
      const forgotten = { people: [{ profile: PROFILE, before: now() }] };
      const calls = [
        ["cire", "open", { ...marked(), sendKey: "key_other" }],
        [
          "cire",
          "openSignedOut",
          {
            sendKey: "key_out",
            sender: "guest",
            text: MESSAGE,
            about: ABOUT,
            replyTo: ADDRESS,
          },
        ],
        ["cire", "list", { profile: PROFILE, sender: "host" }],
        ["cire", "read", mine],
        ["cire", "writeAgain", { ...mine, sendKey: "key_other", text: MESSAGE }],
        ["cire", "close", mine],
        ["cire", "unread", { profile: PROFILE, sender: "host" }],
        ["cire", "status", undefined],
        ["cire", "raiseLimit", { kind: "cire_mail", day: dayFromNow(0), cap: 100 }],
        ["cire", "limit", { day: dayFromNow(0) }],
        ["cire", "forgetPeople", forgotten],
        ["cire", "forgetSubjects", { ids: [SUBJECT] }],
        ["musubi", "status", undefined],
        ["musubi", "exportRows", people],
        ["musubi", "forget", people],
        ["musubi", "health", undefined],
        ["musubi", "tidy", undefined],
      ] as const;
      const TABLES = ["tickets", "limits"];
      const markers = await markersOf(s);
      for (const table of TABLES) await s.execute(`ALTER TABLE ${table} RENAME TO ${table}_away`);
      const answers = [];
      for (const [of, method, input] of calls) {
        answers.push([`${of}.${method}`, await s.support[of].attempt(method, input)]);
      }
      const page = await s.owner.get(ROUTES.ticket(id));
      for (const table of TABLES) await s.execute(`ALTER TABLE ${table}_away RENAME TO ${table}`);
      expect(answers).toEqual(
        calls.map(([of, method]) => [`${of}.${method}`, { answer: UNAVAILABLE }]),
      );
      expect(page.status).toBeGreaterThanOrEqual(500);
      expect(heldBy(page.html, markers)).toEqual([]);
      const [thePage, theSendAfterTidy] = [1, 1];
      const failures = calls.length + thePage + theSendAfterTidy;
      const logs = await s.until(
        () => Promise.resolve(s.support.logs()),
        (text) => failuresIn(text) >= failures,
      );
      expect(failuresIn(logs)).toBe(failures);
      expect(heldBy(logs, markers)).toEqual([]);
      expect(await s.musubi.call("health")).toEqual(OK);
      expect(wordsOf(await s.owner.open(ROUTES.ticket(id)))).toContain(MESSAGE);
    }));

  test("S16: a span is named for its method, page or send, and says its product, sender and outcome and nothing else", () =>
    scenario("S16 spans", async (s) => {
      s.email.always(ADDRESS, {
        kind: "refused",
        code: "E_DELIVERY_FAILED",
        message: `no such person: ${ADDRESS}`,
      });
      const here = await inProcess(s.support);
      const spans: CapturedSpan[] = [];
      const kept = async <Answer>(
        measured: Promise<{ readonly answer: Answer; readonly spans: readonly CapturedSpan[] }>,
      ) => {
        const { answer, spans: opened } = await measured;
        spans.push(...opened);
        return answer;
      };
      const opened = await kept(here.cire("open", marked()));
      expect(opened).toMatchObject({ ok: true, id: expect.any(String) });
      if (!opened.ok) return;
      const mine = { profile: PROFILE, ticket: opened.id };
      const page = await here.owner.open(ROUTES.ticket(opened.id));
      const answered = await here.owner.press(page, ROUTES.answerTicket(opened.id), {
        [TEXT_FIELD]: ANSWERED,
      });
      expect(answered.status).toBe(303);
      const searching = await here.owner.open(ROUTES.search);
      await here.owner.press(searching, ROUTES.search, { [TERM_FIELD]: ADDRESS });
      for (const request of here.requests) spans.push(...request.spans);
      expect(await kept(here.cire("read", mine))).toMatchObject(OK);
      expect(await kept(here.cire("read", { ...mine, profile: `${PROFILE}_2` }))).toEqual(
        refused("not_found"),
      );
      expect(await kept(here.musubi("exportRows", { profiles: [PROFILE] }))).toMatchObject(OK);
      expect(await kept(here.musubi("tidy"))).toEqual(OK);
      await s.execute(
        `CREATE TRIGGER broken BEFORE INSERT ON messages
          BEGIN SELECT RAISE(ABORT, '${MESSAGE} ${ADDRESS}'); END`,
      );
      const again = { ...mine, sendKey: "key_again", text: MESSAGE };
      expect(await kept(here.cire("writeAgain", again))).toEqual(UNAVAILABLE);
      await s.execute("DROP TRIGGER broken");

      const names = [...new Set(spans.map(({ name }) => name))];
      expect(names).toEqual(
        expect.arrayContaining([
          "musubi_support.open",
          "musubi_support.read",
          "musubi_support.writeAgain",
          "musubi_support.exportRows",
          "musubi_support.tidy",
          "musubi_support.send",
        ]),
      );
      expect(names.filter((name) => name.startsWith("musubi_support.inbox."))).not.toEqual([]);
      expect(names.filter((name) => !name.startsWith("musubi_support."))).toEqual([]);
      const ALLOWED = new Set(["product", "sender", "outcome", "error.type"]);
      const keys = new Set(spans.flatMap(({ attributes }) => Object.keys(attributes)));
      expect([...keys].filter((key) => !ALLOWED.has(key))).toEqual([]);
      const outcomes = spans
        .filter(({ name }) => name === "musubi_support.read")
        .map(({ attributes }) => attributes.outcome);
      expect(outcomes).toEqual(["ok", "not_found"]);
      expect(heldBy(JSON.stringify(spans), await markersOf(s))).toEqual([]);
    }));
});

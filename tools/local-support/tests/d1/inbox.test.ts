import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { ACCESS_TEAM } from "../../src/access";
import { DEFAULTS, type SupportVariables } from "../../src/runner";
import { inProcess } from "./support/in-process";
import {
  entriesTo,
  hasFormTo,
  linksOf,
  type Page,
  ROUTES,
  TERM_FIELD,
  TEXT_FIELD,
  ticketsOn,
  typedIn,
  wordsOf,
} from "./support/inbox";
import { counterGains } from "./support/metrics";
import { scenario, type Scenario } from "./support/scenario";
import { messageOf, QUESTION, referenceOf } from "./support/seeds";
import { dayFromNow, HOUR, now } from "./support/time";

setDefaultTimeout(240_000);

const { answerLimit, answerTicket, clearLimit, closeTicket, deleteTicket, limit, ticket } = ROUTES;

const ORIGIN = DEFAULTS.SUPPORT_INBOX_ORIGIN;
const TICKET = "ticket_a";
const MAIL = "cire_mail";

const HEADERS = {
  "content-security-policy": `default-src 'none'; style-src 'self'; form-action 'self' https://${ACCESS_TEAM}; base-uri 'none'; frame-ancestors 'none'`,
  "cache-control": "no-store",
  "referrer-policy": "same-origin",
} as const;

const markup = (where: string) =>
  `</textarea></title><b data-injected="${where}">${where}</b> " data-injected="1" ' data-injected='1' <script>1</script> <img src=x onerror=1> &lt;${where}&amp;`;

const injectedInto = ({ document }: Page) => [
  ...[...document.querySelectorAll("[data-injected], script, img, style, [style]")].map(
    ({ outerHTML }) => outerHTML,
  ),
  ...[...document.querySelectorAll("*")]
    .flatMap((element) => element.getAttributeNames())
    .filter((name) => name.startsWith("on")),
];

const expectClean = (page: Page) => {
  expect([page.path, injectedInto(page)]).toEqual([page.path, []]);
  for (const [name, value] of Object.entries(HEADERS)) {
    expect([page.path, name, page.headers.get(name)]).toEqual([page.path, name, value]);
  }
  expect(page.headers.get("content-type")).toMatch(/^text\/html\b/);
};

const isolated = ({ document }: Page, text: string) => {
  const holders = [...document.querySelectorAll("body *")].filter(
    (element) =>
      element.textContent?.includes(text) &&
      ![...element.children].some((child) => child.textContent?.includes(text)),
  );
  return holders.length > 0 && holders.every((element) => element.closest("[dir=auto]") !== null);
};

const search = async (s: Scenario, term: string) =>
  s.owner.press(await s.owner.open(ROUTES.search), ROUTES.search, { [TERM_FIELD]: term });

describe("S9: what a customer wrote, on the owner's pages", () => {
  test("S9: markup in every field is shown as it was typed on every page, and adds no element, attribute or script", () =>
    scenario("S9 markup", async (s) => {
      const day = dayFromNow(0);
      const marked = (id: string, limitDay?: string) => ({
        id,
        profile: markup("profile"),
        replyTo: markup("address"),
        page: markup("page"),
        subject: { kind: "wedding", id: markup("subject"), name: markup("name") } as const,
        messages: [{ body: markup("message") }],
        ...(limitDay === undefined ? {} : { limitDay }),
      });
      await s.seed(marked(TICKET), marked("ticket_grouped", day));
      await s.execute("UPDATE tickets SET reference = ? WHERE id = ?", markup("reference"), TICKET);
      await s.seedLimits({ kind: MAIL, day, lastAnswer: markup("answer") });

      const page = await s.owner.open(ticket(TICKET));
      expect(wordsOf(page)).toContain(markup("message"));
      expect(wordsOf(page)).toContain(markup("name"));
      expect(isolated(page, markup("message"))).toBe(true);
      const group = await s.owner.open(limit(MAIL, day));
      expect(typedIn(group, answerLimit(MAIL, day), TEXT_FIELD)).toBe(markup("answer"));
      const found = await search(s, markup("address"));
      expect(ticketsOn(found).toSorted()).toEqual([TICKET, "ticket_grouped"]);
      const none = await search(s, markup("nobody"));
      expect(ticketsOn(none)).toEqual([]);

      await s.seedMessage(TICKET, { id: "message_late", createdAt: now(), body: markup("late") });
      const stale = await s.owner.press(page, answerTicket(TICKET), {
        [TEXT_FIELD]: markup("typed"),
      });
      expect(stale.status).toBe(409);
      expect(typedIn(stale, answerTicket(TICKET), TEXT_FIELD)).toBe(markup("typed"));

      const pages = [
        await s.owner.open(ROUTES.waiting),
        page,
        await s.owner.open(deleteTicket(TICKET)),
        group,
        await s.owner.open(ROUTES.search),
        found,
        none,
        stale,
      ];
      for (const each of pages) expectClean(each);
    }));

  test("S9: 4,000 characters with no space, a right-to-left override and line breaks come out whole and set apart", () =>
    scenario("S9 long and turned", async (s) => {
      const long = "W".repeat(4000);
      const turned = "\u202Egnihtyreve eteled\u202C and more";
      const broken = "\nFirst line\n\n  Second line";
      await s.seed({
        id: TICKET,
        messages: [{ body: long }, { body: turned }, { body: broken }],
      });
      const page = await s.owner.open(ticket(TICKET));
      expectClean(page);
      for (const text of [long, turned, "Second line"]) {
        expect([text.slice(0, 20), wordsOf(page).includes(text), isolated(page, text)]).toEqual([
          text.slice(0, 20),
          true,
          true,
        ]);
      }
      await s.seedMessage(TICKET, { id: "message_late", createdAt: now() });
      const stale = await s.owner.press(page, answerTicket(TICKET), { [TEXT_FIELD]: broken });
      expect(typedIn(stale, answerTicket(TICKET), TEXT_FIELD)).toBe(broken);
    }));
});

const DAY = dayFromNow(0);
const PAGES = [
  ROUTES.waiting,
  ROUTES.search,
  ticket(TICKET),
  deleteTicket(TICKET),
  limit(MAIL, DAY),
];
const BUTTONS: readonly (readonly [page: string, to: string, typed?: Record<string, string>])[] = [
  [ticket(TICKET), answerTicket(TICKET), { [TEXT_FIELD]: "An answer." }],
  [ticket(TICKET), closeTicket(TICKET)],
  [limit(MAIL, DAY), answerLimit(MAIL, DAY), { [TEXT_FIELD]: "An answer to all." }],
  [limit(MAIL, DAY), clearLimit(MAIL, DAY)],
  [ROUTES.search, ROUTES.search, { [TERM_FIELD]: "host@example.test" }],
  [deleteTicket(TICKET), deleteTicket(TICKET)],
];

const seedInbox = async (s: Scenario) => {
  await s.seed(
    { id: TICKET, replyTo: "host@example.test" },
    { id: "ticket_grouped", limitDay: DAY },
  );
  await s.seedLimits({ kind: MAIL, day: DAY });
};

const drawn = async (s: Scenario) => {
  const buttons = [];
  for (const [page, to, typed] of BUTTONS) {
    buttons.push({ page: await s.owner.open(page), to, typed });
  }
  return buttons;
};

describe("S3: what waits, on the list", () => {
  test("S3: a preview cut at 200 characters ends with an ellipsis and keeps the emoji at the cut whole, and one of 200 is drawn as it is", () =>
    scenario("S3 preview cut", async (s) => {
      const start = "a".repeat(199);
      await s.seed(
        { id: "ticket_cut", messages: [{ body: `${start}\u{1F600}tail` }] },
        { id: "ticket_whole", messages: [{ body: `${start}\u{1F600}` }] },
      );
      const page = await s.owner.open(ROUTES.waiting);
      const previews = [...page.document.querySelectorAll(".excerpt")].map(
        ({ textContent }) => textContent,
      );
      expect(previews).toEqual([`${start}\u{1F600}\u2026`, `${start}\u{1F600}`]);
    }));

  test("S3: 51 tickets that have waited since one moment are 50 on the first page, with the last one behind Next page", () =>
    scenario("S3 next page", async (s) => {
      const waitingSince = now() - HOUR;
      const tickets = Array.from({ length: 51 }, (_, place) => ({
        id: `ticket_${String(place).padStart(2, "0")}`,
        waitingSince,
      }));
      await s.seed(...tickets.toReversed());
      const ids = tickets.map(({ id }) => id);
      const first = await s.owner.open(ROUTES.waiting);
      expect(ticketsOn(first)).toEqual(ids.slice(0, 50));
      const next = [...first.document.querySelectorAll("a")].find(
        ({ textContent }) => textContent === "Next page",
      );
      const second = await s.owner.open(next?.getAttribute("href") ?? "/missing");
      expect(ticketsOn(second)).toEqual(ids.slice(50));
      expect(wordsOf(second)).not.toContain("Next page");
      for (const after of ["x", "1.", ".ticket_00", ""]) {
        const { status } = await s.owner.get(`${ROUTES.waiting}?after=${after}`);
        expect([after, status]).toEqual([after, 404]);
      }
    }));
});

describe("the stylesheet", () => {
  const cacheOf = ({ status, headers }: Page) => [status, headers.get("cache-control")];

  test("S17: a page links the stylesheet by what it holds, and a browser keeps it at that address alone", () =>
    scenario("S17 the stylesheet kept", async (s) => {
      const page = await s.owner.open(ROUTES.waiting);
      const sheets = [...page.document.querySelectorAll("link[rel=stylesheet]")].map((sheet) =>
        sheet.getAttribute("href"),
      );
      expect(sheets).toEqual([expect.stringMatching(/^\/style\.css\?v=[0-9a-f]{8}$/)]);
      const kept = await s.owner.open(sheets[0] ?? "/missing");
      expect(kept.headers.get("content-type")).toMatch(/^text\/css\b/);
      expect(cacheOf(kept)).toEqual([200, "private, max-age=31536000, immutable"]);
      for (const path of [ROUTES.style, `${ROUTES.style}?v=00000000`]) {
        const other = await s.owner.get(path);
        expect([path, ...cacheOf(other)]).toEqual([path, 200, "no-store"]);
        expect(other.html).toBe(kept.html);
      }
      const refused = await s.owner.get(sheets[0] ?? "/missing", { token: null });
      expect(cacheOf(refused)).toEqual([403, "no-store"]);
    }));
});

describe("S17: who may use the inbox", () => {
  test("S17: a form from no origin, from null or from any other is refused on every button and changes nothing, and the same form from the inbox is taken", () =>
    scenario("S17 origins", async (s) => {
      await seedInbox(s);
      const buttons = await drawn(s);
      const before = await s.everything();
      const origins = [
        null,
        "null",
        "https://elsewhere.example.test",
        `${ORIGIN}.example.test`,
        ORIGIN.replace("http:", "https:"),
        new URL(DEFAULTS.SUPPORT_HOST_HELP_URL).origin,
      ];
      for (const { page, to, typed } of buttons) {
        for (const origin of origins) {
          const { status, html } = await s.owner.press(page, to, typed, { origin });
          expect([to, origin, status]).toEqual([to, origin, 403]);
          expect(html).not.toContain(QUESTION);
        }
      }
      expect(await s.everything()).toEqual(before);
      for (const [path, to, typed] of BUTTONS) {
        const { status } = await s.owner.press(await s.owner.open(path), to, typed);
        expect([to, status]).toEqual([to, to === ROUTES.search ? 200 : 303]);
      }
      expect((await s.rows("tickets")).map(({ id }) => id)).toEqual(["ticket_grouped"]);
      expect(await s.ticket("ticket_grouped")).toMatchObject({ status: "answered" });
    }));

  test("S17: every page and button is refused without Access's token, and with one for another person", () =>
    scenario("S17 tokens", async (s) => {
      await seedInbox(s);
      const buttons = await drawn(s);
      const before = await s.everything();
      const other = await s.support.access.token("someone@example.test");
      for (const token of [null, other, "not.a.token"]) {
        for (const path of [...PAGES, ROUTES.style, "/no-such-page"]) {
          const { status, html } = await s.owner.get(path, { token });
          expect([path, status]).toEqual([path, 403]);
          expect(html).not.toContain(QUESTION);
        }
        for (const { page, to, typed } of buttons) {
          const { status } = await s.owner.press(page, to, typed, { token });
          expect([to, status]).toEqual([to, 403]);
        }
      }
      expect(await s.everything()).toEqual(before);
      const style = await s.owner.open(ROUTES.style);
      expect(style.headers.get("content-type")).toMatch(/^text\/css\b/);
    }));

  test("S17: with any of its settings missing the inbox answers 503, and opens again with them back", () =>
    scenario("S17 settings", async (s) => {
      await seedInbox(s);
      const [button] = await drawn(s);
      if (button === undefined) return;
      const { page, to, typed } = button;
      const before = await s.everything();
      const settings: readonly (keyof SupportVariables)[] = [
        "SUPPORT_ACCESS_TEAM",
        "SUPPORT_ACCESS_AUD",
        "SUPPORT_OPERATOR_EMAIL",
        "SUPPORT_INBOX_ORIGIN",
      ];
      for (const name of settings) {
        await s.support.restart({ [name]: null });
        const closed = await s.owner.get(ROUTES.waiting);
        expect([name, closed.status, closed.html.includes(QUESTION)]).toEqual([name, 503, false]);
        expect([name, (await s.owner.press(page, to, typed)).status]).toEqual([name, 503]);
        await s.support.restart({ [name]: DEFAULTS[name] });
      }
      expect(await s.everything()).toEqual(before);
      expect((await s.owner.press(page, to, typed)).status).toBe(303);
    }));
});

describe("S18: search", () => {
  test("S18: an address is found in another case and a reference as it stands, in both products and any status, and nothing by a part", () =>
    scenario("S18", async (s) => {
      const address = "Sam.Smith@Example.test";
      await s.seed(
        { id: "ticket_1", sender: "guest", replyTo: address },
        { id: "ticket_2", sender: "account", replyTo: address.toLowerCase(), status: "closed" },
        { id: "ticket_3", replyTo: address.toUpperCase(), limitDay: DAY },
        { id: "ticket_4", replyTo: "samXsmith@example.test" },
        { id: "ticket_5", status: "answered", messages: [{}, { author: "support" }] },
      );
      const found: [string, readonly string[]][] = [];
      for (const term of [
        "sam.smith@example.test",
        "SAM.SMITH@EXAMPLE.TEST",
        referenceOf(5),
        "sam.smith",
        "sam_smith@example.test",
        "%",
        referenceOf(5).slice(0, -1),
        "CS-",
        "usr_host",
      ]) {
        const page = await search(s, term);
        expect([page.status, page.location]).toEqual([200, null]);
        const paths = [...linksOf(page), ...[...page.document.forms].map(({ action }) => action)];
        const leaks = paths.filter((path) => decodeURIComponent(path).includes(term));
        expect([term, term === "%" ? [] : leaks]).toEqual([term, []]);
        found.push([term, ticketsOn(page).toSorted()]);
      }
      const people = ["ticket_1", "ticket_2", "ticket_3"];
      expect(found).toEqual([
        ["sam.smith@example.test", people],
        ["SAM.SMITH@EXAMPLE.TEST", people],
        [referenceOf(5), ["ticket_5"]],
        ["sam.smith", []],
        ["sam_smith@example.test", []],
        ["%", []],
        [referenceOf(5).slice(0, -1), []],
        ["CS-", []],
        ["usr_host", []],
      ]);
      const form = await s.owner.open(ROUTES.search);
      expect(hasFormTo(form, ROUTES.search)).toBe(true);
      expect(entriesTo(form, ROUTES.search).map(([name]) => name)).toContain(TERM_FIELD);
    }));
});

describe("S18: a search and its limits", () => {
  test("S18: 51 tickets with one address are the newest 50 and a word that there are more, and 50 are all of them", () =>
    scenario("S18 more than it shows", async (s) => {
      const tickets = Array.from({ length: 51 }, (_, place) => ({
        id: `ticket_${place}`,
        replyTo: "host@example.test",
        createdAt: now() - HOUR - place,
      }));
      await s.seed(...tickets);
      const ids = tickets.map(({ id }) => id);
      const some = await search(s, "host@example.test");
      expect(ticketsOn(some)).toEqual(ids.slice(0, 50));
      expect(wordsOf(some)).toContain("There are more.");
      await s.execute("DELETE FROM tickets WHERE id = 'ticket_0'");
      const all = await search(s, "host@example.test");
      expect(ticketsOn(all)).toEqual(ids.slice(1));
      expect(wordsOf(all)).not.toContain("There are more.");
    }));

  test("S18: a search that is refused keeps what was typed in its field", () =>
    scenario("S18 refused", async (s) => {
      for (const typed of ["   ", `"${"a".repeat(320)}`]) {
        const refused = await search(s, typed);
        expect(refused.status).toBe(400);
        expect(typedIn(refused, ROUTES.search, TERM_FIELD)).toBe(typed);
      }
    }));
});

const MOST_BYTES = 256 * 1024;
const FORM = "application/x-www-form-urlencoded";

describe("S10: how much the owner sends", () => {
  test("S10: a form of another type, or over 256 KiB whether or not it says so, is refused and changes nothing, and one of 256 KiB is taken", () =>
    scenario("S10 the size of a form", async (s) => {
      await seedInbox(s);
      const here = await inProcess(s.support);
      const token = await s.support.access.token();
      const page = await s.owner.open(ticket(TICKET));
      const to = answerTicket(TICKET);
      const fields = new URLSearchParams(
        entriesTo(page, to).map(([name, value]) => [
          name,
          name === TEXT_FIELD ? "An answer." : value,
        ]),
      ).toString();
      const form = (bytes: number) => `${fields}&pad=`.padEnd(bytes, "a");
      const sent = (body: string, headers: Readonly<Record<string, string>> = {}) => ({
        method: "POST",
        headers: { origin: ORIGIN, "content-type": FORM, ...headers },
        body,
      });
      const before = await s.everything();
      const refused = [
        ["plain text", 400, sent(fields, { "content-type": "text/plain" })],
        ["parts", 400, sent(fields, { "content-type": "multipart/form-data; boundary=x" })],
        ["a length that is too long", 413, sent(fields, { "content-length": `${MOST_BYTES + 1}` })],
        ["one byte too many", 413, sent(form(MOST_BYTES + 1))],
      ] as const;
      for (const [what, status, init] of refused) {
        expect([what, (await here.inbox(to, init, token)).status]).toEqual([what, status]);
        expect([what, await s.everything()]).toEqual([what, before]);
      }
      const { status } = await s.support.inbox(to, sent(form(MOST_BYTES + 1)), token);
      expect(status).toBe(413);
      expect(await s.everything()).toEqual(before);
      expect((await here.inbox(to, sent(form(MOST_BYTES)), token)).status).toBe(303);
      expect((await s.messages(TICKET)).at(-1)).toMatchObject({ body: "An answer." });
    }));

  test("S10: a group's form that names a ticket which does not cite the limit leaves that ticket as it is", () =>
    scenario("S10 another limit's tickets", async (s) => {
      await seedInbox(s);
      await s.seed({ id: "ticket_yesterday", limitDay: dayFromNow(-1) });
      const to = answerLimit(MAIL, DAY);
      const entries = entriesTo(await s.owner.open(limit(MAIL, DAY)), to).map(
        ([name, value]) => [name, name === TEXT_FIELD ? "An answer." : value] as const,
      );
      const token = await s.support.access.token();
      const send = (added: readonly (readonly [string, string])[]) =>
        s.support.inbox(
          to,
          {
            method: "POST",
            headers: { origin: ORIGIN, "content-type": FORM },
            body: new URLSearchParams(
              [...entries, ...added].map(([name, value]) => [name, value]),
            ).toString(),
          },
          token,
        );
      const naming = (id: string) => ["seen", `${id} ${messageOf(id)}`] as const;
      const key = entries.find(([name]) => name === "key") ?? ["key", "none"];
      const before = await s.everything();
      const refused = [
        ["its key twice", [key]],
        ["a pair of one word", [["seen", "ticket_grouped"]]],
        ["41 pairs", Array.from({ length: 40 }, (_, place) => naming(`ticket_${place}`))],
      ] as const;
      for (const [what, added] of refused) {
        expect([what, (await send(added)).status]).toEqual([what, 400]);
        expect([what, await s.everything()]).toEqual([what, before]);
      }
      expect((await send([naming(TICKET), naming("ticket_yesterday")])).status).toBe(303);
      expect((await s.rows("tickets")).map(({ id, status }) => [id, status])).toEqual([
        [TICKET, "new"],
        ["ticket_grouped", "answered"],
        ["ticket_yesterday", "new"],
      ]);
      expect(await s.rows("messages")).toHaveLength(before.messages.length + 1);
    }));
});

describe("the count of requests to the inbox", () => {
  test("S16: each request is counted once, by page and by how it ended, and by nothing else", () =>
    scenario("S16 the count of requests", async (s) => {
      await seedInbox(s);
      const here = await inProcess(s.support);
      const gained = await counterGains("musubi.support.inbox");
      const page = await here.owner.open(ticket(TICKET));
      await here.owner.get(ticket(TICKET), { token: null });
      await s.seedMessage(TICKET, { id: "message_late", createdAt: now() });
      const to = answerTicket(TICKET);
      expect((await here.owner.press(page, to, { [TEXT_FIELD]: "An answer." })).status).toBe(409);
      await here.owner.get("/no-such-page");
      await here.owner.get("/no-such-page/two");
      const counted = (outcome: string, of: string, value = 1) => ({
        attributes: { outcome, page: of },
        value,
      });
      expect(await gained()).toEqual([
        counted("not_found", "unknown", 2),
        counted("ok", "ticket"),
        counted("refused", "ticket"),
        counted("stale", "ticket_answer"),
      ]);
    }));
});

describe("S10: what the owner sends", () => {
  test("S10: an answer that is empty or over 4,000 characters is refused and stays in the box, on a ticket and on a group, and one of 4,000 is taken", () =>
    scenario("S10 the owner's text", async (s) => {
      await seedInbox(s);
      const before = await s.everything();
      const boxes = [
        [ticket(TICKET), answerTicket(TICKET)],
        [limit(MAIL, DAY), answerLimit(MAIL, DAY)],
      ] as const;
      for (const [path, to] of boxes) {
        const page = await s.owner.open(path);
        for (const text of ["", "  \n ", "a".repeat(4001)]) {
          const answer = await s.owner.press(page, to, { [TEXT_FIELD]: text });
          expect([to, answer.status >= 400 && answer.status < 500]).toEqual([to, true]);
          expect(await s.everything()).toEqual(before);
          if (text.trim() !== "") expect(typedIn(answer, to, TEXT_FIELD)).toBe(text);
        }
      }
      for (const [path, to] of boxes) {
        const page = await s.owner.open(path);
        const text = ` ${"a".repeat(4000)}\n`;
        expect((await s.owner.press(page, to, { [TEXT_FIELD]: text })).status).toBe(303);
      }
      expect((await s.rows("messages")).filter(({ author }) => author === "support")).toHaveLength(
        2,
      );
      expect((await s.messages(TICKET)).at(-1)).toMatchObject({ body: "a".repeat(4000) });
    }));

  test("S10: a form that lacks one of the fields its page carries changes nothing, and the whole form is taken", () =>
    scenario("S10 the owner's fields", async (s) => {
      await seedInbox(s);
      const token = await s.support.access.token();
      const send = async (to: string, entries: readonly (readonly [string, string])[]) =>
        s.support.inbox(
          to,
          {
            method: "POST",
            headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams(entries.map(([name, value]) => [name, value])).toString(),
          },
          token,
        );
      const before = await s.everything();
      const formOf = async (path: string, to: string) => {
        const page = await s.owner.open(path);
        const hidden = [...page.document.querySelectorAll("input[type=hidden]")].map((field) =>
          field.getAttribute("name"),
        );
        const entries = entriesTo(page, to).map(
          ([name, value]) => [name, name === TEXT_FIELD ? "An answer." : value] as const,
        );
        return { hidden, entries };
      };
      const raisedAt = String((await s.rows("limits"))[0]?.raised_at);
      const forms = [
        [limit(MAIL, DAY), answerLimit(MAIL, DAY), "_message_1"],
        [limit(MAIL, DAY), clearLimit(MAIL, DAY), raisedAt],
        [ticket(TICKET), answerTicket(TICKET), "_message_1"],
        [ticket(TICKET), closeTicket(TICKET), "_message_"],
        [deleteTicket(TICKET), deleteTicket(TICKET), "_message_"],
      ] as const;
      const ANSWERS = new Set<string>([answerLimit(MAIL, DAY), answerTicket(TICKET)]);
      for (const [path, to, named] of forms) {
        const { hidden, entries } = await formOf(path, to);
        const naming = entries.filter(([, value]) => value.includes(named));
        expect([to, naming.length > 0]).toEqual([to, true]);
        const needed = (ANSWERS.has(to) ? entries : naming)
          .map(([name]) => name)
          .filter((name) => name === TEXT_FIELD || hidden.includes(name));
        for (const dropped of new Set(needed)) {
          const { status } = await send(
            to,
            entries.filter(([name]) => name !== dropped),
          );
          expect([to, dropped, status < 500]).toEqual([to, dropped, true]);
          expect([to, dropped, await s.everything()]).toEqual([to, dropped, before]);
        }
        const { status } = await send(to, []);
        expect([to, status >= 400 && status < 500]).toEqual([to, true]);
        expect([to, await s.everything()]).toEqual([to, before]);
      }
      for (const [path, to] of forms) {
        expect((await send(to, (await formOf(path, to)).entries)).status).toBe(303);
      }
      expect((await s.rows("tickets")).map(({ id, status }) => [id, status])).toEqual([
        ["ticket_grouped", "answered"],
      ]);
      expect(await s.messages("ticket_grouped")).toMatchObject([
        { id: messageOf("ticket_grouped") },
        { author: "support", body: "An answer." },
      ]);
    }));
});

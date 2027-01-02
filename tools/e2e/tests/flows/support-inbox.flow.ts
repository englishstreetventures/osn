import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { Locator, Page, Response } from "@playwright/test";

import { ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import {
  raiseMailLimit,
  sendTicket,
  supportDay,
  writeAgain,
  type SentTicket,
} from "../../src/support";
import { expect, test, type Flow } from "../support/fixtures";
import { linkInFacts, looksOf, tokenDrift } from "../support/inbox-measures";
import { settled } from "../support/settled";

const INBOX = `${ORIGINS.support}/`;
const SHOTS = resolve(SCREENSHOT_DIR, "support-inbox");
const PHONE = 390;
const WIDTHS = [1280, PHONE] as const;
const SCHEMES = ["light", "dark"] as const;
const APP_CSS = resolve(import.meta.dirname, "../../../../musubi/social/src/App.css");
const NARROWEST = 320;
const BLANK = "   ";

const ADDRESS = "priya@example.com";
const PLAIN =
  "Hello,\n\nWe changed the ceremony time last night and the invite still shows 3 pm. Will guests who already opened it see the new time?\n\nThank you,\nPriya";
const LATE = "Sorry, one more thing: the venue changed too.";
const ANSWER = "The new time shows as soon as a guest opens the invite again.";
const GROUP_ANSWER = "Cire's emails for the day were used up. They go again tomorrow.";
const MARKUP = `<script>document.title = "taken"</script><img src="x" onerror="alert(1)"><h1>Big</h1>\n`;
const MARKUP_TEXT = MARKUP.padEnd(4_000, "x");
const WRONG_LENGTH = "Write between 1 and 4,000 characters.";
const NO_TERM = "Type a reference or an address, of 320 characters at most.";
const NOT_DELETED = "Not deleted: a message arrived after this page was drawn. It is below.";
const STALE =
  "Not sent: a message arrived after this page was drawn. It is below. Read it, then send again.";
const COUPLES = [
  "Ana and Lee",
  "Sam and Jo",
  "Mei and Raj",
  "Zoe and Max",
  "Ida and Finn",
  "Noor and Eli",
];

const CONTROLS = "a[href], button, input:not([type=hidden]), textarea";

const STAND_INS = {
  time: "2026-01-02 03:04 UTC",
  day: "2026-01-02",
  reference: "CS-000000",
} as const;

function writeOverWhatChanges(page: Page): Promise<void> {
  return page.evaluate(({ time, day, reference }) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    for (const element of document.querySelectorAll("time")) element.textContent = time;
    for (const element of document.querySelectorAll(".day")) element.textContent = day;
    for (const element of document.querySelectorAll("bdi")) {
      element.textContent = element.textContent.replace(/^CS-[A-Z0-9]+$/, reference);
    }
  }, STAND_INS);
}

async function shoot(flow: Flow, page: Page, view: string): Promise<void> {
  await flow.step(`${view}: shoot at two widths, light and dark`, async () => {
    const size = page.viewportSize();
    const small = new Set<string>();
    const faint = new Set<string>();
    await writeOverWhatChanges(page);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      const { beyond, height } = await page.evaluate(() => {
        const { scrollWidth, clientWidth, scrollHeight } = document.documentElement;
        return { beyond: scrollWidth - clientWidth, height: scrollHeight };
      });
      flow.check(`${view}: pixels past the edge at ${width}px`, 0, beyond);
      await page.setViewportSize({ width, height });
      for (const colorScheme of SCHEMES) {
        await page.emulateMedia({ colorScheme });
        await settled(page);
        await page.screenshot({
          path: resolve(SHOTS, `${view}-${width}-${colorScheme}.png`),
          animations: "disabled",
        });
        const looks = await looksOf(page);
        for (const each of looks.small) small.add(`${width}px ${each}`);
        for (const each of looks.faint) faint.add(`${width}px ${colorScheme} ${each}`);
      }
    }
    await page.emulateMedia({ colorScheme: null });
    if (size !== null) await page.setViewportSize(size);
    flow.check(`${view}: controls under 44px`, "none", [...small].join("; ") || "none");
    flow.check(`${view}: text under 4.5:1`, "none", [...faint].join("; ") || "none");
  });
}

async function tabThrough(page: Page, controls: readonly Locator[]): Promise<void> {
  for (const control of controls) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
  }
}

async function everyControl(page: Page, controls: readonly Locator[]): Promise<void> {
  const all = [
    page.getByRole("link", { name: "Waiting", exact: true }),
    page.getByRole("link", { name: "Search", exact: true }),
    ...controls,
  ];
  await expect(page.locator(CONTROLS)).toHaveCount(all.length);
  await tabThrough(page, all);
}

async function refusedAtTheField(flow: Flow, page: Page, field: Locator, said: string) {
  const problem = page.getByRole("alert");
  await expect(problem).toHaveText(said);
  await expect(problem).toBeFocused();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAttribute("aria-describedby", /\bproblem\b/);
  const drawn = await field.evaluate((element) => {
    const line = document.getElementById("problem")!;
    const hint = document.getElementById("session");
    const below = (upper: Element, lower: Element) =>
      lower.getBoundingClientRect().top >= upper.getBoundingClientRect().bottom;
    return {
      between: below(element, line) && (hint === null || below(line, hint)),
      edge: getComputedStyle(element).borderTopColor === getComputedStyle(line).color,
      outline: getComputedStyle(line).outlineStyle,
    };
  });
  flow.check(`"${said}" stands between the field and its hint`, true, drawn.between);
  flow.check(`"${said}" turns the field's edge to its own colour`, true, drawn.edge);
  flow.check(`"${said}" takes focus and draws no outline`, "none", drawn.outline);
}

async function deleteLinesUp(flow: Flow, page: Page, view: string): Promise<void> {
  const size = page.viewportSize();
  await page.setViewportSize({ width: NARROWEST, height: 800 });
  await settled(page);
  const indent = await page.evaluate(() => {
    const link = document.querySelector(".ghost-danger")!;
    const words = document.createRange();
    words.selectNodeContents(link);
    const column = document.querySelector("main")!.getBoundingClientRect().left;
    const alone = [...link.parentElement!.children].every(
      (other) =>
        other === link || other.getBoundingClientRect().bottom <= link.getBoundingClientRect().top,
    );
    return alone ? Math.round(words.getBoundingClientRect().left - column) : "beside another";
  });
  flow.check(`${view}: Delete this ticket's indent from the column at ${NARROWEST}px`, 0, indent);
  if (size !== null) await page.setViewportSize(size);
}

async function linkReadsAsText(flow: Flow, page: Page, link: Locator): Promise<void> {
  const size = page.viewportSize();
  await page.setViewportSize({ width: PHONE, height: 800 });
  await settled(page);
  const { lines, backUp, height, gap } = await linkInFacts(link);
  const what = `ticket-limit: the Limit link at ${PHONE}px`;
  flow.check(`${what} wraps`, true, lines > 1);
  flow.check(`${what} goes back up the page after a line`, 0, backUp);
  flow.check(`${what} is at least 44px high to press`, true, height >= 44);
  flow.check(`${what} keeps the 8px between rows under it`, true, gap >= 8);
  if (size !== null) await page.setViewportSize(size);
}

async function press(control: Locator): Promise<void> {
  await control.focus();
  await control.press("Enter");
}

test("support-inbox", async ({ page, flow }) => {
  test.slow();
  mkdirSync(SHOTS, { recursive: true });
  const day = supportDay();
  const limitPath = `/limits/cire_mail/${day}`;
  const posts: Response[] = [];
  page.on("response", (response) => {
    if (response.request().method() === "POST") posts.push(response);
  });

  const link = (name: string) => page.getByRole("link", { name, exact: true });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const heading = (name: string) => page.getByRole("heading", { name, exact: true });
  const opened = ({ reference }: SentTicket) =>
    expect(heading(`Ticket ${reference}`)).toBeVisible();
  const answer = page.getByRole("textbox", { name: "Your answer", exact: true });
  const groupAnswer = page.getByRole("textbox", { name: "Your answer to all of them" });
  const term = page.getByRole("textbox", { name: "A reference, or an email address" });
  const problem = page.getByRole("alert");
  const limitName = `Cire's emails for the day, ${day}`;

  await flow.step("the inbox's colours are Musubi's", async () => {
    const style = await page.request.get(`${ORIGINS.support}/style.css`);
    flow.check(
      "colour tokens that differ from App.css",
      "none",
      tokenDrift(await style.text(), readFileSync(APP_CSS, "utf8")).join("; ") || "none",
    );
  });

  await flow.step("the inbox opens with no ticket in it", async () => {
    await page.goto(INBOX);
    await expect(page.getByText("No ticket is waiting.")).toBeVisible();
    await everyControl(page, []);
  });
  await shoot(flow, page, "waiting-empty");

  const { plain, taken, group } = await flow.step("customers write in", async () => {
    await raiseMailLimit(day);
    const written = await sendTicket({
      text: PLAIN,
      page: "invite/schedule",
      wedding: "Priya and Tom",
      replyTo: ADDRESS,
    });
    const odd = await sendTicket({ text: MARKUP_TEXT, page: "guests", wedding: "<b>Bold</b>" });
    const citing: SentTicket[] = [];
    for (const wedding of COUPLES) {
      citing.push(
        await sendTicket({
          text: "Our invites did not go out today. Is it something we did?",
          page: "guests/send",
          wedding,
          limitDay: day,
        }),
      );
    }
    return { plain: written, taken: odd, group: citing };
  });

  await flow.step("the list shows the alert with its count, then each ticket", async () => {
    await page.goto(INBOX);
    await expect(page.getByRole("listitem").filter({ has: link(limitName) })).toContainText(
      "6 tickets waiting, of 6 that cite it",
    );
    await everyControl(page, [link(limitName), link(plain.reference), link(taken.reference)]);
  });
  await shoot(flow, page, "waiting");

  await flow.step("in forced colours only the current page's link is marked", async () => {
    await page.emulateMedia({ forcedColors: "active" });
    const marks = await page.locator("nav a").evaluateAll((links) =>
      links.map((each) => {
        const { borderTopWidth, borderBottomWidth } = getComputedStyle(each);
        return `${each.textContent} ${borderTopWidth} ${borderBottomWidth}`;
      }),
    );
    flow.check(
      "each nav link's borders, top and bottom",
      "Waiting 0px 2px, Search 0px 0px",
      marks.join(", "),
    );
    await page.screenshot({ path: resolve(SHOTS, "waiting-forced-colors.png") });
    await page.emulateMedia({ forcedColors: null });
  });

  await flow.step("a ticket opens from the list by keyboard", async () => {
    await page.goto(INBOX);
    await press(link(plain.reference));
    await opened(plain);
    await expect(page.getByText(PLAIN)).toBeVisible();
    flow.check(
      "the message as drawn keeps its line breaks",
      PLAIN,
      await page.getByText(PLAIN).innerText(),
    );
    await page.reload();
    await everyControl(page, [
      answer,
      button("Send answer"),
      button("Close without an answer"),
      link("Delete this ticket"),
    ]);
  });
  await shoot(flow, page, "ticket");

  await flow.step("an answer to a ticket that has moved on is not sent, and is kept", async () => {
    await answer.fill(ANSWER);
    await writeAgain(plain, LATE);
    await press(button("Send answer"));
    await expect(problem).toHaveText(STALE);
    await expect(problem).toBeFocused();
    await expect(page.getByText(LATE)).toBeVisible();
    await expect(answer).toHaveValue(ANSWER);
    await tabThrough(page, [answer, button("Send answer")]);
  });
  await shoot(flow, page, "stale");

  await flow.step("sent again, the answer goes and its email with it", async () => {
    await press(button("Send answer"));
    await expect(page.getByText("Answered", { exact: true })).toBeVisible();
    await expect(problem).toHaveCount(0);
    await expect(async () => {
      await page.reload();
      await expect(page.getByText("Email accepted", { exact: true })).toBeVisible({
        timeout: 1_000,
      });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByText(ANSWER)).toBeVisible();
  });
  await shoot(flow, page, "ticket-answered");

  await flow.step("a ticket made of markup is drawn as its words", async () => {
    await page.goto(INBOX);
    await press(link(taken.reference));
    await opened(taken);
    await expect(page.getByText(MARKUP_TEXT)).toBeVisible();
    flow.check(
      "elements the ticket's text made",
      0,
      await page.locator("script, img, b, main h1 ~ h1").count(),
    );
    flow.check(
      "the page keeps its own title",
      true,
      (await page.title()) === `Ticket ${taken.reference} · Support`,
    );
  });
  await shoot(flow, page, "ticket-markup");

  await flow.step("a ticket closes without an answer", async () => {
    await press(button("Close without an answer"));
    await expect(page.getByText("This ticket is closed.")).toBeVisible();
    await expect(button("Close without an answer")).toHaveCount(0);
    await page.reload();
    await everyControl(page, [answer, button("Send answer"), link("Delete this ticket")]);
    await deleteLinesUp(flow, page, "a closed ticket");
  });
  await shoot(flow, page, "ticket-closed");

  await flow.step("a ticket that cites a limit links to it", async () => {
    await page.goto(`${INBOX}tickets/${group[0]!.id}`);
    await opened(group[0]!);
    await everyControl(page, [
      link(limitName),
      answer,
      button("Send answer"),
      button("Close without an answer"),
      link("Delete this ticket"),
    ]);
    await deleteLinesUp(flow, page, "an open ticket");
    await linkReadsAsText(flow, page, link(limitName));
  });
  await shoot(flow, page, "ticket-limit");

  await flow.step("an answer of spaces is refused at its field", async () => {
    await answer.fill(BLANK);
    await press(button("Send answer"));
    await refusedAtTheField(flow, page, answer, WRONG_LENGTH);
    await tabThrough(page, [button("Send answer")]);
  });
  await shoot(flow, page, "answer-refused");

  await flow.step("the limit's tickets open together", async () => {
    await page.goto(INBOX);
    await press(link(limitName));
    await expect(heading(limitName)).toBeVisible();
    await expect(page.getByText("6 waiting, of 6 that cite it.", { exact: true })).toBeVisible();
    await page.reload();
    await everyControl(page, [
      button("Clear the alert"),
      ...group.map(({ reference }) => link(reference)),
      groupAnswer,
      button("Answer all 6"),
    ]);
  });
  await shoot(flow, page, "group");

  await flow.step("an answer of spaces to all six is refused at its field", async () => {
    await groupAnswer.fill(BLANK);
    await press(button("Answer all 6"));
    await refusedAtTheField(flow, page, groupAnswer, WRONG_LENGTH);
    await tabThrough(page, [button("Answer all 6")]);
  });
  await shoot(flow, page, "group-refused");

  await flow.step("one answer goes to all six", async () => {
    await groupAnswer.fill(GROUP_ANSWER);
    await press(button("Answer all 6"));
    await expect(
      page.getByText("No ticket that cites this limit is waiting. 6 tickets cite it."),
    ).toBeVisible();
    let reached = 0;
    for (const ticket of group) {
      await page.goto(`${INBOX}tickets/${ticket.id}`);
      await opened(ticket);
      reached += await page.getByText(GROUP_ANSWER, { exact: true }).count();
    }
    flow.check("tickets the one answer reached", COUPLES.length, reached);
  });

  await flow.step("the alert is cleared, and leaves the list", async () => {
    await page.goto(`${ORIGINS.support}${limitPath}`);
    await press(button("Clear the alert"));
    await expect(button("Clear the alert")).toHaveCount(0);
    await expect(page.getByText(/^Cleared /)).toBeVisible();
  });
  await shoot(flow, page, "group-empty");

  await flow.step("a search for spaces is refused at its field", async () => {
    await press(link("Search"));
    await expect(heading("Search")).toBeVisible();
    await everyControl(page, [term, button("Search")]);
    await term.fill(BLANK);
    await term.press("Enter");
    await refusedAtTheField(flow, page, term, NO_TERM);
    await expect(term).toHaveValue(BLANK);
    await tabThrough(page, [button("Search")]);
  });
  await shoot(flow, page, "search-refused");

  await flow.step("a search by address finds the ticket", async () => {
    await term.fill(ADDRESS);
    await term.press("Enter");
    await expect(link(plain.reference)).toBeVisible();
    await expect(term).toHaveValue(ADDRESS);
    await expect(page.locator(CONTROLS)).toHaveCount(5);
    await term.focus();
    await tabThrough(page, [button("Search"), link(plain.reference)]);
  });
  await shoot(flow, page, "search");

  await flow.step("deleting a ticket asks first, and can be backed out of", async () => {
    await page.goto(`${INBOX}tickets/${plain.id}`);
    await press(link("Delete this ticket"));
    await expect(heading(`Delete ticket ${plain.reference}?`)).toBeVisible();
    await page.reload();
    await everyControl(page, [link("Keep it"), button("Delete the ticket")]);
    await press(link("Keep it"));
    await opened(plain);
    await press(link("Delete this ticket"));
    await expect(button("Delete the ticket")).toBeVisible();
  });
  await shoot(flow, page, "delete");

  await flow.step("a delete of a ticket that has moved on is refused", async () => {
    await writeAgain(plain, LATE);
    await press(button("Delete the ticket"));
    await expect(problem).toHaveText(NOT_DELETED);
    await expect(problem).toBeFocused();
    await tabThrough(page, [link("Keep it"), button("Delete the ticket")]);
  });
  await shoot(flow, page, "delete-stale");

  await flow.step("the ticket is deleted, and no search finds it", async () => {
    await press(button("Delete the ticket"));
    await expect(heading("Waiting")).toBeVisible();
    await expect(page.getByText("No ticket is waiting.")).toBeVisible();
    await expect(link(limitName)).toHaveCount(0);
    await press(link("Search"));
    await term.fill(ADDRESS);
    await press(button("Search"));
    await expect(page.getByText("No ticket has that reference or address.")).toBeVisible();
  });
  await shoot(flow, page, "search-empty");

  await flow.step("an address with nothing at it says so", async () => {
    await page.goto(`${INBOX}no-such-page`);
    await expect(heading("Not found")).toBeVisible();
    await everyControl(page, []);
  });
  await shoot(flow, page, "not-found");

  await flow.step(
    "every form went with the inbox's own origin, and no page broke its policy",
    async () => {
      const sent = await Promise.all(
        posts.map(async (response) => {
          const path = new URL(response.url()).pathname
            .replace(/^\/tickets\/[^/]+/, "/tickets/:id")
            .replace(day, ":day");
          const { origin } = await response.request().allHeaders();
          return `${path} ${response.status()}${origin === ORIGINS.support ? "" : ` from ${origin}`}`;
        }),
      );
      flow.check(
        "each form sent and its answer",
        [
          "/tickets/:id/answer 409",
          "/tickets/:id/answer 303",
          "/tickets/:id/close 303",
          "/tickets/:id/answer 400",
          "/limits/cire_mail/:day/answer 400",
          "/limits/cire_mail/:day/answer 303",
          "/limits/cire_mail/:day/clear 303",
          "/search 400",
          "/search 200",
          "/tickets/:id/delete 409",
          "/tickets/:id/delete 303",
          "/search 200",
        ].join(", "),
        sent.join(", "),
      );
      flow.check(
        "policy violations on the inbox's pages",
        "none",
        flow.cspMessages(ORIGINS.support).join("\n") || "none",
      );
    },
  );
});

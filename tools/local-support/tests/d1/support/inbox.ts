import { expect } from "bun:test";

import { JSDOM } from "jsdom";

import { DEFAULTS, type InboxInit } from "../../../src/runner";

/** The field an answer is typed in, on a ticket's page and on a group's. */
export const TEXT_FIELD = "text";

/** The field a reference or an address is typed in, on `/search`. */
export const TERM_FIELD = "term";

/** Where the inbox's pages are, and where each button sends its form. */
export const ROUTES = {
  waiting: "/",
  search: "/search",
  style: "/style.css",
  ticket: (ticket: string) => `/tickets/${ticket}`,
  answerTicket: (ticket: string) => `/tickets/${ticket}/answer`,
  closeTicket: (ticket: string) => `/tickets/${ticket}/close`,
  deleteTicket: (ticket: string) => `/tickets/${ticket}/delete`,
  limit: (kind: string, day: string) => `/limits/${kind}/${day}`,
  answerLimit: (kind: string, day: string) => `/limits/${kind}/${day}/answer`,
  clearLimit: (kind: string, day: string) => `/limits/${kind}/${day}/clear`,
} as const;

const ORIGIN = DEFAULTS.SUPPORT_INBOX_ORIGIN;

/** One answer of the inbox, as a browser holds it. */
export interface Page {
  readonly path: string;
  readonly status: number;
  /** The path a redirect points at, `null` with none. One to another origin is given whole. */
  readonly location: string | null;
  readonly headers: Headers;
  readonly html: string;
  readonly document: Document;
}

type DomWindow = JSDOM["window"];

const windows = new WeakMap<Document, DomWindow>();

const pathOf = (url: string, from: string): string => {
  const { origin, pathname, search } = new URL(url, new URL(from, ORIGIN));
  return `${origin === ORIGIN ? "" : origin}${pathname}${search}`;
};

const pageOf = async (path: string, response: Response): Promise<Page> => {
  const html = await response.text();
  const { window } = new JSDOM(html, { url: new URL(path, ORIGIN).href });
  windows.set(window.document, window);
  const location = response.headers.get("location");
  return {
    path,
    status: response.status,
    location: location === null ? null : pathOf(location, path),
    headers: response.headers,
    html,
    document: window.document,
  };
};

/** The words a page shows, its markup gone and its spaces run together. */
export const wordsOf = ({ document }: Page): string =>
  (document.body.textContent ?? "").replaceAll(/\s+/g, " ").trim();

/** The path of every link on the page, in the order drawn. */
export const linksOf = ({ document, path }: Page): readonly string[] =>
  [...document.querySelectorAll("a[href]")].map((link) =>
    pathOf(link.getAttribute("href") ?? "", path),
  );

/** The words beside each link to `to`: all that stands with it and with no link to anywhere else. */
export const wordsBeside = ({ document, path }: Page, to: string): readonly string[] => {
  const goes = (link: Element) => pathOf(link.getAttribute("href") ?? "", path) === to;
  const alone = (part: Element) => [...part.querySelectorAll("a[href]")].every(goes);
  return [...document.querySelectorAll("a[href]")].filter(goes).map((link) => {
    let row = link;
    while (row.parentElement !== null && alone(row.parentElement)) row = row.parentElement;
    return (row.textContent ?? "").replaceAll(/\s+/g, " ").trim();
  });
};

/** The tickets a page links to, in the order drawn, each once. */
export const ticketsOn = (page: Page): readonly string[] => [
  ...new Set(linksOf(page).flatMap((link) => /^\/tickets\/([^/?]+)$/.exec(link)?.[1] ?? [])),
];

interface Found {
  readonly form: HTMLFormElement;
  readonly button: HTMLElement | null;
}

const formTo = ({ document, path }: Page, to: string): Found | null => {
  for (const form of document.querySelectorAll("form")) {
    const buttons = [...form.elements].filter(
      (element): element is HTMLButtonElement | HTMLInputElement =>
        element.matches("button:not([type=button]):not([type=reset]), input[type=submit]"),
    );
    const goes = (button: HTMLElement | null) => {
      const method = button?.getAttribute("formmethod") ?? form.getAttribute("method") ?? "get";
      const action = button?.getAttribute("formaction") ?? form.getAttribute("action") ?? path;
      return method.toLowerCase() === "post" && pathOf(action, path) === to;
    };
    const button = buttons.find(goes);
    if (button !== undefined) return { form, button };
    if (buttons.length === 0 && goes(null)) return { form, button: null };
  }
  return null;
};

/** Whether the page has a form that posts to `to`. */
export const hasFormTo = (page: Page, to: string): boolean => formTo(page, to) !== null;

const fieldNamed = (form: HTMLFormElement, name: string) =>
  [...form.elements].find(
    (element): element is HTMLInputElement | HTMLTextAreaElement =>
      element.getAttribute("name") === name,
  );

type Entries = readonly (readonly [string, string])[];

/** What the browser would send if the form that posts to `to` were submitted as it stands. */
export function entriesTo(page: Page, to: string): Entries {
  const found = formTo(page, to);
  expect(found, `${page.path} has no form that posts to ${to}`).not.toBeNull();
  if (found === null) return [];
  const window = windows.get(page.document);
  if (window === undefined) throw new Error("a page this module did not read");
  const entries = [...new window.FormData(found.form).entries()].map(
    ([name, value]) => [name, String(value)] as const,
  );
  const pressed = found.button?.getAttribute("name");
  return pressed === undefined || pressed === null || pressed === ""
    ? entries
    : [...entries, [pressed, found.button?.getAttribute("value") ?? ""]];
}

/** What is typed in the field `name` of the form that posts to `to`, `null` with no such field. */
export const typedIn = (page: Page, to: string, name: string): string | null => {
  const form = formTo(page, to)?.form;
  return (form === undefined ? undefined : fieldNamed(form, name)?.value) ?? null;
};

/** What a browser sends with a request, when a case changes it. `null` leaves it out. */
export interface Sent {
  readonly origin?: string | null;
  readonly token?: string | null;
}

/** The owner at a browser. */
export interface Owner {
  /** Asks for a path and takes whatever comes. */
  get(path: string, sent?: Sent): Promise<Page>;
  /** Asks for a path, which must be a page that opens. */
  open(path: string): Promise<Page>;
  /**
   * Submits the form of `page` that posts to `to`, with the fields the page
   * carries and `typed` over them, and follows no redirect. The form and each
   * field typed in must be there.
   */
  press(
    page: Page,
    to: string,
    typed?: Readonly<Record<string, string>>,
    sent?: Sent,
  ): Promise<Page>;
}

const asBrowsersSend = (entries: Entries): string =>
  new URLSearchParams(
    entries.map(([name, value]) => [name, value.replaceAll(/\r\n|\r|\n/g, "\r\n")]),
  ).toString();

/** A browser whose requests go through `send`, signed in with `token` unless one says otherwise. */
export function ownerAt(
  send: (path: string, init: InboxInit, token?: string) => Promise<Response>,
  signIn: () => Promise<string>,
): Owner {
  const request = async (path: string, init: InboxInit, token: string | null | undefined) =>
    pageOf(path, await send(path, init, token === null ? undefined : (token ?? (await signIn()))));

  return {
    get: (path, { token } = {}) => request(path, {}, token),
    async open(path) {
      const page = await request(path, {}, undefined);
      expect([path, page.status]).toEqual([path, 200]);
      return page;
    },
    async press(page, to, typed = {}, { origin = ORIGIN, token } = {}) {
      const form = formTo(page, to)?.form;
      for (const [name, value] of Object.entries(typed)) {
        const field = form === undefined ? undefined : fieldNamed(form, name);
        expect(field === undefined, `the form that posts to ${to} has no field ${name}`).toBe(
          false,
        );
        if (field !== undefined) field.value = value;
      }
      return request(
        to,
        {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            ...(origin === null ? {} : { origin }),
          },
          body: asBrowsersSend(entriesTo(page, to)),
        },
        token,
      );
    },
  };
}

import { createSignal } from "solid-js";

import { tidyName } from "./name-prefill";

const MAX_GIFT_NAME_CHARS = 200;

/** What a shop page told cire-api about itself. */
export interface LinkPage {
  title: string | null;
  siteName: string | null;
  images: string[];
}

/** What came back for one link: the page, or the refusal's status and code. */
export type LinkAnswer = { ok: true; page: LinkPage } | { ok: false; status: number; code: string };

/** The links asked about while a gift list is open, and what came back. */
export interface LinkPreviews {
  /** For a host's own press: the answer held for this link, or a new request where there is none or a second try could do better. */
  read: (link: string) => Promise<LinkAnswer>;
  /** For a lookup nobody pressed for: one request at most for each link, and a failure says nothing. */
  lookUp: (link: string) => void;
  /** The page's title as a gift's name, once it is known. Reactive. */
  nameFor: (link: string) => string | null;
}

const FINAL_REFUSALS: ReadonlySet<number> = new Set([400, 415, 422]);

/** True for a full `https:` address. */
export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function pageKey(link: string): string {
  try {
    const url = new URL(link.trim());
    url.hash = "";
    return url.href;
  } catch {
    return link.trim();
  }
}

async function toAnswer(res: Response): Promise<LinkAnswer> {
  if (res.ok) return { ok: true, page: (await res.json()) as LinkPage };
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return { ok: false, status: res.status, code: body?.error ?? "" };
}

/**
 * One record of links, shared by a gift's name and its picture, so a link both
 * of them hold costs one request: the route reads a whole page for each, and
 * allows a profile ten a minute.
 */
export function createLinkPreviews(ask: (link: string) => Promise<Response>): LinkPreviews {
  const answers = new Map<string, Promise<LinkAnswer>>();
  const worthRetrying = new Set<string>();
  const [names, setNames] = createSignal<ReadonlyMap<string, string>>(new Map());

  const note = async (key: string, answer: Promise<LinkAnswer>) => {
    try {
      const got = await answer;
      if (got.ok) {
        const name = tidyName(got.page.title ?? "", MAX_GIFT_NAME_CHARS);
        if (name) setNames((held) => new Map(held).set(key, name));
      } else if (!FINAL_REFUSALS.has(got.status)) worthRetrying.add(key);
    } catch {
      worthRetrying.add(key);
    }
  };

  const send = (link: string): Promise<LinkAnswer> => {
    const key = pageKey(link);
    worthRetrying.delete(key);
    const answer = ask(link.trim()).then(toAnswer);
    answers.set(key, answer);
    void note(key, answer);
    return answer;
  };

  return {
    read: (link) => {
      const key = pageKey(link);
      const held = answers.get(key);
      return held && !worthRetrying.has(key) ? held : send(link);
    },
    lookUp: (link) => {
      if (isHttpsUrl(link.trim()) && !answers.has(pageKey(link))) void send(link);
    },
    nameFor: (link) => names().get(pageKey(link)) ?? null,
  };
}

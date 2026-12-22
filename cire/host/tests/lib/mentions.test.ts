import { describe, expect, it } from "vitest";

import {
  type Draft,
  editDraft,
  fromDraft,
  insertMention,
  mentionQuery,
  segments,
  toDraft,
} from "../../src/lib/mentions";

const SAM = "whost_1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const LEE = "whost_lee";
const GONE = "whost_gone";
const ANON = "whost_anon";

const HANDLES = new Map([
  [SAM, "sam"],
  [LEE, "sam_lee"],
]);
const handleOf = (hostId: string) => HANDLES.get(hostId);
const token = (hostId: string) => `@[${hostId}]`;
const draftOf = (notes: string) => toDraft(notes, handleOf);

function typed(draft: Draft, at: number, words: string): Draft {
  const next = draft.text.slice(0, at) + words + draft.text.slice(at);
  return editDraft(draft, next, at + words.length);
}

function deleted(draft: Draft, from: number, to: number): Draft {
  return editDraft(draft, draft.text.slice(0, from) + draft.text.slice(to), from);
}

describe("segments", () => {
  it("splits notes at each mention and keeps every other character", () => {
    expect(segments(`Ask ${token(SAM)}${token(GONE)}, not @sam or @[front]\nthen go`)).toEqual([
      { kind: "text", text: "Ask " },
      { kind: "mention", hostId: SAM },
      { kind: "mention", hostId: GONE },
      { kind: "text", text: ", not @sam or @[front]\nthen go" },
    ]);
  });
});

describe("a draft, written and read back", () => {
  it.each([
    ["adjacent mentions", `${token(SAM)}${token(LEE)}`, "@sam@sam_lee"],
    ["a letter straight after a mention", `${token(SAM)}s keys`, "@sams keys"],
    ["the same person twice", `${token(SAM)}, ${token(SAM)}`, "@sam, @sam"],
    ["a handle typed as text", "@sam", "@sam"],
    ["a bracket that names no seat", "@[front] row", "@[front] row"],
    [
      "people with no handle, each with a number of their own",
      `${token(GONE)} ${token(ANON)} ${token(GONE)}`,
      "@co-host 1 @co-host 2 @co-host 1",
    ],
  ])("%s", (_, notes, text) => {
    const draft = draftOf(notes);
    expect(draft.text).toBe(text);
    expect(fromDraft(draft)).toBe(notes);
  });

  it("reads a Windows line end as the one character a text box holds", () => {
    const draft = draftOf(`Keys\r\n${token(SAM)}\r\n${token(LEE)}`);
    expect(draft.text).toBe("Keys\n@sam\n@sam_lee");
    expect(fromDraft(draft)).toBe(`Keys\n${token(SAM)}\n${token(LEE)}`);
  });

  it("starts empty from no notes", () => {
    expect(fromDraft(toDraft(null, handleOf))).toBe("");
  });
});

describe("editing a draft", () => {
  it("drops the mention deleted, not the longer handle that starts the same", () => {
    const draft = draftOf(`${token(SAM)} ${token(LEE)}`);
    expect(fromDraft(deleted(draft, 0, "@sam ".length))).toBe(token(LEE));
  });

  it("drops the first of two people with no handle, and keeps the second", () => {
    const draft = draftOf(`${token(GONE)} ${token(ANON)}`);
    expect(fromDraft(deleted(draft, 0, "@co-host 1 ".length))).toBe(token(ANON));
  });

  it("drops the first of the same person twice, and keeps the second in its place", () => {
    const draft = draftOf(`${token(SAM)}${token(SAM)} last`);
    const left = deleted(draft, 0, "@sam".length);
    expect(left.ranges).toEqual([{ start: 0, end: 4, hostId: SAM }]);
    expect(fromDraft(left)).toBe(`${token(SAM)} last`);
  });

  it("keeps a mention an @ is typed right before", () => {
    expect(fromDraft(typed(draftOf(token(SAM)), 0, "@"))).toBe(`@${token(SAM)}`);
  });

  it("keeps both mentions a word is typed between", () => {
    const draft = draftOf(`${token(SAM)}${token(LEE)}`);
    expect(fromDraft(typed(draft, "@sam".length, " and "))).toBe(`${token(SAM)} and ${token(LEE)}`);
  });

  it("keeps a mention a letter is typed straight after", () => {
    expect(fromDraft(typed(draftOf(token(SAM)), "@sam".length, "s"))).toBe(`${token(SAM)}s`);
  });

  it("keeps a mention its own last letter is typed straight after", () => {
    expect(fromDraft(typed(draftOf(token(SAM)), "@sam".length, "m"))).toBe(`${token(SAM)}m`);
  });

  it("turns a mention edited inside into plain text, and keeps the others", () => {
    const draft = draftOf(`${token(SAM)} ${token(LEE)}`);
    expect(fromDraft(typed(draft, 2, "x"))).toBe(`@sxam ${token(LEE)}`);
    expect(fromDraft(deleted(draft, 3, 4))).toBe(`@sa ${token(LEE)}`);
  });
});

describe("picking a person", () => {
  it("puts the mention where the @ was typed, and the caret after it", () => {
    const draft = typed(draftOf(`Ask ${token(LEE)}`), 4, "@sa ");
    const picked = insertMention(draft, 4, 7, SAM, "sam");
    expect(picked.draft.text).toBe("Ask @sam @sam_lee");
    expect(picked.caret).toBe("Ask @sam ".length);
    expect(fromDraft(picked.draft)).toBe(`Ask ${token(SAM)} ${token(LEE)}`);
  });

  it("puts a space between the mention and a word right after it", () => {
    const picked = insertMention(draftOf("@smore"), 0, 2, SAM, "sam");
    expect(picked.draft.text).toBe("@sam more");
    expect(picked.caret).toBe("@sam ".length);
    expect(fromDraft(picked.draft)).toBe(`${token(SAM)} more`);
  });

  it("gives someone with no handle a number nobody in the draft has", () => {
    const draft = typed(draftOf(`${token(GONE)} `), "@co-host 1 ".length, "@");
    const picked = insertMention(draft, 11, 12, ANON, undefined);
    expect(picked.draft.text).toBe("@co-host 1 @co-host 2 ");
    expect(fromDraft(picked.draft)).toBe(`${token(GONE)} ${token(ANON)} `);
  });

  it("asks for a person at an @ that starts a word, and nowhere else", () => {
    const at = (text: string) => mentionQuery({ text, ranges: [] }, text.length);
    expect(at("Ask @")).toEqual({ from: 4, query: "" });
    expect(at("(@Sam")).toEqual({ from: 1, query: "Sam" });
    expect(at("sam@example")).toBeNull();
    expect(at("@sam then")).toBeNull();
    expect(mentionQuery(draftOf(token(SAM)), "@sam".length)).toBeNull();
    expect(mentionQuery(typed(draftOf(token(SAM)), 0, "@"), 1)).toEqual({ from: 0, query: "" });
  });
});

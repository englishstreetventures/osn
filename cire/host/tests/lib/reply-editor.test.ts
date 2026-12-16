import { AuthExpiredError, type AuthFetch } from "@shared/rp-auth";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AskedQuestion, OpenedRow, ReplyRead } from "../../src/lib/record-reply";
import {
  CONSENT_BOX,
  createReplyEditor,
  READ_LIMIT_MS,
  type ReplyEditor,
} from "../../src/lib/reply-editor";
import { deferred } from "../test-support/deferred";

const SONG: AskedQuestion = {
  id: "rqu_song",
  kind: "text",
  scope: "person",
  prompt: "A song?",
  rev: 2,
  options: [],
};
const ADA: OpenedRow = {
  eventId: "evt_1",
  eventName: "Reception",
  guestId: "gst_ada",
  firstName: "Ada",
  lastName: "Sampleton",
  familyName: "Sampleton",
  plusOne: false,
  reply: { status: "attending", dietary: "", dietaryPresets: [] },
};
const READ: ReplyRead = {
  name: "Ada Sampleton",
  plusOne: false,
  reply: { status: "attending", dietary: "", dietaryPresets: [], consentSource: "guest" },
  canAsk: true,
  questions: [SONG],
  answers: [],
  hidden: [],
  removedBy: { declined: [], maybe: [] },
  basis: "basis-1",
};

type Answer = Response | Error | Promise<Response>;
const json = (status: number, body: object) => new Response(JSON.stringify(body), { status });
const refused = (status: number, error: string) => json(status, { error });
const land = () => json(200, READ);

function open(...answers: Answer[]) {
  const sent: string[] = [];
  const put = deferred<void>();
  const signedOut = deferred<void>();
  const authFetch: AuthFetch = async (_url, init) => {
    const type = new Headers(init?.headers).get("content-type");
    sent.push([init?.method ?? "GET", type].filter(Boolean).join(" "));
    if (init?.method === "PUT") put.resolve();
    const answer = answers.shift() ?? refused(500, "nothing left to answer");
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const said = { onSignedOut: vi.fn(signedOut.resolve), onGone: vi.fn(), onRenamed: vi.fn() };
  const editor = createReplyEditor({
    weddingId: "wed_a",
    opened: ADA,
    authFetch,
    ...said,
  });
  const writes = () => sent.filter((request) => request.startsWith("PUT"));
  return { editor, said, writes, put: put.promise, signedOut: signedOut.promise };
}

const view = (editor: ReplyEditor) => {
  flush();
  return editor.view();
};
const settled = (editor: ReplyEditor) => vi.waitFor(() => expect(view(editor).reading).toBe(false));
const expired = () => new AuthExpiredError();

afterEach(() => vi.useRealTimers());

describe("a form's read", () => {
  it.each([
    [refused(403, "forbidden"), "You don't have permission to record RSVPs.", false],
    [refused(429, "Too many requests"), "Too many requests. Wait a minute and try again.", true],
    [refused(500, "Internal error"), null, true],
    [json(200, {}), null, true],
    [new TypeError("Failed to fetch"), null, true],
  ])("says why it failed, and whether to try again: case %#", async (answer, text, retry) => {
    const { editor, said } = open(answer);
    expect(view(editor)).toMatchObject({ reading: true, unread: null });
    await settled(editor);
    expect(view(editor).unread).toEqual({ text, retry });
    expect(said.onSignedOut).not.toHaveBeenCalled();
  });

  it("signs the host out when their session has ended", async () => {
    const { editor, said, signedOut } = open(expired());
    await signedOut;
    expect(said.onSignedOut).toHaveBeenCalledOnce();
    expect(view(editor).unread).toBeNull();
  });

  it("shows the one asked for last, whichever comes back last", async () => {
    vi.useFakeTimers();
    const first = deferred<Response>();
    const second = deferred<Response>();
    const { editor } = open(first.promise, second.promise);
    await vi.advanceTimersByTimeAsync(READ_LIMIT_MS);
    expect(view(editor)).toMatchObject({ reading: false, unread: { retry: true } });
    editor.retry();
    expect(view(editor)).toMatchObject({ reading: true, unread: null });
    second.resolve(json(200, { ...READ, basis: "newer" }));
    await vi.advanceTimersByTimeAsync(0);
    first.resolve(land());
    await vi.advanceTimersByTimeAsync(0);
    expect(view(editor)).toMatchObject({ reading: false, unread: null });
    expect(view(editor).form.read?.basis).toBe("newer");
  });
});

describe("a form's save", () => {
  const typed = async (...answers: Answer[]) => {
    const made = open(land(), ...answers);
    await settled(made.editor);
    made.editor.answer(SONG.id, "Waterloo");
    made.editor.tick(true);
    return made;
  };

  it("goes out once, however often it is asked for, as JSON", async () => {
    const slow = deferred<Response>();
    const { editor, writes } = await typed(slow.promise);
    const one = editor.save();
    expect(view(editor).saving).toBe(true);
    expect(await editor.save()).toBeNull();
    const rsvp = { guestId: "gst_ada", status: "attending", dietary: "", dietaryPresets: [] };
    slow.resolve(json(200, { rsvp: { ...rsvp, consentSource: "organiser_attested" } }));
    expect((await one)?.saved).toMatchObject(rsvp);
    expect(writes()).toEqual(["PUT application/json"]);
  });

  it("never sends a typed answer the API would refuse, and says which", async () => {
    const { editor, writes } = await typed();
    editor.answer(SONG.id, "Water​loo");
    editor.tick(true);
    expect(await editor.save()).toBeNull();
    expect(view(editor).error).toMatchObject({ about: SONG.id });
    editor.change({ status: "attending" });
    expect(view(editor).error).toMatchObject({ about: SONG.id });
    expect(writes()).toEqual([]);
  });

  it("asks for the tick until it is made, or nothing is left to consent to", async () => {
    const { editor, writes } = await typed();
    editor.tick(false);
    expect(await editor.save()).toBeNull();
    editor.answer(SONG.id, "Mamma Mia");
    expect(view(editor).error?.about).toBe(CONSENT_BOX);
    editor.tick(true);
    expect(view(editor).error).toBeNull();
    editor.tick(false);
    expect(await editor.save()).toBeNull();
    editor.answer(SONG.id);
    expect(view(editor).error).toBeNull();
    expect(writes()).toEqual([]);
  });

  it("shows the questions as they are now when one changed", async () => {
    const reworded = { ...SONG, prompt: "Which song?", rev: 3 };
    const { editor } = await typed(
      refused(409, "question_changed"),
      json(200, { ...READ, questions: [reworded] }),
    );
    expect(await editor.save()).toBeNull();
    expect(view(editor).form.read?.questions).toEqual([reworded]);
    expect(view(editor).error?.text).toMatch(/^The questions have changed/);
  });

  it("checks a save asked for before the read against what the read brings", async () => {
    const slow = deferred<Response>();
    const { editor, writes } = open(slow.promise);
    const save = editor.save();
    editor.answer(SONG.id, "Waterloo");
    slow.resolve(land());
    expect(await save).toBeNull();
    expect(view(editor)).toMatchObject({ saving: false, error: { about: CONSENT_BOX } });
    expect(writes()).toEqual([]);
  });

  it("never saves a plus-one's reply for the person who took their place", async () => {
    const slow = deferred<Response>();
    const { editor, said, writes } = open(slow.promise);
    const save = editor.save();
    slow.resolve(json(200, { ...READ, plusOne: true, name: "Robin Quinn" }));
    expect(await save).toBeNull();
    expect(said.onRenamed).toHaveBeenCalledOnce();
    expect(writes()).toEqual([]);
  });

  it.each([
    ["the save", [refused(401, "unauthorised")]],
    ["the save, with no answer", [expired()]],
    ["the read after it", [refused(409, "reply_changed"), refused(401, "unauthorised")]],
  ])("signs the host out when the session ended at %s", async (_at, answers) => {
    const { editor, said } = await typed(...answers);
    expect(await editor.save()).toBeNull();
    expect(said.onSignedOut).toHaveBeenCalledOnce();
    expect(view(editor).error).toBeNull();
  });

  it.each([
    [[new TypeError("Failed to fetch")], "Could not save this RSVP. Please try again."],
    [
      [refused(409, "reply_changed"), refused(500, "Internal error")],
      "Could not save this RSVP. Please try again.",
    ],
    [
      [refused(409, "question_changed"), refused(429, "Too many requests")],
      "Too many requests. Wait a minute and try again.",
    ],
  ])(
    "keeps the form open and says so when there is no answer to read: case %#",
    async (answers, text) => {
      const { editor, said } = await typed(...answers);
      expect(await editor.save()).toBeNull();
      expect(view(editor)).toMatchObject({ saving: false, error: { text, about: null } });
      expect(view(editor).form.answers.get(SONG.id)).toBe("Waterloo");
      expect(said.onSignedOut).not.toHaveBeenCalled();
    },
  );

  it("says the guest is gone when the save, or the read after it, finds nobody", async () => {
    for (const answers of [
      [refused(404, "guest_not_found")],
      [refused(409, "reply_changed"), refused(404, "guest_not_found")],
    ]) {
      const { editor, said } = await typed(...answers);
      expect(await editor.save()).toBeNull();
      expect(said.onGone).toHaveBeenCalledOnce();
    }
  });
});

describe("a closed form", () => {
  it("does nothing with an answer that lands after it", async () => {
    const reading = deferred<Response>();
    const early = open(reading.promise);
    const held = early.editor.save();
    early.editor.close();
    reading.resolve(refused(404, "guest_not_found"));
    expect(await held).toBeNull();
    expect(early.said.onGone).not.toHaveBeenCalled();
    expect(early.writes()).toEqual([]);

    const saving = deferred<Response>();
    const late = open(land(), saving.promise);
    await settled(late.editor);
    const save = late.editor.save();
    await late.put;
    late.editor.close();
    saving.resolve(refused(404, "guest_not_found"));
    expect(await save).toBeNull();
    expect(late.said.onGone).not.toHaveBeenCalled();

    const again = deferred<Response>();
    const moved = open(land(), refused(409, "reply_changed"), again.promise);
    await settled(moved.editor);
    const retried = moved.editor.save();
    await moved.put;
    await new Promise((done) => setTimeout(done));
    moved.editor.close();
    again.resolve(refused(404, "guest_not_found"));
    expect(await retried).toBeNull();
    expect(moved.said.onGone).not.toHaveBeenCalled();
  });
});
